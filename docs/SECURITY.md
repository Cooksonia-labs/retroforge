# Security

What Quovel defends against, how, and what it does not. Written in Prompt 55, from a sweep of
the server, the sign-in, the stored credentials, the build sandbox, the front end and the
dependencies. Every fix below has a test in `test/server/security.test.js` or
`test/scripts/check-godot-safety.test.js`.

## Deploying it safely: the three settings

| Setting | What it is | Required? |
|---|---|---|
| `QUOVEL_PUBLIC_ORIGIN` | The address people use: `https://quovel.example`. Sign-in callbacks are built from it, and requests for any other host name are refused. | **Yes**, when sign-in is on and the server is not on loopback. `docker-compose.yml` derives it from `RETROFORGE_DOMAIN`. |
| `QUOVEL_PLAY_ORIGIN` | A **second, different domain** that serves games' web builds and nothing else: `https://quovel-play.example`. | For browser play. Without it, browser play is **off** on a signed-in server, and the startup log says so. |
| `TRUST_PROXY=1` | Behind Caddy, so the scheme is right. | Yes, behind a proxy. |

**The play domain must be a different registrable domain, not a subdomain.**
`play.quovel.example` counts as the *same site* as `quovel.example` for the session cookie's
SameSite rule, so a game there could still send forged requests with the cookie attached. The
server refuses to start with a subdomain. Use `quovel-play.example`, the way GitHub serves user
content from `githubusercontent.com`. The `Caddyfile` has the block to uncomment.

## What was found, and what was done

