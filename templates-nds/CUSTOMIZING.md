# Customising the Nintendo DS top-down template

Seven sections, in the order you will want them. The same shape as
`templates-gba/CUSTOMIZING.md`, `templates-psp/CUSTOMIZING.md`,
`templates-genesis/CUSTOMIZING.md` and `templates-n64/CUSTOMIZING.md`, because
the questions are the same even where the answers are not.

If you only want to change how the game looks and feels, section 2 and section
3 are the whole story and neither needs you to understand libnds.

## 1. The two halves, and which one you are allowed to edit

A game here is two trees compiled together.

**This tree** — `top-down/source/` — is the console half. It is the only part
that knows the machine exists: `gfx.c` brings up both screens, `draw.c` turns
five drawing primitives into writes to a bitmap background, `text.c` renders
the shared 8x8 font, `pad.c` reads the keypad and the touch screen, `hud.c`
draws the panel, and `main.c` runs the frame loop.

**The shared half** — `../../templates/top-down/source/` plus
`../../templates/common/` — is the game: the stage curve, the five enemy
behaviours, the spawn placer, the collision maths, the scoring and the
high-score formatting. It is console-free C99 and it is compiled, not copied.

**Edit the shared half and you change every console at once.** That is often
what you want — a new enemy behaviour should exist everywhere — but it does
mean a careless edit there is an eight-console edit. The root `Makefile`'s
`tdnds_` group re-runs the whole inherited `test/top-down/` suite against this
tree's `config.h`, so a shared change that breaks this console's numbers fails
on the host with no DS, no flashcard and no emulator.

**THE ONE RULE THAT IS NOT NEGOTIABLE: do not put a `config.h` in
`build/shared/`.** The Makefile copies the shared sources into that directory
precisely because it holds no `config.h`, which is what forces every
`#include "config.h"` in them to resolve through `-Isource` to THIS console's.
A quoted include is resolved against the including file's own directory before
any `-I` is consulted, so a `config.h` sitting beside those copies would win
silently and the game would draw a 640x480 arena on a 256x192 screen with no
warning at all. `source/config_check.c` static-asserts that it did not happen;
the staging step checks for the file and refuses.

## 2. Reskinning without touching code

Everything in this section is in `../../templates/top-down/source/theme.h` --
the shared file holding the constants that do not change when the screen does.
**Not this tree's `config.h`, which is where they used to be.** It is staged
into the build and `source/config.h` includes it, so editing it reskins every
console the game was forged for rather than this one alone. That is the point:
a game is for the consoles its creator picked.

The last item is the exception: it is in `top-down/Makefile`.

- **`GAME_TITLE`** — the title screen, the HUD, and the text panel on the top
  screen.
- **The twelve UI colours and six enemy colours** — plain `0xRRGGBBAA`
  literals. The DS shows 15-bit colour, so `draw.c` drops the low three bits
  of each channel on the way to a pixel. That is a real loss and a harmless
  one here: every colour is a flat UI tone with no gradient to band. A
  photograph would need dithering. There is no palette in this mode, so a
  nineteenth colour would simply work.
- **`COL_VEIL`** — the pause veil, and its alpha byte MEANS something here.
  See section 4.
- **`GAME_TITLE`, `GAME_SUBTITLE1` and `GAME_SUBTITLE2`** in
  `top-down/Makefile` — the three lines of the cartridge BANNER, which is what
  a DS's own menu shows and what a flashcard lists. These are separate strings
  from `config.h`'s `GAME_TITLE` because that one is a title screen in capitals
  and this is a menu entry. **They have to stay above the `include
  $(DEVKITARM)/ds_rules` line**: `ds_rules` fills in devkitPro's own
  advertising for any of them that is unset by the time it is read, and a
  previous version of this file set them lower down and shipped a ROM whose
  banner read "built with devkitARM". `scripts/check-nds.py` reads the banner
  back out of the ROM, so that cannot happen again silently.

## 3. Changing how it plays

Split between the two files, by whether the number is a distance.

`source/config.h` holds the ones measured in pixels -- `RUN_SPEED`,
`ENEMY_SPEED_BASE`, `ENEMY_SPEED_PER_STAGE`, `SPAWN_CLEARANCE`. The shared
`theme.h` holds the ones that are not -- the clocks, the counts, the ratios and
`STICK_DEADZONE`, which is a 0..1 fraction. Change a distance here and only
this console moves; change a clock in `theme.h` and every console does.

