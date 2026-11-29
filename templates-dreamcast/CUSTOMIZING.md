# Customising the Sega Dreamcast top-down template

Seven sections, in the order you will want them. The same shape as the other
ported trees' `CUSTOMIZING.md` files, because the questions are the same even
where the answers are not.

If you only want to change how the game looks and feels, section 2 and section
3 are the whole story and neither needs you to understand KallistiOS.

## 1. The two halves, and which one you are allowed to edit

A game here is two trees compiled together.

**This tree** — `top-down/source/` — is the console half. It is the only part
that knows the machine exists: `gfx.c` brings up the display, `draw.c` turns
five drawing primitives into writes to video memory, `text.c` renders the
shared 8x8 font, `pad.c` reads the controller off the maple bus, `hud.c` draws
the panel, and `main.c` runs the frame loop.

**The shared half** — `../../templates/top-down/source/` plus
`../../templates/common/` — is the game: the stage curve, the five enemy
behaviours, the spawn placer, the collision maths, the scoring and the
high-score formatting. It is console-free C99 and it is compiled, not copied.

**Edit the shared half and you change every console at once.** That is often
what you want — a new enemy behaviour should exist everywhere — but it does
mean a careless edit there is a nine-console edit. The root `Makefile`'s
`tddc_` group re-runs the whole inherited `test/top-down/` suite against this
tree's `config.h`, so a shared change that breaks this console's numbers fails
on the host with no Dreamcast, no disc and no emulator.

**THE ONE RULE THAT IS NOT NEGOTIABLE: do not put a `config.h` in
`build/shared/`.** The Makefile copies the shared sources into that directory
precisely because it holds no `config.h`, which is what forces every
`#include "config.h"` in them to resolve through `-Isource` to THIS console's.

**AND ON THIS CONSOLE THE PROOF THAT IT WORKED IS DIFFERENT FROM EVERY OTHER
TREE'S.** Read this before editing `config.h` or `config_check.c`:

A Dreamcast screen is 640x480. So is a Wii's. Every number in this tree's
`config.h` is the shared config's unchanged, which means an assertion like
`SCREEN_WIDTH == 640` — the mechanism every other tree uses to detect a broken
staging — would pass whichever `config.h` the shared logic picked up. The
guard does not get weaker here; it stops existing, while still reporting
success.

So `config.h` defines `RF_CONFIG_IS_DREAMCAST`, which no other config.h
defines, and `config_check.c` `#error`s without it. **Do not delete that
macro and do not "tidy" it into a comment.** It is the only thing standing
between a regressed staging block and a build that succeeds silently.

## 2. Reskinning without touching code

Everything in this section is in `../../templates/top-down/source/theme.h` --
the shared file holding the constants that do not change when the screen does.
**Not this tree's `config.h`, which is where they used to be.** It is staged
into the build and `source/config.h` includes it, so editing it reskins every
console the game was forged for rather than this one alone. That is the point:
a game is for the consoles its creator picked.

- **`GAME_TITLE`** — the title screen, and the name on the HUD.
- **The twelve UI colours and six enemy colours** — plain `0xRRGGBBAA`
  literals. `draw.c` packs them into RGB565, keeping five bits of red, **six
  of green** and five of blue. That extra green bit is this console's alone
  among the 16-bit targets, and it is in the right channel: green is the one
  the eye resolves best. There is no palette, so a nineteenth colour would
  simply work.
- **`COL_VEIL`** — the pause veil, and its alpha byte MEANS something here.
  See section 4.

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
  `test/top-down/test_stages.c` will say so through the `tddc_` group rather
  than letting you find out on a burned disc.
- **`STAGE_SECONDS_BASE`**, **`STAGE_SECONDS_PER_STAGE`** and
  **`BOSS_SECONDS_BONUS`** are the clocks. Twelve stages currently come to
  20m04s.
- **`SPAWN_CLEARANCE`** is the most load-bearing number in the file: how far
  from the player anything new must appear.
- **`STICK_DEADZONE`** is read on this console — see section 5.

**Every one of those numbers is the Wii's, deliberately.** If you change one,
you are diverging two consoles that currently play identically, which is a
reasonable thing to want and worth knowing you are doing.
`config_check.c`'s value assertions exist to make that deliberate: they pin
the screen, the arena margins, the player, enemy and boss sizes, the base
enemy speed, the spawn clearance, the pickup size and the orbiter radius, so
changing one needs an edit in both files. Those assertions are **not** the
staging proof here — section 1 — they are exactly this: a brake on an
accidental retune.

## 4. Drawing

`source/draw.c` is five primitives and nothing else: fill the screen, a filled
box, a box outline, a filled circle, and the translucent veil. Everything the
game draws is one of those.

They write **straight into video memory** through KallistiOS's `vram_s`, which
is a `uint16_t*` the SDK repoints on each `vid_flip`. So unlike the DS's port,
this file holds no buffer pointers of its own and reads `vram_s` fresh on every
call — a cached copy would be correct until the first flip and silently wrong
afterwards.

Every primitive goes through one clipped `span()` helper, and **this tree does
its own clipping where `templates-n64` does not**: libdragon's primitives clip
to the surface, so that port can write a rectangle running off the arena edge
and let the SDK sort it out. KallistiOS hands you a pointer and nothing else.

`draw_flush()` waits for the vertical blank and THEN flips, which is the
opposite order from the DS's — and both are right. On the DS the flip is a
register the hardware latches at the next blank. Here `vid_flip` takes effect
immediately, so flipping before the blank would change the buffer the beam is
part way through reading, and tear.

