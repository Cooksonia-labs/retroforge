/*
 * test_run.c -- the run's arithmetic, on the host.
 *
 *     make test
 *
 * Small sums, and two of them can lose a player's high score without
 * anything looking wrong. See the note in the other two templates:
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
#include <stddef.h>
#include <string.h>

static Run fresh_run(void)
{
    Run r;

    memset(&r, 0, sizeof(r));
    r.screen_w = 640.0f;
    r.screen_h = 480.0f;
    r.arena = arena_make(r.screen_w, r.screen_h);
    r.spec = stage_spec(1);
    r.lives = LIVES_START;
    r.timer = r.spec.stage_frames;
    return r;
}

static void test_score_is_clamped_to_what_can_be_saved(void)
{
    Run r = fresh_run();

    run_add_score(&r, PICKUP_SCORE);
    CHECK(r.score == PICKUP_SCORE);
    run_add_score(&r, STAGE_CLEAR_SCORE);
    CHECK(r.score == PICKUP_SCORE + STAGE_CLEAR_SCORE);

    const int before = r.score;
    run_add_score(&r, 0);
    run_add_score(&r, -5000);
    CHECK_MSG(r.score == before, "points never go backwards");

    r.score = HISCORE_SCORE_MAX - 10;
    run_add_score(&r, 5);
    CHECK(r.score == HISCORE_SCORE_MAX - 5);
    run_add_score(&r, 1000000);
    CHECK_MSG(r.score == HISCORE_SCORE_MAX, "the score stops at the ceiling");

    /* INT_MAX, which is what actually probes the overflow -- two billion
     * added to the ceiling still fits in an int and proves nothing. */
    r.score = HISCORE_SCORE_MAX;
    run_add_score(&r, INT_MAX);
    CHECK(r.score == HISCORE_SCORE_MAX);
    CHECK_MSG(r.score > 0, "and never wraps to a negative");
    r.score = 0;
    run_add_score(&r, INT_MAX);
    CHECK(r.score == HISCORE_SCORE_MAX);

    /* The clamped value is one the save format accepts, which is the whole
     * reason the clamp exists. */
    char buf[HISCORE_TEXT_MAX];
    hiscore_set_stage_limit(STAGE_COUNT);
    CHECK_MSG(hiscore_format(buf, (int) sizeof(buf), r.score, STAGE_COUNT) > 0,
              "a clamped score must still be saveable");

    /* And the biggest score the game can actually reach is saveable too --
     * a ceiling the scoring can exceed would fail at the best moment. */
    int most = 0;
    for (int s = 1; s <= STAGE_COUNT; s++) {
        const StageSpec spec = stage_spec(s);
        most += spec.pickups * PICKUP_SCORE * (1 + STREAK_MAX);
        most += STAGE_CLEAR_SCORE +
                (spec.stage_frames / FRAMES_PER_SECOND) * SCORE_PER_SECOND_LEFT;
        if (spec.is_boss) {
            most += BOSS_SCORE;
        }
    }
    printf("  note: a perfect run scores at most %d; the format holds %d\n",
           most, HISCORE_SCORE_MAX);
    CHECK_MSG(most <= HISCORE_SCORE_MAX,
              "a perfect run must fit in the save format without clamping");
}

static void test_the_multiplier_steps_and_caps(void)
{
    Run r = fresh_run();

    /* No streak is a multiplier of one, not of zero -- a zero would make
     * every early pickup worth nothing. */
    r.streak = 0;
    CHECK(run_multiplier(&r) == 1);

    r.streak = STREAK_STEP - 1;
    CHECK_MSG(run_multiplier(&r) == 1,
              "the step must be reached, not merely approached");

    r.streak = STREAK_STEP;
    CHECK(run_multiplier(&r) == 2);
    r.streak = STREAK_STEP * 2;
    CHECK(run_multiplier(&r) == 3);

    r.streak = STREAK_STEP * STREAK_MAX;
    CHECK(run_multiplier(&r) == 1 + STREAK_MAX);
    r.streak = STREAK_STEP * STREAK_MAX * 100;
    CHECK_MSG(run_multiplier(&r) == 1 + STREAK_MAX,
              "the multiplier is capped at STREAK_MAX");

    /* Monotonic the whole way, and never out of range. */
    int previous = 1;
    for (int streak = 0; streak < STREAK_STEP * (STREAK_MAX + 4); streak++) {
        r.streak = streak;
        const int m = run_multiplier(&r);

        CHECK(m >= previous);
        CHECK(m >= 1 && m <= 1 + STREAK_MAX);
        previous = m;
    }
}

