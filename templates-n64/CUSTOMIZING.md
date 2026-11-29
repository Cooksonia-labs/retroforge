# Customising the Nintendo 64 top-down template

Seven sections, in the order you will want them. The same shape as
`templates-gba/CUSTOMIZING.md`, `templates-psp/CUSTOMIZING.md` and
`templates-genesis/CUSTOMIZING.md`, because the questions are the same even
where the answers are not.

If you only want to change how the game looks and feels, section 2 and section
3 are the whole story and neither needs you to understand libdragon.

## 1. The two halves, and which one you are allowed to edit

A game here is two trees compiled together.

**This tree** — `top-down/source/` — is the console half. It is the only part
that knows the machine exists: `gfx.c` brings up the display, `draw.c` turns
five drawing primitives into libdragon calls, `text.c` renders the shared
8x8 font, `pad.c` reads the controller, `hud.c` draws the panel, and `main.c`
runs the frame loop.

**The shared half** — `../../templates/top-down/source/` plus
`../../templates/common/` — is the game: the stage curve, the five enemy
behaviours, the spawn placer, the collision maths, the scoring and the
high-score formatting. It is console-free C99 and it is compiled, not copied.

**Edit the shared half and you change every console at once.** That is often
what you want — a new enemy behaviour should exist everywhere — but it does
mean a careless edit there is a seven-console edit. The root `Makefile`'s
`tdn64_` group re-runs the whole inherited `test/top-down/` suite against this
tree's `config.h`, so a shared change that breaks this console's numbers fails
on the host without a cartridge, an emulator or a flashcart.

**THE ONE RULE THAT IS NOT NEGOTIABLE: do not put a `config.h` in
`build/shared/`.** The Makefile copies the shared sources into that directory
precisely because it holds no `config.h`, which is what forces every
`#include "config.h"` in them to resolve through `-Isource` to THIS console's.
A quoted include is resolved against the including file's own directory before
any `-I` is consulted, so a `config.h` sitting beside those copies would win
silently and the game would draw a 640x480 arena on a 320x240 screen with no
warning at all. `source/config_check.c` static-asserts that it did not happen;
the staging recipe checks for the file and refuses.

## 2. Reskinning without touching code

Everything in this section is in `../../templates/top-down/source/theme.h` --
the shared file holding the constants that do not change when the screen does.
**Not this tree's `config.h`, which is where they used to be.** It is staged
into the build and `source/config.h` includes it, so editing it reskins every
console the game was forged for rather than this one alone. That is the point:
a game is for the consoles its creator picked.

- **`GAME_TITLE`** — the title screen, and the name on the HUD.
- **The twelve UI colours and six enemy colours** — plain `0xRRGGBBAA`
  literals. This console reads them most directly of any target: `draw.c`
  hands the three high bytes to `graphics_make_color` and gets a 16-bit pixel
  back. There is no palette and no index table, so a nineteenth colour would
  simply work.
- **`COL_VEIL`** — the pause veil, and its alpha byte MEANS something here.
  `graphics_draw_box_trans` is a real per-pixel blend, so this is the first
  target since the Wii to honour the value exactly rather than approximate it.
  Raise the alpha for a darker pause.
- **`N64_ROM_TITLE`** in `top-down/Makefile` — the 20 bytes at offset 0x20 of
  the cartridge, which is the name a flashcart menu lists. It is a separate
  string from `GAME_TITLE` because the header field is 20 bytes and a title
  screen is not. `scripts/check-n64.py` requires it to be non-empty and
  printable.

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
  `test/top-down/test_stages.c` will say so through the `tdn64_` group rather
  than letting you find out on hardware.
- **`STAGE_SECONDS_BASE`**, **`STAGE_SECONDS_PER_STAGE`** and
  **`BOSS_SECONDS_BONUS`** are the clocks. Twelve stages currently come to
  20m04s.
- **`SPAWN_CLEARANCE`** is the most load-bearing number in the file: how far
  from the player anything new must appear. `config_check.c` pins it, because
  a clearance scaled for the wrong screen is an enemy materialising on top of
  you.
- **`STICK_DEADZONE`** is reached on this console — one of only three, with
  the Wii's nunchuk and the Dreamcast. See section 5.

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

