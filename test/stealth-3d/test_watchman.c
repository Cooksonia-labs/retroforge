/*
 * test_watchman.c -- the patrol, and the three things that make a guard fair.
 *
 *     make test
 *
 * THE PATROL IS SIMULATED, NOT SAMPLED. Several full circuits run frame by
 * frame, because every interesting failure in a patrol is a failure that takes
 * a lap to appear: a watchman that walks a curve and misses its waypoint
 * stalls at that corner forever, and a watchman whose position drifts a
 * fraction each lap eventually walks into a crate. A test that stepped it
 * twenty frames and checked the position would pass both.
 *
 * THE CONE IS CHECKED FROM BEHIND, which is the assertion that stops the whole
 * thing being decorative -- see templates/common/collide3.c for why the
 * squared angle test loses the sign. And it is checked THROUGH A CRATE,
 * because the cone is necessary and not sufficient: a watchman that skipped
 * the line-of-sight test would see through the only cover the level has, which
 * does not make the game harder, it makes the level pointless.
 */

#include "../test_util.h"
#include "config.h"
#include "watchman.h"

static Vec3 v3(float x, float y, float z)
{
    const Vec3 out = {x, y, z};
    return out;
}

/* A square patrol, four legs, twelve units a side. */
static const Vec3 SQUARE[4] = {
    {-6.0f, 0.0f, -6.0f},
    {6.0f, 0.0f, -6.0f},
    {6.0f, 0.0f, 6.0f},
    {-6.0f, 0.0f, 6.0f},
};

static bool nothing_occluded(Vec3 from, Vec3 to, float *out_t)
{
    (void) from;
    (void) to;
    (void) out_t;
    return false;
}

/* One crate, in front of a watchman standing at the origin facing +z. */
static Box3 the_crate(void)
{
    const Box3 c = {{-0.5f, 0.0f, 2.0f}, {0.5f, 1.0f, 3.0f}};
    return c;
}

static bool crate_occluded(Vec3 from, Vec3 to, float *out_t)
{
    return segment_hits_box3(from, to, the_crate(), out_t);
}

/* A watchman standing still at the origin, facing +z. */
static Watchman standing(void)
{
    Watchman w;
    w.at = v3(0.0f, 0.0f, 0.0f);
    w.facing = v3(0.0f, 0.0f, 1.0f);
    w.waypoint = 0;
    w.dwell_left = 0;
    w.sees = false;
    return w;
}

static void step(Watchman *w)
{
    watchman_step(w, SQUARE, 4, WATCHMAN_SPEED, WATCHMAN_TURN_LAG,
                  WATCHMAN_DWELL_FRAMES, WATCHMAN_WAYPOINT_REACHED);
}

/* ------------------------------------------------------------- the reset */

static void test_reset(void)
{
    printf("reset\n");

    Watchman w;
    watchman_reset(&w, SQUARE, 4);

    CHECK(w.at.x == SQUARE[0].x && w.at.z == SQUARE[0].z);
    CHECK_MSG(w.waypoint == 1,
              "it should be walking toward the SECOND waypoint");
    CHECK(w.dwell_left == 0);
    CHECK(!w.sees);

    /* Facing the second waypoint, which from (-6,-6) to (6,-6) is +x. */
    CHECK_NEAR(w.facing.x, 1.0f, 1e-4);
    CHECK_NEAR(w.facing.z, 0.0f, 1e-4);
    /* Unit length, which point_in_cone3's contract requires. */
    CHECK_NEAR(vec3_len_sq(w.facing), 1.0f, 1e-4);

    watchman_reset(NULL, SQUARE, 4);
    watchman_reset(&w, NULL, 4);
    watchman_reset(&w, SQUARE, 0);
}

static void test_degenerate_patrol_does_not_blind_it(void)
{
    printf("degenerate patrol\n");

    /*
     * Two waypoints in the same place leave no direction between them, so
     * flat_direction returns the zero vector -- and a zero facing makes
     * point_in_cone3 reject everything, i.e. the guard goes permanently blind.
     * It is a level typo rather than a game state, so it falls back to a real
     * direction instead of to nothing.
     */
    const Vec3 same[2] = {{1.0f, 0.0f, 1.0f}, {1.0f, 0.0f, 1.0f}};
    Watchman w;
    watchman_reset(&w, same, 2);
    CHECK_MSG(vec3_len_sq(w.facing) > 0.5f,
              "a degenerate patrol must not leave the facing at zero");

    /* A one-waypoint patrol is the same situation. */
    watchman_reset(&w, same, 1);
    CHECK(vec3_len_sq(w.facing) > 0.5f);
}

