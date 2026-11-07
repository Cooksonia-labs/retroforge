# Lamplight

## Goal

A short original stealth game for the GameCube and the Wii: a courier crossing
a lamplit depot past watchmen who patrol, look, and can be hidden from. One
room exists today and it demonstrates the mechanics rather than being a game.
What finished looks like: three rooms, two guards who react to each other, a
reason to be there, and 60fps held on real hardware with the number measured
rather than assumed.

Realistic ceiling, from `PLATFORM_PLAN.md`: a focused original 3D stealth game
over months, not a AAA title over a weekend.

## Milestones

### M1 — The depot stands up

A room in GX: perspective projection, a depth buffer, a floor and four walls,
and the three baked meshes drawn from vertex arrays. The chase camera follows
the courier and cannot end up inside a wall. Movement slides along walls
rather than stopping dead.

**Status:** done

**Acceptance:** `./toolchain/build.sh templates/stealth-3d --target wii` and
`--target gc` both produce a DOL that passes `scripts/check-dol.py`, the two
binaries differ, and `scripts/check-model-build.sh` proves the meshes reach the
binary. `make test` covers the camera against a wall on every frame of a
simulated approach.

### M2 — One watchman, and a reason to hide

A patrol with dwell at each waypoint, a vision cone with line of sight, lamps
that make a position more or less exposed, and an exposure meter that fills
only when the courier is both lit and looked at. A HUD that makes all of that
legible, and a frame-rate measurement written to the card.

**Status:** done

**Acceptance:** the host suite asserts the cone cannot see behind the watchman
or through a crate, that the meter needs both conditions, and that there is a
route across the room below the seen threshold. The patrol completes four laps
without stalling.

### M3 — Tune it against hardware, and sweep the constants

Nothing in `config.h` has been played and nothing has been swept. This
milestone makes the numbers measured rather than judged: run it on a console,
capture the frame tally, and record what the camera, the patrol speed and the
exposure curve actually feel like. Then extend `scripts/config-sweep.py` to
this template so each constant's coherent range is found by running it, and add
the "five that matter" table `templates/README.md` carries for the other three.

**Acceptance:** a frame capture from real hardware is recorded in the project
memory as a hardware finding, `python3 scripts/config-sweep.py stealth-3d` runs
and produces ranges, and the table in `templates/README.md` cites the
assertions that bound each constant — the same standard the other three
templates' tables meet.

### M4 — A second watchman, and a guard that reacts

Two watchmen whose patrols interact, so timing a crossing means watching both.
A detection state: a watchman that has seen something investigates where it saw
it, and returns to its patrol if it finds nothing. This is where the starter
stops being a demonstration of mechanics and starts being a game — and it is
also where the frame budget gets its first real test, since a second guard
doubles the sight-line work.

**Acceptance:** `test/stealth-3d/test_budget.c` still passes with two guards,
or its budget is raised with a reason recorded in the project memory. The host
suite covers the investigate state, including that a watchman which investigates
and finds nothing returns to the waypoint it left.

### M5 — Three rooms and a way through them

The level grows past one room: a door or a corridor, a second and third space
with their own lamps and patrols, and a reason to cross them in order. The level
stops being a table in `level.c` and becomes something with more than one of
anything.

**Acceptance:** `test_level.c`'s playability sweep passes for every room — spawn
clear, exit clear, every patrol leg walkable, a dark route across each space —
and a full traverse takes more than five minutes on a first attempt.

## Constraints

- **devkitPPC, GX, and GRRLIB for the scaffolding.** The frame boundary is
  `GRRLIB_Render()` and nothing else: it flips and waits for vsync, so a second
  `VIDEO_WaitVSync()` halves the frame rate and every frame-counted timer with
  it.
- **No libm anywhere in the template.** `templates/common/collide3.h` is
  deliberately without it so the whole 3D core compiles from one source for the
  host and both consoles. Facing is a unit vector rather than an angle, which is
  what makes that possible.
- **640x480, one framebuffer, 60 Hz.** The only frame rate this is written for;
  the loop counts frames and never reads a clock.
- **C99 and GNU Make for console code, Python 3 for asset generators.** No new
  language or build step without asking — `CLAUDE.md`'s rule.
- **Original content only.** No borrowed characters, names, assets or
  silhouettes. The meshes are axis-aligned boxes whose corners are computed by
  `scripts/gen-obj.py`, so there is no third-party asset in the repository.

## Open questions

- **Has any of it been played?** No. Dolphin's emulated machine never starts on
  the machine this was written on, so every constant in `config.h` is a
  judgement and the frame rate is unmeasured. M3 is where that changes.
- **Is `WATCHMAN_VIEW_COS` at 0.866 fair?** A 60-degree cone is roughly what a
  person notices without turning their head, but whether it reads as fair at
  this camera distance is a question only a controller can answer.
- **Does the exposure asymmetry feel right?** 48 frames to be caught against
  110 to recover is a guess at "a glance is survivable, standing in the light is
  not". The ratio matters more than either number and neither has been felt.
- **Does the GameCube need its own camera distance?** Its stick is a different
  shape from a nunchuk's and `RF_GC_CURSOR_SPEED` is already a known
  hardware-only unknown in `templates/common/controls.c`. Whether the chase
  camera needs the same treatment cannot be determined by reading.
