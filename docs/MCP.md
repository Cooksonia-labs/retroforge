# The MCP server — Retro Forge from Claude Code

`retroforge-mcp` puts Retro Forge in front of a model as **tools**. Where `forge` is a
client a person types at, this is one an agent calls: the same HTTP API, the same
personal access token, the same scopes, addressed by something that is writing code
rather than reading a terminal.

```bash
claude mcp add --scope user --transport stdio retro-forge -- npx -y retroforge-mcp
```

The loop it exists for: somebody in Claude Code says *"make my roguelike idea run on a
real Wii"*. Claude Code is good at planning and writing a game locally and has no
cross-compiler; Retro Forge has nine of them and is not where the person is sitting.

> **Three programs are now called some form of `forge`.** `node forge/cli.js` is the
> pipeline, run locally, needing the checkout and Docker. `forge` is the terminal client
> — see [CLI.md](CLI.md). `retroforge-mcp` is this: the same API, spoken to by a model.
> Nobody types the third one; an MCP client spawns it and talks JSON-RPC over stdio.

---

## Connecting

Two things have to be true: the server has to know which Retro Forge to talk to, and it
has to have a token.

```bash
# the usual way -- a token in the client's config
claude mcp add --scope user retro-forge \
  -e FORGE_TOKEN=rf_pat_... \
  -- npx -y retroforge-mcp

# or, if you already ran `forge login` on this machine, nothing more is needed
claude mcp add --scope user --transport stdio retro-forge -- npx -y retroforge-mcp
```

| Variable | What it does |
|---|---|
| `FORGE_TOKEN` | a personal access token. Falls back to `~/.forge/config.json` |
| `FORGE_SERVER` | which server to talk to. Falls back to the config's remembered default, then `http://127.0.0.1:3000` |

**`FORGE_TOKEN` wins over the file, and that order is the contract.** The variable is the
explicit per-client setting somebody typed; the file is the ambient default the last
`forge login` left behind. A client configured with a build-only token that silently used
the publish-capable one from the file would be doing the opposite of what was asked, and
doing it invisibly, because both tokens work.

There is no `--server` flag and no `--token` flag. An MCP client launches this from a
config file; nobody is at a prompt to type one.

**Mint a token with `forge login`.** There is no way to get one from here — a device-code
flow needs a browser and a person, and an MCP server has neither.

### Scopes

The same three the CLI uses, enforced by the same server:

| Scope | Which tools need it |
|---|---|
| `forge` | `forge_game` |
| `build` | `build_repo` |
| `publish` | `publish_to_gallery` |
| — | `list_templates`, `get_build_log`, `download_package` need none |

A missing scope is refused **before** the request, naming the remedy:

```
this access token does not carry the "publish" scope, so it cannot change what
other people can see. Run `forge login --scope publish` ... (scope_required)
```

That is a convenience, not the enforcement — `server/auth.js` checks every one of them
regardless. `forge login --scope forge,build` is the right token for an agent you want
making and compiling games but not showing them to anybody.

---

## The tools

| Tool | What it does |
|---|---|
| `list_templates` | the three templates and nine consoles, offline — no token, no request |
| `forge_game` | start a forge from a prompt, for one or more consoles; returns a slug immediately |
| `get_build_log` | status and log tail for a forge (`slug`) or a build (`build_id`) |
| `build_repo` | compile a connected GitHub repository |
| `download_package` | write a finished game's package to a file here |
| `publish_to_gallery` | change who can see a game — **asks first** |

The normal sequence is `forge_game` → `get_build_log` until `done` → `download_package`.
Each result carries a `next` field naming the tool to call and the arguments to call it
with, so the chain does not depend on the model remembering this page.

**`forge_game` takes `targets`, an array.** A game is for the consoles its creator picks,
and several is ONE forge: one run against the daily cap, one slug, one log to poll — and
one package per console afterwards. It is all or nothing, so a game is `ok` only when
every console asked for built and verified; pick the ones that are wanted rather than all
nine. `list_templates` says which template exists on which console, offline and without a
token, which is the cheap way to find out before spending a run.

**A forge takes 5–25 minutes and is capped at five a day.** A call that succeeded must
not be repeated to "retry" — poll the log instead. The three ways forging can be refused
are three different HTTP statuses on purpose (503 for the instance spend cap, 403 for
stored games, 429 for the daily rate), and the sentence the server writes says which.

**`build_repo` builds the default branch.** The API takes no branch, tag or
subdirectory, so there is no way to ask for anything else. The repository must already be
connected on the website; this cannot connect one.

**Only `top-down` exists outside the Wii and GameCube.** `list_templates` says so per
template. A prompt asking for a platformer on a Dreamcast gets a top-down game.

