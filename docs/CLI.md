# The `forge` command — Quovel from your terminal

`forge` connects a terminal to a Quovel server the way Claude Code connects to
Anthropic. It needs **Node 20 or newer and nothing else**: no checkout, no Docker, no
toolchain, no API key. The server owns the compilers; this is a client.

```bash
npm install -g .            # from a checkout; it is not published yet
forge login
forge new "a game about a lighthouse keeper"
```

That last command prints a build log for five to twenty-five minutes and leaves a
playable package in `./dist/`.

> **Two programs are called forge and only one is installed.** `node forge/cli.js` is
> the in-repo pipeline: it needs the checkout, Docker and a Claude login, and it is
> always invoked by path. `forge` is this client. `package.json` deliberately gives the
> first no `bin` entry, because two programs of the same name on one PATH is an
> ambiguity nobody can see.

---

## Connecting

```
forge login [--scope forge,build,publish] [--server <url>]
forge logout
forge whoami
forge tokens [--revoke <id>]
```

`forge login` prints a short code and a URL:

```
  Your code:  K7MT-9QFX
  Open:       http://127.0.0.1:3000/device?code=K7MT-9QFX

  Waiting for you to approve it. It expires in 10 minutes.
```

Open that URL in a browser where you are already signed in, check what the terminal is
asking for, and press Allow. The terminal receives a personal access token and stores it
in `~/.forge/config.json`, readable only by you.

The code never contains **O, I, L, 0 or 1** — if you are squinting at one of those, it is
a different character. Codes last ten minutes.

### Scopes

A token carries only what it was granted. `--scope` narrows it:

| Scope | What a token with it may do |
|---|---|
| `forge` | make new games — which spends real money on the AI agent |
| `build` | compile code on the server's toolbox and fetch the result |
| `publish` | put your games in the public gallery |

Defaults to all three. `forge login --scope forge` mints a credential that can make
games all day and cannot show one to a stranger, which is the right token for a CI job.

A scope narrows a *credential in a file on a laptop*; it does not describe a person. A
browser session is unaffected by any of this, and no scope reaches `/admin` — a terminal
cannot see an instance's spending.

### The file

`~/.forge/config.json`, directory `0700`, file `0600`:

```json
{
  "version": 1,
  "default": "http://127.0.0.1:3000",
  "servers": {
    "http://127.0.0.1:3000": {
      "token": "rf_pat_...",
      "owner": "github:583231",
      "scopes": ["forge", "build", "publish"],
      "createdAt": "2026-11-08T09:00:00.000Z"
    }
  }
}
```

Keyed by server origin, so one machine can hold a local dev server and a deployed one at
once. **The mode is checked on read as well as applied on write** — a config restored
from a backup or copied with `cp -p` is refused with the `chmod` in the message, because
a `0600` applied only when writing is a `0600` that does not hold.

Which server a command talks to: `--server`, then `$FORGE_SERVER`, then whatever
`forge login` last used, then `http://127.0.0.1:3000`.

---

## Making a game

```
forge new "<prompt>" [--target <console>[,<console>...]] [--visibility <level>]
                     [--out <dir>] [--no-download] [--json]
```

Runs a forge on the server, streams the same log the website shows, and downloads the
package to `./dist/` when it goes green.

- **It takes 5–25 minutes**, because a real agent writes a real game and a real compiler
  builds it.
- **Ctrl-C stops watching, not forging.** The run belongs to the server. `forge list`
  will show the game when it lands.
- `--target` is one or more of `wii`, `gc`, `ps1`, `gba`, `psp`, `genesis`, `n64`,
  `nds`, `dreamcast`, comma-separated. Defaults to `wii`.
  - **A game is for the consoles you pick, and several is one forge.**
    `--target wii,gba,psp` counts as a single run against the daily cap, builds and
    verifies all three, and downloads three packages — `<slug>-sd.zip`,
    `<slug>-gba.zip`, `<slug>-psp.zip`.
  - **It is all or nothing.** A game is `ok` only when *every* console you asked for
    built and verified; one failure fails the run, and nothing is published. That is
    deliberate — a game that quietly shipped for two consoles of three would be a
    download somebody takes to the wrong machine.
  - Not every template exists on every console. `top-down` does; `platformer` and
    `pointer-shooter` are Wii/GameCube only. The website greys the combinations that
    cannot build; here the server refuses them before anything is queued.
