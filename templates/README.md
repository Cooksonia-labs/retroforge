# The template catalog

Three complete games, each built on `templates/common/`. Copy one, edit it,
and you have a Wii game that meets the REAL-GAME BAR: a title screen, a rising
difficulty curve, a boss, win *and* lose endings, lives, looping music, a high
score that survives power-off, pause, and more than fifteen minutes of play
before anything repeats.

They are deliberately the same shape. Every one has a `config.h` holding every
feel constant, a `hud.c` holding every pixel, a `main.c` holding the rules, and
one content file you edit to change what the game is *about*. Learn one and you
can read the other two.

**To change how a game plays, edit `config.h` and `main.c`. To change how it
looks, edit `config.h` and `hud.c`.** `templates/CUSTOMIZING.md` is the
task-by-task version of that sentence.

**One exception, and it is the one a reskin meets first.** `top-down` ships for
all nine consoles, and the constants that are the same on every one of them —
the title, the run length, frame counts, ratios, scores and every colour — live
in `source/theme.h`, which each console's `config.h` includes. So a palette or
a title is edited **once** and every console the game was forged for picks it
up; `config.h` keeps the screen size and everything measured in pixels from it,
which is what genuinely differs between a television and a 240x160 handheld.
`pointer-shooter` and `platformer` are Wii/GameCube only and keep everything in
`config.h`.

---

## The three

| | **pointer-shooter** | **platformer** | **top-down** |
|---|---|---|---|
| **Working title** | Star Sweeper | Cavern Run | Scrap Runner |
| **Pitch** | Point at the screen and shoot escalating waves of targets before they slip past you. | Run and jump through six caverns of coins, spikes and pits, then stomp a boss. | Collect scrap in an arena while five kinds of homing enemy close in. |
| **Controls** | Remote held upright. IR pointer aims a crosshair, **A** shoots, **HOME** pauses, **+** ends a run. | Remote held **sideways** (NES-style). **D-pad** runs, **2** jumps (hold for height), **1** pauses. | Remote upright, or a **nunchuk** if plugged in. **D-pad**/stick moves, **A** starts, **HOME** pauses. |
| **Climax** | A boss target every fifth wave; wave 20 is the last. | A boss level after six ordinary ones; stomp it five times. | A boss every third stage — and the pickup quota *is* its HP. |
| **Run length** | 20 waves, 22m40s of clocks | 7 levels, 15m38s of clocks | 12 stages, 20m04s of clocks |
| **Reskin: colours & title** | `source/config.h` | `source/config.h` | `source/theme.h` — shared by every console, so one edit reskins them all |
| **Reskin: every pixel** | `source/hud.c` | `source/hud.c` | `source/hud.c` |
| **Reskin: the content** | `source/wave.c` — the `WAVE_PATTERNS` schedule | `source/levels.h` — the level art | `source/stages.c` — the `STAGE_TYPES` schedule |
| **Behaviours live in** | `source/target.c` | `source/physics.c`, `source/boss.c` | `source/enemy.c` |
| **Host tests** | `test/pointer-shooter/` | `test/platformer/` | `test/top-down/` |

Build and package any of them the same way:

```bash
./toolchain/build.sh templates/platformer          # -> dist/platformer/boot.dol
./scripts/make-icon.sh templates/platformer "Cavern Run"
./scripts/package-sd.sh templates/platformer       # -> dist/platformer-sd.zip
```

---

## How to read the ranges below

Each range was found by **running** it, not by guessing: `scripts/config-sweep.py`
sets the constant to each value, rebuilds the host suite from clean, and records
the first assertion that fails. Re-run it yourself:

```bash
python3 scripts/config-sweep.py platformer
```

**What a range means.** Inside it, the game is *coherent*: nothing outruns the
player, every exit stays reachable, every stage stays clearable, the
fifteen-minute bar still holds, and nothing spawns on top of you. Outside it,
a named assertion fails and tells you which of those broke.

