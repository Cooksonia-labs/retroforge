# Sega Mega Drive templates

The catalog for the `genesis` target. `forge/prepare.js` reads it the same way
it reads `templates/README.md` — `templateRootFor(target)` picks which — and
`forge/catalog.js` finds the table below by its SHAPE: an empty first cell, one
bold template name per column.

**That shape-matching is why this is a separate tree rather than a sixth column
in `templates/README.md`.** A Mega Drive row added to that file would be parsed
into the Wii catalog and offered to a Wii forge, which would copy an SGDK
project into a devkitPPC build. One README per target makes that impossible
rather than merely unlikely.

## How this target differs, before the table

The Wii and the GameCube share a tree because they share everything that
matters: one devkitPPC image, libogc, GRRLIB, the GX core and a `.dol`.

The Mega Drive shares none of it — a Motorola 68000 at 7.6 MHz with **no FPU**
instead of a PowerPC 750, SGDK instead of libogc, and a raw ROM image instead
of an executable container. So it gets its own tree, its own build box
(`toolchain/Dockerfile.genesis`) and its own console layer.

**What it does NOT get its own copy of is the game.** The stage curve, the five
enemy behaviours, the spawn placer, the collision maths and the scoring are
compiled from `templates/top-down/source` — the same files the Wii build uses,
unmodified — against this tree's own `config.h`. See the staging block at the
top of `top-down/Makefile` for how, and why `-I` order alone cannot do it.

Four consequences worth knowing before editing anything here, and the first is
the one that shapes everything else:

- **There is no framebuffer, so scenery is TILES and moving things are
  SPRITES.** Every other port of this template draws pixels into a buffer. The
  VDP composes two tile planes and a sprite list out of 8x8 tiles in 64 KB of
  VRAM, and a vertical blank carries about 7.8 KB to it. SGDK does ship a
  software bitmap engine and its own documentation rules it out for this game:
  256x160, and "approximately 10 frames to blit an entire buffer". A
  full-screen 40x28 tilemap is 2.2 KB instead, because a cell NAMES a tile
  rather than containing one. `top-down/source/gfx.h` has the arithmetic.
- **Every drawn size is a multiple of 8, and that is why the player is 16
  pixels.** A sprite is placed at a pixel and SIZED in tiles, so `config.h`
  scales the Wii's numbers and then rounds the drawn ones up to the grid:
  PLAYER_SIZE from a scaled 12.6 to 16, ENEMY_SIZE from 11.2 to 16. The player
  and the ordinary enemy are the same size here and differ on every other
  console. `top-down/source/config_check.c` static-asserts the alignment,
  because a misaligned rectangle still draws — as hundreds of sprites.
- **A colour not in the table comes out magenta on purpose.** Eighteen colour
  literals do not fit in a bank of sixteen, so `top-down/source/draw.c`
  assigns each a (bank, index) pair across two banks. An unassigned colour is
  loud rather than approximately right — the same choice `templates-gba` makes.
- **The pause veil is a hardware register, and here this console wins.** The
  Wii blends and the GBA stipples; the VDP has a shadow bit that halves the
  brightness of the whole display, and it spares high-priority pixels, so the
  pause text stays bright over a dimmed world at no cost.

## Where this output runs, said plainly

**An emulator, or real hardware with a flashcart.** A Mega Drive cannot be
softmodded: it has no writable storage and no loader of its own, so the
cartridge slot is the only route onto the console. That is a property of the
hardware rather than a limitation here.

**And then it simply runs** — full speed, on the real machine, with nothing
installed and nothing to soft-modify. That is better than a stock PlayStation
or a stock PSP manages, and it is the half of this console's story the other
cartridge target does not get to tell.

`public/install.js` carries the same sentences for the web front end, and the
`README.txt` inside every package repeats them for somebody who has the zip
and no page open.

**The ROM is region-free, and a PAL console still plays it differently.** Every
stage clock and spawn interval is an integer frame count, so a 50 Hz machine
runs the game about a sixth slower. `config.h` is written for NTSC's 59.92 Hz.

**High scores are not saved.** A cartridge can carry battery-backed SRAM and
the header this template generates declares no window for one, because there
is no code here to write it. The game says so on its own title screen rather
than pretending otherwise.

## The one template

| | **top-down** |
|---|---|
| **Working title** | Scrap Runner |
| **Pitch** | Collect scrap in an arena while five kinds of homing enemy close in. |
| **Controls** | **D-pad** moves, **A** starts, **START** pauses, **C** ends a run. No analogue stick — the console has none. |
| **Climax** | A boss every third stage — and the pickup quota *is* its HP. |
| **Run length** | 12 stages, 20m04s of clocks |
| **Reskin: colours & title** | `source/config.h` |
| **Reskin: every pixel** | `source/hud.c` |
| **Reskin: the content** | `../../templates/top-down/source/stages.c` — the stage schedule, shared with the Wii build |
| **Behaviours live in** | `../../templates/top-down/source/enemy.c`, shared with the Wii build |
| **Screen** | 320x224, against the Wii's 640x480 — every distance in `config.h` is scaled by 0.467, then every drawn size is rounded up to the 8-pixel tile grid |
| **Host tests** | `test/top-down/`, compiled a fifth time by the root Makefile's tdgen_ group against this tree's config.h |

Only `top-down` is ported. The other two templates in `templates/` need an
aiming device this console does not have, or have simply not been ported yet.
