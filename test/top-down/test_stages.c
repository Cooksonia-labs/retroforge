/*
 * test_stages.c -- the difficulty curve, checked on the host.
 *
 *     make test
 *
 * A difficulty curve is the easiest thing in a game to get wrong silently:
 * nothing crashes, the build is green, and you only find out by playing to
 * stage 9. So the REAL-GAME BAR is written down here as arithmetic --
 *
 *   - every third stage is a boss and the run ends on one;
 *   - the numbers escalate, and every clamp in config.h is reached by some
 *     stage (a floor no stage touches is a floor nothing has tested);
 *   - no two stages spawn the same set of enemy types, and every stage
 *     introduces one the stage before it did not use;
 *   - nothing can outrun the player, because a game where it can is not a
 *     dodging game, it is a countdown;
 *   - every stage is clearable -- the clock allows more pickups than the
 *     quota demands;
 *   - the clocks add up to more than fifteen minutes.
 */

#include "config.h"
#include "stages.h"
#include "test_util.h"

#define BAR_MINIMUM_SECONDS (15 * 60)

/* How much more pickup capacity a stage must have than its quota. Exactly
 * enough would mean a perfect player only just clears it. */
#define SOLVABLE_MARGIN 1.5

static int popcount_u(unsigned v)
{
    int n = 0;

    while (v) {
        n += (int) (v & 1u);
        v >>= 1;
    }
    return n;
}

static void test_the_schedule_matches_the_stage_count(void)
{
    /*
     * The guard that makes every type test below meaningful. A schedule
     * shorter than the run would make stage_types() re-serve its last row,
     * so the later stages would quietly stop introducing anything while
     * every other assertion still passed.
     *
     * At LEAST one row per stage, not exactly one -- turning STAGE_COUNT
     * down to run a shorter game is legitimate and config.h recommends it.
     */
    CHECK_MSG(stage_schedule_length() >= STAGE_COUNT,
              "stages.c's STAGE_TYPES needs at least one row per stage");

    CHECK_MSG(STAGE_COUNT % BOSS_EVERY == 0,
              "the run must end on a boss, so STAGE_COUNT must divide by "
              "BOSS_EVERY");

    CHECK_MSG(MAX_ENEMY_SLOTS >= MAX_ENEMIES_CAP + 1,
              "the array must hold a full arena of enemies plus the boss");

    CHECK_MSG(PICKUPS_ON_SCREEN >= 1,
              "with no pickups on screen there is nothing to collect");
}

static void test_boss_cadence(void)
{
    int bosses = 0;

    for (int s = 1; s <= STAGE_COUNT; s++) {
        const StageSpec spec = stage_spec(s);
        const bool want_boss = (s % BOSS_EVERY) == 0;

        CHECK(spec.is_boss == want_boss);
        CHECK(stage_is_boss(s) == want_boss);

        if (want_boss) {
            bosses++;
            /* The quota IS the boss's HP: one verb for the whole game. If
             * these ever drift apart, the HUD's progress bar and the stage's
             * clear condition stop agreeing. */
            CHECK_MSG(spec.boss_hp == spec.pickups,
                      "a boss's HP is the stage's pickup quota");
            CHECK(spec.boss_hp > 1);
        } else {
            CHECK_MSG(spec.boss_hp == 0, "no boss, no boss HP");
        }
        CHECK(spec.pickups > 0);
    }

    CHECK(bosses == STAGE_COUNT / BOSS_EVERY);
    CHECK_MSG(stage_spec(STAGE_COUNT).is_boss, "the climax is a boss stage");
    CHECK(!stage_is_boss(1));
}

static void test_the_curve_escalates(void)
{
    StageSpec previous = stage_spec(1);

    CHECK_NEAR(previous.enemy_speed, ENEMY_SPEED_BASE, 0.001);
    CHECK(previous.pickups == PICKUPS_BASE);
    CHECK(previous.max_enemies == MAX_ENEMIES_BASE);
    CHECK(previous.spawn_frames == ENEMY_SPAWN_FRAMES_BASE);

    for (int s = 2; s <= STAGE_COUNT; s++) {
        const StageSpec spec = stage_spec(s);

        /* Speed and the quota have no clamp, so they must rise every single
         * stage. The rest only have to not go backwards -- they reach their
         * limits late on, which is the point of having limits. */
        CHECK_MSG(spec.enemy_speed > previous.enemy_speed,
                  "enemies get faster every stage");
        CHECK_MSG(spec.pickups > previous.pickups,
                  "and every stage asks for more pickups");
        CHECK(spec.spawn_frames <= previous.spawn_frames);
        CHECK(spec.max_enemies >= previous.max_enemies);
        CHECK(spec.stage_frames > 0);

        previous = spec;
    }

    const StageSpec first = stage_spec(1), last = stage_spec(STAGE_COUNT);
    CHECK(last.spawn_frames < first.spawn_frames);
    CHECK(last.max_enemies > first.max_enemies);
}

