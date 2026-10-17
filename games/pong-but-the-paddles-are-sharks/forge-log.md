# Forge log: pong-but-the-paddles-are-sharks

- **Started:** 2026-10-16T23:57:23Z
- **Prompt:** `pong but the paddles are sharks`
- **Template:** `top-down` (18 files copied)
- **Why that template:** no catalog keyword matched (pointer-shooter=0 platformer=0 top-down=0), so this is the default template and NOT a match: top-down. Pass --template to choose deliberately.
- **Note:** the template was NOT matched to the prompt. It is a default. Re-run with `--template <name>` to choose deliberately.

| Template | Keyword score | Matched |
|---|---|---|
| `pointer-shooter` | 0 | -- |
| `platformer` | 0 | -- |
| `top-down` | 0 | -- |

---

## 1. claude -p -- initial

- **At:** 2026-10-17T00:10:10Z
- **Working directory:** `games/pong-but-the-paddles-are-sharks`
- **Command:** ``````text
claude -p <23336 bytes of instructions> --output-format json --permission-mode acceptEdits --tools Read,Write,Edit,Glob,Grep --add-dir /Users/lindenclarke/repos/retroforge/templates --max-budget-usd 5
``````

<details>
<summary>Instructions as sent (23336 bytes)</summary>

``````markdown
# Forge this game

## What the person asked for

They typed exactly this, and it is the only description of the game you have:

> pong but the paddles are sharks

Your job is to turn the working game already in this directory into THAT game.
Not a sketch of it, not a renamed copy of what is here: the game they described,
still meeting every bar the template meets.

## Where you are

The current directory IS the game. It is a complete, compiling Wii game copied
from the `top-down` template and already renamed:

- `source/` -- the game's C. Edit these.
- `Makefile` -- already points at this game. **Do not edit it.** Its `TARGET`
  and its `COMMON` line are what let the build find the shared engine.
- `meta.xml` -- the Homebrew Channel entry. Name and descriptions are done;
  improve the descriptions if you can say something truer about the new game.
- `../../templates/common/` -- the shared engine: sprite, collide, sound,
  hiscore, text, font. **Read these headers for every signature you use.**
  Never edit anything in there; it is shared by every game in the repo.

The template was chosen like this: no catalog keyword matched (pointer-shooter=0 platformer=0 top-down=0), so this is the default template and NOT a match: top-down. Pass --template to choose deliberately.

**That means no keyword matched and this template is a starting point, not a
fit.** Expect to change more than a reskin: the verbs of `top-down` may
be wrong for what they asked for, and reshaping them is the job.

Already done for you, so leave them alone:

- `Makefile` `TARGET` is `pong-but-the-paddles-are-sharks`
- `GAME_TITLE` is `"PONG PADDLES SHARKS"` -- it fits the title screen at scale 3.0;
  a longer one spills off both edges of a 640px framebuffer
- the save name is this game's, so it will not read the template's high score
- `meta.xml` `<name>`, `<coder>`, `<release_date>` and both descriptions

## The template you are starting from

### top-down

- **Working title:** Scrap Runner
- **Pitch:** Collect scrap in an arena while five kinds of homing enemy close in.
- **Controls:** Remote upright, or a nunchuk if plugged in. D-pad/stick moves, A starts, HOME pauses.
- **Climax:** A boss every third stage — and the pickup quota *is* its HP.
- **Run length:** 12 stages, 20m04s of clocks
- **Reskin: colours & title:** source/config.h
- **Reskin: every pixel:** source/hud.c
- **Reskin: the content:** source/stages.c — the STAGE_TYPES schedule
- **Behaviours live in:** source/enemy.c
- **Host tests:** test/top-down/

## top-down — the five that matter

`templates/top-down/source/config.h`

| Constant | Default | Coherent | What breaks outside it |
|---|---|---|---|
| `ENEMY_SPEED_PER_STAGE` | `0.11f` | `0.05f`–`0.11f` | At `0.0f` the curve stops escalating — `test_stages.c:114`. At `0.2f` the late stages leave the player no usable speed margin — `test_stages.c:150`. At `0.4f` enemies are outright faster than the player, which makes the game a countdown rather than a dodge — `test_stages.c:141`. |
| `RUN_SPEED` | `3.4f` | `3.4f`–**unbounded** | Below `3.4f` the late stages' enemies outrun you — `test_stages.c:141`. Nothing bounds it above: at `20.0f` the arena is crossed in four frames and the suite is content. |
| `SPAWN_CLEARANCE` | `96.0f` | `96.0f` only, as the arena stands | At `40.0f` and below, things can appear close enough to be an unavoidable hit — `test_arena.c:141`, *"must not spawn touching them"*. At `200.0f` the arena can no longer hold the enemies the curve asks for — `test_arena.c:352`. At `400.0f` it is wider than the arena — `test_arena.c:81`. Raise it only alongside `ARENA_MARGIN`/`MAX_ENEMIES_CAP`. |
| `PICKUP_SPAWN_FRAMES` | `70` | `1`–`70` | At `200`+ a stage cannot put enough pickups in the arena during its clock to meet the quota, so it becomes unclearable — `test_stages.c:230`. |
| `STICK_DEADZONE` | `0.25f` | `0.1f`–`0.55f` | At `0.0f` a worn stick drifts the player into an enemy while nobody is touching it — `test_input.c:140`. At `0.95f` the stick barely responds — `test_input.c:142`. |