| # | Severity | Finding | Fix |
|---|---|---|---|
| 1 | **Critical** | **Games ran on the site's own origin.** `/play/<slug>/` served a game's web build from the same origin as the API. A Godot game can call `HTTPRequest` or `JavaScriptBridge`, so any game, written by an agent from a stranger's prompt or uploaded by a stranger, ran with the session of whoever played it. It could read their stored API keys' status, mint access tokens, push to their connected repositories, or sign them out of GitHub. | Games are served **only** from the play origin. That origin holds no Quovel cookie, serves only `/play/`, and runs under `playCsp` (`connect-src 'self'`: the game can fetch its own files and nothing else). A private game needs a six-hour signed ticket in its path, handed only to someone allowed to see it. Signed in with no play origin, browser play is off. With one operator and no sign-in, there is no session to steal, so the old same-origin route stays, still under `playCsp`. |
| 2 | **High** | **Nothing checked what a game's code can do.** Desktop downloads are programs that run with the player's full rights, and web builds run in their browser. | `scripts/check-godot-safety.py` runs before every Godot export (`build-godot.sh`). It refuses network APIs, starting programs, opening URLs, the browser bridge, runtime code (`Expression`, `ClassDB.instantiate`, `Engine.get_singleton`, `GDScript.source_code`), native code and C#, and literal file paths outside `res://` and `user://`. The game page tells the player what was checked and that it is not an antivirus. |
| 3 | **High** | **Cross-site request forgery relied on two side effects:** `SameSite=Lax`, and JSON bodies needing a preflight. Body-less POSTs (sign-out, GitHub disconnect, token deletion) needed no preflight, and a same-site sibling such as a subdomain bypasses `SameSite`. | `originGuard`: every POST, PUT, PATCH and DELETE whose `Origin` is not the site, or whose `Sec-Fetch-Site` says another site sent it, is refused with 403 before any route runs. Requests with no Origin (the CLI, the MCP server, curl) go on to their route's own authentication. |
| 4 | **High** | **DNS rebinding against the loopback server.** With no sign-in, the loopback server's only user is whoever can reach it. A website that re-points its own name at `127.0.0.1` becomes same-origin with it, and could forge games on the operator's key and read private games. | `hostGuard`: a request whose `Host` is not a loopback name or a configured origin gets 421. Always on for loopback; on everywhere once `QUOVEL_PUBLIC_ORIGIN` is set. |
| 5 | **High** | **Sessions could not be revoked.** A session is a signed token valid for 30 days. Signing out cleared one browser's cookie, and a copied cookie kept working. | Every session token carries its account's **epoch**. **Sign out everywhere** (account page, `POST /auth/signout-everywhere`) bumps it, and every older token stops working. A damaged epoch file ends every session rather than reviving revoked ones, and never blocks signing in. |
| 6 | Medium | **No rate limiting.** In particular, saving an API key checks it against the vendor, which made the server a free oracle for testing stolen keys. | Per-caller fixed windows (the user, else the IP) on sign-in, the device flow, key checks (10 an hour), forging, builds, Studio agent runs, saves and token deletion. Answers 429 with `Retry-After`. |
| 7 | Medium | **OAuth callbacks were built from the client's `Host` header.** | Built from `QUOVEL_PUBLIC_ORIGIN`, which is required whenever it matters. |
| 8 | Medium | **Child processes inherited every server secret**: `SESSION_SECRET`, `GITHUB_CLIENT_SECRET`, `RETROFORGE_TOKEN_KEY`. | `childEnv()`: a forge run gets its model key and nothing else; a build gets neither. Only a repository build and a Studio ask keep the token key, because they decrypt the connection they push with. |
| 9 | Medium | **No Content-Security-Policy** beyond `frame-ancestors`. | A full policy: scripts only from the site and the pinned CDN host, no inline script, no plugins, no `<base>`, forms only to the site. Also `Permissions-Policy` and `Cross-Origin-Opener-Policy`. |
| 10 | Low | **Fonts came from Google:** every visitor's address went to a third party, and that stylesheet could not be pinned. | Inter and JetBrains Mono (SIL OFL) are served from `public/fonts/`. |
| 11 | **Critical** | **A Studio save into `.git/` ran any command on the server** (December 2026 review). The editor's path was jailed to the user's clone, and `.git/config` is inside it, so `[core] fsmonitor = "<command>"` could be saved there -- and the git commit that follows every save runs it. On the compose deployment that process holds the Docker socket: root on the host, for anyone who signs in and connects a repository. The agent's `write_file` had the same hole, reachable by a prompt injected into a repository. | `forge/jail.js` refuses any path that lands inside a `.git` directory, after symlinks, at any depth, in any letter case -- for every caller. And every git command Quovel runs passes `-c core.fsmonitor=false -c core.hooksPath=/dev/null`, so a config or hook that gets there another way still does not run. |
| 12 | **Critical** | **A build could read every server secret** (December 2026 review). A build of anything inside the checkout -- a forged game, a user's clone, an uploaded project -- mounted the whole checkout read-only at `/work`. On a server the checkout is the deployment directory, so the user's own Makefile (or a C file the agent wrote from a stranger's prompt) could print `.env` -- the session secret, the token key, the house API key -- into the build log its owner reads. | `toolchain/build.sh` mounts an allow-list: `templates/` and `templates-*/` read-only, a game's own root or an upload's own directory read-only when the build needs it, and the game directory writable. The checkout root, `.env`, `state/` and `workspace/` are never mounted; `scripts/check-build-mounts.sh` asserts it. |
| 13 | Medium | **Two users' repository builds shared one output folder** (December 2026 review). A clone's output went to `dist/<repository name>`, so two users with a repo called `my-game` overwrote each other, and one's build page could serve the other's binary as their own. | Repository builds write to `dist/<build id>` (`RETROFORGE_OUT_NAME`), like uploaded builds already did. |

## What is still true: residual risk, said plainly

- **The server container holds the Docker socket**, which is root-equivalent on the host.
  Builds run in containers with no network, no capabilities, read-only roots and resource
  limits (`toolchain/sandbox.sh`). Even so, a container escape in a build would reach the host.
  For a public deployment, run builds on a separate machine, or with gVisor or rootless Docker.
  That is an operations decision, so it is a followup rather than a fix.
- **Rate limits are in memory and per process.** Restarting resets them, and a fleet would need
  limits at the edge too.
- **The game check reads source; it is not a sandbox.** Desktop builds are unsigned programs.
  The page says both.
- **The MCP package depends on its SDK by caret range**, as a published library normally does.
  Its own users' lockfiles pin it.
- **`FORGE_HEADLESS=1` gives the agent Claude Code's own tools**, which this repository's jail
  does not control. It exists for the smoke test's stub; leave it off on a public server, where
  the default Agent SDK path uses only the jailed tools.
- **Nothing here has had an outside penetration test.** This sweep is a careful read plus
  tests, not an audit by a third party.

## Reporting a vulnerability

Open a private security advisory on the repository (GitHub → Security → Advisories), not a
public issue.