- `--visibility` is `private`, `unlisted` or `public`. **Games are private when they are
  made**; `forge publish` is what changes that.

The CLI knows nothing about consoles or package names — the server tells it where the
stream is and where the artefact is, so a tenth console needs no new version of this
command.

### Using the AI subscription you already pay for

```
forge new "<prompt>" --local [--local-agent claude|codex] [--target <console>]
                             [--out <dir>] [--no-download] [--json]
```

**The AI runs on your machine; only the build runs on the server.** A consumer Claude or
ChatGPT plan cannot be used from a server — the credential is a browser login tied to a
person — so this mode drives the CLI you are already signed into and sends only the
finished source up to be compiled.

You need **Claude Code** (`npm i -g @anthropic-ai/claude-code`, then `claude login`) or
the **Codex CLI** (`npm i -g @openai/codex`, then `codex login`). Either one works. With
both installed, the first signed-in one is used, or name one with `--local-agent`.

What happens, in order:

1. the agent on your machine is found and its login is reported, so you know **who is
   paying** before anything starts;
2. the server hands down the **same prompt and the same files** a hosted forge would use —
   the game scaffold plus the shared engine it compiles against;
3. your agent writes the game in a scratch directory outside any checkout;
4. the source is uploaded and compiled on the server, with the log streamed as usual;
5. the artefacts land in `./dist/` like any other build.

Two things worth knowing before you use it:

- **It produces a package, not a page.** There is no gallery entry and no slug for
  `forge open`, because no forge ran on the server. That is the whole point of the mode.
- **An API-key login is allowed and is reported as what it is.** If your `claude` is
  authenticated with `ANTHROPIC_API_KEY` rather than a subscription, this still works and
  you are billed per token — so it says so, in those words, before it starts.

Your own `CLAUDE.md` files are **not** read during the run. The agent is given forge's
instructions and nothing else, so a local game is written to the same brief as a hosted
one rather than to whatever your current project happens to say.

## Building your own code

```
forge build [<dir>] [--target <console>] [--out <dir>] [--no-download] [--json]
forge build --from-repo <owner/name> [...]
```

Uploads the source files in the current directory, compiles them in the server's
container, and writes the artefacts to `./dist/<build id>/`. **Your machine never
compiles anything and needs no toolchain.**

The console is detected from your own `Makefile` or `CMakeLists.txt`; `--target` is only
needed when it cannot tell.

**What is never uploaded:** `.git`, `node_modules`, `dist`, `build`. `.git` matters most
— it carries every version of every file, and on a repository cloned with a token in its
config it carries that too.

**What cannot be uploaded is listed by name before the upload starts.** A file with a
space or an accent in it, a path more than twelve deep, or a symbolic link is reported
rather than silently dropped — otherwise the build compiles a tree that is not the one on
your disk and fails with an error about a file that is sitting right there.

`--from-repo` builds a GitHub repository you connected on the website instead. Nothing is
uploaded at all: the server clones it. It needs that connection, and a server with no
GitHub app configured says so by name.

## Your games

```
forge list [--mine] [--json]
forge open <slug> [<dir>] [--browser] [--json]
forge publish <slug>
```

`forge open` **pulls a game's source** into a local folder — `./<slug>` unless you name
one — ready for any editor. It writes the same tree the website's "Download source"
writes: the game's own files plus the shared engine it compiles against, flattened into
`source/` so `toolchain/build.sh` and `forge build` both work on it anywhere, not only
inside a checkout.

A transcript recorded while `pong-but-the-paddles-are-sharks` was still in the repository
(it was removed in December 2026); any C game gives the same shape:

