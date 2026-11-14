# retroforge-mcp

Retro Forge as MCP tools. Forge a game for a classic console, watch it compile, pull back
the artifact — from Claude Code, or any Model Context Protocol client.

```bash
claude mcp add --scope user --transport stdio retro-forge -- npx -y retroforge-mcp
```

[Retro Forge](https://github.com/Clarke-inc/retroforge) is an IDE for classic consoles
with an AI pair: a prompt in, a playable game out, and the generated C always visible and
rebuildable. It builds for nine machines — Wii, GameCube, PlayStation, Game Boy Advance,
PSP, Mega Drive, Nintendo 64, Nintendo DS and Dreamcast.

The loop this closes: Claude Code is good at planning and writing a game and has no
cross-compiler. Retro Forge has nine of them, and is not where you are sitting.

## Setup

You need a Retro Forge server and a personal access token from it. Get the token with the
`forge` CLI — a device-code flow needs a browser, so this server cannot mint one:

```bash
forge login --scope forge,build,publish
```

Then either let this read the token `forge login` stored, or pass one explicitly:

```bash
claude mcp add --scope user --transport stdio \
  --env FORGE_TOKEN=rf_pat_... --env FORGE_SERVER=https://your-forge.example \
  retro-forge -- npx -y retroforge-mcp
```

| Variable | Default |
|---|---|
| `FORGE_TOKEN` | the entry for `FORGE_SERVER` in `~/.forge/config.json` |
| `FORGE_SERVER` | that file's remembered default, then `http://127.0.0.1:3000` |

`FORGE_TOKEN` wins over the file: an explicit per-client setting should not lose to an
ambient one.

## Tools

| Tool | |
|---|---|
| `list_templates` | the templates and consoles available. Offline; needs no token |
| `forge_game` | start a forge from a prompt. Needs the `forge` scope |
| `get_build_log` | status and log tail, by `slug` or `build_id` |
| `build_repo` | compile a connected GitHub repository. Needs `build` |
| `download_package` | write a finished game's package to a file |
| `publish_to_gallery` | change who can see a game. Needs `publish`, **and asks first** |

A forge takes 5–25 minutes and is capped per day, so the pattern is `forge_game` once,
then `get_build_log` until it reports `done`, then `download_package`.

## Publishing asks before it publishes

`publish_to_gallery` will not make a game more visible on its first call. It returns what
it *would* do — the current level, the resulting one, who could then see it, and the exact
arguments to replay — so the person, not the model, makes that decision. Only a second
call carrying `confirm: true` performs it. Where the client supports elicitation, the
question is put to them as a form instead.

Making a game *more* private needs no confirmation. That is the remedy, not the risk.

## Writing to disk

`download_package` is the only tool here that touches your filesystem. It writes inside
the working directory (or a root your client declared), never climbs out of it — symlinks
included — and never overwrites an existing file unless told to.

## Requirements

Node 20 or newer. Nothing else: the server owns the compilers.

## Documentation

[docs/MCP.md](https://github.com/Clarke-inc/retroforge/blob/main/docs/MCP.md) — the full
reference, including which route each tool calls and what each refusal means.

MIT.