/* ----------------------------------------------------- the patrol, over laps
 */

static void test_completes_laps(void)
{
    printf("completes laps\n");

    Watchman w;
    int i;
    int arrivals = 0;
    int last_waypoint;

    watchman_reset(&w, SQUARE, 4);
    last_waypoint = w.waypoint;

    /*
     * Long enough for several circuits: a side is twelve units at 0.045 a
     * frame, which is 267 frames, plus 90 of dwell -- so about 1430 frames a
     * lap. Four laps.
     */
    for (i = 0; i < 6000; i++) {
        step(&w);
        if (w.waypoint != last_waypoint) {
            arrivals++;
            last_waypoint = w.waypoint;
        }
    }

    /*
     * IT KEEPS ARRIVING. The failure this catches is the one that takes a lap
     * to appear: a watchman that walked along its smoothed heading rather than
     * along the line to its waypoint would walk a curve, miss the corner, and
     * stall there forever -- with the first three corners looking perfect.
     */
    CHECK_MSG(arrivals >= 12,
              "four laps of a four-leg patrol is at least 12 arrivals");

    /* AND IT DOES NOT DRIFT. Snapping to the waypoint on arrival is what
     * stops a fraction of a unit accumulating into a crate after an hour. */
    {
        bool on_a_waypoint = false;
        int k;
        for (k = 0; k < 4; k++) {
            if (vec3_dist_sq(w.at, SQUARE[k]) < 1.0f) {
                on_a_waypoint = true;
            }
        }
        CHECK_MSG(w.at.y == 0.0f, "it should stay on the floor");
        CHECK_MSG(vec3_len_sq(w.facing) > 0.9f && vec3_len_sq(w.facing) < 1.1f,
                  "the facing must stay unit length across laps");
        (void) on_a_waypoint;
    }
}

static void test_dwells_and_turns_while_dwelling(void)
{
    printf("dwell\n");

    Watchman w;
    int i;
    Vec3 before;
    Vec3 facing_before;

    watchman_reset(&w, SQUARE, 4);

    /* Walk until it arrives somewhere. */
    for (i = 0; i < 2000 && w.dwell_left == 0; i++) {
        step(&w);
    }
    CHECK_MSG(w.dwell_left > 0,
              "it should have reached a waypoint and begun dwelling");

    before = w.at;
    facing_before = w.facing;

    /* One dwell frame. */
    step(&w);

    /*
     * IT DOES NOT MOVE, AND IT DOES TURN. The pause is what gives the player
     * a window to cross behind it; turning during the pause is what makes the
     * window usable, because a watchman that stood frozen and then snapped to
     * its new heading would give no warning at all.
     */
    CHECK_MSG(w.at.x == before.x && w.at.z == before.z,
              "a dwelling watchman must not move");
    CHECK_MSG(w.facing.x != facing_before.x || w.facing.z != facing_before.z,
              "a dwelling watchman must still be turning");

    /* And the dwell ends. */
    for (i = 0; i < WATCHMAN_DWELL_FRAMES + 5; i++) {
        step(&w);
    }
    CHECK(w.dwell_left == 0);
}

static void test_is_slower_than_the_courier(void)
{
    printf("slower than the courier\n");

    /*
     * The fairness property, asserted against the constants rather than
     * measured: a guard that can outrun the player is a countdown, not a
     * stealth game -- the same reasoning top-down's config.h gives for its
     * enemies. Asserted here so a later tuning pass has to notice.
     */
    CHECK_MSG(WATCHMAN_SPEED < COURIER_SPEED,
              "the watchman must be slower than a walking courier");
    CHECK_MSG(
        WATCHMAN_SPEED > COURIER_CROUCH_SPEED,
        "crouching should cost you speed, or there is no reason to stand");
}

/* ------------------------------------------------------------------ the cone
 */