```
$ forge open pong-but-the-paddles-are-sharks
pong-but-the-paddles-are-sharks: 46 files -> /tmp/pong-but-the-paddles-are-sharks
  20 written for this game, 26 from the shared engine (templates/common).
  forge build /tmp/pong-but-the-paddles-are-sharks   # or open it in any editor
```

Most of what lands is the shared engine, identical in every game, so the summary says
which half is which — somebody looking for what makes *this* game different should not
start in `sprite.c`.

**This changed in Prompt 47.** It used to open the game's page in a browser; `--browser`
still does exactly that, and on a machine with no browser — a container, an ssh session —
it prints the URL, which is the useful thing anyway.

`forge publish` makes a game public, which in this product *is* the gallery. It needs the
`publish` scope.

> **A Studio project is not a game.** It is a GitHub repository with a `PLAN.md`, has no
> slug and no `game.json`, and `forge publish` refuses a name that is not a game rather
> than pretending. `forge build` is how a repository becomes a buildable project today.

---

## Exit codes

| Code | Means |
|---|---|
| `0` | it worked |
| `1` | something went wrong — a bad flag, a server that said no, a file that would not write |
| `2` | **this terminal is not connected**, or no longer is. `forge login` is the fix |
| `3` | the forge or build failed **on the server**. The request and the credential were fine |

A script can branch on `2` and `3` instead of grepping prose. Errors are one line on
stderr, prefixed `forge:`, with the server's own machine-readable code in parentheses:

```
$ forge new "a game about sharks"
forge: that access token was revoked. Run `forge login` again. (token_revoked)
$ echo $?
2
```

---

## How it fits together

| Command | Route it uses |
|---|---|
| `forge login` | `POST /api/device/code`, `POST /api/device/token`, then `GET /api/me` to verify |
| `forge logout` | `DELETE /api/tokens/current` |
| `forge whoami` | `GET /api/me` |
| `forge new` | `POST /api/forge`, then the SSE stream it returns, then the download URL the `done` event carries |
| `forge build` | `POST /api/build` (a gzipped manifest), then `GET /api/build/:id/stream` |
| `forge build --from-repo` | `POST /api/build/repo`, same stream |
| `forge list` | `GET /api/games` |
| `forge publish` | `PATCH /api/games/:slug/visibility` |
| `forge tokens` | `GET /api/tokens`, `DELETE /api/tokens/:id` |

These are the same routes the website uses, so a forge from a terminal is subject to
exactly the same per-user limits as one from a browser — they are not a second path with
its own rules. Prompt 37 versions them as a documented public `/api/v1`.

### The login flow, in full

1. The terminal asks for a code. Nobody is authenticated yet — this *is* the sign-in.
2. It prints the code and a URL, and begins polling.
3. You open the URL in a browser where you are signed in. The page looks the code up and
   lists what the terminal is asking for.
4. You press Allow. **Nothing happens until you do** — a URL that granted a credential by
   being visited would be one click away from a phishing link.
5. The next poll receives the token, once. The pending request is then destroyed, so a
   leaked polling secret cannot be replayed into a second credential.
6. The terminal calls `/api/me` with the new token and only writes it to disk if the
   server agrees who it belongs to, then prints the account it ended up as.

That last line is worth reading. Approval binds *the approver's* identity to the waiting
terminal, so somebody who guessed a live code and approved it would hand that terminal a
token for their **own** account. Seeing the account in your own terminal is how you would
notice. The server also keys its guess limit on the approver, so somebody else's wrong
attempts can never lock you out of approving your own code.

## For whoever runs the server

Nothing needs configuring for `forge login` to work: personal tokens are stored as
`sha256(token)` under `state/tokens/`, so there is no key to set and a clean checkout
works out of the box.

**`TRUST_PROXY=1` matters here** for the same reason it matters for sign-in. Behind a
TLS-terminating proxy without it, the server believes it is reachable over `http://` and
the URL it reports is unusable. The CLI prints *its own* origin rather than the server's
answer, and warns when the two disagree — so a terminal still works, and somebody is told
the server is misconfigured.
