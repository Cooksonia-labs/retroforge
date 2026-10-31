# Game Boy Advance templates

The catalog for the `gba` target. `forge/prepare.js` reads it the same way it
reads `templates/README.md` — `templateRootFor(target)` picks which — and
`forge/catalog.js` finds the table below by its SHAPE: an empty first cell, one
bold template name per column.

**That shape-matching is why this is a separate tree rather than a fourth
column in `templates/README.md`.** A GBA row added to that file would be parsed
into the Wii catalog and offered to a Wii forge, which would copy a devkitARM
project into a devkitPPC build. One README per target makes that impossible
rather than merely unlikely.

## How this target differs, before the table

The Wii and the GameCube share a tree because they share everything that
matters: one devkitPPC image, libogc, GRRLIB, the GX core and a `.dol`.

The Game Boy Advance shares none of it — an ARM7TDMI with **no FPU** instead of
a PowerPC 750, libtonc instead of libogc, and a raw `.gba` ROM instead of an
executable container. So it gets its own tree, its own build box
(`toolchain/Dockerfile.gba`) and its own console layer.

**What it does NOT get its own copy of is the game.** The stage curve, the five
enemy behaviours, the spawn placer, the collision maths and the scoring are
compiled from `templates/top-down/source` — the same files the Wii build uses,
unmodified — against this tree's own `config.h`. See the staging block at the
top of `top-down/Makefile` for how, and why `-I` order alone cannot do it.

Two consequences worth knowing before editing anything here:

- **Mode 4, not hardware sprites.** This game draws outlines and filled discs,
  which a hardware sprite cannot express, so the port uses the 8bpp
  page-flipped bitmap mode and a palette built from `config.h`'s colour
  literals. A colour not in that table comes out **magenta** on purpose — see
  `top-down/source/draw.c`.
- **Everything clips by hand.** libtonc's `m4_*` primitives are documented
  "normalized, but not clipped", and this game legitimately draws past the
  screen edge. `draw.c` clips every span; the PSP port does not have to,
  because that console has a hardware scissor.

## Where this output runs, said plainly

**An emulator, or real hardware with a flashcart.** A Game Boy Advance cannot
be softmodded at all: it has no writable storage and no loader of its own, so a
cartridge is the only route onto the console. That is a property of the
hardware rather than a limitation here.

`public/install.js` carries the same sentence for the web front end, and the
`README.txt` inside every package repeats it for somebody who has the zip and
no page open.

**High scores are not saved.** There is no cartridge-SRAM code in this
template, and the game says so on its own title screen rather than pretending
otherwise.

## The one template

| | **top-down** |
|---|---|
| **Working title** | Scrap Runner |
| **Pitch** | Collect scrap in an arena while five kinds of homing enemy close in. |
| **Controls** | **D-pad** moves, **A** starts, **START** pauses, **SELECT** ends a run. No analogue stick — the console has none. |
| **Climax** | A boss every third stage — and the pickup quota *is* its HP. |
| **Run length** | 12 stages, 20m04s of clocks |
| **Reskin: colours & title** | `source/config.h` |
| **Reskin: every pixel** | `source/hud.c` |
| **Reskin: the content** | `../../templates/top-down/source/stages.c` — the stage schedule, shared with the Wii build |
| **Behaviours live in** | `../../templates/top-down/source/enemy.c`, shared with the Wii build |
| **Screen** | 240x160, against the Wii's 640x480 — every distance in `config.h` is scaled by one third |

Only `top-down` is ported. The other two templates in `templates/` need an
aiming device this console does not have, or have simply not been ported yet.