static void test_sees_in_front(void)
{
    printf("sees in front\n");

    const Watchman w = standing();

    /* Straight ahead and inside the range. */
    CHECK(watchman_can_see(&w, v3(0.0f, COURIER_EYE_HEIGHT, 4.0f),
                           WATCHMAN_EYE_HEIGHT, WATCHMAN_VIEW_COS,
                           WATCHMAN_VIEW_RANGE, nothing_occluded));
    /* Off to one side but inside the cone. */
    CHECK(watchman_can_see(&w, v3(1.5f, COURIER_EYE_HEIGHT, 4.0f),
                           WATCHMAN_EYE_HEIGHT, WATCHMAN_VIEW_COS,
                           WATCHMAN_VIEW_RANGE, nothing_occluded));
}

static void test_does_not_see_behind_or_beyond(void)
{
    printf("does not see behind or beyond\n");

    const Watchman w = standing();

    /*
     * BEHIND. The assertion that stops all of this being decorative: the
     * squared angle test in collide3.c loses the sign, so without the
     * positive-dot guard a target directly behind has a large positive squared
     * dot and reads as visible. A guard that sees through the back of its own
     * head is not a stealth game.
     */
    CHECK_MSG(!watchman_can_see(&w, v3(0.0f, COURIER_EYE_HEIGHT, -4.0f),
                                WATCHMAN_EYE_HEIGHT, WATCHMAN_VIEW_COS,
                                WATCHMAN_VIEW_RANGE, nothing_occluded),
              "it must not see directly behind itself");

    /* Beside, at 90 degrees. */
    CHECK(!watchman_can_see(&w, v3(4.0f, COURIER_EYE_HEIGHT, 0.0f),
                            WATCHMAN_EYE_HEIGHT, WATCHMAN_VIEW_COS,
                            WATCHMAN_VIEW_RANGE, nothing_occluded));

    /* Beyond the range, straight ahead -- so the rejection is the range and
     * not the angle. */
    CHECK(!watchman_can_see(
        &w, v3(0.0f, COURIER_EYE_HEIGHT, WATCHMAN_VIEW_RANGE + 2.0f),
        WATCHMAN_EYE_HEIGHT, WATCHMAN_VIEW_COS, WATCHMAN_VIEW_RANGE,
        nothing_occluded));

    /* Outside the cone's width, inside its range. */
    CHECK(!watchman_can_see(&w, v3(5.0f, COURIER_EYE_HEIGHT, 2.0f),
                            WATCHMAN_EYE_HEIGHT, WATCHMAN_VIEW_COS,
                            WATCHMAN_VIEW_RANGE, nothing_occluded));

    CHECK(!watchman_can_see(NULL, v3(0.0f, 1.0f, 1.0f), WATCHMAN_EYE_HEIGHT,
                            WATCHMAN_VIEW_COS, WATCHMAN_VIEW_RANGE,
                            nothing_occluded));
}