- **`RUN_SPEED`** is pixels per frame, so 1.0 is 60 pixels a second.
- **`ENEMY_SPEED_BASE`** and **`ENEMY_SPEED_PER_STAGE`** set the curve. Raise
  the second one much and the late stages become unoutrunnable — and
  `test/top-down/test_stages.c` will say so through the `tdnds_` group rather
  than letting you find out on hardware.
- **`STAGE_SECONDS_BASE`**, **`STAGE_SECONDS_PER_STAGE`** and
  **`BOSS_SECONDS_BONUS`** are the clocks. Twelve stages currently come to
  20m04s.
- **`SPAWN_CLEARANCE`** is the most load-bearing number in the file: how far
  from the player anything new must appear.

**This is the smallest screen of the eight targets, so it is the one where
room runs out first.** `config_check.c` does not only pin the individual
constants — it asserts the arithmetic `arena_make` performs, that the HUD band
plus two margins plus the player fit inside 192 rows, and that
`SPAWN_CLEARANCE` is smaller than the arena. Those are the assertions that
catch a scale factor which is internally consistent and too generous.

**Numbers `config_check.c` pins, and why changing them needs two edits.** The
screen size, the arena margins, the player, enemy and boss sizes, the base
enemy speed, the spawn clearance, the pickup size and the orbiter radius are
all static-asserted against this console's intended value. That guard exists
to catch the staging failure in section 1, not to stop you tuning the game —
so if you genuinely mean to change one, change it in `config.h` and in
`config_check.c` together. The build will tell you, by name, if you forget.

## 4. Drawing

`source/draw.c` is five primitives and nothing else: fill the screen, a filled
box, a box outline, a filled circle, and the translucent veil. Everything the
game draws is one of those.

**They write into a 16-bit bitmap BACKGROUND, not an LCD-direct framebuffer,
and that distinction cost a debugging session.** `MODE_FB0` and `MODE_FB1` look
like exactly what this game wants — VRAM scanned straight out to the panel
with no tilemap in the way — and they compile, run, and display NOTHING.
Captured out of DeSmuME under Xvfb, both panels came back as one flat colour,
against 218 distinct colours for an `xclock` drawn as a control. Not one of
devkitPro's own NDS examples uses `MODE_FB0`. So `gfx.c` uses `MODE_5_2D` with
a bitmap background on layer 3, which is the route every example takes.

Double buffering is **two VRAM banks mapped contiguously** — A at 0x06000000
and B right behind it — and the flip is `bgSetMapBase`, because a bitmap
background's base is counted in 16 KB units and the second buffer is 0x20000
bytes along. Nothing is copied.

Every primitive goes through one clipped `span()` helper. That is not
tidiness: a write past the end of a row lands in the next row or past the bank
entirely, and `text.c` draws glyphs at coordinates `hud.c` computes from a
score's width — a long number at the right-hand edge is exactly the case that
runs off.

**The veil is a real per-pixel blend done in software.** The DS has hardware
blending, and only between background LAYERS — in this mode the panel reads one
bitmap and there is nothing to blend it with. So `draw_veil` reads the
framebuffer back and mixes it, which is affordable because we own the memory
and it only happens on paused frames. `COL_VEIL`'s alpha therefore arrives on
screen exactly as written, which is true on only this console, the N64 and the
Wii.

`draw.c` also carries an integer `isqrt` where `templates-n64/top-down/source/draw.c`
uses `__builtin_sqrtf`. **Do not copy the N64's version back.** An N64 has an
FPU so that builtin is one instruction; an ARM946E-S has none, so it becomes a
soft-float call and would pull libm into a program that needs none.

Text is `source/text.c` over `../../templates/common/font8x8.c` — the same
glyphs as every other console, deliberately, so a game does not change
appearance when it changes target. 32 characters fit across a 256-pixel screen
at 8 pixels a glyph, which is the narrowest column of the eight targets: every
string in `hud.c` is counted against that.

