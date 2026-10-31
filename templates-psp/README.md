# PSP templates

The catalog for the `psp` target. `forge/prepare.js` reads it the same way it
reads `templates/README.md` — `templateRootFor(target)` picks which — and
`forge/catalog.js` finds the table below by its SHAPE: an empty first cell, one
bold template name per column.

**That shape-matching is why this is a separate tree rather than a fifth column
in `templates/README.md`.** A PSP row added to that file would be parsed into
the Wii catalog and offered to a Wii forge, which would copy a PSPSDK project
into a devkitPPC build. One README per target makes that impossible rather than
merely unlikely.

## How this target differs, before the table

The Wii and the GameCube share a tree because they share everything that
matters: one devkitPPC image, libogc, GRRLIB, the GX core and a `.dol`.

The PSP shares none of it — a MIPS Allegrex instead of a PowerPC 750, PSPSDK
and the GU instead of libogc and GRRLIB, and an `EBOOT.PBP` container instead
of an executable. So it gets its own tree, its own build box
(`toolchain/Dockerfile.psp`) and its own console layer.

**What it does NOT get its own copy of is the game.** The stage curve, the five
enemy behaviours, the spawn placer, the collision maths and the scoring are
compiled from `templates/top-down/source` — the same files the Wii build uses,
unmodified — against this tree's own `config.h`. See the staging block at the
top of `top-down/Makefile` for how, and why `-I` order alone cannot do it.

Three things make this the most comfortable of the newer ports:

- **A hardware scissor.** `sceGuScissor` plus `GU_SCISSOR_TEST` clips every
  primitive to the screen, so `top-down/source/draw.c` carries no clipping
  code at all — where the GBA port has to clip every span by hand.
- **Real alpha blending.** The GU blends per pixel, so `COL_VEIL`'s alpha is
  honoured exactly. The PS1 approximates it with a fixed 50/50 mode and the
  GBA dims alternate scanlines instead.
- **60 characters a line.** At 480 pixels and an 8-pixel glyph the HUD needed
  almost none of the re-layout the GBA's 30-character budget forced.

## Where this output runs, said plainly

**A PSP running custom firmware, or PPSSPP.** Installing a game is dragging one
folder onto the memory stick: the package already contains
`PSP/GAME/<game>/EBOOT.PBP`, which is the path the firmware looks in, so there
is no adapter, no card-reader gymnastics and nothing to burn. That is why the
plan calls this the widest real-hardware audience of the five consoles.

**A stock PSP will not list it.** Custom firmware is the one condition, and it
is named rather than implied — homebrew on an unmodified console does not
appear at all, which looks like a failed copy rather than a locked machine.
`public/install.js` carries the same sentence for the web front end, and the
`README.txt` inside every package repeats it.

**High scores are not saved.** The game runs *from* a memory stick, so this is
the target where a player would most reasonably expect otherwise — there is no
save code in this template and the title screen says so.

## The one template

| | **top-down** |
|---|---|
| **Working title** | Scrap Runner |
| **Pitch** | Collect scrap in an arena while five kinds of homing enemy close in. |
| **Controls** | **D-pad** moves, **X** starts, **START** pauses, **SELECT** ends a run, **HOME** returns to the PSP menu. No analogue nub — see `top-down/source/pad.h`. |
| **Climax** | A boss every third stage — and the pickup quota *is* its HP. |
| **Run length** | 12 stages, 20m04s of clocks |
| **Reskin: colours & title** | `source/config.h` |
| **Reskin: every pixel** | `source/hud.c` |
| **Reskin: the content** | `../../templates/top-down/source/stages.c` — the stage schedule, shared with the Wii build |
| **Behaviours live in** | `../../templates/top-down/source/enemy.c`, shared with the Wii build |
| **Screen** | 480x272, against the Wii's 640x480 — every distance in `config.h` is scaled by 0.567 |

Only `top-down` is ported. The other two templates in `templates/` have simply
not been ported yet; unlike the GBA and the PS1, this console's analogue nub
means the pointer-shooter is a real possibility later.