static void test_counters_never_go_negative(void)
{
    Run r = fresh_run();

    r.timer = 10 * FRAMES_PER_SECOND;
    CHECK(run_seconds_left(&r) == 10);
    r.timer = FRAMES_PER_SECOND - 1;
    CHECK(run_seconds_left(&r) == 0);

    /* The timer is decremented before it is tested, so it really does go
     * negative for the frame between expiring and the stage restarting.
     * -30 would NOT discriminate: C truncates towards zero, so -30/60 is
     * already 0 and a missing guard would pass. */
    r.timer = -(2 * FRAMES_PER_SECOND);
    CHECK_MSG(run_seconds_left(&r) == 0, "a negative clock reads as zero");
    r.timer = -(90 * FRAMES_PER_SECOND);
    CHECK(run_seconds_left(&r) == 0);

    r.taken = 0;
    CHECK(run_remaining(&r) == r.spec.pickups);
    r.taken = 2;
    CHECK(run_remaining(&r) == r.spec.pickups - 2);
    r.taken = r.spec.pickups;
    CHECK(run_remaining(&r) == 0);

    /* Two pickups can be collected in one frame, so overshooting is
     * reachable -- and "REMAINING -1" on the HUD is the visible result. */
    r.taken = r.spec.pickups + 5;
    CHECK_MSG(run_remaining(&r) == 0, "the HUD must never show a negative");
}

static void test_counting_enemies_and_finding_the_boss(void)
{
    Run r = fresh_run();

    CHECK(run_live_enemies(&r) == 0);
    CHECK_MSG(run_find_boss(&r) == NULL, "no boss on an empty arena");

    enemy_spawn(&r.enemies[0], ENEMY_CHASER, (Vec2) {100.0f, 100.0f}, 2.0f, 1,
                1);
    enemy_spawn(&r.enemies[4], ENEMY_WEAVER, (Vec2) {200.0f, 100.0f}, 2.0f, 2,
                1);
    CHECK(run_live_enemies(&r) == 2);
    CHECK_MSG(run_find_boss(&r) == NULL,
              "ordinary enemies are not bosses, whatever slot they are in");

    enemy_spawn(&r.enemies[9], ENEMY_BOSS, (Vec2) {300.0f, 200.0f}, 2.0f, 3, 5);
    CHECK(run_live_enemies(&r) == 3);
    CHECK(run_find_boss(&r) == &r.enemies[9]);

    /* A dead boss is not found: the HUD's health bar must disappear with it
     * rather than freeze at its last value. */
    r.enemies[9].alive = false;
    CHECK(run_find_boss(&r) == NULL);
    CHECK(run_live_enemies(&r) == 2);

    /* A full arena counts as full -- the spawn gate reads this, and an
     * undercount would let it overfill the array. */
    for (int i = 0; i < MAX_ENEMY_SLOTS; i++) {
        enemy_spawn(&r.enemies[i], ENEMY_CHASER, (Vec2) {10.0f, 10.0f}, 2.0f, i,
                    1);
    }
    CHECK(run_live_enemies(&r) == MAX_ENEMY_SLOTS);
}

int main(void)
{
    test_score_is_clamped_to_what_can_be_saved();
    test_the_multiplier_steps_and_caps();
    test_counters_never_go_negative();
    test_counting_enemies_and_finding_the_boss();

    return test_report("top-down/run");
}
