# Customizing a Game Boy Advance template

What to edit, and what not to. This is the GBA's version of
`templates/CUSTOMIZING.md`, written separately rather than copied: the Wii
document recommends GRRLIB calls, `WPAD_BUTTON_*` constants and
`GRRLIB_Render()` as the frame boundary, and **none of those exist on this
console**. A document that is 95% right is worse than a shorter one.

## 1. The two halves, and which one you are allowed to edit

A GBA game here is in two parts.

**The game**, which is shared and must not be edited from this tree:

    ../../templates/top-down/source/{stages,enemy,arena,run,spawn,input}.c
    ../../templates/common/{collide,sprite,game_state,font8x8,hiscore}.c

Those files are compiled into this build by the staging block in
`top-down/Makefile`. They are the same bytes the Wii build compiles. Editing
them changes every console at once, which is sometimes right and is never
right by accident.

**And one shared file you ARE meant to edit**, which is the exception to the
paragraph above:

    ../../templates/top-down/source/theme.h

`theme.h` holds the constants that do not change when the screen does -- the
title, the run length, frame counts, ratios, scores and every colour. It is
staged into this build like the sources above, and editing it changes every
console at once *on purpose*: a game is for the consoles its creator picked,
and a reskin has to reach all of them. `source/config.h` includes it.

**The console**, which is this tree and is yours:

    top-down/source/config.h    the screen size, the distances, the buttons
    top-down/source/main.c      the rules and the frame loop
    top-down/source/hud.c       every pixel drawn
    top-down/source/draw.c      the primitives hud.c draws with
    top-down/source/gfx.c       mode 4, the palette, the page flip
    top-down/source/text.c      the 8x8 font blitter
    top-down/source/pad.c       buttons

## 2. Reskinning without touching code

Colours and the title are all in `../../templates/top-down/source/theme.h`
-- **not** this tree's `config.h`, which is where they used to be. Change
`GAME_TITLE` and the twelve `COL_*` literals there and the game is reskinned on
every console it was forged for, not just this one. `config.h` keeps the 240x160
screen and everything measured in pixels from it.

**A new colour must be added in two places.** `draw.c` holds a palette table
mapping each `COL_*` literal to a mode-4 palette index, and a colour that is
not in it draws as **magenta**. That is deliberate: the alternative was a
nearest-colour search, which would make a forgotten entry look approximately
right instead of obviously wrong.

## 3. Changing how it plays

`config.h` again, and read the note at the top of it first. **Every distance
and every speed in that file is the Wii's value scaled by one third**, because
240x160 is a third of 480 in height. Frame counts, scores, ratios and angles
are *not* scaled — they are not distances.

If you change `PLAYER_SIZE` you must change `RUN_SPEED` with it, and the same
for `ENEMY_SIZE` and `ENEMY_SPEED_BASE`. Scaling a size without its speed is
what makes something unoutrunnable, and `source/config_check.c` will not catch
it — that file checks the numbers are this console's and that the arena fits,
not that the game is still fair.

## 4. Drawing

`hud.c` is the only file that decides what appears. It draws through five
primitives in `draw.h`:

    draw_clear, draw_rect, draw_frame, draw_disc, draw_veil

**Thirty characters a line.** The screen is 240 pixels and a glyph is 8, so a
line holds 30 characters at scale 1 and 15 at scale 2. Every string in `hud.c`
is counted against that. A line that overruns is not clipped into neatness —
it collides with the column beside it.

**`text_draw`'s scale is an int**, not a float like the Wii's. A glyph pixel
becomes an N-by-N block and a fractional N cannot be drawn.

## 5. Input

`pad.h` exposes `RF_BTN_*` and `RF_UPRIGHT_*`, and `config.h` names them:
`START_BUTTON`, `PAUSE_BUTTON`, `END_RUN_BUTTON`, `MOVE_*_BUTTON`. Change the
mapping there, not in `main.c`.

**There is no `RF_BTN_HOME`.** The Wii has a system button and the GameCube
borrows Z for one; a GBA has neither. There is also no quit path at all — a
cartridge has nowhere to return to.

`pad.h` writes the hardware bits out by hand so it needs no SDK header, and
`pad.c` static-asserts every one against libtonc's `KEY_*`. If you add a
button, add its assertion.

## 6. What will break the build on purpose

- Editing `../../templates/common/game_state.h` or
  `../../templates/common/game_state.c` to need a console header.
  The root `Makefile` compiles it on the host, so it fails on a laptop.
- Putting `templates/top-down/source` on this template's include path. The
  staging block exists to keep it off; `source/config_check.c` fails loudly if
  it ever gets back on.
- A `#define` in `config.h` that nothing references.
  `scripts/check-config-constants.sh` treats a dead constant as a failure.

## 7. Building and checking it

    ./toolchain/build.sh --target gba templates-gba/top-down
    python3 scripts/check-gba.py dist/top-down/gba/top-down.gba
    ./scripts/check-gba-boot.sh dist/top-down/gba/top-down.gba

The first produces the ROM, the second parses its cartridge header — including
recomputing the complement check, which is the one part of the header `gbafix`
contributes — and the third boots it in headless mGBA for 600 frames.

How the game *feels* is not something any of those can tell you.
