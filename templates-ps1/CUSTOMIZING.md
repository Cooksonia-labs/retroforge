# Customising a PlayStation 1 template

The PS1 counterpart of `templates/CUSTOMIZING.md`. `forge/prepare.js` reads
whichever of the two the target selects, so this is what the agent is handed
for a `--target ps1` game.

**It is a separate file rather than a shared one because the Wii version would
be WRONG here in five specific places** — it tells you to reach for
`GRRLIB_Circle`, to read `WPAD_BUTTON_*`, and that `GRRLIB_Render()` is the
frame boundary. None of those exist on this console. A document that is 95%
right is worse than one that is shorter: the 5% is advice somebody will follow.

## What is shared, and therefore where to look

**Most of this game is not in this tree.** The stage curve, the five enemy
behaviours, the spawn placer, the collision maths, the scoring and the state
machine are compiled from `templates/top-down/source` and `templates/common` —
the same files the Wii build uses, unmodified.

So: anything about **how the game behaves** is in the shared tree, and anything
about **how it reaches the screen** is here.

| Where | What lives there |
|---|---|
| `templates-ps1/top-down/source/config.h` | the screen size, and every feel constant measured in pixels from it, re-derived for 320×240 |
| `templates/top-down/source/theme.h` | **shared, and meant to be edited** — the title, the run length, frame counts, ratios, scores and every colour. Staged into this build; `config.h` includes it. Editing it reskins every console the game was forged for, which is the point. |
| `.../source/hud.c` | every pixel drawn |
| `.../source/draw.c` | the five shapes: rect, outline, disc, veil |
| `.../source/text.c` | the 8×8 font, built into VRAM |
| `.../source/gpu.c` | the display, the frame boundary, the display list |
| `.../source/pad.c` | the controller |
| `templates/top-down/source/` | **shared** — stages, enemies, arena, spawn, run, input |
| `templates/common/` | **shared** — collide, sprite, game_state, font8x8, hiscore |

Editing a shared file changes the Wii and GameCube games too. `make test` runs
the whole top-down suite twice — once per console's `config.h` — so a change
that only suits one resolution fails on the other rather than shipping.

## 1. Change the player's shape or colour

| | |
|---|---|
| **Colour** | `templates/top-down/source/theme.h` — `COL_PLAYER`, `COL_PLAYER_HURT`. Shared, so this reskins every console at once |
| **Shape** | `source/hud.c` — `draw_player()` |
| **Caught by** | `test/top-down/test_enemy.c` `test_colours_tell_the_types_apart()` — every colour must be fully opaque and no two may be equal |

Colours are the same `0xRRGGBBAA` literals the Wii build uses, byte for byte,
so the two consoles look like the same game. `draw_player()` is a filled rect
plus an inset rect; the primitives available are the four in `draw.h` —
`draw_rect`, `draw_rect_outline`, `draw_disc`, `draw_veil`.

**There is no line primitive and no texture loader, and that is a floor rather
than an oversight.** The GPU has both; this template links neither the geometry
library that would rotate anything nor any image decoder. If you need a new
shape, build it from rects the way `draw_disc()` does.

**The alpha byte is not an alpha.** This console has no per-pixel alpha — it has
four fixed blend modes and one bit per primitive. `draw_rgb()` drops the byte,
and `draw_veil()` is the only thing that blends at all, at a fixed 50%. An
alpha of anything but `FF` still fails the opacity check, for the same reason
as on the Wii: a player faded into the background cannot be aimed with.

## 2. Rename the game

| | |
|---|---|
| **Title screen** | `templates/top-down/source/theme.h` — `GAME_TITLE`. Shared across consoles |
| **Save name** | same file — `SAVE_NAME`, currently unused (there is no Memory Card code) |
| **The disc's volume label** | `iso.xml` — `volume=` |
| **The booted executable** | `system.cnf`'s `BOOT=` **and** `iso.xml`'s file entry, which must agree |

**`system.cnf` and `iso.xml` naming the same file is load-bearing and nothing
in the build checks it.** A PS1 boots what `SYSTEM.CNF` says and nothing else,
so a `BOOT=` that names a file the disc does not carry is a disc that spins and
stops. `scripts/check-psx.py` is what catches it — it reads `BOOT=` out of the
image and looks the file up in the root directory.

There is no `meta.xml` and no icon: those are the Homebrew Channel's, and this
console has no Homebrew Channel.

