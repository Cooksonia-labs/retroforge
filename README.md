# Quovel

**An IDE for classic consoles and small 3D games, with an AI pair.** Describe a game, or start
from a template. Quovel writes the source, builds it with open-source toolchains, and hands you
a playable package. The source is always yours to read, edit and rebuild.

> **Status: finished and not actively maintained (December 2026).** This repository is
> published as a portfolio project. It works as described below, and every limit below is
> real. Issues and pull requests may not be answered.

## What it does

- **Forge a game from a sentence**, for the Wii, GameCube, PlayStation 1, Game Boy Advance,
  PSP, Mega Drive, Nintendo 64, Nintendo DS or Dreamcast. An agent writes C against the
  console's open-source SDK, then builds it in a sandboxed Docker toolbox. You get an SD-card
  package, a ROM or a disc kit.
- **Godot games for Windows, Mac, Linux and the browser**, from three templates — though no one
  template does all four: `top-down` exports to the browser, `stealth` to the browser and all
  three desktops, and `cinematic-stealth` to the desktops only, because realistic
  motion-captured people do not fit a web build. That third one is a cinematic third-person
  stealth template with cutscenes, dialogue, branching choices and a car chase.
- **Story mode:** plan a long game as a campaign of chapters, then build it chapter by chapter.
- **Studio:** a browser IDE for a project in your own GitHub repository. It has an editor, a
  problems panel, build and save, and an agent that works on one milestone at a time and opens
  a pull request.
- **An AI play-test loop for Godot games.** The studio agent plays the game it is changing,
  reads what failed, fixes it and plays again. See [How the play-test loop works](#how-the-play-test-loop-works).
- **A command-line client (`forge`) and an MCP server**, so a terminal or an AI coding agent can
  drive the same API.

## Slack Water

[`games/slack-water/`](games/slack-water/) is a cinematic stealth story built on the Godot
template: 21 chapters, four acts, five choices and two endings. Ready-to-play demo builds for
Windows, Mac and Linux (the prologue and the first three chapters, about 40 minutes) are on the
repository's **[Releases](https://github.com/Cooksonia-labs/retroforge/releases)** page. They are unsigned, so the first launch needs one extra click; the
README inside each download says how.

## How the play-test loop works

An AI can write a game that compiles and still does not work: a guard route that cannot be
reached, a mission that cannot be finished. So the studio agent does not stop at "it builds".

1. **The AI writes.** The agent changes the game: a mission file, a rule, a script.
2. **The engine plays.** `run_playtest` runs the game's own self-test headless in Godot, in a
   sandbox with no network. The self-test drives every rule and every mission to the end.
3. **The AI reads and fixes.** The agent gets the failed checks and the engine errors, fixes
   the first cause, and plays again, until the self-test passes or its 8 plays are spent.
4. **A person reviews.** The pull request says how many plays ran and how the last one ended.
   If the agent says "done" but its last play failed, the pull request says so in bold.

The AI proposes changes; the engine and the self-test decide if they work. A pass proves the
rules and the mission layouts, not how the game looks or feels, and the pull request says
that too. Details: [docs/STUDIO.md](docs/STUDIO.md#the-play-test-loop-prompt-57).

## What is true and what is not

| | |
|---|---|
| **Tested** | About 2,550 automated tests (JavaScript and host C), a 13-stage smoke run, per-console build and package checks, and emulator boot checks where an emulator can run the result. |
| **Security** | A full sweep in December 2026, every fix tested ([docs/SECURITY.md](docs/SECURITY.md)). Wherever anyone can sign in, games' web builds run only on a separate registrable domain, which carries no login cookie; run it locally as one user with no sign-in and there is no session to steal, so they serve from the same origin under the same locked-down policy. Every Godot game is refused if its scripts could go online, start programs or load hidden code. **No outside penetration test has been done.** |
| **Never verified** | **No game made here has been run on real console hardware.** Of the nine, exactly one gate sees the picture: the Game Boy Advance, captured from mGBA under Xvfb. Three more are only proved to keep running (PSP, Mega Drive, Nintendo DS), the N64 is proved to load and nothing further, and a Wii, GameCube, PlayStation 1 or Dreamcast build has never run anywhere. [docs/HARDWARE.md](docs/HARDWARE.md) has the cheapest path for each console. |
| **Not included** | The 3D people (Microsoft Rocketbox, MIT) are downloaded by `templates-godot/cinematic-stealth/tools/fetch_assets.py`, about 3 GB. Console SDKs live in the Docker images, never in this repository. |
| **Original content only** | No console maker's code, characters or assets. Every toolchain is open source. |

## Running it

```bash
npm ci
make test                      # the whole host suite, nothing else needed
npm start                      # the site on http://127.0.0.1:3000, one user, no sign-in
```

Building games needs Docker; the first build of each console's toolbox takes a while. Forging
needs a model: an Anthropic or OpenAI API key, or `forge new --local` through your own signed-in
CLI ([docs/COMPUTE.md](docs/COMPUTE.md)).

To deploy it for other people, read [docs/DEPLOY.md](docs/DEPLOY.md) (a VPS with Docker; or
Railway, which serves the site but cannot build games -- its section 13), then
[docs/SECURITY.md](docs/SECURITY.md). A public deployment needs `QUOVEL_PUBLIC_ORIGIN`, and browser
play needs a second domain (`QUOVEL_PLAY_ORIGIN`), for a reason that page explains. Without it,
games still build and download, but they don't play in the browser.

## If you pick it up

The project is closed, but what would come next is written down, one document per item, in
[docs/followups/](docs/followups/): a playtest on real console hardware, the separate play domain,
builds on a separate machine, an outside security test, and voices for Slack Water.

To report a security problem, use **Security → Report a vulnerability** on this repository,
not a public issue.

## Where things are

| | |
|---|---|
| `forge/` | the agent pipeline and the `node forge/cli.js` commands |
| `server/`, `public/` | the API and the site (plain HTML, CSS and JS; no build step) |
| `templates*/` | one template tree per console family |
| `templates-godot/` | the Godot templates |
| `toolchain/` | the Docker build boxes and `build.sh` |
| `cli/`, `mcp/` | the installable client and the MCP server |
| `docs/` | how each part works; [docs/BUILDING.md](docs/BUILDING.md) builds a Wii game by hand |
| `CLAUDE.md` | the project's working rules and the hard-won findings behind them |

## Licence

MIT. See [LICENSE](LICENSE). Third-party parts and their licences are listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Built by Cooksonia-Labs with Claude Code.
