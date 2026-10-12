/*
 * test_wave.c -- the difficulty curve, checked on the host.
 *
 *     make test
 *
 * A difficulty curve is the easiest thing in a game to get wrong silently:
 * nothing crashes, the build is green, and you only find out by playing to
 * wave 17 in an emulator. So the REAL-GAME BAR is written down here as
 * arithmetic instead of as a claim in a commit message --
 *
 *   - the run ends on a boss, with one every BOSS_EVERY waves and nowhere
 *     else;
 *   - the numbers escalate, and every clamp in config.h is actually reached
 *     by some wave (a floor no wave touches is a floor nothing has tested);
 *   - no two waves spawn the same set of movement patterns, and every wave
 *     introduces one the wave before it did not use;
 *   - every wave is clearable -- there is time for the kills it asks for;
 *   - the wave clocks add up to more than fifteen minutes.
 */

#include "config.h"
#include "wave.h"
#include "test_util.h"

/* The bar, in seconds. */
#define BAR_MINIMUM_SECONDS (15 * 60)

/* How much more spawn capacity a wave must have than the kills it demands.
 * Exactly enough would mean a perfect player only just clears it. */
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

static void test_schedule_matches_wave_count(void)
{
    /*
     * The guard that makes every pattern test in this file meaningful. A
     * schedule shorter than the run is the bug: wave_patterns() would
     * re-serve its last row, and the later waves would quietly stop
     * introducing anything new while every assertion still passed.
     *
     * At LEAST one row per wave, not exactly one -- turning WAVE_COUNT down
     * to run a shorter game is legitimate, and config.h recommends it.
     */
    CHECK_MSG(wave_schedule_length() >= WAVE_COUNT,
              "wave.c's WAVE_PATTERNS needs at least one row per wave");

    CHECK_MSG(WAVE_COUNT % BOSS_EVERY == 0,
              "the last wave must be a boss, so WAVE_COUNT must divide by "
              "BOSS_EVERY");

    CHECK_MSG(MAX_TARGETS >= MAX_ALIVE_CAP + 1,
              "the array must hold a full screen of targets plus the boss");
}

static void test_boss_cadence(void)
{
    int bosses = 0;

    for (int w = 1; w <= WAVE_COUNT; w++) {
        const WaveSpec s = wave_spec(w);
        const bool want_boss = (w % BOSS_EVERY) == 0;

        CHECK(s.is_boss == want_boss);
        CHECK(wave_is_boss(w) == want_boss);

        if (want_boss) {
            bosses++;
            CHECK(s.boss_hp > 0);
            CHECK_MSG(s.targets == 1, "a boss wave is cleared by one kill");
        } else {
            CHECK_MSG(s.boss_hp == 0, "no boss, no boss HP");
            CHECK(s.targets > 1);
        }
    }

    CHECK(bosses == WAVE_COUNT / BOSS_EVERY);
    CHECK_MSG(wave_spec(WAVE_COUNT).is_boss, "the climax is a boss fight");
}

static void test_boss_hp_escalates(void)
{
    int previous = 0;

    for (int w = BOSS_EVERY; w <= WAVE_COUNT; w += BOSS_EVERY) {
        const int hp = wave_spec(w).boss_hp;

        CHECK(hp > previous);
        previous = hp;
    }

    CHECK(wave_spec(BOSS_EVERY).boss_hp == BOSS_HP_BASE);
}

static void test_curve_escalates(void)
{
    WaveSpec previous = wave_spec(1);

    CHECK_NEAR(previous.speed, TARGET_SPEED_BASE, 0.001);
    CHECK_NEAR(previous.size, TARGET_SIZE_BASE, 0.001);
    CHECK(previous.targets == TARGETS_BASE);
    CHECK(previous.max_alive == MAX_ALIVE_BASE);
    CHECK(previous.spawn_frames == SPAWN_FRAMES_BASE);

    for (int w = 2; w <= WAVE_COUNT; w++) {
        const WaveSpec s = wave_spec(w);

        /* Speed is the one axis with no clamp, so it is the one axis that
         * must rise on every single wave. */
        CHECK_MSG(s.speed > previous.speed, "targets get faster every wave");

        /* The rest only have to not go backwards -- they hit their floors
         * and ceilings late on, which is the point of having them. */
        CHECK(s.size <= previous.size);
        CHECK(s.spawn_frames <= previous.spawn_frames);
        CHECK(s.max_alive >= previous.max_alive);
        CHECK(s.round_frames > 0);

        previous = s;
    }

    /* And the far end of the curve is harder than the near end in every
     * respect, not merely non-decreasing. */
    const WaveSpec first = wave_spec(1), last = wave_spec(WAVE_COUNT);
    CHECK(last.size < first.size);
    CHECK(last.spawn_frames < first.spawn_frames);
    CHECK(last.max_alive > first.max_alive);
}