**The top screen is a separate thing entirely.** `gfx.c` sets up a libnds text
console on the sub engine and prints a static panel once. It is not a second
HUD: it is a tile-based text layer, not a framebuffer, so the shared font does
not reach it and `draw.c`'s primitives cannot draw there. A HUD that updated
there would have to be redrawn through `iprintf` every frame for no benefit.

## 5. Input

`source/pad.c` turns the keypad into the shared `RF_BTN_*` bits that
`config.h` maps to actions. The DS pad's bits are written out in `pad.h` and
`pad.c` static-asserts every one of them against libnds's `KEY_*` values, so
`pad.h` needs no SDK header and stays host-safe.

**Those assertions matter more than they look.** calico's keypad bits are the
Game Boy Advance's, inherited through the DS's KEYINPUT register, so `pad.h`'s
values are currently IDENTICAL to the SDK's and the conversion is an identity
map. That makes a mistake invisible by inspection: a wrong number would still
read a button, just the wrong one, and nothing in the build or the host tests
would notice. There is also an assertion that no two of the bits share a
value, which is the error a copy-paste in `pad.h` alone would make.

**THE TOUCH SCREEN IS REPORTED AS A REAL POINTER, in the game's own
coordinates.** `gfx.c` put the framebuffer on the touch panel precisely so
that `touchRead`'s pixels and the arena's pixels are the same numbers. This is
the only target besides the Wii where `Controls.pointer_valid` is ever true.

The top-down template does not read it. `controls_init` asks for
`RF_NEEDS_BUTTONS`, so `pad.c` does not even poll the digitiser, and
`main.c`'s `read_move` explains why: dragging a stylus is not how an arena
game is played. **To write a game that does use it**, change that one argument
to `RF_NEEDS_POINTER` and read `controls()->pointer_x` and `pointer_y`. There
is nothing else to wire.

The default mapping is D-pad to move, **A** to start, **START** to pause and
**SELECT** to end a run. **SELECT and not B**: B sits in the same cluster as A
under one thumb, so a mispress there would end a run instead of starting one.

## 6. What will break the build on purpose

- A `config.h` in `build/shared/` — section 1. The staging step refuses.
- Changing a pinned constant in `config.h` without `config_check.c` — section
  3. A static assertion names the constant and the value it expected.
- A `config.h` whose screen is not 256x192 — `gfx.c` asserts it against
  libnds's own `LCD_WIDTH` and `LCD_HEIGHT`, because `pad.c`'s pointer
  correspondence and `draw.c`'s bitmap stride both depend on it.
- Anything the compiler can see: the template builds with `-Wall -Wextra
  -Werror`, so an unused variable or a narrowing conversion is an error rather
  than a warning.
- Deleting `source/config_check.c` from the build. `main.c` references
  `rf_nds_config_checked`, so the link fails — and `scripts/smoke.sh` greps
  the ELF for that symbol, because compile-time assertions vanish silently
  with the file that holds them.

## 7. Building and checking it

```bash
./toolchain/build.sh --target nds templates-nds/top-down
```

That is the only supported way to build this. It runs the devkitARM box — the
same image the Game Boy Advance uses, because one toolchain serves both
consoles — and writes `dist/top-down/nds/top-down.nds`.

Then the two gates, in order of what they can tell you:

```bash
python3 scripts/check-nds.py dist/top-down/nds/top-down.nds
./scripts/check-nds-boot.sh dist/top-down/nds/top-down.nds
```

The first parses the container and recomputes **three** checksums — the header
CRC, the logo CRC and the banner CRC — which is more than any other target
here has. It also verifies that the ARM9 and ARM7 binaries the header points
at are actually inside the file, which is what a half-finished `ndstool` run
gets wrong.

The second RUNS the ROM, and read its header before trusting it: Debian's
DeSmuME is 0.9.11 and cannot render a modern libnds ROM — devkitPro's own
example comes back blank in it too. What it does prove is that the cartridge
is accepted, that the header it reads is ours, and that ten seconds of
execution produce no fault.

And the host tests, which need no Docker at all:

```bash
make test-c
```

Look for the `[nds]` label — every suite line carries the console it was
compiled for, because one test source is compiled eight times and a failure
has to say whose `config.h` is wrong.

**The real verdict is a human with a flashcard** — and on this console that is
the cheapest ask of any target here, which is why `public/install.js` says so
rather than treating it as a caveat.