They are **CPU loops into a 16-bit framebuffer**, not RDP commands. That is
the reason `config.h` asks for 320x240 rather than the 640x480 this console can
also produce: the higher mode is a 600 KB buffer pair out of 4 MB of RDRAM and
every shape costs four times the pixels. If you want 640x480 or hardware
rasterising, that is a bigger change than this file — it means `rdpq` and a
display list, and the five primitives above are the right place to start
replacing.

`display_get` BLOCKS until a buffer is free, which is what paces the frame
loop; `draw.c`'s comment at the top of `target()` explains why the frame is
acquired lazily rather than at the top of every frame.

Text is `source/text.c` over `../../templates/common/font8x8.c` — the same
glyphs as every other console, deliberately, so a game does not change
appearance when it changes target. 40 characters fit across a 320-pixel screen
at 8 pixels a glyph.

## 5. Input

`source/pad.c` turns the controller into the shared `RF_BTN_*` bits that
`config.h` maps to actions. The N64 pad's own bits are written out in `pad.h`
and `pad.c` asserts every one of them against libdragon's `joypad_buttons_t`,
so `pad.h` needs no SDK header and stays host-safe.

**This is the first analogue stick since the Wii, and the only target where
`STICK_DEADZONE` is actually reached.** The PS1, GBA, PSP and Mega Drive all
report `stick_present = false` and leave the shared `input_from_stick`
compiled and dead. Here `pad.c` reports it and `main.c` prefers it when
deflected, falling back to the D-pad otherwise.

**If you touch the stick conversion, read the comment above the `atan2f` call
first.** `atan2f`'s zero is east and grows anticlockwise; the shared
convention's zero is NORTH and grows clockwise. Passing the arguments in the
order `atan2f(x, y)` is what converts between them, and it looks like a typo
until you know that.

The default mapping is stick-or-D-pad to move, **A** to start, **START** to
pause and **Z** to end a run. **Z and not B**: B sits beside A under the same
thumb, so a mispress there would end a run instead of starting one.

## 6. What will break the build on purpose

- A `config.h` in `build/shared/` — section 1. The staging recipe refuses.
- Changing a pinned constant in `config.h` without `config_check.c` — section
  3. A static assertion names the constant and the value it expected.
- Anything the compiler can see: the template builds with `-Wall -Wextra
  -Werror`, so an unused variable or a narrowing conversion is an error rather
  than a warning. That is stricter than libdragon's own flags, and
  deliberately: this is code compiled for a new architecture, and a sloppy
  conversion that `powerpc-eabi` tolerated is exactly what would surface here.
- Deleting `source/config_check.c` from the build. `main.c` references
  `rf_n64_config_checked`, so the link fails — and `scripts/smoke.sh` greps
  the ELF for that symbol, because compile-time assertions vanish silently
  with the file that holds them.

## 7. Building and checking it

```bash
./toolchain/build.sh --target n64 templates-n64/top-down
```

That is the only supported way to build this. It runs the libdragon box, so
the result is the same on a laptop and in CI, and it writes
`dist/top-down/n64/top-down.z64`.

Then the two gates, in order of what they can tell you:

```bash
python3 scripts/check-n64.py dist/top-down/n64/top-down.z64
./scripts/check-n64-boot.sh dist/top-down/n64/top-down.z64
```

The first parses the cartridge. Its load-bearing check is not a checksum —
there isn't one to recompute, because libdragon's open-source boot code does
not verify CRC1/CRC2 and `n64tool` leaves both words zero — but the agreement
between the boot address in the header and the entrypoint of the ELF embedded
in the ROM, which are written by two different tools and would disagree if the
payload were stale or missing.

The second is a **load** gate and says so in its own output. Read its header
before trusting or distrusting it: no headless N64 emulator available here can
run a libdragon ROM to completion. What it does prove is that the emulator
ingested the exact bytes on disk, parsed our header, and started the CPU on
them — every assertion derived from the file rather than from a constant.

And the host tests, which need no Docker at all:

```bash
make test-c
```

Look for the `[n64]` label — every suite line carries the console it was
compiled for, because one test source is compiled seven times and a failure
has to say whose `config.h` is wrong.

**The real verdict is a human with a flashcart.** There is no Nintendo 64 and
no EverDrive on the machine this was written on, so "it runs on hardware"
rests on the header oracle and on libdragon doing its job. That is exactly why
`public/install.js` names the flashcart as a requirement rather than promising
anything.