**What a range does not mean.** It does not say the game is *fun* anywhere
inside it. Nothing in this repo can tell you that — it needs a human with a
controller, and **none of these three templates has been played yet**, in
Dolphin or on hardware. Treat the ranges as the walls of the room, not as
directions to the good seats.

Where a row says *unbounded*, that is a finding and not an omission: the suite
genuinely does not constrain that constant, so it is purely a feel question and
the first person to play it will know more than this document does.

---

## pointer-shooter — the five that matter

`templates/pointer-shooter/source/config.h`

| Constant | Default | Coherent | What breaks outside it |
|---|---|---|---|
| `TARGET_SPEED_BASE` | `1.1f` | `1.1f`–`4.0f` | At `0.2f` targets stop descending, so nothing ever escapes and the wave cannot be lost — `test_target.c:330`, *"but the centre of the lap sinks"*. At `12.0f` it exceeds `DIVE_SPEED_MAX`, so a dive can no longer accelerate — `test_target.c:281`. |
| `TARGET_SIZE_BASE` | `64.0f` | `64.0f`–`~100f` | Below `TARGET_SIZE_MIN` (26) the floor clamps wave 1 upward and the curve stops shrinking — `test_wave.c:109`, `:134`. At `120.0f` no wave reaches the size floor any more, so a clamp goes untested — `test_wave.c:214`. At `300.0f` the boss no longer fits the arena — `test_target.c:177`. |
| `SPAWN_FRAMES_BASE` | `75` | `75`–`~150` | At `22` it already equals `SPAWN_FRAMES_MIN`, so the curve has nowhere to quicken — `test_wave.c:112`, `:135`. At `200`+ the floor becomes unreachable — `test_wave.c:214`. |
| `WAVE_COUNT` | `20` | `20` only, unless you extend the schedule | At `5` the run no longer meets the fifteen-minute bar — `test_wave.c:238`. At `25`+ the `WAVE_PATTERNS` table in `wave.c` is shorter than the run — `test_wave.c:55`. Lower it for a quick ending and expect the bar check to fail; that is the gate working. |
| `SHOT_COOLDOWN_FRAMES` | `8` | **unbounded** (`0`–`120` all pass) | Nothing. `0` is a hose and `120` is unplayable, and the suite catches neither — this one is pure feel. |

## platformer — the five that matter

`templates/platformer/source/config.h`

The first three are **coupled to the level art**. `levels.h` was hand-authored
for a two-tile climb and three-tile gaps, and `test_levels.c:80-81` holds the
derived limits to exactly that. Retune them however you like as long as
`MAX_CLIMB_TILES` stays 2 and `MAX_GAP_TILES` stays 3 — step outside and the
levels stop being clearable.

| Constant | Default | Coherent | What breaks outside it |
|---|---|---|---|
| `GRAVITY` | `0.55f` | `0.48f`–`0.63f` | At `0.46f` the jump clears three tiles and the level design stops meaning anything — `test_levels.c:80`. At `0.65f` airtime shortens enough that a three-tile gap is no longer crossable — `test_levels.c:81`. At `1.6f` the jump cannot clear one tile — `test_levels.c:62`. Note the **upper** bound comes from the gap, not the climb. |
| `JUMP_VELOCITY` | `9.5f` | `8.8f`–`10.2f` | At `10.3f` the climb becomes three tiles — `test_levels.c:80`. At `8.4f` the continuous formula says 64.1px (just over two tiles) but the *simulated* jump falls short, because discrete frames reach less than the maths predicts — `test_physics.c:217`. The usable floor is a frame's worth above where arithmetic puts it. |
| `RUN_SPEED` | `3.2f` | `2.8f`–`3.7f` | Outside it the horizontal reach of a jump stops being three tiles, so the gaps in `levels.h` become either trivial or impossible — `test_levels.c:81`. |
| `AIR_CONTROL` | `0.85f` | `~0.5f`–`0.99f` | At `0.3f` a jump no longer nearly covers a three-tile gap — `test_physics.c:505`. At `0.0f` you cannot steer at all and no gap is crossable — `test_physics.c:489`. At `1.0f`+ air movement equals or beats ground movement, which is flight rather than control — `test_physics.c:501`. |
| `COYOTE_FRAMES` | `6` | `3`–**unbounded** (`120` passes) | At `0` a jump pressed the instant after an edge is swallowed — `test_physics.c:303`. There is no upper guard: a 2-second coyote window reads as flight and nothing catches it. |