## How to change it

What follows is `templates/CUSTOMIZING.md` verbatim. **Translate its paths:**
it is written from the repository root, so where it says
`templates/<t>/source/config.h` it means `source/config.h` -- here, in this
directory. Where it says `templates/common/...` it means
`../../templates/common/...`.

Its "Caught by" rows name host tests that live in `../../test/`. You cannot run
them, and you must not edit them: they cover the templates, not this game.
Treat them as a statement of which invariants matter.

---

# Customising a template

Ten things people actually want to change, with the file and function each one
touches — and, for each, **which test tells you if you got it wrong**. That
last part is the point of this document. These templates are covered by 28,934
host checks that run in about a second:

```bash
make test
```

so the fastest way to find out whether a change is sane is to make it and run
that. A failure names the invariant you broke, not just a line number.

`templates/README.md` has the catalog and the tested ranges for the constants
most worth moving.

Throughout, `<t>` is one of `pointer-shooter`, `platformer`, `top-down`, and
paths are relative to the repository root.

---

## 1. Change the player's shape or colour

| | |
|---|---|
| **Colour** | `templates/<t>/source/config.h` — `COL_PLAYER`, and `COL_PLAYER_HURT` in `platformer` and `top-down` |
| **Shape** | `templates/<t>/source/hud.c` — `draw_player()` |
| **Caught by** | `test/top-down/test_enemy.c` `test_colours_tell_the_types_apart()` — every colour must be fully opaque and no two may be equal |

Colours are plain `0xRRGGBBAA` literals, not `RGBA()` calls, so `config.h` stays
host-includable; the packing is identical. `draw_player()` is a filled rect plus
an inset rect — replace both calls with whatever GRRLIB primitives you like
(`GRRLIB_Circle`, `GRRLIB_Rectangle`, `GRRLIB_Line`). `platformer`'s version
also draws an eye on the side being faced from `p->facing_left`.

An alpha of anything but `FF` will fail the opacity check — which exists
because a player faded into the background cannot be aimed with.

## 2. Rename the game

| | |
|---|---|
| **Title screen** | `templates/<t>/source/config.h` — `GAME_TITLE` |
| **Save file** | same file — `SAVE_NAME` (`platformer`, `top-down`); `pointer-shooter` passes the name at the `hiscore_mount("pointer-shooter")` call in its `main.c` |
| **Homebrew Channel** | `templates/<t>/meta.xml` — `<name>` and the descriptions |
| **Icon** | `./scripts/make-icon.sh templates/<t> "Your Title"` — the colour is derived from the title, so it changes with it |

`GAME_TITLE` is read by `hud_draw_title()` in `hud.c` and nowhere else.
`SAVE_NAME` becomes `<root>/<name>.hi`, so changing it starts a fresh high
score rather than inheriting the old one.

## 3. Speed it up or slow it down

| | |
|---|---|
| **The player** | `RUN_SPEED` in `platformer` and `top-down`; `pointer-shooter` has no moving player |
| **The threats** | `TARGET_SPEED_BASE` / `TARGET_SPEED_PER_WAVE` (`pointer-shooter`), `ENEMY_SPEED_BASE` / `ENEMY_SPEED_PER_STAGE` (`top-down`), `BOSS_SPEED` (`platformer`) |
| **Caught by** | `test/top-down/test_stages.c` `test_nothing_can_outrun_the_player()` |

See `templates/README.md` for the tested ranges — this is the change most
likely to break something quietly.

The guard worth knowing about: in `top-down`, **no enemy may ever be faster
than `RUN_SPEED`**, boss included, with a real margin left at the last stage. A
game where something outruns you is not a dodging game, it is a countdown, and
because the speed rises every stage that cliff would arrive silently at
whichever stage crossed it.

In `platformer`, `RUN_SPEED` is coupled to the level art: it sets how far a
jump carries, and `levels.h` was authored for three-tile gaps.

## 4. Invert or remap the controls

| | |
|---|---|
| **The mapping** | the `#ifdef GEKKO` block at the foot of `templates/<t>/source/config.h` |
| **Analogue stick** | `templates/top-down/source/input.c` — `input_from_dpad()` and `input_from_stick()` |
| **Caught by** | `test/top-down/test_input.c` — eight directions, sign conventions, diagonal normalisation, deadzone |

Every button is named once in `config.h` rather than appearing as a raw
`WPAD_BUTTON_*` in `main.c`, so swapping two controls is two lines. To invert
`top-down` vertically, exchange `MOVE_UP_BUTTON` and `MOVE_DOWN_BUTTON`.

**`platformer` is the one to be careful with.** Its remote is held sideways, so
the D-pad axes are already rotated: `RUN_LEFT_BUTTON` is `WPAD_BUTTON_UP` and
`RUN_RIGHT_BUTTON` is `WPAD_BUTTON_DOWN`. That is correct, not a typo — the
comment in `config.h` explains it. Hold the remote upright and every direction
is wrong.

If you change `input_from_dpad()` itself, keep the diagonal normalisation. Two
directions held gives a vector of length 1.41 unless it is scaled, and the
player then moves 41% faster diagonally — nobody reports that as a bug, they
just quietly learn that corners are quicker.

`input_from_stick()`'s angle convention is **unverified on hardware** — there is
no nunchuk here. The comment at the top of `input.c` names the one-line fix for
each symptom if it comes out rotated or mirrored.

