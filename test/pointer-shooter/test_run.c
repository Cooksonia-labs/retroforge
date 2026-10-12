/*
 * test_run.c -- the run's arithmetic, on the host.
 *
 *     make test
 *
 * Small sums, but two of them can lose a player's high score without
 * anything looking wrong: the combo multiplier (uncapped, it makes a late
 * wave worth a meaningless number) and the score clamp. A score above
 * HISCORE_SCORE_MAX is refused by the save format, so an unclamped score would
 * fail to save at exactly the moment it was worth saving -- a game that
 * silently stops recording your best runs once you get good at it.
 *
 * ONE THING THIS FILE CANNOT CHECK. run_add_score() compares against the
 * headroom rather than adding into a `long` and clamping afterwards,
 * because powerpc-eabi's long is 32 bits -- verified by compiling a
 * static assertion with the real cross compiler, not assumed:
 *
 *     $ powerpc-eabi-gcc -c widths.c      # sizeof(long) == 4 compiles
 *
 * This host's long is 64 bits, so the add-then-clamp version works here
 * and the mutation that reintroduces it survives every assertion below.
 * The headroom form is used precisely because it cannot be wrong at
 * either width: a bug reachable only on the console is one no host suite
 * will ever find for you.
 */

#include "config.h"
#include "run.h"
#include "test_util.h"

#include <limits.h>
#include <stddef.h>
#include <string.h>

static Run fresh_run(void)
{
    Run r;

    memset(&r, 0, sizeof(r));
    r.screen_w = 640.0f;
    r.screen_h = 480.0f;
    r.arena = arena_make(r.screen_w, r.screen_h);
    r.spec = wave_spec(1);
    r.lives = LIVES_START;
    return r;
}

static void test_combo_multiplier_steps_and_caps(void)
{
    Run r = fresh_run();

    /* No combo is a multiplier of one, not of zero -- a zero would make
     * every early kill worth nothing. */
    r.combo = 0;
    CHECK(run_combo_multiplier(&r) == 1);

    r.combo = COMBO_STEP - 1;
    CHECK_MSG(run_combo_multiplier(&r) == 1,
              "the step must be reached, not merely approached");

    r.combo = COMBO_STEP;
    CHECK(run_combo_multiplier(&r) == 2);

    r.combo = COMBO_STEP * 2;
    CHECK(run_combo_multiplier(&r) == 3);

    /* The cap: a player who never misses must not reach a silly number. */
    r.combo = COMBO_STEP * COMBO_MAX;
    CHECK(run_combo_multiplier(&r) == 1 + COMBO_MAX);

    r.combo = COMBO_STEP * COMBO_MAX * 100;
    CHECK_MSG(run_combo_multiplier(&r) == 1 + COMBO_MAX,
              "the multiplier is capped at COMBO_MAX");

    /* Monotonic the whole way: no step may go backwards. */
    int previous = 1;
    for (int combo = 0; combo < COMBO_STEP * (COMBO_MAX + 4); combo++) {
        r.combo = combo;
        const int m = run_combo_multiplier(&r);

        CHECK(m >= previous);
        CHECK(m >= 1 && m <= 1 + COMBO_MAX);
        previous = m;
    }
}

static void test_score_is_clamped_to_what_can_be_saved(void)
{
    Run r = fresh_run();

    run_add_score(&r, 100);
    CHECK(r.score == 100);

    run_add_score(&r, 250);
    CHECK(r.score == 350);

    /* Nothing may take the score down: a negative award would be a silent
     * way to lose a high score. */
    run_add_score(&r, 0);
    CHECK(r.score == 350);
    run_add_score(&r, -1000);
    CHECK_MSG(r.score == 350, "points never go backwards");

    /* The clamp, approached and then overshot by a lot. The overshoot is
     * the realistic case: SCORE_BOSS_BONUS times a late wave is a big
     * number to add to an already-high score. */
    r.score = HISCORE_SCORE_MAX - 10;
    run_add_score(&r, 5);
    CHECK(r.score == HISCORE_SCORE_MAX - 5);

    run_add_score(&r, 1000000);
    CHECK_MSG(r.score == HISCORE_SCORE_MAX,
              "the score stops at HISCORE_SCORE_MAX");

    /*
     * Big enough to actually overflow a 32-bit int once the score is added
     * to it -- which is the whole point. HISCORE_SCORE_MAX + 2,000,000,000
     * still fits in an int, so that award proves nothing; INT_MAX does not, and
     * an implementation that adds first and clamps afterwards wraps to a
     * negative number, sails past the clamp, and the score goes backwards.
     *
     * powerpc-eabi's long is 32 bits too, so widening to long is not a fix
     * on this target. Checking the headroom before adding is.
     */
    r.score = HISCORE_SCORE_MAX;
    run_add_score(&r, INT_MAX);
    CHECK_MSG(r.score == HISCORE_SCORE_MAX,
              "a huge award must not overflow past the clamp into a "
              "negative score");
    CHECK(r.score > 0);

    r.score = HISCORE_SCORE_MAX - 1;
    run_add_score(&r, INT_MAX);
    CHECK(r.score == HISCORE_SCORE_MAX);

    r.score = 0;
    run_add_score(&r, INT_MAX);
    CHECK(r.score == HISCORE_SCORE_MAX);

    /* And the clamped value is one the save format will actually accept --
     * which is the entire reason the clamp exists. */
    r.score = HISCORE_SCORE_MAX;
    for (int i = 0; i < 50; i++) {
        run_add_score(&r, SCORE_BOSS_BONUS * WAVE_COUNT);
    }
    CHECK(r.score == HISCORE_SCORE_MAX);
}