**`GAME_TITLE` must fit 13 characters** if it stays at scale 3 on the title
screen. A glyph is 8 pixels and the screen is 320, so scale 3 fits 13, scale 2
fits 20 and scale 1 fits 40. Two of the Wii title screen's lines are 41
characters and had to be split for exactly this reason — see the note above
`hud_draw_title()`.

## 3. Speed it up or slow it down

| | |
|---|---|
| **Player** | `source/config.h` — `RUN_SPEED` (pixels per frame) |
| **Enemies** | same file — `ENEMY_SPEED_BASE`, `ENEMY_SPEED_PER_STAGE` |
| **Caught by** | `test/top-down/test_stages.c:141` — nothing may be faster than the player |

Every speed here is **half** the Wii's, because the screen is half the size in
both axes and a speed is a length. The invariant the tests hold is a comparison
between two speeds, so halving both preserves it — which is why those tests
transfer unchanged.

**If you raise `RUN_SPEED`, raise it in this file only.** The shared tree's
`config.h` is the Wii's and is a different number for a good reason.

## 4. Invert or remap the controls

| | |
|---|---|
| **The mapping** | `source/config.h`'s CONTROLS block — `MOVE_*_BUTTON`, `START_BUTTON`, `PAUSE_BUTTON`, `END_RUN_BUTTON` |
| **The names** | `source/pad.h` — `RF_BTN_*`, `RF_UPRIGHT_*` over the console's own bits |
| **Caught by** | nothing. This is the one change on this console with no test behind it. |

Read `RF_BTN_A`, not `PAD_CROSS` — the same rule the Wii template follows with
`templates/common/controls.h`. The `RF_*` names are what let `main.c` here read
the same way `main.c` there does.

**THE BUTTONS ARE ACTIVE LOW ON THIS CONSOLE AND `pad.c` INVERTS THEM ONCE.** A
PS1 pad reports a *cleared* bit for a pressed button, so raw `btn` reads
`0xFFFF` with nothing held — the opposite of every other target here. The shim
flips it on the way in, so `held & BUTTON` means the same thing everywhere. Do
not undo that: the alternative is every call site on every console needing to
know which polarity it is reading.

**There is no `RF_BTN_HOME` and there is no quit.** A Wii has a system button
and a loader to return to; this console has neither. `QUIT_BUTTON` is defined as
`0` so the config keeps a shape you can compare with the Wii's, and `main.c` has
no quit path at all.

**There is no stick.** `pad.c` reports `stick_present` as false on purpose —
see the long note there. The template keeps its D-pad path live for that case,
which it already did.

## 5. Add a new enemy or movement pattern

This is a **shared** change: `templates/top-down/source/enemy.c` and
`enemy.h`, plus `COL_ENEMY_*` in *both* consoles' `config.h`. It affects the Wii
and GameCube games as well, and `make test` will check your new behaviour at
both resolutions.

Keep it float arithmetic with no `<math.h>`: the shared tree has its own
`sqrtf_approx` and `osc` because neither console links libm. On this one that
matters more than on the Wii — the R3000A has **no FPU at all**, so every float
operation is a libgcc call. A behaviour that evaluates a dozen of them per
enemy per frame is fine; one that evaluates hundreds may not be, and the pause
screen's `FRAMES` readout is the only thing that would tell you.

## 6. Change the difficulty curve, the scoring or a timer

All shared, all in `templates/top-down/source/stages.c` and `run.c`, all
covered by `test/top-down/`. Frame counts are **not** halved on this console —
both run at 60 Hz, so a timer means the same thing on each.

## 7. Change the HUD layout

`source/hud.c`. Every layout constant there is half its Wii counterpart, and
the HUD band is 24 pixels with two rows of text at y 3 and y 13 — which is the
tightest two readable rows fit into it.

`source/config_check.c` static-asserts the arena is 306×202. If you change
`ARENA_MARGIN` or `HUD_HEIGHT`, that assertion fails and you must update it and
re-derive `SPAWN_CLEARANCE`'s viable range — see `templates-ps1/README.md`.

## Before you ship a change

```bash
make test                                        # both consoles' constants
./toolchain/build.sh --target ps1 templates-ps1/top-down
python3 scripts/check-psx.py dist/<name>/ps1/<name>.cue
```

`make test` is the one that catches a geometry change, because the PS1 group
compiles the shared logic against this tree's `config.h`. A build that exits 0
proves only that it compiled: `check-psx.py` is what reads the disc image back
and confirms it is a disc that boots something.

**Neither proves the game RUNS.** That needs an emulator, and the playtest is a
human's.