## top-down — the five that matter

`templates/top-down/source/config.h` — **except `PICKUP_SPAWN_FRAMES` and
`STICK_DEADZONE`, which are in `templates/top-down/source/theme.h`.** A frame
count and a 0..1 fraction do not change when the screen does, so they are
shared by all nine consoles rather than copied into each; `config.h` includes
`theme.h`, so the ranges below hold either way and only the file you open to
retune them differs.

| Constant | Default | Coherent | What breaks outside it |
|---|---|---|---|
| `ENEMY_SPEED_PER_STAGE` | `0.11f` | `0.05f`–`0.11f` | At `0.0f` the curve stops escalating — `test_stages.c:114`. At `0.2f` the late stages leave the player no usable speed margin — `test_stages.c:150`. At `0.4f` enemies are outright faster than the player, which makes the game a countdown rather than a dodge — `test_stages.c:141`. |
| `RUN_SPEED` | `3.4f` | `3.4f`–**unbounded** | Below `3.4f` the late stages' enemies outrun you — `test_stages.c:141`. Nothing bounds it above: at `20.0f` the arena is crossed in four frames and the suite is content. |
| `SPAWN_CLEARANCE` | `96.0f` | `96.0f` only, as the arena stands | At `40.0f` and below, things can appear close enough to be an unavoidable hit — `test_arena.c:141`, *"must not spawn touching them"*. At `200.0f` the arena can no longer hold the enemies the curve asks for — `test_arena.c:352`. At `400.0f` it is wider than the arena — `test_arena.c:81`. Raise it only alongside `ARENA_MARGIN`/`MAX_ENEMIES_CAP`. |
| `PICKUP_SPAWN_FRAMES` | `70` | `1`–`70` | At `200`+ a stage cannot put enough pickups in the arena during its clock to meet the quota, so it becomes unclearable — `test_stages.c:230`. |
| `STICK_DEADZONE` | `0.25f` | `0.1f`–`0.55f` | At `0.0f` a worn stick drifts the player into an enemy while nobody is touching it — `test/top-down/test_input.c:140`. At `0.95f` the stick barely responds — `test/top-down/test_input.c:142`. |

---

## And one Studio starter, which is NOT in the table above

`templates/stealth-3d` — working title **Lamplight** — is a 3D stealth starter
on GX: a courier crossing a lamplit depot past one watchman. It builds for the
Wii and the GameCube from this tree like the three games above, and it is
deliberately **not** one of them.

**It has no column in the catalog, and that is enforced rather than intended.**
`forge/catalog.js` declares it in `STUDIO_STARTERS`, `test/forge/catalog.test.js`
fails if it ever gains a column, and `test/public/picker.test.js` fails if it
appears in the forge's dropdown. Two reasons:

- `forge/match.js` scores the catalog's prose against a user's prompt, so a
  column would let "a stealth game about my cat" land a project the plan
  describes in **months** on somebody expecting a sixty-second forge. That is
  the same error class as a PS1 row in this file offering a PS1 game to a Wii
  forge.
- It does not meet the REAL-GAME BAR this file opens with. No boss, no win-and-
  lose endings, no fifteen minutes before anything repeats. It is one room, one
  watchman and one way out, and the title screen says so.

`--template stealth-3d` is therefore refused by name, with the command that
does work: `forge studio <owner/repo> --plan templates/stealth-3d/PLAN.md`.
See `docs/STUDIO.md`.

### What it demonstrates