**The veil is a real per-pixel blend done in software.** RGB565 has no alpha
bit, and the PowerVR could blend — which would mean building a display list
for a game that otherwise never touches the 3D hardware. So `draw_veil` reads
the framebuffer back and mixes it, which is affordable because this template
owns the memory and it only happens on paused frames. `COL_VEIL`'s alpha
therefore arrives on screen exactly as written.

`draw_disc` uses `__builtin_sqrtf`, which is correct **here** and wrong on the
DS: an SH-4 has an FPU so that is an instruction, while an ARM946E-S has none
and it becomes a soft-float call. `templates-nds` carries an integer `isqrt`
for that reason. Do not copy either version to the other console.

Text is `source/text.c` over `../../templates/common/font8x8.c` — the same
glyphs as every other console, deliberately, so a game does not change
appearance when it changes target. 80 characters fit across a 640-pixel screen
at scale 1 and 40 at scale 2, which is the joint-largest text budget of the
nine targets and the same as the Wii's.

## 5. Input

`source/pad.c` turns the controller into the shared `RF_BTN_*` bits that
`config.h` maps to actions. The pad's bits are written out in `pad.h` and
`pad.c` static-asserts every one of them against KallistiOS's `CONT_*`
values, so `pad.h` needs no SDK header and stays host-safe.

**Those assertions matter more here than on most consoles.** KallistiOS
numbers the face buttons C, B, A, START from bit 0 — so A is bit 2, which is
nothing like the GBA's or the N64's layout and looks like a mistake until you
read `dc/maple/controller.h`. Copying another tree's `pad.h` here would
compile cleanly and silently remap every button in the game. There is also an
assertion that no two bits share a value, which is the error a copy-paste in
`pad.h` alone would make.

**An analogue stick as standard, which this console is the third of nine to
have** — after the Wii's nunchuk and the Nintendo 64. `main.c` prefers it when
deflected past `STICK_DEADZONE` and keeps the D-pad live underneath, because a
worn or released stick reads as untouched and a game with no other input would
be a game that had stopped responding.

Two conversions in `pad.c` look wrong and are not:

- **`joyy` is negated.** KallistiOS reports it as a screen axis, positive
  downward; the shared convention's zero is north.
- **`atan2f(x, y)`, with the arguments the other way round from usual.**
  `atan2f`'s zero is east and grows anticlockwise; the shared convention's is
  north and grows clockwise, and passing them in that order is exactly the
  conversion between the two.

`pad.c` also looks the controller up **every frame** rather than caching it.
The maple bus is hot-pluggable and the VMU shares the port, so a pad plugged
in after the game started has to start working and one pulled out has to stop
the player rather than leave the last frame's buttons held forever.

The default mapping is stick-or-D-pad to move, **A** to start, **START** to
pause and **Y** to end a run. **Y and not B**: B sits beside A under the same
thumb, so a mispress there would end a run instead of starting one.

## 6. What will break the build on purpose

- A `config.h` in `build/shared/` — section 1. The staging step refuses.
- Deleting `RF_CONFIG_IS_DREAMCAST` from `config.h` — `config_check.c`
  `#error`s with a message naming the file. On this console that macro IS the
  staging proof.
- Changing a pinned constant in `config.h` without `config_check.c` — section
  3. A static assertion names the constant and the value it expected.
- Anything the compiler can see: the template builds with `-Wall -Wextra
  -Werror`, which is stricter than KallistiOS's own flags and deliberately so.
- Deleting `source/config_check.c` from the build. `main.c` references
  `rf_dreamcast_config_checked`, so the link fails — and `scripts/smoke.sh`
  greps the ELF for that symbol, which on this console is the only thing that
  notices the whole guard going missing.

## 7. Building and checking it

```bash
./toolchain/build.sh --target dreamcast templates-dreamcast/top-down
```

That is the only supported way to build this, and here it is not merely a
convention: KallistiOS's `kos-cc` wrapper only reaches PATH through
`environ.sh`, which `build.sh` sources before running make. A bare `make` in
this directory fails with `kos-cc: not found`.

It writes two files into `dist/top-down/dreamcast/` — the `.elf` an emulator
loads and the `1ST_READ.BIN` a console executes — and both are the
deliverable.

Then the byte oracle, which is the strongest one in this repository:

```bash
python3 scripts/check-dreamcast.py \
    dist/top-down/dreamcast/top-down.elf \
    dist/top-down/dreamcast/1ST_READ.BIN
```

It **descrambles the binary in Python** — the algorithm transcribed from
KallistiOS's own `scramble.c` — and compares the result to the ELF's loadable
image. That is the only check that can tell apart the three ways this build
fails silently: `scramble` skipped, `objcopy` skipped, or a stale binary
sitting beside a rebuilt ELF. None of the three is visible by looking at
either file alone.

**There is no boot check.** No headless Dreamcast emulator is wired up:
Flycast is a large SDL/OpenGL build, and lxdream — which does have `-H` for
headless and `-t` for a run time — was last released in 2011. Neither has been
attempted, so nothing is claimed about either.

And the host tests, which need no Docker at all:

```bash
make test-c
```

Look for the `[dreamcast]` label — every suite line carries the console it was
compiled for, because one test source is compiled nine times and a failure has
to say whose `config.h` is wrong.

**The real verdict is a human with a CD-R** — and this is the one console in
the repository where that costs nothing but a blank disc.