static void test_limits_are_reached_and_respected(void)
{
    bool size_floor_hit = false;
    bool spawn_floor_hit = false;
    bool alive_cap_hit = false;

    for (int w = 1; w <= WAVE_COUNT; w++) {
        const WaveSpec s = wave_spec(w);

        CHECK(s.size >= TARGET_SIZE_MIN);
        CHECK(s.spawn_frames >= SPAWN_FRAMES_MIN);
        CHECK(s.max_alive <= MAX_ALIVE_CAP);
        CHECK(s.max_alive < MAX_TARGETS);

        if (s.size <= TARGET_SIZE_MIN) {
            size_floor_hit = true;
        }
        if (s.spawn_frames == SPAWN_FRAMES_MIN) {
            spawn_floor_hit = true;
        }
        if (s.max_alive == MAX_ALIVE_CAP) {
            alive_cap_hit = true;
        }
    }

    /*
     * Whether a clamp is reachable at all is a property of the run LENGTH,
     * not of the curve: config.h recommends turning WAVE_COUNT down to 5 to
     * reach the ending without a twenty-minute run, and a five-wave curve
     * legitimately never shrinks a target as far as the floor.
     *
     * So each clamp is asserted reachable only when the raw formula
     * actually crosses it within WAVE_COUNT waves -- which is a real gate
     * at the shipped length and honestly vacuous at a short one. What is
     * NOT acceptable is going quiet about it: a skipped check that prints
     * nothing is indistinguishable from a passing one, so the skip says so.
     */
    const int steps = WAVE_COUNT - 1;
    const bool size_floor_reachable =
        TARGET_SIZE_BASE - TARGET_SIZE_SHRINK * (float) steps < TARGET_SIZE_MIN;
    const bool spawn_floor_reachable =
        SPAWN_FRAMES_BASE - SPAWN_FRAMES_QUICKEN * steps < SPAWN_FRAMES_MIN;
    const bool alive_cap_reachable =
        MAX_ALIVE_BASE + steps / MAX_ALIVE_EVERY > MAX_ALIVE_CAP;

    if (size_floor_reachable) {
        CHECK_MSG(size_floor_hit, "some wave must reach TARGET_SIZE_MIN");
    } else {
        printf("  note: TARGET_SIZE_MIN is out of reach in %d waves; "
               "floor not covered\n",
               WAVE_COUNT);
    }

    if (spawn_floor_reachable) {
        CHECK_MSG(spawn_floor_hit, "some wave must reach SPAWN_FRAMES_MIN");
    } else {
        printf("  note: SPAWN_FRAMES_MIN is out of reach in %d waves; "
               "floor not covered\n",
               WAVE_COUNT);
    }

    if (alive_cap_reachable) {
        CHECK_MSG(alive_cap_hit, "some wave must reach MAX_ALIVE_CAP");
    } else {
        printf("  note: MAX_ALIVE_CAP is out of reach in %d waves; "
               "cap not covered\n",
               WAVE_COUNT);
    }

    /* At the shipped length all three must be live, or the clamps above are
     * decoration. This is the check that stops the conditionals turning the
     * whole function into a no-op by accident. */
    if (WAVE_COUNT >= 20) {
        CHECK_MSG(size_floor_reachable && spawn_floor_reachable &&
                      alive_cap_reachable,
                  "a full-length run must exercise every clamp in config.h");
    }
}

static void test_every_wave_is_clearable(void)
{
    for (int w = 1; w <= WAVE_COUNT; w++) {
        const WaveSpec s = wave_spec(w);
        const double spawn_chances =
            (double) s.round_frames / (double) s.spawn_frames;

        /* A wave that asks for more kills than it can put targets on screen
         * for is unclearable, and the symptom in play is a wave that eats
         * every remaining life for no visible reason. */
        CHECK_MSG(spawn_chances >= (double) s.targets * SOLVABLE_MARGIN,
                  "the clock must allow comfortably more spawns than kills");
    }
}