## 5. Add a new enemy or movement pattern

Easiest in `top-down`, which has five to copy from.

| | |
|---|---|
| **The type** | `templates/top-down/source/stages.h` — add to the `EnemyType` enum, before `ENEMY_BOSS` |
| **The behaviour** | `templates/top-down/source/enemy.c` — a `step_*()` beside `step_chaser()`, `step_drifter()`, `step_weaver()`, `step_sprinter()`, `step_orbiter()`, then a `case` in `enemy_step()` |
| **Its colour** | `config.h` — a `COL_ENEMY_*`, and a `case` in `enemy_colour()` |
| **Which stages use it** | `templates/top-down/source/stages.c` — the `STAGE_TYPES` table |
| **Caught by** | `test/top-down/test_enemy.c` — three separate gates, below |

The equivalents elsewhere: `pointer-shooter` has `PatternId` in `wave.h` with
`update_*()` functions in `target.c` and a `WAVE_PATTERNS` table in `wave.c`;
`platformer` has one enemy, the boss, in `boss.c`.

Three things the tests will insist on, each for a reason:

- **it must close the distance** (`test_every_behaviour_closes_the_distance()`).
  An enemy that cannot reach a stationary player is scenery: the stage cannot
  be lost and the curve stops meaning anything.
- **it must not trace the same path as an existing type**
  (`test_the_behaviours_are_actually_different()`). Five behaviours that all
  reduce to a chaser are one behaviour wearing five colours.
- **it must not exceed its given speed.** The weaver originally added a
  perpendicular velocity, which made its true speed `sqrt(speed² + swing²)` —
  5.9 px/frame against a `RUN_SPEED` of 3.4. It outran the player while the
  stage curve's "nothing is faster than you" check still passed, because that
  check reads the spec and not the behaviour. Rotate the heading instead; a
  rotation cannot change a magnitude.

If you add a type, extend `STAGE_TYPES` too — and keep its two rules, which
`test_stages.c` enforces: no two stages share a set, and every stage introduces
one the stage before did not.

## 6. Change the difficulty curve

| | |
|---|---|
| **The arithmetic** | `wave_spec()` in `pointer-shooter/source/wave.c`; `level_seconds()` in `platformer/source/levels.c`; `stage_spec()` in `top-down/source/stages.c` |
| **The schedule** | `WAVE_PATTERNS` in `wave.c`; `STAGE_TYPES` in `stages.c` |
| **The knobs** | `*_BASE` and `*_PER_WAVE` / `*_PER_STAGE` / `*_PER_LEVEL` in `config.h` |
| **Caught by** | `test_wave.c` / `test_stages.c` / `test_levels.c` |

Each spec function derives everything about a wave, stage or level from
`config.h`, so the curve is one pure function you can read in a minute.

Four invariants the tests hold, which are worth knowing before you start:

- **the run ends on a boss**, so `WAVE_COUNT`/`STAGE_COUNT` must stay a
  multiple of `BOSS_EVERY`
- **every clamp must be reached by some wave or stage.** A floor nothing
  touches is untested code, so if you raise `WAVE_COUNT` you may need to
  re-tune the shrink and quicken rates until the floors bite again.
- **every wave or stage must be clearable** — the clock must allow comfortably
  more spawns than the quota demands
- **the clocks must total fifteen minutes.** Lowering the count for a quick
  playtest *will* fail this, and that is the gate working rather than a
  problem. Put it back before committing.

## 7. Add or edit a level

Only `platformer` has hand-authored levels.

| | |
|---|---|
| **The art** | `templates/platformer/source/levels.h` — `LEVELS[LEVEL_COUNT][LEVEL_H]`, one string per row |
| **How many** | `LEVEL_COUNT` in `config.h` — and `LEVELS` must have at least that many rows |
| **The loader** | `templates/platformer/source/levels.c` — `level_load()` |
| **Caught by** | `test/platformer/test_levels.c` |

The glyphs are `#` solid, `o` coin, `X` hazard, `E` exit, `P` the player start
(exactly one), `B` the boss, space empty. Every row must be exactly `LEVEL_W`
characters and row 0 must be all `#` — the HUD is drawn over it, so anything
placed there is invisible.

The check that will save you: **a flood fill from `P` must reach the exit**
(`test_every_level_can_be_finished()`). An unclearable level is invisible
otherwise — nothing crashes, and you find out by playing to level five and
losing three lives to a wall. Its own comment is explicit that the model is
generous, so a pass means "not walled off", never "fun".

Keep inside the jump: a two-tile climb and three-tile gaps, as
`templates/README.md` explains. The boss level has a `B` and no `E`; an
ordinary level is the reverse, and `test_boss_level_and_ordinary_levels_do_not_drift()`
keeps them from blurring.

## 8. Change the scoring

| | |
|---|---|
| **The awards** | `config.h` — `*_SCORE`, `SCORE_PER_SECOND_LEFT`, `ALL_COINS_BONUS` (`platformer`) |
| **The adding** | `run_add_score()` in `templates/<t>/source/run.c` |
| **The multiplier** | `run_combo_multiplier()` (`pointer-shooter`), `run_multiplier()` (`top-down`) — `COMBO_*` / `STREAK_*` in `config.h` |
| **Caught by** | `test/<t>/test_run.c` |

