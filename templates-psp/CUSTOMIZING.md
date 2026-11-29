# Customizing a PSP template

What to edit, and what not to. This is the PSP's version of
`templates/CUSTOMIZING.md`, written separately rather than copied: the Wii
document recommends GRRLIB calls, `WPAD_BUTTON_*` constants and
`GRRLIB_Render()` as the frame boundary, and **none of those exist on this
console**. A document that is 95% right is worse than a shorter one.

## 1. The two halves, and which one you are allowed to edit

A PSP game here is in two parts.

**The game**, which is shared and must not be edited from this tree:

    ../../templates/top-down/source/{stages,enemy,arena,run,spawn,input}.c
    ../../templates/common/{collide,sprite,game_state,font8x8,hiscore}.c

Those files are compiled into this build by the staging block in
`top-down/Makefile`. They are the same bytes the Wii build compiles. Editing
them changes every console at once, which is sometimes right and is never right
by accident.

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
    top-down/source/main.c      the rules, the frame loop, the exit callback
    top-down/source/hud.c       every pixel drawn
    top-down/source/draw.c      the primitives hud.c draws with
    top-down/source/gfx.c       the GU, the buffers, the frame boundary
    top-down/source/text.c      the 8x8 font blitter
    top-down/source/pad.c       buttons

## 2. Reskinning without touching code

Colours and the title are all in `../../templates/top-down/source/theme.h`
-- **not** this tree's `config.h`, which is where they used to be. Change
`GAME_TITLE` and the twelve `COL_*` literals there and the game is reskinned on
every console it was forged for, not just this one. `config.h` keeps the 480x272
screen and everything measured in pixels from it.

Unlike the GBA there is no palette to keep in step: the framebuffer is 32-bit,
so `draw.c` byte-swaps a colour into the GU's ABGR order and nothing is lost.
Any `0xRRGGBBAA` literal works, including the alpha — `COL_VEIL` is honoured
exactly, which is true on no other console here.

**`PSP_EBOOT_TITLE` in `top-down/Makefile` is a different string** from
`GAME_TITLE`. That one is what `mksfoex` writes into `PARAM.SFO`, which is the
name the PSP's own menu shows under the icon. Changing one does not change the
other.

## 3. Changing how it plays

`config.h` again, and read the note at the top of it first. **Every distance
and every speed in that file is the Wii's value scaled by 0.567**, because
272 is 0.567 of 480. Frame counts, scores, ratios and angles are *not* scaled
— they are not distances.

If you change `PLAYER_SIZE` you must change `RUN_SPEED` with it, and the same
for `ENEMY_SIZE` and `ENEMY_SPEED_BASE`. Scaling a size without its speed is
what makes something unoutrunnable, and `source/config_check.c` will not catch
it — that file checks the numbers are this console's and that the arena fits,
not that the game is still fair.

## 4. Drawing

`hud.c` is the only file that decides what appears. It draws through five
primitives in `draw.h`, plus a batching call `text.c` uses:

    draw_clear, draw_rect, draw_frame, draw_disc, draw_veil, draw_spans

Everything is a `GU_SPRITES` quad underneath — there is no texture in this
template and no font atlas. Text is drawn as merged horizontal runs of lit
pixels, which are sprites too, so the whole game is one primitive type.

**Sixty characters a line.** The screen is 480 pixels and a glyph is 8, so a
line holds 60 at scale 1 and 30 at scale 2. That is twice the GBA's budget,
which is why this HUD keeps all four of the Wii's columns.

**You do not need to clip.** `gfx_init()` sets a hardware scissor, so a
primitive that extends past the edge is clipped per pixel by the GU. The GBA
port has to do that by hand.

## 5. Input

`pad.h` exposes `RF_BTN_*` and `RF_UPRIGHT_*`, and `config.h` names them:
`START_BUTTON`, `PAUSE_BUTTON`, `END_RUN_BUTTON`, `MOVE_*_BUTTON`. Change the
mapping there, not in `main.c`.

**There is no `RF_BTN_HOME`,** even though the console has a HOME button:
that button belongs to the firmware. What makes it work is the exit callback
in `main.c`, and it is a request from the system rather than an input a game
polls. This is the only one of the five consoles with a quit path at all.

`pad.h` writes the hardware bits out by hand so it needs no SDK header, and
`pad.c` static-asserts every one against `<pspctrl.h>`'s `PSP_CTRL_*`. If you
add a button, add its assertion.

**The analogue nub is deliberately unused.** `SceCtrlData` carries it, and
`pad.h` explains why `stick_present` is false anyway. If you wire it up, note
that PPSSPP's headless build takes `--press` — so unlike every other console
here, a stick port on the PSP can actually be verified.

## 6. What will break the build on purpose

- Editing `../../templates/common/game_state.h` or
  `../../templates/common/game_state.c` to need a console header.
  The root `Makefile` compiles it on the host, so it fails on a laptop.
- Putting `templates/top-down/source` on this template's include path. The
  staging block exists to keep it off; `source/config_check.c` fails loudly if
  it ever gets back on.
- Dropping `source/config_check.o` from `OBJS`. `main.c` references its
  anchor symbol, so the link fails rather than silently losing every
  assertion in it.
- Removing `EXTRA_TARGETS = EBOOT.PBP` from the Makefile. `build.mak` would
  then build a plain ELF and exit 0, and `toolchain/build.sh` would fail
  looking for an EBOOT that was never requested.

## 7. Building and checking it

    ./toolchain/build.sh --target psp templates-psp/top-down
    python3 scripts/check-pbp.py dist/top-down/psp/EBOOT.PBP
    ./scripts/check-psp-boot.sh dist/top-down/psp/EBOOT.PBP

The first produces the EBOOT, the second parses the PBP container — including
that `PARAM.SFO` and the executable section are both really there — and the
third boots it in headless PPSSPP under a timeout.

That last one proves the game starts and keeps running -- not that anything
appeared on screen. The pinned PPSSPP release has no way to save a frame; see
the note at the top of `scripts/check-psp-boot.sh`. How the game *looks* and
*feels* is still a person's job.