| | **stealth-3d** |
|---|---|
| A chase camera | Spring-follow behind the courier, pulled in by a ray test so it cannot end up inside a wall — and the subject is simply not drawn when the camera has to come inside it |
| A patrol | Four waypoints with a dwell at each, turning while it dwells so the window to cross behind it is visible before it closes |
| A vision cone | A dot product against a cosine, plus a line-of-sight test — necessary **and** sufficient, so a crate actually hides you |
| Light and shadow | Exposure summed over lamps, so standing between two is worse than beside one; a meter that fills only when you are **both** lit and looked at |
| 3D models | `.obj` → GX vertex arrays, baked offline by `scripts/obj2gx.py` |
| A frame measurement | `templates/common/perf.c` counts vertical retraces and writes a CSV to the card — see below |

### The first 3D code in this repository

Everything above was 2D before it. The three games in the table draw GRRLIB
rectangles and circles in screen pixels; this is the first perspective
projection, depth buffer, vertex array and light here. Two notes for anybody
extending it:

- **The frame boundary is still `GRRLIB_Render()`.** It flips *and* waits for
  vsync, so a raw-GX loop's `VIDEO_WaitVSync()` would halve the frame rate and
  every frame-counted timer with it. `GRRLIB_3dMode` → geometry →
  `GRRLIB_2dMode` → HUD → `GRRLIB_Render` keeps the one flip.
- **There is no trigonometry and no libm anywhere in it.** Facing is a unit
  vector rather than an angle, so turning is a lerp and a renormalise and the
  model's rotation matrix is built from the vector directly. That is what lets
  the whole 3D core compile from one source for the host and both consoles —
  and therefore what lets `make test` check a vision cone at all.

### How its frame rate is measured, and why it is not yet

**60fps on real hardware is the acceptance bar, and it is unmeasured.** Nothing
in this repository can run a Wii or GameCube binary, so the game measures
itself: `perf.c` counts vertical retraces, and at 60 Hz a retrace delta of
exactly one on every frame *is* 60fps sustained. The HUD shows the tally and
**B** writes it to the memory card as CSV.

```bash
# after a run on a console, with the card in this machine
node forge/cli.js perf <card>/retroforge/stealth-3d-frames.csv Cooksonia-labs/retroforge
```

That files it as a hardware finding in the project's memory, where every later
pull request quotes it. It exits 0 if the hardware held 60fps and 1 if it did
not — a measurement that says no is still a successful measurement.

`test/stealth-3d/test_budget.c` pins the worst frame's workload (360 triangles
in 17 draw calls) so a regression is a test failure, and says in its own header
that it is a **proxy**: it can show the work did not change behind your back,
and only a console can show the display kept up.

---

## What is not verified

Read this before trusting anything above about how a game *feels*.

**No template has been played.** Not in Dolphin, not on hardware, on either
console. Dolphin cannot be driven from a shell on the machine these were
written on — it reads the DOL and the emulated machine never starts, so there
are no screenshots. `CLAUDE.md` records the detail. What *is* verified is that
all three build with zero warnings **for both the Wii and the GameCube**,
produce a valid DOL each way, package into the layout that console's loader
expects, and pass the host checks.

**The GameCube is newer and less travelled than the Wii.** Two of its
behaviours cannot be reached from here at all and are called out where they
live: the `carda:`/`cardb:` save path needs an SD Gecko, and the stick-driven
cursor in `pointer-shooter` — which exists because a GameCube has no pointer —
has a speed constant (`RF_GC_CURSOR_SPEED` in `templates/common/controls.c`)
that can only be judged with a controller in hand.

**`top-down`'s nunchuk stick is unverified even in principle.** There is no
nunchuk and no Wii here. `wiiuse.h` documents `js.ang` only as "angle the
joystick is being held" and gives no units, so the convention in
`top-down/source/input.c` is a written-down assumption: degrees, 0 = up,
increasing clockwise. It is one pure function, the D-pad is read first and
always works, and the comment names the one-line fix for each possible symptom.

**The hardware checklist has not been run** for any of the three. The
five-point on-console list is in `wii-starter/README.md`, the zips are in
`dist/`, and `scripts/deploy-wii.sh` will push a build over `wiiload` — but
nothing has been sent to a real console.