**Do not change how `run_add_score()` adds.** It compares against the headroom
rather than adding into a wider type, because `long` is 32 bits on
`powerpc-eabi` — the same width as `int`. The obvious version overflows to a
negative number, sails past the `> max` test, and the player's score goes
*backwards*. The host cannot catch that regression (this machine's `long` is 64
bits), which is exactly why the form is chosen to be right at either width.
`CLAUDE.md` has the standing rule.

If you raise the awards, check the ceiling still holds: `test_run.c` computes
what a perfect run scores and asserts it fits the save format. `top-down`'s
currently peaks at 188,260 against a limit of 9,999,999.

## 9. Add or change a timer

| | |
|---|---|
| **The clock** | `*_SECONDS_BASE` and `*_SECONDS_PER_*` in `config.h`; `BOSS_SECONDS_BONUS` / `BOSS_ROUND_BONUS_SECONDS` |
| **Reading it** | `run_seconds_left()` in `templates/<t>/source/run.c` |
| **Counting down** | `playing_update()` in `templates/<t>/source/main.c` — `if (--run.timer <= 0)` |
| **Caught by** | `test/<t>/test_run.c` `test_counters_never_go_negative()` |

Everything is measured in **frames**, with `FRAMES_PER_SECOND` the only
converter — because `GRRLIB_Render()` both flips the buffer and waits for
vsync, so the frame *is* the clock. Never add a `VIDEO_WaitVSync()`: it would
halve the frame rate and every timer in the game would run at half speed.

`run_seconds_left()` reads a negative clock as zero. The timer genuinely does go
negative for the frame between expiring and the stage restarting, and `-30/60`
truncates to `0` in C — so a test using a value under one second would pass with
no guard at all.

## 10. Make it easier or harder

| | |
|---|---|
| **Lives** | `LIVES_START` in `config.h` |
| **Forgiveness** | `COYOTE_FRAMES`, `JUMP_BUFFER_FRAMES`, `JUMP_CUT` (`platformer`) |
| **Mercy after a hit** | `HURT_FRAMES` (`platformer`, `top-down`); `BOSS_STUN_FRAMES` (`platformer`) |
| **Spawn fairness** | `SPAWN_CLEARANCE` (`top-down`) |
| **Boss length** | `BOSS_STOMPS` (`platformer`), `BOSS_HP_BASE`/`BOSS_HP_PER_BOSS` (`pointer-shooter`) |

`COYOTE_FRAMES` and `JUMP_BUFFER_FRAMES` are the two that decide whether the
platformer feels broken. Without them a jump pressed a frame late or a frame
early is silently swallowed, and players blame themselves rather than the game.
`test_physics.c` holds both: the window must work, and it must **expire** —
coyote time that never runs out is flight.

`SPAWN_CLEARANCE` is the most load-bearing number in `top-down`. It is how far
from the player a new enemy must appear, measured centre to centre; drop it and
an enemy can materialise on top of you, which costs a life that could not be
avoided and reads as the game cheating. `test_spawn.c` checks the rule
end-to-end over whole simulated stages, with the player as the first entry in
the avoid list so a truncated list still contains the box that matters.

---

## Before you ship a change

```bash
make test                                   # the 28,934 checks, about a second
./toolchain/build.sh templates/<t>          # zero warnings expected
./scripts/check-config-constants.sh         # every constant must still be read
python3 scripts/config-sweep.py <t>         # if you moved a feel constant
xcrun clang-format -i templates/<t>/source/*.c templates/<t>/source/*.h
```

`check-config-constants.sh` exists because a constant nothing reads is worse
than a missing one: somebody tunes it, nothing happens, and they stop trusting
the file. It caught exactly that during development.

And the thing no script can do for you: **play it.** None of these three
templates has been played, in Dolphin or on hardware — see the last section of
`templates/README.md`. Every claim in these two documents about *correctness*
is backed by a test; every claim about *feel* is an intention.


---

## The rules

These are from the repository's CLAUDE.md and they bind what you write.

# CLAUDE.md — Retro Forge

**Mission:** an IDE for classic consoles with an AI pair — prompt in, a
playable game out, and the generated source is ALWAYS visible, editable and
rebuildable by the user; never a black box.

The product is **console-neutral**. Wii, GameCube, PS1, GBA and PSP all ship
eventually; the Wii target is built FIRST because its toolchain is the
easiest, not because the product is about the Wii. **Name nothing "Wii
Forge."** No name, directory, class, package, env var, UI string or commit
message treats the Wii as the product.

Read this file before touching anything. It is the memory every session
starts from.

## Language rules

| Area | Language | Build |
|---|---|---|
| Console game code | **C (C99)** | GNU Make |
| Build & packaging scripts | **bash** | — |
| Asset generators | **Python 3** | — |
| `forge/`, `server/`, `cli/`, `mcp/` | **Node.js 20+, plain JavaScript, ES modules** | none |
| Front end | plain **HTML/CSS/JS** | none |
| API spec | **YAML** | — |

**Never introduce another language, framework or build step without asking.**

### TypeScript is STRICTLY BANNED

- No `.ts`, `.tsx` or `.mts` files.
- No `tsconfig.json`.
- No `typescript`, `ts-node` or `tsx` package in any `package.json`.
- No transpile or build step of any kind.

JSDoc comments for editor hints are fine — that is the supported way to get
type checking in an editor here. Third-party packages that happen to be
written in TypeScript are used through their published JavaScript; the ban is
on **code in this repo**, not on dependencies.

## Hard rules