static void test_run_is_long_enough(void)
{
    const int total = wave_total_round_seconds();

    CHECK_MSG(total >= BAR_MINIMUM_SECONDS,
              "the REAL-GAME BAR asks for fifteen minutes of play");

    /* Guard the guard: a WAVE_COUNT of 1 would make the sum a single wave
     * and this test would be measuring nothing. */
    CHECK(WAVE_COUNT >= 3);
}

static void test_patterns_are_distinct_per_wave(void)
{
    for (int a = 1; a <= WAVE_COUNT; a++) {
        const unsigned mask_a = wave_patterns(a);

        CHECK_MSG(mask_a != 0, "every wave needs at least one pattern");
        CHECK_MSG((mask_a & PATTERN_BIT(PATTERN_BOSS)) == 0,
                  "PATTERN_BOSS is never handed to an ordinary target");

        for (int b = a + 1; b <= WAVE_COUNT; b++) {
            CHECK_MSG(mask_a != wave_patterns(b),
                      "no two waves may spawn the same set of patterns");
        }
    }
}

static void test_each_wave_introduces_something_new(void)
{
    for (int w = 2; w <= WAVE_COUNT; w++) {
        const unsigned previous = wave_patterns(w - 1);
        const unsigned current = wave_patterns(w);

        CHECK_MSG((current & ~previous) != 0,
                  "each wave must use a pattern the one before it did not");
    }

    /* The last wave of the SHIPPED curve is the one that should feel like
     * everything at once. Like the clamp checks above, this is a statement
     * about the full-length schedule: a shortened run stops at whichever
     * row it reaches, and that is the knob working, not a defect. */
    if (WAVE_COUNT >= 20) {
        CHECK_MSG(popcount_u(wave_patterns(WAVE_COUNT)) == PATTERN_BOSS,
                  "the climax wave uses every ordinary pattern");
    } else {
        printf("  note: the climax-uses-everything check needs the full "
               "schedule; WAVE_COUNT is %d\n",
               WAVE_COUNT);
    }
}

static void test_pick_pattern_only_returns_allowed(void)
{
    for (int w = 1; w <= WAVE_COUNT; w++) {
        const unsigned allowed = wave_patterns(w);
        unsigned seen = 0;

        /* Enough rolls to cover any row: the walk is modular, so one full
         * cycle of the allowed set is all it takes. */
        for (int roll = 0; roll < 32; roll++) {
            const PatternId p = wave_pick_pattern(w, roll);

            CHECK(p >= 0 && p < PATTERN_BOSS);
            CHECK_MSG((allowed & PATTERN_BIT(p)) != 0,
                      "picked a pattern this wave does not allow");
            seen |= PATTERN_BIT(p);
        }

        CHECK_MSG(seen == allowed, "every allowed pattern must be reachable");
    }

    /* A negative roll is a caller bug, not a crash: it folds to a positive
     * one rather than indexing backwards off the list. */
    const PatternId p = wave_pick_pattern(1, -7);
    CHECK((wave_patterns(1) & PATTERN_BIT(p)) != 0);
}

static void test_out_of_range_waves_clamp(void)
{
    const WaveSpec first = wave_spec(1), last = wave_spec(WAVE_COUNT);

    CHECK(wave_spec(0).wave == 1);
    CHECK(wave_spec(-99).wave == 1);
    CHECK(wave_spec(WAVE_COUNT + 1).wave == WAVE_COUNT);
    CHECK(wave_spec(100000).wave == WAVE_COUNT);

    /* Clamping to the hardest wave, never to an empty one: a spec with no
     * targets in it could never be cleared. */
    CHECK_NEAR(wave_spec(WAVE_COUNT + 50).speed, last.speed, 0.001);
    CHECK(wave_spec(WAVE_COUNT + 50).targets == last.targets);
    CHECK(wave_spec(-1).targets == first.targets);

    CHECK(wave_is_boss(0) == wave_is_boss(1));
    CHECK(wave_is_boss(WAVE_COUNT + 5) == wave_is_boss(WAVE_COUNT));
    CHECK(wave_patterns(WAVE_COUNT + 5) == wave_patterns(WAVE_COUNT));
}

int main(void)
{
    test_schedule_matches_wave_count();
    test_boss_cadence();
    test_boss_hp_escalates();
    test_curve_escalates();
    test_limits_are_reached_and_respected();
    test_every_wave_is_clearable();
    test_run_is_long_enough();
    test_patterns_are_distinct_per_wave();
    test_each_wave_introduces_something_new();
    test_pick_pattern_only_returns_allowed();
    test_out_of_range_waves_clamp();

    return test_report("wave");
}
