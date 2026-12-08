# Lamplight — a 3D stealth starter on GX

A courier crosses a lamplit depot past one watchman. Builds for the Wii and the
GameCube from one tree.

```bash
./toolchain/build.sh templates/stealth-3d --target wii   # -> dist/stealth-3d/boot.dol
./toolchain/build.sh templates/stealth-3d --target gc    # -> dist/stealth-3d/gc/boot.dol
./scripts/package-sd.sh templates/stealth-3d             # -> dist/stealth-3d-sd.zip
```

**This is a STARTER, not a game.** One room, one watchman, one way out. It
exists to demonstrate a chase camera, a patrol, a vision cone and an exposure
meter in working code, and `PLAN.md` is where it grows into something. The
title screen says the same thing, so nobody who boots it has to discover it by
finishing.

**It is not a forge template** and cannot be reached by a prompt — see
`templates/README.md`. Work on it with:

```bash
node forge/cli.js studio <owner/repo> --plan templates/stealth-3d/PLAN.md
```

## Controls

| | |
|---|---|
| Stick or D-pad | Move. The D-pad is always live, so a stick that reads wrongly costs you the stick and not the game. |
| **A** | Crouch — slower, and harder to see. Also starts a run and retries one. |
| **B** | Write a frame-rate capture to the memory card. |
| **HOME** | Pause. |
| **PLUS** | Quit to the loader. |

## The files

| Path | What it is |
|---|---|
| `source/config.h` | **Every feel constant.** Edit this to change how it plays. |
| `source/hud.c` | **Every pixel** drawn in screen space. Edit this to change how it looks. |
| `source/main.c` | The rules and the frame loop. |
| `source/level.c` | **The content.** Walls, crates, lamps, the patrol, the spawn and the exit, as tables. Edit this to make a different level. |
| `source/camera.c` | The chase camera, and the ray test that keeps it out of walls. |
| `source/watchman.c` | The patrol and the cone. |
| `source/stealth.c` | What light means, and the meter. |
| `source/render.c` | The GX 3D setup. |
| `source/model.c` | The baked-mesh loader. |
| `source/input.c` | A stick or a D-pad, as a direction. |
| `assets/*.obj` | **The meshes, editable.** Open one in Blender, replace it, re-bake. |
| `data/*.bin` | The baked form. Committed as a build input — see below. |
| `test/stealth-3d/` | 1,903 host checks. |

## Changing the meshes

```bash
# edit assets/courier.obj in anything, then
python3 scripts/obj2gx.py templates/stealth-3d/assets/courier.obj \
                       -o templates/stealth-3d/data/courier.bin
```

The `.obj` is the editable source and the `.bin` is its baked form. **Both are
committed**, which is devkitPro's doing rather than a choice: `base_rules`
collects everything in `$(DATA)` on its *first* pass, before any rule in the
project Makefile has run, so a `.bin` generated during the build is invisible to
the build that generated it. `scripts/check-model-build.sh` re-bakes every
`.obj` and compares bytes, and `make test` does the same, so the two cannot
drift.

`scripts/gen-obj.py --out templates/stealth-3d/assets` regenerates all three
from arithmetic. They are axis-aligned boxes whose corners are computed, so
there is no third-party asset here and no licence question about any byte of it.

## The frame rate, and what is not known

**60fps on real hardware is the acceptance bar, and it has not been measured.**
Nothing in this repository can run a Wii or GameCube binary — Dolphin reads the
DOL and the emulated machine never starts, with six avenues ruled out in
`CLAUDE.md` — so the game measures itself.

`templates/common/perf.c` counts vertical retraces through a post-retrace
callback. At 60 Hz a retrace delta of exactly one on every frame **is** 60fps
sustained, and a delta of two is one frame missed. That needs no emulator, no
screenshot and no screen-recording permission, which is what makes it the one
honest measurement available here. The HUD shows the running tally; **B** writes
it to the card.

```bash
node forge/cli.js perf <card>/retroforge/stealth-3d-frames.csv Cooksonia-labs/retroforge
```

Exits 0 if it held and 1 if it did not, and files the result as a hardware
finding in the project's memory — where every later pull request quotes it.

### What else is not verified

- **Nothing has been played.** Every constant in `config.h` is a judgement, not
  a measurement. `PLAN.md`'s M3 is where they get swept with
  `scripts/config-sweep.py` and tuned against a controller.
- **No range table.** The other three templates carry a "five that matter"
  table whose bounds were found by *running* them. A table here would be
  guesses presented as measurements.
- **The nunchuk stick is unverified in principle.** `wiiuse.h` documents
  `js.ang` with no units and there is no nunchuk here, so
  `source/input.c`'s convention is a written-down assumption. The D-pad is
  always live beside it, so being wrong costs the stick and not the game.
- **The GameCube is less travelled.** Its `carda:` save root needs an SD Gecko,
  which is where the frame capture is written — so on a GameCube the capture
  needs one too.

## What the host suite does cover

Everything that could be silently wrong, which on a console nobody can watch is
the only kind of wrong available:

- the camera is **never inside a wall**, on every frame of a simulated approach
  into a corner — not just at the end, because a camera that drifts through and
  comes out the far side satisfies a final-state check perfectly;
- the cone **cannot see behind the watchman** (the squared angle test loses the
  sign, so this is not free) and **cannot see through a crate**;
- the meter needs **both** conditions, all four combinations asserted;
- the patrol completes four laps without stalling, and every leg is swept for
  solids — a blocked leg stalls the watchman forever, and the patrol is the
  clock the whole game is timed against;
- there is a route across the room below the seen threshold, **and** some of the
  floor is lit — either one alone would pass a level with no lamps.
