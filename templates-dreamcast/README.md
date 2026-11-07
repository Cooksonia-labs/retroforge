# Sega Dreamcast templates

The catalog for the `dreamcast` target. `forge/prepare.js` reads it the same
way it reads `templates/README.md` — `templateRootFor(target)` picks which —
and `forge/catalog.js` finds the table below by its SHAPE: an empty first
cell, one bold template name per column.

**That shape-matching is why this is a separate tree rather than a ninth
column in `templates/README.md`.** A Dreamcast row added to that file would be
parsed into the Wii catalog and offered to a Wii forge, which would copy a
KallistiOS project into a devkitPPC build. One README per target makes that
impossible rather than merely unlikely.

## How this target differs, before the table

The Wii and the GameCube share a tree because they share everything that
matters: one devkitPPC image, libogc, GRRLIB, the GX core and a `.dol`.

The Dreamcast shares none of it — a 200 MHz SH-4 instead of a PowerPC 750,
KallistiOS instead of libogc, and a scrambled flat binary on a disc instead of
an executable container. So it gets its own tree, its own build box
(`toolchain/Dockerfile.dreamcast`) and its own console layer.

**What it does NOT get its own copy of is the game.** The stage curve, the five
enemy behaviours, the spawn placer, the collision maths and the scoring are
compiled from `templates/top-down/source` — the same files the Wii build uses,
unmodified — against this tree's own `config.h`. See the staging block at the
top of `top-down/Makefile` for how, and why `-I` order alone cannot do it.

Five consequences worth knowing before editing anything here, and the first is
the one that changes how this tree is guarded:

- **ITS SCREEN IS THE SAME SIZE AS THE WII'S, AND THAT BREAKS THE USUAL
  STAGING PROOF.** 640x480 on both, so every number in
  `top-down/source/config.h` is the shared config's geometry unchanged — this
  is the only port here that scales nothing. Every other tree proves its
  staging worked by asserting values that DIFFER from the Wii's; on this
  console those assertions pass whichever `config.h` was found. The guard does
  not weaken, it stops existing, and it does so while still reporting success.
  `top-down/source/config_check.c` uses a MARKER macro and an `#error`
  instead. Read both files' header notes before touching either.
- **It is the only target whose BUILD needs a shell step.** KallistiOS keeps
  its compiler wrappers in `$KOS_BASE/utils/build_wrappers` and puts them on
  PATH from `environ.sh`, which also computes `KOS_CFLAGS`. So `kos-cc` does
  not exist until that script has been sourced, and `toolchain/build.sh`'s
  dreamcast arm sources it before running make. A bare `make` here fails with
  `kos-cc: not found`, which is the error to recognise rather than debug.
- **Two artifacts, and both are the deliverable.** The `.elf` is what every
  Dreamcast emulator loads directly; `1ST_READ.BIN` is what a real console
  executes from a disc, and that name is not a choice — the bootstrap looks
  for that literal filename, in capitals, in the root of the disc. Producing
  the second takes TWO tools, `objcopy` then `scramble`, because the `elf2bin`
  that every tutorial names is not built by a default KallistiOS make.
- **An analogue stick as standard**, which makes this the third target of nine
  that reaches `STICK_DEADZONE` — after the Wii's nunchuk and the Nintendo 64.
  Not an accessory: every Dreamcast shipped with one, so unlike the Wii there
  is nothing to detect beyond a controller being plugged in. `pad.c` looks the
  pad up every frame rather than caching it, because the maple bus is
  hot-pluggable and a pad pulled out mid-run has to stop the player rather
  than leave the last frame's buttons held.
- **RGB565, so six bits of green** — the only 16-bit target here that gets
  them; the DS is 5-5-5. Green is the channel the eye resolves best, so a
  colour on this console is closer to the `config.h` literal than on any
  other 16-bit console in the repo.

## Where this output runs, said plainly

**A stock, unmodified Dreamcast boots a burned CD-R. No modchip, no softmod,
no custom firmware, no flashcart, nothing installed.** That is true of no
other console in this repository, and it is the reason this target is
interesting rather than a footnote: every other machine here needs something
bought or something broken into.

**What this repo does NOT produce is a finished bootable disc image.** The zip
is a disc *kit*: `1ST_READ.BIN`, the `.elf`, and instructions. Making a disc
bootable needs an `IP.BIN` bootstrap, which contains Sega's licence text, so
this project does not generate or ship one — the same line
`templates-ps1/top-down/iso.xml` draws about the PlayStation's licence
sector.
KallistiOS's own `makeip` will build one, and the zip's `README.txt` says so.

**In an emulator, open the `.elf` in Flycast.** Most Dreamcast emulators load
an ELF directly and need no disc image and no file from a real console.

`public/install.js` carries the same sentences for the web front end, and the
`README.txt` inside every package repeats them for somebody who has the zip
and no page open.

**There is no automated boot check for this console.** It is the third target
in that position after the Wii/GameCube and the PlayStation, and unlike those
two the reason is budget rather than a blocker — Flycast is a large SDL/OpenGL
build and lxdream, which does have a headless mode, was last released in 2011.
Neither has been attempted, so nothing is claimed about either. What this
target has instead is the strongest byte oracle in the repo: see the table's
last row.

**High scores are not saved.** A Dreamcast saves to a VMU — the memory card
with its own screen that plugs into the controller — over the maple bus, and
this template ships no VMU code. The game says so on its own title screen
rather than pretending otherwise. The shared formatting half is still
compiled, so the record format stays one format across consoles.

## The one template

| | **top-down** |
|---|---|
| **Working title** | Scrap Runner |
| **Pitch** | Collect scrap in an arena while five kinds of homing enemy close in. |
| **Controls** | **Stick or D-pad** moves and the stick wins when deflected, **A** starts, **START** pauses, **Y** ends a run — Y and not B, because B sits beside A under the same thumb and a mispress there would end a run instead of starting one. |
| **Climax** | A boss every third stage — and the pickup quota *is* its HP. |
| **Run length** | 12 stages, 20m04s of clocks |
| **Reskin: colours & title** | `source/config.h` |
| **Reskin: every pixel** | `source/hud.c` |
| **Reskin: the content** | `../../templates/top-down/source/stages.c` — the stage schedule, shared with the Wii build |
| **Behaviours live in** | `../../templates/top-down/source/enemy.c`, shared with the Wii build |
| **Screen** | 640x480, the same as the Wii's — the only port here that scales nothing, and the reason its staging proof is a marker rather than a value |
| **Host tests** | `test/top-down/`, compiled an eighth time by the root Makefile's tddc_ group against this tree's config.h |
| **Byte oracle** | `scripts/check-dreamcast.py`, which DESCRAMBLES `1ST_READ.BIN` in Python and compares it to the ELF — the only check in the repo that proves two artifacts are the same program |

Only `top-down` is ported. The other two templates in `templates/` have not
been ported yet.