static void test_targets_left_never_goes_negative(void)
{
    Run r = fresh_run();

    r.spec = wave_spec(1);
    r.destroyed = 0;
    CHECK(run_targets_left(&r) == r.spec.targets);

    r.destroyed = 2;
    CHECK(run_targets_left(&r) == r.spec.targets - 2);

    r.destroyed = r.spec.targets;
    CHECK(run_targets_left(&r) == 0);

    /* A boss wave's quota is one, and the kill that clears it can arrive in
     * the same frame as an escort's -- so overshooting is reachable, and
     * "LEFT -1" on the HUD is the visible result. */
    r.destroyed = r.spec.targets + 5;
    CHECK_MSG(run_targets_left(&r) == 0, "the HUD must never show a negative");
}

static void test_seconds_left_never_goes_negative(void)
{
    Run r = fresh_run();

    r.round_timer = 10 * FRAMES_PER_SECOND;
    CHECK(run_seconds_left(&r) == 10);

    /* Part of a second rounds down, so the clock reads 0 for the last
     * fraction rather than flicking to 1 as it expires. */
    r.round_timer = FRAMES_PER_SECOND - 1;
    CHECK(run_seconds_left(&r) == 0);

    r.round_timer = 0;
    CHECK(run_seconds_left(&r) == 0);

    /*
     * The timer is decremented before it is tested, so it really does go
     * negative for the frame between expiring and the wave restarting.
     *
     * -30 would NOT do as the test value: C truncates towards zero, so
     * -30/60 is already 0 and an implementation with no guard at all would
     * pass. It has to be more than a whole second past zero to discriminate.
     */
    r.round_timer = -(2 * FRAMES_PER_SECOND);
    CHECK_MSG(run_seconds_left(&r) == 0, "a negative clock reads as zero");
    r.round_timer = -(90 * FRAMES_PER_SECOND);
    CHECK(run_seconds_left(&r) == 0);
}

static void test_counting_targets_and_finding_the_boss(void)
{
    Run r = fresh_run();
    const WaveSpec boss_spec = wave_spec(BOSS_EVERY);

    CHECK(run_alive_targets(&r) == 0);
    CHECK_MSG(run_find_boss(&r) == NULL, "no boss on an empty field");

    r.targets[0] = target_spawn(&r.spec, r.arena, PATTERN_DRIFT, 0);
    r.targets[3] = target_spawn(&r.spec, r.arena, PATTERN_WEAVE, 1);
    CHECK(run_alive_targets(&r) == 2);
    CHECK_MSG(run_find_boss(&r) == NULL,
              "ordinary targets are not bosses, whatever slot they are in");

    r.targets[7] = target_spawn_boss(&boss_spec, r.arena);
    CHECK(run_alive_targets(&r) == 3);
    CHECK(run_find_boss(&r) == &r.targets[7]);

    /* A dead boss is not found: the health bar must disappear with it
     * rather than freeze at its last value. */
    r.targets[7].alive = false;
    CHECK(run_find_boss(&r) == NULL);
    CHECK(run_alive_targets(&r) == 2);

    /* A full field counts as full -- the spawn gate reads this, and an
     * undercount would let it overfill the array. */
    for (int i = 0; i < MAX_TARGETS; i++) {
        r.targets[i] = target_spawn(&r.spec, r.arena, PATTERN_DRIFT, i);
    }
    CHECK(run_alive_targets(&r) == MAX_TARGETS);
}

int main(void)
{
    test_combo_multiplier_steps_and_caps();
    test_score_is_clamped_to_what_can_be_saved();
    test_targets_left_never_goes_negative();
    test_seconds_left_never_goes_negative();
    test_counting_targets_and_finding_the_boss();

    return test_report("pointer-shooter/run");
}
