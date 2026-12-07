# Godot templates — play in your browser, download for your computer

Games here are built with **Godot 4.7** (MIT licence). Every one exports to the
web, so a player opens the game's page and plays it — nothing to install, no
console, no emulator — and a template can also export Windows, Mac and Linux
downloads. This is a separate track from the console templates: the console
games are C for real hardware; these are GDScript.

| Template | What you do | Builds | Read first |
|---|---|---|---|
| `top-down` | Move around an arena, collect, dodge enemies that chase you, survive waves, beat a boss | web | `top-down/main.gd` (all of it) |
| `stealth` | Third-person 3D stealth: stay in the dark, shoot out lamps, avoid cameras, take guards down quietly, hide the bodies — a campaign of missions written as JSON | web + Windows + Mac + Linux | `stealth/README.md` (the mission format) |

## How a game is built

```bash
./toolchain/build-godot.sh templates-godot/top-down   # -> dist/top-down/godot/index.html
python3 scripts/check-godot.py dist/top-down/godot     # the byte oracle
./scripts/package-godot.sh templates-godot/top-down    # -> dist/top-down-godot.zip

./toolchain/build-godot.sh --desktop templates-godot/stealth   # + dist/stealth/desktop/{linux,windows,macos}
python3 scripts/check-godot-desktop.py dist/stealth/desktop     # the desktop byte oracle
./scripts/package-godot.sh templates-godot/stealth              # + dist/stealth-{windows,macos,linux}.zip
```

The game page offers the web build as "Play it here" and each desktop zip as
"Download for Windows / Mac / Linux" (`/desktop/<slug>/<platform>`).

`build-godot.sh` runs the export inside `toolchain/Dockerfile.godot` (Godot
4.7.2, checksum-pinned) under the same sandbox and no-network rules as every
console build. The server serves `dist/<game>/godot/` at `/play/<game>/`
and the game page embeds it.

## Rules for the forge agent

- **Edit `main.gd`.** The GAME CONFIG block at the top holds names, colours,
  speeds and wave counts; `draw_player`, `draw_enemy`, `draw_pickup` and
  `draw_boss` decide the look; `update_enemies` decides movement;
  `on_pickup` and `on_hit` decide what touching things does.
- **Keep the state machine** (TITLE → PLAYING ↔ PAUSED → GAME_OVER / WON),
  the save file and the HUD. The real-game bar applies here too: title,
  escalating waves, a boss, both endings, lives, pause and a saved high score.
- **GDScript 4 only, typed where it helps.** No C#: Godot 4 cannot export C#
  to the web. No plugins, no extra files the export would have to find.
- **Keep the Compatibility renderer** in `project.godot`. Forward+ and Mobile
  do not run in a browser.
- **Keep thread support off** in `export_presets.cfg`. A threaded web export
  needs cross-origin isolation headers, and the game page embeds the build in
  an iframe.
- Fill the gaps the request leaves and list them in `choices.md`, exactly as
  for a console game.

## The self-test: every game is played before it is exported

`top-down/tests/selftest.gd` plays the game headless -- every wave, the boss,
both endings, pause, the saved high score, and a finger still held from
playing that must not skip GAME OVER -- and fails on any engine or script
error, including one inside `_draw`. `build-godot.sh` runs it before every
export and exports nothing if it fails; the export preset leaves `tests/` out
of the build. A forged game that changes a rule changes the test to match.

## What has and has not been checked (2026-12-06)

**Checked, with the official Godot 4.7.2 binary (linux arm64, SHA-512
matched against the release's `SHA512-SUMS.txt`):**

- `build-godot.sh` end to end -- import, the self-test, the Web export --
  with a stand-in for `docker run` that executes the script's own commands;
  `check-godot.py` passes the result and `package-godot.sh` zips it.
- The self-test fails, as it should, on four deliberate breaks: the original
  held-touch bug, a misspelt constant in `_draw`, an out-of-range index in
  `draw_player`, and a wave rule that never advances.
- The export plays in headless Chromium on WebGL 2 (SwiftShader): title,
  movement, collecting, pause and GAME OVER with the best score, on its own
  and inside the game page's "Play it here" panel at desktop and phone width.

**Not yet checked:** building `toolchain/Dockerfile.godot` itself (the
download, checksum and unzip steps, and the x86_64 path CI takes). The CI job
`godot` is the first place that runs.
