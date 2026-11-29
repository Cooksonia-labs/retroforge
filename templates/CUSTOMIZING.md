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

**`stealth-3d` is NOT one of them**, and this file is sent verbatim to every
forge agent, so saying why matters: it is a Studio starter rather than a forge
template — a 3D project the plan describes in months — and nothing in this
document applies to it. It has no catalog column, cannot be matched to a
prompt, and is worked on with `forge studio` instead. See
`templates/README.md`'s section on it, and `docs/STUDIO.md`.

---

> **`top-down` splits this file in two, and the halves are not the same
> file.** That template ships for all nine consoles, so the constants that are
> the same on every one of them -- the title, the run length, frame counts,
> ratios, scores and every colour -- live in
> `templates/top-down/source/theme.h`, which each console's `config.h`
> includes. Where a row below names `config.h` for one of those, the
> `top-down` answer is `theme.h`, and editing it reskins every console the game
> was forged for rather than the Wii alone. `pointer-shooter` and `platformer`
> are Wii/GameCube only and keep everything in `config.h`.

## 1. Change the player's shape or colour

| | |
|---|---|
| **Colour** | `templates/<t>/source/config.h` — `COL_PLAYER`, and `COL_PLAYER_HURT` in `platformer` and `top-down`. **`top-down`: `templates/top-down/source/theme.h`** |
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
| **Title screen** | `templates/<t>/source/config.h` — `GAME_TITLE`. **`top-down`: `templates/top-down/source/theme.h`** |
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
| **Both consoles** | `templates/common/controls.h` — the `RF_*` names, and which native button each is |
| **Analogue stick** | `templates/top-down/source/input.c` — `input_from_dpad()` and `input_from_stick()` |
| **GameCube stick** | `templates/common/controls_math.c` — `rf_stick_from_raw()` |
| **Caught by** | `test/top-down/test_input.c` and `test/common/test_controls_math.c` |

Every button is named once in `config.h` rather than appearing as a raw console
constant in `main.c`, so swapping two controls is two lines. To invert
`top-down` vertically, exchange `MOVE_UP_BUTTON` and `MOVE_DOWN_BUTTON`.

Since Prompt 29 those names are the target-neutral `RF_*` set from
`templates/common/controls.h`, not `WPAD_BUTTON_*`. That is what lets one
`config.h` serve both consoles, and `controls.h` is where you look to see which
physical button an `RF_` name is on each one.

**`platformer` is the one to be careful with, and the shim now says why in its
own name.** Its remote is held sideways, so the D-pad axes are rotated a
quarter turn — and it uses the `RF_SIDEWAYS_*` family to say so. Before the
shim this read `RUN_LEFT_BUTTON` is `WPAD_BUTTON_UP`, which looked so much like
a typo that this paragraph existed to insist it was not. On a GameCube there is
no orientation to correct for, so `RF_SIDEWAYS_LEFT` is simply that pad's left.
`top-down` is held upright and uses `RF_UPRIGHT_*`, which is the identity
mapping on both consoles.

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
| **Its colour** | `config.h` — a `COL_ENEMY_*`, and a `case` in `enemy_colour()`. **`top-down`: the `COL_ENEMY_*` is in `theme.h`**, the `case` stays in `enemy.c` |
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
| **The knobs** | `*_BASE` and `*_PER_WAVE` / `*_PER_STAGE` / `*_PER_LEVEL` in `config.h`. **`top-down` splits them by whether they are a distance:** the speeds stay in `config.h`, the pickup quotas and the clocks are in `theme.h` |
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
| **The awards** | `config.h` — `*_SCORE`, `SCORE_PER_SECOND_LEFT`, `ALL_COINS_BONUS` (`platformer`). **`top-down`: `theme.h`** — a score is points, not pixels |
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
