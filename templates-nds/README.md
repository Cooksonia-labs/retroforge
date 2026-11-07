# Nintendo DS templates

The catalog for the `nds` target. `forge/prepare.js` reads it the same way it
reads `templates/README.md` — `templateRootFor(target)` picks which — and
`forge/catalog.js` finds the table below by its SHAPE: an empty first cell, one
bold template name per column.

**That shape-matching is why this is a separate tree rather than an eighth
column in `templates/README.md`.** A Nintendo DS row added to that file would
be parsed into the Wii catalog and offered to a Wii forge, which would copy a
libnds project into a devkitPPC build. One README per target makes that
impossible rather than merely unlikely.

## How this target differs, before the table

**This is the first console here that needed no new build box.** Every other
non-devkitPPC target brought its own Dockerfile; the DS did not, because
`toolchain/Dockerfile.ps1`'s rule is one image per TOOLCHAIN however many
consoles that toolchain serves, and **devkitARM serves both the Game Boy
Advance and the Nintendo DS**. `libnds`, `ds_rules`, `ndstool` and calico's
prebuilt ARM7 core are all already inside `retroforge/toolchain-gba` —
measured, not assumed.

One consequence worth knowing before you go looking for a `Dockerfile.nds`:
there isn't one, and **the image's name is now wrong**. It is named for one of
the two consoles it builds, which is the thing that naming rule exists to
prevent. `toolchain/build.sh` says so where it maps both targets onto it.

**What it does NOT get its own copy of is the game.** The stage curve, the five
enemy behaviours, the spawn placer, the collision maths and the scoring are
compiled from `templates/top-down/source` — the same files the Wii build uses,
unmodified — against this tree's own `config.h`. See the staging block at the
top of `top-down/Makefile` for how, and why `-I` order alone cannot do it.

Five consequences worth knowing before editing anything here:

- **TWO SCREENS, AND THE GAME IS ON THE BOTTOM ONE.** `gfx.c` calls
  `lcdMainOnBottom`, which puts the framebuffer on the touch panel. That is
  not cosmetic: it makes the digitiser's coordinates and the arena's
  coordinates the SAME coordinates, so `top-down/source/pad.c` reports a real
  pointer with no mapping and no scaling. **This is the only target besides
  the Wii where `Controls.pointer_valid` is ever true**, exactly as the N64 is
  the only other one that reaches `STICK_DEADZONE`. The top screen gets a
  static text panel on the sub engine.
- **The top-down template deliberately does not USE the pointer.** Dragging a
  stylus is not how an arena game is played, and a touch control fighting the
  D-pad for the same player would be worse than either alone. `main.c`'s
  `read_move` says so, and `controls_init` asks for `RF_NEEDS_BUTTONS` so the
  digitiser is not even read. The plumbing is there for the template that
  wants it.
- **`libnds` defines `SCREEN_WIDTH` and `SCREEN_HEIGHT` itself**, so
  `top-down/source/config.h` has to `#undef` both before defining its own.
  That is this console's version of the Mega Drive's `config.h` collision, and
  `-Werror` turning it into a hard error was the good outcome. `gfx.c`
  static-asserts ours against `LCD_WIDTH` and `LCD_HEIGHT`, which nothing
  redefines — so a name clash became a check that this config matches the
  hardware the SDK describes.
- **`MODE_FB0` compiles, runs and displays nothing.** The LCD-direct
  framebuffer looks like exactly the right mechanism for this game and is a
  dead end; not one of devkitPro's own NDS examples uses it. `gfx.c` uses
  `MODE_5_2D` with a 16-bit bitmap background instead, double-buffered across
  VRAM banks A and B. The full measurement is in that file's comment.
- **The smallest screen of the eight, at 256x192.** Every distance in
  `config.h` is the Wii's x 0.4 exactly. That makes this the tree where a
  careless scale factor runs out of room first, which is why
  `top-down/source/config_check.c` asserts the arena-fits arithmetic rather
  than only the individual constants.

## Where this output runs, said plainly

**An emulator, or real hardware with a flashcard — and the hardware is the
EASY case here, which is true of no other cartridge console on this list.**

A DS flashcard is a DS-shaped cartridge with a microSD slot in it. It costs
less than the console, takes a card most people already own, needs no softmod,
and voids nothing. Copy the `.nds` onto the card and start it from the
flashcard's own menu. There is no equivalent for a Game Boy Advance, a Mega
Drive or a Nintendo 64 — their flashcarts cost many times more.

Nothing is installed on the DS itself. The flashcard is the loader.

**In an emulator, melonDS or DeSmuME both work, and neither needs a file from
a real console.** That is worth stating because the Nintendo 64 is the
opposite: `public/install.js` has to name one specific N64 emulator and warn
against the common one. Here there is no trap.

`public/install.js` carries the same sentences for the web front end, and the
`README.txt` inside every package repeats them for somebody who has the zip
and no page open.

**The gate here RUNS the ROM but cannot see the picture**, and the reason is
the emulator's age rather than anything in the build: Debian ships DeSmuME
0.9.11, from 2015, and current libnds is built on calico — a 2023 rewrite of
its ARM7 and interrupt machinery. `scripts/check-nds-boot.sh` records the
measurement, with **devkitPro's own example as the control**: it comes back
blank in that emulator too.

**High scores are not saved.** A DS writes to the save chip in its own
cartridge, and a flashcard emulates whichever kind its menu was told to — so
the game cannot know what it would be writing to. Guessing wrong writes
nothing and reports success, so the game says scores are not kept rather than
pretending. The shared formatting half is still compiled, so the record format
stays one format across consoles.

## The one template

| | **top-down** |
|---|---|
| **Working title** | Scrap Runner |
| **Pitch** | Collect scrap in an arena while five kinds of homing enemy close in. |
| **Controls** | **D-pad** moves, **A** starts, **START** pauses, **SELECT** ends a run — SELECT and not B, because B sits in the same cluster as A under one thumb and a mispress there would end a run instead of starting one. |
| **Climax** | A boss every third stage — and the pickup quota *is* its HP. |
| **Run length** | 12 stages, 20m04s of clocks |
| **Reskin: colours & title** | `source/config.h` |
| **Reskin: every pixel** | `source/hud.c` |
| **Reskin: the content** | `../../templates/top-down/source/stages.c` — the stage schedule, shared with the Wii build |
| **Behaviours live in** | `../../templates/top-down/source/enemy.c`, shared with the Wii build |
| **Screen** | 256x192 on the touch panel, against the Wii's 640x480 — exactly 0.4 in both axes, and the smallest screen of the eight targets |
| **Host tests** | `test/top-down/`, compiled a seventh time by the root Makefile's tdnds_ group against this tree's config.h |

Only `top-down` is ported. The other two templates in `templates/` have not
been ported yet — and the pointer-shooter is the one this console is best
placed of any to take, because the touch screen is already reported as a
pointer in the game's own coordinates.