static void test_nothing_can_outrun_the_player(void)
{
    /*
     * The invariant that decides whether this is a game or a countdown. If
     * an enemy is faster than RUN_SPEED then at some point no amount of
     * skill helps -- and because the speed rises every stage, that cliff
     * arrives silently at whichever stage crosses it.
     */
    for (int s = 1; s <= STAGE_COUNT; s++) {
        const StageSpec spec = stage_spec(s);

        CHECK_MSG(spec.enemy_speed < RUN_SPEED,
                  "an ordinary enemy must never be faster than the player");
        CHECK_MSG(spec.enemy_speed * BOSS_SPEED_FACTOR < RUN_SPEED,
                  "nor the boss");
    }

    /*
     * And the margin at the hardest stage is still real, not a rounding
     * error: a chase you win by 0.01 pixels a frame is not a chase.
     *
     * MEASURED AS A FRACTION OF THE PLAYER'S SPEED, not in pixels, and that
     * is what makes this assertion mean the same thing on five screens.
     *
     * It used to read `RUN_SPEED - hardest > 0.5f`. Half a pixel per frame is
     * a sensible floor at 640x480 and nonsense at 240x160: the GBA port scales
     * every distance and every speed by a third, so its margin is 0.36 px/frame
     * -- proportionally IDENTICAL to the Wii's 1.04 of 3.4, and a third of the
     * absolute figure. The check failed the moment the GBA's config.h was
     * compiled against it, which is exactly what the tdgba_ group exists to
     * do, and the number it was failing was the test's rather than the port's.
     *
     * A fraction is also the better statement of the invariant. What makes a
     * chase winnable is how much faster the player is than the thing chasing
     * them, which is a ratio; the pixel count that ratio works out to is a
     * fact about the screen. All five targets sit at ~31%, comfortably clear
     * of this floor.
     */
    const float hardest = stage_spec(STAGE_COUNT).enemy_speed;
    CHECK_MSG((RUN_SPEED - hardest) / RUN_SPEED > 0.25f,
              "the player must keep a usable speed margin at the last stage");

    /* The boss is slower than the stage's ordinary enemies, which is what
     * makes a boss stage about routing rather than reflexes. */
    CHECK(BOSS_SPEED_FACTOR < 1.0f);
}

static void test_limits_are_reached_and_respected(void)
{
    bool spawn_floor_hit = false;
    bool enemy_cap_hit = false;

    for (int s = 1; s <= STAGE_COUNT; s++) {
        const StageSpec spec = stage_spec(s);

        CHECK(spec.spawn_frames >= ENEMY_SPAWN_FRAMES_MIN);
        CHECK(spec.max_enemies <= MAX_ENEMIES_CAP);
        CHECK(spec.max_enemies < MAX_ENEMY_SLOTS);

        if (spec.spawn_frames == ENEMY_SPAWN_FRAMES_MIN) {
            spawn_floor_hit = true;
        }
        if (spec.max_enemies == MAX_ENEMIES_CAP) {
            enemy_cap_hit = true;
        }
    }

    /*
     * Whether a clamp is reachable is a property of the run LENGTH, not of
     * the curve: config.h recommends turning STAGE_COUNT down to 3 to reach
     * the ending quickly, and three stages never reach these limits. So each
     * is asserted only when the raw formula actually crosses it -- a real
     * gate at the shipped length, honestly vacuous at a short one. What is
     * NOT acceptable is going quiet: a skipped check that prints nothing is
     * indistinguishable from a passing one.
     */
    const int steps = STAGE_COUNT - 1;
    const bool spawn_floor_reachable =
        ENEMY_SPAWN_FRAMES_BASE - ENEMY_SPAWN_FRAMES_QUICKEN * steps <
        ENEMY_SPAWN_FRAMES_MIN;
    const bool enemy_cap_reachable =
        MAX_ENEMIES_BASE + steps / MAX_ENEMIES_EVERY > MAX_ENEMIES_CAP;

    if (spawn_floor_reachable) {
        CHECK_MSG(spawn_floor_hit,
                  "some stage must reach ENEMY_SPAWN_FRAMES_MIN");
    } else {
        printf("  note: ENEMY_SPAWN_FRAMES_MIN is out of reach in %d "
               "stages; floor not covered\n",
               STAGE_COUNT);
    }

    if (enemy_cap_reachable) {
        CHECK_MSG(enemy_cap_hit, "some stage must reach MAX_ENEMIES_CAP");
    } else {
        printf("  note: MAX_ENEMIES_CAP is out of reach in %d stages; cap "
               "not covered\n",
               STAGE_COUNT);
    }

    /* At the shipped length both must be live, or the clamps are decoration
     * and the conditionals above have turned this into a no-op. */
    if (STAGE_COUNT >= 12) {
        CHECK_MSG(spawn_floor_reachable && enemy_cap_reachable,
                  "a full-length run must exercise every clamp in config.h");
    }
}

static void test_every_stage_is_clearable(void)
{
    for (int s = 1; s <= STAGE_COUNT; s++) {
        const StageSpec spec = stage_spec(s);
        const double chances =
            (double) spec.stage_frames / (double) PICKUP_SPAWN_FRAMES;

        /* A stage that asks for more pickups than it can put in the arena
         * during its clock is unclearable, and the symptom in play is a
         * stage that eats every remaining life for no visible reason. */
        CHECK_MSG(chances >= (double) spec.pickups * SOLVABLE_MARGIN,
                  "the clock must allow comfortably more pickups than the "
                  "quota demands");
    }
}