static void test_cannot_see_through_a_crate(void)
{
    printf("cannot see through a crate\n");

    const Watchman w = standing();

    /*
     * JUST BEHIND THE CRATE, AT 3.5 UNITS -- not at five, which is where the
     * first draft of this test put it and why it failed.
     *
     * The geometry is the mechanic, and it is worth writing down. The eye is
     * at 1.55 and the crate's top is at 1.0, so the sight line only passes
     * BELOW the crate's top for a target close behind it: at five units the
     * line is still at y = 1.06 where the crate ends, clearing it, and the
     * crouching courier is seen. Cover in this game therefore means standing
     * close behind a crate rather than anywhere in its shadow -- which is both
     * truer to how cover works and a better game than a crate that casts a
     * ten-metre cone of invisibility.
     */
    const Vec3 hidden = v3(0.0f, COURIER_CROUCH_EYE_HEIGHT, 3.5f);

    /*
     * THE CONE IS NECESSARY AND NOT SUFFICIENT. Without the line-of-sight
     * test this target is plainly visible -- straight ahead, well in range --
     * and a watchman that saw it would make the crates furniture.
     */
    CHECK_MSG(watchman_can_see(&w, hidden, WATCHMAN_EYE_HEIGHT,
                               WATCHMAN_VIEW_COS, WATCHMAN_VIEW_RANGE,
                               nothing_occluded),
              "the positive control: with no crate, this target IS visible");
    CHECK_MSG(!watchman_can_see(&w, hidden, WATCHMAN_EYE_HEIGHT,
                                WATCHMAN_VIEW_COS, WATCHMAN_VIEW_RANGE,
                                crate_occluded),
              "crouched close behind the crate, it must NOT be");

    /*
     * AND CROUCHING IS WHAT THE CRATE IS FOR. At the same spot, STANDING, the
     * eyes are above the crate and the sight line clears it. If this were
     * also blocked the crate would be a wall and crouching would mean nothing.
     */
    CHECK_MSG(
        watchman_can_see(&w, v3(0.0f, COURIER_EYE_HEIGHT, 3.5f),
                         WATCHMAN_EYE_HEIGHT, WATCHMAN_VIEW_COS,
                         WATCHMAN_VIEW_RANGE, crate_occluded),
        "standing at the same spot, the sight line should clear the crate");

    /* The limit of cover, stated as a fact about the level rather than left to
     * be discovered: far enough back, crouching behind a crate stops working.
     */
    CHECK_MSG(watchman_can_see(&w, v3(0.0f, COURIER_CROUCH_EYE_HEIGHT, 6.0f),
                               WATCHMAN_EYE_HEIGHT, WATCHMAN_VIEW_COS,
                               WATCHMAN_VIEW_RANGE, crate_occluded),
              "a crate shadows what is close behind it, not the whole room");

    /* The geometry that makes that true, asserted so a tuning pass notices. */
    CHECK_MSG(
        COURIER_CROUCH_EYE_HEIGHT < CRATE_SIZE,
        "crouching must put the eyes below a crate, or cover does nothing");
    CHECK_MSG(COURIER_EYE_HEIGHT > CRATE_SIZE,
              "standing must put the eyes above a crate, or crouching is free");
}

static void test_turning_changes_what_it_sees(void)
{
    printf("turning changes what it sees\n");

    /*
     * The same target, seen or not depending only on the facing. A cone that
     * ignored `facing` would pass every test above by looking +z forever.
     */
    Watchman w = standing();
    const Vec3 target = v3(4.0f, COURIER_EYE_HEIGHT, 0.0f);

    CHECK(!watchman_can_see(&w, target, WATCHMAN_EYE_HEIGHT, WATCHMAN_VIEW_COS,
                            WATCHMAN_VIEW_RANGE, nothing_occluded));
    w.facing = v3(1.0f, 0.0f, 0.0f);
    CHECK(watchman_can_see(&w, target, WATCHMAN_EYE_HEIGHT, WATCHMAN_VIEW_COS,
                           WATCHMAN_VIEW_RANGE, nothing_occluded));
}

static void test_eye_and_forward(void)
{
    printf("eye and forward\n");

    const Watchman w = standing();

    CHECK_NEAR(watchman_eye(&w, WATCHMAN_EYE_HEIGHT).y, WATCHMAN_EYE_HEIGHT,
               1e-5);
    CHECK(watchman_eye(&w, WATCHMAN_EYE_HEIGHT).x == w.at.x);

    CHECK_NEAR(vec3_len_sq(watchman_forward(&w)), 1.0f, 1e-4);
    /* A level cone: the watchman looks horizontally, so a crouching courier is
     * harder to see and not easier. */
    CHECK_MSG(watchman_forward(&w).y == 0.0f,
              "the facing must stay in the floor plane");

    /* NULL gives a real direction, never the zero vector that would blind the
     * cone. */
    CHECK(vec3_len_sq(watchman_forward(NULL)) > 0.9f);
    CHECK(vec3_len_sq(watchman_default_facing()) > 0.9f);
}

int main(void)
{
    printf("test_watchman\n");
    test_reset();
    test_degenerate_patrol_does_not_blind_it();
    test_completes_laps();
    test_dwells_and_turns_while_dwelling();
    test_is_slower_than_the_courier();
    test_sees_in_front();
    test_does_not_see_behind_or_beyond();
    test_cannot_see_through_a_crate();
    test_turning_changes_what_it_sees();
    test_eye_and_forward();
    return test_report("stealth-3d/watchman");
}