- **The SD package is the default output.** SD card is the medium every
  softmodded Wii can already run. Disc images are a collector's edition for
  drive-modded consoles, never the main path.
- **Original content only.** No Nintendo (or Sony, Sega, anyone's) characters,
  names, assets or SDK files, ever. Open-source toolchains only. This is a
  legal boundary, not a style preference — it holds in generated games, in
  prompts, in test fixtures and in documentation.
- **Never let a session end with a broken build.**
- **Never code against a libogc/GRRLIB/SDK API from memory.** Read the
  installed headers (`$DEVKITPRO/libogc/include`, the container's copy) or the
  official docs first. An invented function signature that happens to compile
  is worse than one that does not.
- **Never assume a C type's width: the host is not the target.** `long` is 32
  bits on `powerpc-eabi` and 64 bits on the dev machine, so arithmetic that
  leans on a "wider" type is broken *only on the console* — where `make test`
  cannot reach it and `-Wall -Wextra -Werror` says nothing, because the code is
  legal at every width. Prefer forms that are correct at any width (compare
  against the headroom rather than adding into a bigger type); when a width
  genuinely matters, prove it through the cross compiler rather than recalling
  it — `typedef char a[(sizeof(long) == 4) ? 1 : -1];` needs no emulator. This
  cost a real bug in Prompt 12: a score clamp overflowed negative and the
  player's score went backwards.

## Constraints for this run

1. **Edit only files in this directory.** Not `../../templates/`, not
   `../../test/`, nothing above you. A change to the shared engine would land
   in every game in the repo, and the run is aborted if you make one.
2. **Do not run a build.** You have no shell on purpose. When you finish, forge
   compiles this game in the toolchain container; if it fails you will be called
   again with the compiler output and asked to fix it.
3. **Never invent a libogc, GRRLIB or asndlib signature.** Read the header. An
   invented call that happens to compile is worse than one that does not.
4. **Keep every file under 500 lines** and keep the file split the template has:
   `config.h` holds the feel constants, `hud.c` holds every pixel, `main.c`
   holds the rules.
5. **Do not assume a C type's width.** `long` is 32 bits on `powerpc-eabi`
   and 64 on the machine this will be tested on, so arithmetic that leans on a
   wider type is broken only on the console, where no test here can reach it.
   Compare against the headroom instead of adding into a bigger type.
6. **Original content only.** No existing game's characters, names or assets --
   not in the code, not in strings, not in comments. The person's prompt may
   name something copyrighted; make the thing they are describing without using
   the name. This is a legal boundary, not a style preference.
7. **The game must still be a whole game**: title screen, rising difficulty, a
   boss, a win ending and a lose ending, lives, looping music, a high score that
   survives power-off, and more than fifteen minutes of play before it repeats.
   The template has all of that. Do not remove any of it to make room.

## When you are done

Say in one or two sentences what you changed and which files you touched.
Nothing else reads your reply -- it goes into `forge-log.md` for the person who
typed the prompt.
``````
</details>

**Returned** -- exit 0 - 766.6s - $4.9746 - 47 turns - session fcb818b9-8d5d-4412-91af-9141590f1f99

**What it said:**

``````text
I've hit the session's spend limit before finishing, so I must report honestly: **this game does not currently compile.** The reshape from *top-down* into Pong-with-sharks is about two-thirds written.

**What is done** — `source/config.h` (rewritten: pool geometry, player lane, ball pace/angle caps, rival pod curve, ocean palette), `source/ball.h` + `source/ball.c` (new: serve, wall bounce, goal-line crossing, and the bite that sets the ball's angle from where on a shark's body it struck, capped below `RUN_SPEED` so no save is impossible), `source/stages.h` + `source/stages.c` (rounds are first-to-N goals; the target doubles as the apex shark's HP; ball pace now part of the curve; the five behaviours renamed to shark types with the "every round introduces a new one" table kept), `source/arena.h` + `source/arena.c` (player lane and rival water, so neither side can park on the other's goal), and `source/enemy.c` + `source/enemy.h` (the five behaviours now home on the **ball**, not the player, and are clamped to their own half; sharks are longer than tall).

**What is not done** — `source/run.h`/`run.c` (needs the `Ball`, a `conceded` counter, and `spec.pickups` → `spec.goals`), `source/spawn.h`/`spawn.c` (pickups removed, sharks placed in the rival water clear of the ball), `source/hud.c` (shark and ball drawing, pool with goal mouths, new copy) and `source/main.c` (the serve/rally/goal/concede rules). Until those land the build fails — `spec.pickups`, `Pickup`, `PICKUPS_ON_SCREEN` and `ENEMY_*` no longer exist.

The design the remaining files need: your shark patrols a lane on the left goal line, the rival pod defends the right; a goal is the ball leaving through their line (and a hit on the apex shark on every third round), conceding `spec.goals` times loses the round and a life. Lives, clocks (20m04s total, unchanged), music, both endings and the SD high score are all untouched and intact.
``````

---

## 2. toolchain/build.sh -- attempt 1

- **At:** 2026-10-17T00:10:12Z
- **Result:** FAILED in 2.4s

``````text
build.sh: compiling pong-but-the-paddles-are-sharks in retroforge/wii-toolchain:dev

build.sh: BUILD FAILED for pong-but-the-paddles-are-sharks (make exited 2)
build.sh: last 400 lines of compiler output:
---------------------------------------------------------------
arena.c
ball.c
enemy.c
hud.c
In file included from /work/games/pong-but-the-paddles-are-sharks/source/hud.h:14,
                 from /work/games/pong-but-the-paddles-are-sharks/source/hud.c:1:
/work/games/pong-but-the-paddles-are-sharks/source/run.h:31:19: error: 'MAX_ENEMY_SLOTS' undeclared here (not in a function); did you mean 'MAX_SHARK_SLOTS'?
   31 |     Enemy enemies[MAX_ENEMY_SLOTS];
      |                   ^~~~~~~~~~~~~~~
      |                   MAX_SHARK_SLOTS
/work/games/pong-but-the-paddles-are-sharks/source/run.h:32:5: error: unknown type name 'Pickup'
   32 |     Pickup pickups[PICKUPS_ON_SCREEN];
      |     ^~~~~~
/work/games/pong-but-the-paddles-are-sharks/source/run.h:32:20: error: 'PICKUPS_ON_SCREEN' undeclared here (not in a function)
   32 |     Pickup pickups[PICKUPS_ON_SCREEN];
      |                    ^~~~~~~~~~~~~~~~~
/work/games/pong-but-the-paddles-are-sharks/source/hud.c: In function 'draw_arena':
/work/games/pong-but-the-paddles-are-sharks/source/hud.c:19:42: error: 'COL_ARENA_FLOOR' undeclared (first use in this function)
   19 |     GRRLIB_Rectangle(a.x, a.y, a.w, a.h, COL_ARENA_FLOOR, true);
      |                                          ^~~~~~~~~~~~~~~
/work/games/pong-but-the-paddles-are-sharks/source/hud.c:19:42: note: each undeclared identifier is reported only once for each function it appears in
/work/games/pong-but-the-paddles-are-sharks/source/hud.c:22:42: error: 'COL_ARENA_EDGE' undeclared (first use in this function)
   22 |     GRRLIB_Rectangle(a.x, a.y, a.w, a.h, COL_ARENA_EDGE, false);
      |                                          ^~~~~~~~~~~~~~
/work/games/pong-but-the-paddles-are-sharks/source/hud.c: In function 'draw_pickups':
/work/games/pong-but-the-paddles-are-sharks/source/hud.c:34:23: error: 'COL_PICKUP' undeclared (first use in this function)
   34 |                       COL_PICKUP, true);
      |                       ^~~~~~~~~~
/work/games/pong-but-the-paddles-are-sharks/source/hud.c: In function 'draw_hud_band':
/work/games/pong-but-the-paddles-are-sharks/source/hud.c:88:61: error: 'COL_ARENA_EDGE' undeclared (first use in this function)
   88 |             GRRLIB_Rectangle(x, 26, BOSS_BAR_W, BOSS_BAR_H, COL_ARENA_EDGE,
      |                                                             ^~~~~~~~~~~~~~
/work/games/pong-but-the-paddles-are-sharks/source/hud.c:95:48: error: 'COL_PICKUP' undeclared (first use in this function)
   95 |         text_draw_centred(r->screen_w / 2, 26, COL_PICKUP, 1.0f, "LEFT %d",
      |                                                ^~~~~~~~~~
make[1]: *** [/opt/devkitpro/devkitPPC/base_rules:21: hud.o] Error 1
make: *** [Makefile:113: build] Error 2
---------------------------------------------------------------
``````

---

## 3. claude -p -- repair 1 of 3

- **At:** 2026-10-17T00:20:18Z
- **Working directory:** `games/pong-but-the-paddles-are-sharks`
- **Command:** ``````text
claude -p <7767 bytes of instructions> --output-format json --permission-mode acceptEdits --tools Read,Write,Edit,Glob,Grep --add-dir /Users/lindenclarke/repos/retroforge/templates --max-budget-usd 5
``````

<details>
<summary>Instructions as sent (7767 bytes)</summary>

``````markdown
# This game does not compile

You just edited the Wii game in this directory, to make it into:

> pong but the paddles are sharks

forge then compiled it with `toolchain/build.sh` in the devkitPPC container,
and the build failed. This is repair attempt 1 of 3.

## What the compiler said

```
build.sh: compiling pong-but-the-paddles-are-sharks in retroforge/wii-toolchain:dev

build.sh: BUILD FAILED for pong-but-the-paddles-are-sharks (make exited 2)
build.sh: last 400 lines of compiler output:
---------------------------------------------------------------
arena.c
ball.c
enemy.c
hud.c
In file included from /work/games/pong-but-the-paddles-are-sharks/source/hud.h:14,
                 from /work/games/pong-but-the-paddles-are-sharks/source/hud.c:1:
/work/games/pong-but-the-paddles-are-sharks/source/run.h:31:19: error: 'MAX_ENEMY_SLOTS' undeclared here (not in a function); did you mean 'MAX_SHARK_SLOTS'?
   31 |     Enemy enemies[MAX_ENEMY_SLOTS];
      |                   ^~~~~~~~~~~~~~~
      |                   MAX_SHARK_SLOTS
/work/games/pong-but-the-paddles-are-sharks/source/run.h:32:5: error: unknown type name 'Pickup'
   32 |     Pickup pickups[PICKUPS_ON_SCREEN];
      |     ^~~~~~
/work/games/pong-but-the-paddles-are-sharks/source/run.h:32:20: error: 'PICKUPS_ON_SCREEN' undeclared here (not in a function)
   32 |     Pickup pickups[PICKUPS_ON_SCREEN];
      |                    ^~~~~~~~~~~~~~~~~
/work/games/pong-but-the-paddles-are-sharks/source/hud.c: In function 'draw_arena':
/work/games/pong-but-the-paddles-are-sharks/source/hud.c:19:42: error: 'COL_ARENA_FLOOR' undeclared (first use in this function)
   19 |     GRRLIB_Rectangle(a.x, a.y, a.w, a.h, COL_ARENA_FLOOR, true);
      |                                          ^~~~~~~~~~~~~~~
/work/games/pong-but-the-paddles-are-sharks/source/hud.c:19:42: note: each undeclared identifier is reported only once for each function it appears in
/work/games/pong-but-the-paddles-are-sharks/source/hud.c:22:42: error: 'COL_ARENA_EDGE' undeclared (first use in this function)
   22 |     GRRLIB_Rectangle(a.x, a.y, a.w, a.h, COL_ARENA_EDGE, false);
      |                                          ^~~~~~~~~~~~~~
/work/games/pong-but-the-paddles-are-sharks/source/hud.c: In function 'draw_pickups':
/work/games/pong-but-the-paddles-are-sharks/source/hud.c:34:23: error: 'COL_PICKUP' undeclared (first use in this function)
   34 |                       COL_PICKUP, true);
      |                       ^~~~~~~~~~
/work/games/pong-but-the-paddles-are-sharks/source/hud.c: In function 'draw_hud_band':
/work/games/pong-but-the-paddles-are-sharks/source/hud.c:88:61: error: 'COL_ARENA_EDGE' undeclared (first use in this function)
   88 |             GRRLIB_Rectangle(x, 26, BOSS_BAR_W, BOSS_BAR_H, COL_ARENA_EDGE,
      |                                                             ^~~~~~~~~~~~~~
/work/games/pong-but-the-paddles-are-sharks/source/hud.c:95:48: error: 'COL_PICKUP' undeclared (first use in this function)
   95 |         text_draw_centred(r->screen_w / 2, 26, COL_PICKUP, 1.0f, "LEFT %d",
      |                                                ^~~~~~~~~~
make[1]: *** [/opt/devkitpro/devkitPPC/base_rules:21: hud.o] Error 1
make: *** [Makefile:113: build] Error 2
---------------------------------------------------------------
```

## What to do

Fix the build. Nothing else.

1. **Read the first error, not the last.** The later ones are usually knock-ons
   of the first, and a cascade of messages about missing types is one bad
   `#include` or one missing semicolon at the top.
2. **Make the smallest change that compiles.** Do not take the opportunity to
   restructure, rename or improve anything. A second redesign on top of a broken
   one is how a repair loop runs out of attempts.
3. **If a call does not exist, read the header** in
   `../../templates/common/` or in the container's libogc includes. Do not
   guess at a signature a second time -- a guess is probably what broke this.
4. **If your own new feature cannot be made to compile, remove it** and leave
   the game working without it. A game that builds and is less than it could be
   beats no game at all.
5. **Keep the game whole.** Do not delete the title screen, the boss, the
   endings, the lives, the music or the high score to get past an error.

Do not edit anything outside this directory, do not edit the `Makefile`, and
do not try to run a build yourself -- forge will build it again as soon as you
return.

## The rules still apply

# CLAUDE.md — Retro Forge

**Mission:** an IDE for classic consoles with an AI pair — prompt in, a
playable game out, and the generated source is ALWAYS visible, editable and
rebuildable by the user; never a black box.

The product is **console-neutral**. Wii, GameCube, PS1, GBA and PSP all ship
eventually; the Wii target is built FIRST because its toolchain is the
easiest, not because the product is about the Wii. **Name nothing "Wii
Forge."** No name, directory, class, package, env var, UI string or commit
message treats the Wii as the product.

Read this file before touching anything. It is the memory every session
starts from.

## Language rules

| Area | Language | Build |
|---|---|---|
| Console game code | **C (C99)** | GNU Make |
| Build & packaging scripts | **bash** | — |
| Asset generators | **Python 3** | — |
| `forge/`, `server/`, `cli/`, `mcp/` | **Node.js 20+, plain JavaScript, ES modules** | none |
| Front end | plain **HTML/CSS/JS** | none |
| API spec | **YAML** | — |

**Never introduce another language, framework or build step without asking.**

### TypeScript is STRICTLY BANNED

- No `.ts`, `.tsx` or `.mts` files.
- No `tsconfig.json`.
- No `typescript`, `ts-node` or `tsx` package in any `package.json`.
- No transpile or build step of any kind.

JSDoc comments for editor hints are fine — that is the supported way to get
type checking in an editor here. Third-party packages that happen to be
written in TypeScript are used through their published JavaScript; the ban is
on **code in this repo**, not on dependencies.

## Hard rules

- **The SD package is the default output.** SD card is the medium every
  softmodded Wii can already run. Disc images are a collector's edition for
  drive-modded consoles, never the main path.
- **Original content only.** No Nintendo (or Sony, Sega, anyone's) characters,
  names, assets or SDK files, ever. Open-source toolchains only. This is a
  legal boundary, not a style preference — it holds in generated games, in
  prompts, in test fixtures and in documentation.
- **Never let a session end with a broken build.**
- **Never code against a libogc/GRRLIB/SDK API from memory.** Read the
  installed headers (`$DEVKITPRO/libogc/include`, the container's copy) or the
  official docs first. An invented function signature that happens to compile
  is worse than one that does not.
- **Never assume a C type's width: the host is not the target.** `long` is 32
  bits on `powerpc-eabi` and 64 bits on the dev machine, so arithmetic that
  leans on a "wider" type is broken *only on the console* — where `make test`
  cannot reach it and `-Wall -Wextra -Werror` says nothing, because the code is
  legal at every width. Prefer forms that are correct at any width (compare
  against the headroom rather than adding into a bigger type); when a width
  genuinely matters, prove it through the cross compiler rather than recalling
  it — `typedef char a[(sizeof(long) == 4) ? 1 : -1];` needs no emulator. This
  cost a real bug in Prompt 12: a score clamp overflowed negative and the
  player's score went backwards.

When you are done, say in one or two sentences what was broken and what you
changed. It goes into `pong-but-the-paddles-are-sharks/forge-log.md`.
``````
</details>

**Returned** -- exit 0 - 605.6s - $4.8534 - 53 turns - session d02e4e33-c200-448d-8184-36e983b91731

**What it said:**

``````text
The repair is complete. Summary of what was wrong and what I changed:

**What was broken:** the reskin had converted `config.h`, `arena.*`, `ball.*`, `enemy.*` and `stages.*` to the shark-pong design (sharks, a pool with two waters, a ball, goals) but left `run.*`, `spawn.*`, `hud.c` and `main.c` still written against the old top-down template's API — pickups, `MAX_ENEMY_SLOTS`, `ENEMY_BOSS`, `COL_ARENA_FLOOR`, `spec.pickups`. The compiler stopped at the first of those four files (`hud.c`); the other three would have failed next.

**What I changed:** finished that conversion in the four stale files, with no redesign:

- `run.h`/`run.c` — `Pickup pickups[]` → `Ball ball`, added `lane`/`water` rects and `goals`/`conceded` counters, `MAX_ENEMY_SLOTS` → `MAX_SHARK_SLOTS`, `ENEMY_BOSS` → `SHARK_APEX`, `run_remaining()` now counts goals left.
- `spawn.*` — dropped `spawn_pickup()` (the ball is served, not spawned), the placer now keeps new sharks clear of the ball and places them in the pod's water using `SHARK_LEN`/`APEX_LEN` and `spec.max_sharks`/`shark_speed`/`apex_hp`.
- `hud.c` — the pool, both waters, the midline and the two goal lines in the colours `config.h` actually defines; the pickup circle became the ball; added a `YOU n - POD n` line and moved the apex HP bar to y=40 (bar height 10→6) so both fit the 48px band.
- `main.c` — the rally: serve, `ball_step`, sharks home on the ball inside their water, one bite a frame (yours wins ties), goal/concede handling, round won on `spec.goals`, round lost on conceding that many or on the clock. Removed the top-down contact-kills-you loop, since sharks are confined to their own water and can never touch you — lives are now spent on losing a round, which is what `HURT_FRAMES`' comment in `config.h` already described.

Title screen, apex rounds, endings, lives, music and the high score are all still wired up. **Not verified:** I did not build — per the instructions, forge rebuilds on return.
``````

---

## 4. toolchain/build.sh -- attempt 2

- **At:** 2026-10-17T00:20:21Z
- **Result:** BUILT in 2.8s
- **Output:** `dist/pong-but-the-paddles-are-sharks/boot.dol`

``````text
build.sh: compiling pong-but-the-paddles-are-sharks in retroforge/wii-toolchain:dev
enemy.c
hud.c
input.c
main.c
run.c
spawn.c
stages.c
collide.c
font8x8.c
game_state.c
hiscore.c
sound.c
sprite.c
text.c
linking ... pong-but-the-paddles-are-sharks.elf
output ... pong-but-the-paddles-are-sharks.dol
build.sh: pong-but-the-paddles-are-sharks.dol -> dist/pong-but-the-paddles-are-sharks/boot.dol (1571632 bytes)
``````

---

## 5. scripts/make-icon.sh

- **At:** 2026-10-17T00:20:22Z
- **Command:** `./scripts/make-icon.sh /Users/lindenclarke/repos/retroforge/games/pong-but-the-paddles-are-sharks PONG PADDLES SHARKS`
- **Result:** ok in 0.9s

``````text
make-icon.sh: generating 128x48 icon for "PONG PADDLES SHARKS"
make-icon.sh: /Users/lindenclarke/repos/retroforge/games/pong-but-the-paddles-are-sharks/icon.png verified 128x48 PNG (1702 bytes)
``````

---

## 6. scripts/package-sd.sh

- **At:** 2026-10-17T00:20:22Z
- **Command:** `./scripts/package-sd.sh /Users/lindenclarke/repos/retroforge/games/pong-but-the-paddles-are-sharks`
- **Result:** ok in 0.2s

``````text
package-sd.sh: verified 3 entries in /Users/lindenclarke/repos/retroforge/dist/pong-but-the-paddles-are-sharks-sd.zip
package-sd.sh: dist/pong-but-the-paddles-are-sharks-sd.zip (837210 bytes)
``````

---

## Result: FORGED

- **At:** 2026-10-17T00:20:22Z
- **Took:** 1378.8s
- **claude invocations:** 2
- **build attempts:** 2
- **Cost:** $9.8281
- **Package:** `dist/pong-but-the-paddles-are-sharks-sd.zip`