static void test_the_run_is_long_enough(void)
{
    const int total = stage_total_seconds();

    CHECK_MSG(total >= BAR_MINIMUM_SECONDS,
              "the REAL-GAME BAR asks for fifteen minutes of play");

    for (int s = 2; s <= STAGE_COUNT; s++) {
        CHECK_MSG(stage_spec(s).stage_frames > stage_spec(s - 1).stage_frames ||
                      stage_is_boss(s - 1),
                  "later stages get more time, because they ask for more");
    }

    /* Guard the guard: one stage would make the sum meaningless. */
    CHECK(STAGE_COUNT >= 3);
}

static void test_enemy_types_are_distinct_per_stage(void)
{
    for (int a = 1; a <= STAGE_COUNT; a++) {
        const unsigned mask = stage_types(a);

        CHECK_MSG(mask != 0, "every stage needs at least one enemy type");
        CHECK_MSG((mask & ENEMY_BIT(ENEMY_BOSS)) == 0,
                  "ENEMY_BOSS is never handed to an ordinary enemy");

        for (int b = a + 1; b <= STAGE_COUNT; b++) {
            CHECK_MSG(mask != stage_types(b),
                      "no two stages may spawn the same set of types");
        }
    }
}

static void test_each_stage_introduces_something_new(void)
{
    for (int s = 2; s <= STAGE_COUNT; s++) {
        const unsigned previous = stage_types(s - 1);
        const unsigned current = stage_types(s);

        /* "Stages advance with new enemy types" is the prompt's wording and
         * this is what it means: escalating numbers alone would be the same
         * stage played faster. */
        CHECK_MSG((current & ~previous) != 0,
                  "each stage must use a type the one before it did not");
    }

    /* The last stage should feel like everything at once -- a statement
     * about the SHIPPED schedule, so scoped like the clamps above. */
    if (STAGE_COUNT >= 12) {
        CHECK_MSG(popcount_u(stage_types(STAGE_COUNT)) == ENEMY_BOSS,
                  "the climax stage uses every ordinary enemy type");
    } else {
        printf("  note: the climax-uses-everything check needs the full "
               "schedule; STAGE_COUNT is %d\n",
               STAGE_COUNT);
    }

    /* And stage 1 teaches one thing only. */
    CHECK_MSG(popcount_u(stage_types(1)) == 1,
              "stage 1 introduces a single enemy type");
    CHECK(stage_types(1) == ENEMY_BIT(ENEMY_CHASER));
}

static void test_pick_enemy_only_returns_allowed_types(void)
{
    for (int s = 1; s <= STAGE_COUNT; s++) {
        const unsigned allowed = stage_types(s);
        unsigned seen = 0;

        for (int roll = 0; roll < 32; roll++) {
            const EnemyType t = stage_pick_enemy(s, roll);

            CHECK(t >= 0 && t < ENEMY_BOSS);
            CHECK_MSG((allowed & ENEMY_BIT(t)) != 0,
                      "picked a type this stage does not allow");
            seen |= ENEMY_BIT(t);
        }

        CHECK_MSG(seen == allowed, "every allowed type must be reachable");
    }

    /* A negative roll is a caller bug, not a crash. */
    const EnemyType t = stage_pick_enemy(1, -7);
    CHECK((stage_types(1) & ENEMY_BIT(t)) != 0);
}

static void test_out_of_range_stages_clamp(void)
{
    const StageSpec first = stage_spec(1), last = stage_spec(STAGE_COUNT);

    CHECK(stage_spec(0).stage == 1);
    CHECK(stage_spec(-99).stage == 1);
    CHECK(stage_spec(STAGE_COUNT + 1).stage == STAGE_COUNT);
    CHECK(stage_spec(100000).stage == STAGE_COUNT);

    /* Clamping to the hardest stage, never to an empty one: a spec with no
     * pickups could never be cleared. */
    CHECK(stage_spec(STAGE_COUNT + 50).pickups == last.pickups);
    CHECK(stage_spec(-1).pickups == first.pickups);
    CHECK(stage_spec(STAGE_COUNT + 50).pickups > 0);

    CHECK(stage_is_boss(0) == stage_is_boss(1));
    CHECK(stage_is_boss(STAGE_COUNT + BOSS_EVERY) ==
          stage_is_boss(STAGE_COUNT));
    CHECK(stage_types(STAGE_COUNT + 5) == stage_types(STAGE_COUNT));
}

int main(void)
{
    test_the_schedule_matches_the_stage_count();
    test_boss_cadence();
    test_the_curve_escalates();
    test_nothing_can_outrun_the_player();
    test_limits_are_reached_and_respected();
    test_every_stage_is_clearable();
    test_the_run_is_long_enough();
    test_enemy_types_are_distinct_per_stage();
    test_each_stage_introduces_something_new();
    test_pick_enemy_only_returns_allowed_types();
    test_out_of_range_stages_clamp();

    return test_report("top-down/stages");
}
