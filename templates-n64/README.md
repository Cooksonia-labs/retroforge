# Nintendo 64 templates

The catalog for the `n64` target. `forge/prepare.js` reads it the same way it
reads `templates/README.md` — `templateRootFor(target)` picks which — and
`forge/catalog.js` finds the table below by its SHAPE: an empty first cell, one
bold template name per column.

**That shape-matching is why this is a separate tree rather than a seventh
column in `templates/README.md`.** A Nintendo 64 row added to that file would
be parsed into the Wii catalog and offered to a Wii forge, which would copy a
libdragon project into a devkitPPC build. One README per target makes that
impossible rather than merely unlikely.

## How this target differs, before the table

The Wii and the GameCube share a tree because they share everything that
matters: one devkitPPC image, libogc, GRRLIB, the GX core and a `.dol`.

The Nintendo 64 shares none of it — a 64-bit MIPS R4300i at 93.75 MHz instead
of a PowerPC 750, libdragon instead of libogc, and a raw cartridge image
instead of an executable container. So it gets its own tree, its own build box
(`toolchain/Dockerfile.n64`) and its own console layer.

**What it does NOT get its own copy of is the game.** The stage curve, the five
enemy behaviours, the spawn placer, the collision maths and the scoring are
compiled from `templates/top-down/source` — the same files the Wii build uses,
unmodified — against this tree's own `config.h`. See the staging block at the
top of `top-down/Makefile` for how, and why `-I` order alone cannot do it.

Four consequences worth knowing before editing anything here:

- **The geometry is the PlayStation's to the decimal, and that is deliberate.**
  320x240 is exactly half of 640x480 in both axes, so every distance in
  `top-down/source/config.h` is the Wii's halved — which is precisely what
  `templates-ps1/top-down/source/config.h` says, for the same reason. Two
  consoles that share a resolution should not disagree about how big the player
  is. If the two files ever differ, one of them is wrong, and the root
  Makefile's `tdn64_` group is what says so.
- **This is the first analogue stick since the Wii, and the first target where
  `STICK_DEADZONE` is actually reached.** The PS1, GBA, PSP and Mega Drive all
  report `stick_present = false` and leave the shared `input_from_stick`
  compiled and dead. `top-down/source/pad.c` reports it and `main.c` prefers it
  when deflected, so that function finally has a caller on a console other than
  the one it was written for. Converting a stick to the shared polar form needs
  the arguments to `atan2f` swapped — its zero is east and grows anticlockwise,
  the shared convention's is north and grows clockwise — and the note in
  `pad.c` above that line is the whole explanation.
- **Drawing is a CPU loop into a framebuffer, not an RDP display list.** The
  five primitives in `top-down/source/draw.c` map onto libdragon's
  `graphics_fill_screen`, `graphics_draw_box` and `graphics_draw_pixel`, which
  write 16-bit pixels directly. That is why `config.h` asks for 320x240 rather
  than the 640x480 this console can also do: at 16 bits a pixel the higher mode
  is a 600 KB buffer pair out of 4 MB of RDRAM, and every shape would cost four
  times the pixels. Using the RDP would be the faster answer and a much larger
  template.
- **The pause veil is a real per-pixel blend, and here this console wins.** The
  Wii blends, the GBA stipples because it cannot, the Mega Drive uses a
  hardware shadow bit. libdragon has `graphics_draw_box_trans`, so this is the
  first target since the Wii to honour `COL_VEIL`'s alpha byte exactly rather
  than approximate it. There is also no palette to run out of — unlike the Mega
  Drive there is no bank assignment and unlike the GBA no index table, so a
  nineteenth colour would simply work.

## Where this output runs, said plainly

**An emulator, or real hardware with a flashcart.** A Nintendo 64 cannot be
softmodded: it has no writable storage and no loader of its own, so the
cartridge slot is the only route onto the console. That is a property of the
hardware rather than a limitation here.

**And then it simply runs** — full speed, on the real machine, with nothing
installed and nothing to soft-modify, exactly as the Mega Drive does.

**THE EMULATOR IS A REAL CHOICE ON THIS CONSOLE, WHICH IS TRUE OF NO OTHER
TARGET HERE.** Use **ares**. `scripts/check-n64-boot.sh` records, with
citations into both source trees, that mupen64plus — the most widely packaged
N64 emulator there is — cannot run a ROM built here at all: it decides when
RDRAM holds garbage by recognising Nintendo's boot code, libdragon's
open-source replacement writes the same hardware registers in a different
order, and the emulator then corrupts memory for the whole run and shows
nothing. The ROM is fine; that emulator is not, for this ROM.

That is also why this target's gate is a **load** check rather than a boot
check, and why it is the only console here whose `public/install.js` note names
an emulator as a requirement instead of an example.

`public/install.js` carries the same sentences for the web front end, and the
`README.txt` inside every package repeats them for somebody who has the zip
and no page open.

**The ROM is region-free**, because libdragon's `n64.mk` sets
`N64_ROM_REGIONFREE` and `ed64romconfig` leaves the region field unset — which
is why `scripts/check-n64.py` deliberately does not assert one.

**High scores are not saved.** This template ships no Controller Pak code, so
the game says so on its own title screen rather than pretending otherwise. The
shared formatting half is still compiled, so the record format stays one format
across consoles.

## The one template

| | **top-down** |
|---|---|
| **Working title** | Scrap Runner |
| **Pitch** | Collect scrap in an arena while five kinds of homing enemy close in. |
| **Controls** | **Stick or D-pad** moves and the stick wins when deflected, **A** starts, **START** pauses, **Z** ends a run — Z and not B, because B sits under the same thumb as A and a mispress there would end a run instead of starting one. |
| **Climax** | A boss every third stage — and the pickup quota *is* its HP. |
| **Run length** | 12 stages, 20m04s of clocks |
| **Reskin: colours & title** | `source/config.h` |
| **Reskin: every pixel** | `source/hud.c` |
| **Reskin: the content** | `../../templates/top-down/source/stages.c` — the stage schedule, shared with the Wii build |
| **Behaviours live in** | `../../templates/top-down/source/enemy.c`, shared with the Wii build |
| **Screen** | 320x240, against the Wii's 640x480 — exactly half in both axes, so every distance in `config.h` is the Wii's halved and matches the PS1's figure for figure |
| **Host tests** | `test/top-down/`, compiled a sixth time by the root Makefile's tdn64_ group against this tree's config.h |

Only `top-down` is ported. The other two templates in `templates/` need an
aiming device this console does not have, or have simply not been ported yet.
