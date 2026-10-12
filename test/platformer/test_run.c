/*
 * test_run.c -- the run's arithmetic, on the host.
 *
 *     make test
 *
 * Small sums, and two of them can lose a player's high score without
 * anything looking wrong. See the note in pointer-shooter's test_run.c:
 * run_add_score() compares against the headroom rather than widening to
 * `long`, because powerpc-eabi makes long 32 bits -- and THIS host's long
 * is 64 bits, so a version that adds and clamps afterwards works here and
 * fails only on the console. That mutation cannot be caught from a laptop;
 * the form is chosen to be correct at either width instead.
 */

#include "config.h"
#include "run.h"
#include "test_util.h"

#include <limits.h>
#include <string.h>

static Run fresh_run(void)
{
    Run r;

    memset(&r, 0, sizeof(r));
    r.screen_w = 640.0f;
    r.screen_h = 480.0f;
    r.lives = LIVES_START;
    CHECK(level_load(&r.level, 0));
    r.timer = r.level.time_frames;
    return r;
}

static void test_score_is_clamped_to_what_can_be_saved(void)
{
    Run r = fresh_run();

    run_add_score(&r, COIN_SCORE);
    CHECK(r.score == COIN_SCORE);

    run_add_score(&r, LEVEL_CLEAR_SCORE);
    CHECK(r.score == COIN_SCORE + LEVEL_CLEAR_SCORE);

    /* Nothing may take the score down. */
    const int before = r.score;
    run_add_score(&r, 0);
    run_add_score(&r, -5000);
    CHECK_MSG(r.score == before, "points never go backwards");

    /* The clamp, approached and then overshot. */
    r.score = HISCORE_SCORE_MAX - 10;
    run_add_score(&r, 5);
    CHECK(r.score == HISCORE_SCORE_MAX - 5);
    run_add_score(&r, 1000000);
    CHECK_MSG(r.score == HISCORE_SCORE_MAX, "the score stops at the ceiling");

    /* INT_MAX, which is what actually probes the overflow -- a mere two
     * billion added to the ceiling still fits in an int and proves nothing. */
    r.score = HISCORE_SCORE_MAX;
    run_add_score(&r, INT_MAX);
    CHECK(r.score == HISCORE_SCORE_MAX);
    CHECK_MSG(r.score > 0, "and never wraps to a negative");

    r.score = 0;
    run_add_score(&r, INT_MAX);
    CHECK(r.score == HISCORE_SCORE_MAX);

    /* The clamped value is one the save format will take, which is the
     * entire reason the clamp exists. */
    char buf[HISCORE_TEXT_MAX];
    hiscore_set_stage_limit(LEVEL_COUNT);
    CHECK_MSG(hiscore_format(buf, (int) sizeof(buf), r.score, LEVEL_COUNT) > 0,
              "a clamped score must still be saveable");
}

static void test_seconds_left_never_goes_negative(void)
{
    Run r = fresh_run();

    r.timer = 10 * FRAMES_PER_SECOND;
    CHECK(run_seconds_left(&r) == 10);

    /* Part of a second rounds down, so the clock reads 0 for the last
     * fraction rather than flicking to 1 as it expires. */
    r.timer = FRAMES_PER_SECOND - 1;
    CHECK(run_seconds_left(&r) == 0);
    r.timer = 0;
    CHECK(run_seconds_left(&r) == 0);

    /* The timer is decremented before it is tested, so it genuinely goes
     * negative for the frame between expiring and the level restarting.
     * -30 would NOT discriminate: C truncates towards zero, so -30/60 is
     * already 0 and a missing guard would pass. */
    r.timer = -(2 * FRAMES_PER_SECOND);
    CHECK_MSG(run_seconds_left(&r) == 0, "a negative clock reads as zero");
    r.timer = -(90 * FRAMES_PER_SECOND);
    CHECK(run_seconds_left(&r) == 0);
}

static void test_all_coins_bonus_cannot_be_had_for_free(void)
{
    Run r = fresh_run();

    CHECK(r.level.coins_total > 0);
    r.coins_taken = 0;
    CHECK_MSG(!run_all_coins_taken(&r), "no coins taken is not all coins");

    r.coins_taken = r.level.coins_total - 1;
    CHECK(!run_all_coins_taken(&r));

    r.coins_taken = r.level.coins_total;
    CHECK_MSG(run_all_coins_taken(&r), "every coin taken pays the bonus");

    /* Over-counting still counts as complete rather than resetting. */
    r.coins_taken = r.level.coins_total + 3;
    CHECK(run_all_coins_taken(&r));

    /*
     * The case that matters: a level with NO coins must not read as "all
     * collected" the instant it starts, or the bonus is paid for doing
     * nothing. levels.h is held to at least one coin per level, and this is
     * the guard on that staying true.
     */
    r.level.coins_total = 0;
    r.coins_taken = 0;
    CHECK_MSG(!run_all_coins_taken(&r),
              "a coinless level must not pay the all-coins bonus");
}

static void test_level_number_is_one_based(void)
{
    Run r = fresh_run();

    CHECK_MSG(run_level_number(&r) == 1, "the first level is LEVEL 1, not 0");

    CHECK(level_load(&r.level, LEVEL_COUNT - 1));
    CHECK(run_level_number(&r) == LEVEL_COUNT);
}

int main(void)
{
    test_score_is_clamped_to_what_can_be_saved();
    test_seconds_left_never_goes_negative();
    test_all_coins_bonus_cannot_be_had_for_free();
    test_level_number_is_one_based();

    return test_report("platformer/run");
}