### Publishing asks first

`publish_to_gallery` is the only tool here whose effect other people see, so widening a
game's visibility takes two calls. The first changes nothing:

```json
{
  "status": "confirmation_required",
  "slug": "a-game-about-sharks",
  "from": "private",
  "to": "public",
  "afterwards": "anybody -- it is listed in the public gallery",
  "replay": {
    "tool": "publish_to_gallery",
    "arguments": { "slug": "a-game-about-sharks", "visibility": "public", "confirm": true }
  }
}
```

Only after the person has agreed does `confirm: true` perform the change. When the client
supports **elicitation** (Claude Code 2.1.76 and later) the question is put to them
directly as a form instead; the server checks for the capability first, because the SDK
throws rather than degrading when it is absent.

**Making a game more private needs no confirmation.** That direction is the remedy for
having published, and a round trip in front of somebody undoing a mistake gets the
incentives backwards.

### Downloading

`download_package` is the only tool that writes to your disk, so it has rules. `dest` may
be a file path or an existing directory, defaults to the package's own name, and **must
stay inside the working directory** — or, when the client declares roots, inside one of
those. It never overwrites without `overwrite: true`, so a model retrying a call cannot
destroy a file by repeating itself.

The package's shape depends on the console: an SD-card layout for the Wii, a disc image
for the PlayStation, a ROM for the cartridge machines. The download URL comes from the
game's own record and is never constructed here.

---

## How it fits together

| Tool | Route |
|---|---|
| `list_templates` | — (answered locally) |
| `forge_game` | `POST /api/forge` |
| `get_build_log` (slug) | `GET /api/games/:slug` + `GET /api/games/:slug/log?tail=N` |
| `get_build_log` (build_id) | `GET /api/build/:id` + a bounded drain of `GET /api/build/:id/stream` |
| `build_repo` | `POST /api/build/repo` |
| `download_package` | `GET /api/games/:slug`, then `GET /downloads/<slug><suffix>` |
| `publish_to_gallery` | `GET /api/games/:slug`, then `PATCH /api/games/:slug/visibility` |

These are the same routes the website and the CLI use, so an agent is subject to exactly
the same per-user limits as a browser — not a second path with its own rules. Prompt 37
versions them as a documented public `/api/v1`; the prefix lives in one constant in
`mcp/api.js` so that is a one-line change here.

**A build's log comes from the SSE stream because there is no plain-GET for it.** A game
has `GET /api/games/:slug/log`; a build has only state. So `get_build_log` opens the
stream, reads the backlog it replays from byte zero, and disconnects — under a hard
deadline, and cancelling rather than merely releasing the reader, because the server
refuses the fifty-first open stream.

**A 404 on a read can mean "not yours".** The API does not distinguish a game that does
not exist from one you cannot see, deliberately — answering differently would confirm
which slugs exist.

---

## Two packages, two tarballs

`mcp/` is published as `retroforge-mcp`, separately from the root package that ships
`forge`. The root's design is that an `npm i -g` gives you a `forge` whose own modules
pull in nothing; an MCP server must import the SDK, and folding it in would put that
dependency tree behind the CLI.

That separation is also why `mcp/catalog.js` writes out the console, visibility and scope
lists a **third** time — it can import neither `forge/game-json.js` nor `cli/args.js`,
because its tarball contains neither. `test/mcp/catalog.test.js` imports all three sides
and compares them, which is what turns a copy into a pinned duplicate. The server
validates every one of them regardless, so a stale list can only change how early a
mistake is caught, never what is allowed.

**Nothing has been published yet** — the name is not claimed on npm, and the version is
`0.0.0` because that is true. Until it is, point the client at a checkout:

```bash
claude mcp add --scope local retro-forge \
  -e FORGE_SERVER=http://127.0.0.1:3000 \
  -- node /path/to/retroforge/mcp/forge-mcp.js
```

---

## When it will not start

Startup failures are one line on stderr prefixed `forge-mcp:`, with the CLI's exit codes:
`1` for something wrong, `2` for not connected. Nothing is ever written to stdout, which
under this transport carries JSON-RPC and nothing else — a single stray byte there makes
the client disconnect with a parse error naming none of the cause.

```
forge-mcp: no access token for http://127.0.0.1:3000. Either run `forge login
--server http://127.0.0.1:3000`, or set FORGE_TOKEN in this MCP server's
environment (`claude mcp add retro-forge -e FORGE_TOKEN=rf_pat_... -- ...`).
```

`claude mcp list` shows whether the handshake succeeded. If it did, the server writes a
banner to stderr saying which server it is pointed at and where its token came from, so
"which credential is this using" is never a guess.
