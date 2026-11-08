/*
 * test_level.c -- the test level, checked against the REAL tables.
 *
 *     make test
 *
 * EVERY ASSERTION HERE READS level.c's OWN DATA, through the accessors, and
 * not a fixture. That is the whole point of the accessors existing: a suite
 * that checked a copy of the level would pass a level whose crates had been
 * moved on top of the spawn point, and the symptom on a console would be a
 * courier stuck inside a box on the first frame with no error anywhere.
 *
 * SO THE INTERESTING TESTS ARE ABOUT PLAYABILITY, not about geometry. Is the
 * spawn clear? Is the exit clear? Can the watchman actually walk its patrol
 * without being inside a crate? Is there at least one route across the room
 * that is dark? Each of those is a level bug a human would find by playing,
 * which on this machine nobody can do -- so they are arithmetic here instead.
 */

#include "../test_util.h"
#include "config.h"
#include "level.h"
#include "stealth.h"

/* -------------------------------------------------------------- the tables */

static void test_counts_agree(void)
{
    printf("counts\n");

    CHECK(level_solid_count() == LEVEL_SOLID_COUNT);
    CHECK(level_crate_count() == LEVEL_CRATE_COUNT);
    CHECK(level_lamp_count() == LEVEL_LAMP_COUNT);
    CHECK(level_waypoint_count() == LEVEL_WAYPOINT_COUNT);

    /* The four walls plus the crates, which is what makes level_crates() a
     * pointer into the middle of one array rather than a second copy. */
    CHECK_MSG(level_solid_count() == level_crate_count() + 4,
              "the solids are four walls plus the crates");
}

static void test_crates_are_crates(void)
{
    printf("crates\n");

    /*
     * THE ORDER IN SOLIDS[] IS LOAD-BEARING, because level_crates() returns a
     * pointer past the four walls. A crate moved above a wall in that table
     * would make level_crates() return a WALL -- and the game would draw a
     * crate model stretched across the whole room, which looks like a broken
     * model rather than a reordered table.
     */
    const Box3 *crates = level_crates();
    int i;

    for (i = 0; i < level_crate_count(); i++) {
        const Vec3 size = vec3_sub(crates[i].max, crates[i].min);
        CHECK_NEAR(size.x, CRATE_SIZE, 1e-4);
        CHECK_NEAR(size.y, CRATE_SIZE, 1e-4);
        CHECK_NEAR(size.z, CRATE_SIZE, 1e-4);
        CHECK_MSG(crates[i].min.y == 0.0f, "a crate should stand on the floor");
    }
}

static void test_everything_is_inside_the_room(void)
{
    printf("inside the room\n");

    const Box3 room = level_bounds();
    const Box3 *crates = level_crates();
    const Lamp *lamps = level_lamps();
    const Vec3 *waypoints = level_waypoints();
    int i;

    for (i = 0; i < level_crate_count(); i++) {
        CHECK_MSG(crates[i].min.x >= room.min.x &&
                      crates[i].max.x <= room.max.x,
                  "a crate is outside the room on x");
        CHECK_MSG(crates[i].min.z >= room.min.z &&
                      crates[i].max.z <= room.max.z,
                  "a crate is outside the room on z");
    }
    for (i = 0; i < level_lamp_count(); i++) {
        CHECK(lamps[i].at.x > room.min.x && lamps[i].at.x < room.max.x);
        CHECK(lamps[i].at.z > room.min.z && lamps[i].at.z < room.max.z);
        CHECK_MSG(lamps[i].radius > 0.0f,
                  "a lamp with no radius lights nothing");
    }
    for (i = 0; i < level_waypoint_count(); i++) {
        CHECK(waypoints[i].x > room.min.x && waypoints[i].x < room.max.x);
        CHECK(waypoints[i].z > room.min.z && waypoints[i].z < room.max.z);
    }
}

static void test_crates_do_not_overlap_each_other(void)
{
    printf("crates do not overlap\n");

    /*
     * Two crates in the same place draw as one and collide as one, so the
     * level would quietly have seven crates instead of eight -- and the budget
     * test would still count eight models being drawn.
     */
    const Box3 *crates = level_crates();
    int i;
    int j;

    for (i = 0; i < level_crate_count(); i++) {
        for (j = i + 1; j < level_crate_count(); j++) {
            CHECK_MSG(!box3_overlap(crates[i], crates[j]),
                      "two crates occupy the same space");
        }
    }
}

/* ------------------------------------------------------------- playability */

static void test_the_spawn_is_clear(void)
{
    printf("the spawn is clear\n");

    /*
     * THE FIRST FRAME. A spawn inside a solid means a courier that cannot move
     * in any direction, and -- because camera.h documents that a subject inside
     * a wall takes the camera in with it -- a camera inside the wall as well.
     * It is the single worst level bug available and it is one number.
     */
    CHECK_MSG(!level_blocked(level_spawn(), COURIER_RADIUS),
              "the courier spawns inside a solid");

    /* And it can take a step in every direction, which is a stronger claim
     * than "not blocked": a spawn in a one-unit gap passes the check above and
     * is still a trap. */
    {
        const Vec3 at = level_spawn();
        const float r = COURIER_RADIUS;
        Vec3 probe;
        int moved = 0;
        int k;
        const float dx[4] = {1.0f, -1.0f, 0.0f, 0.0f};
        const float dz[4] = {0.0f, 0.0f, 1.0f, -1.0f};

        for (k = 0; k < 4; k++) {
            probe = at;
            probe.x += dx[k] * COURIER_SPEED * 10.0f;
            probe.z += dz[k] * COURIER_SPEED * 10.0f;
            if (!level_blocked(probe, r)) {
                moved++;
            }
        }
        CHECK_MSG(moved >= 2,
                  "the spawn should open onto at least two directions");
    }
}

static void test_the_exit_is_clear_and_far(void)
{
    printf("the exit\n");

    CHECK_MSG(!level_blocked(level_exit(), COURIER_RADIUS),
              "the exit is inside a solid");

    /* Far from the spawn, or the level is a corridor two steps long. Half the
     * room's width is the bar. */
    CHECK_MSG(vec3_dist_sq(level_spawn(), level_exit()) >
                  (LEVEL_WIDTH * 0.5f) * (LEVEL_WIDTH * 0.5f),
              "the exit should be a long way from the spawn");
}

static void test_the_patrol_is_walkable(void)
{
    printf("the patrol is walkable\n");

    /*
     * EVERY WAYPOINT CLEAR, AND EVERY LEG TOO. A waypoint inside a crate is a
     * watchman that walks into it and stops, which stalls the patrol -- and
     * because the patrol is the clock the whole game is timed against, the
     * game would simply stop being a game after one lap.
     *
     * The legs are sampled rather than swept: a hundred points along each is
     * finer than the watchman's own 0.045-unit step, so nothing it could walk
     * into is missed.
     */
    const Vec3 *w = level_waypoints();
    const int count = level_waypoint_count();
    int i;

    for (i = 0; i < count; i++) {
        CHECK_MSG(!level_blocked(w[i], COURIER_RADIUS),
                  "a patrol waypoint is inside a solid");
    }

    for (i = 0; i < count; i++) {
        const Vec3 from = w[i];
        const Vec3 to = w[(i + 1) % count];
        int step;
        for (step = 0; step <= 100; step++) {
            const Vec3 at = vec3_lerp(from, to, (float) step / 100.0f);
            CHECK_MSG(!level_blocked(at, COURIER_RADIUS),
                      "a patrol leg passes through a solid");
        }
    }
}

static void test_there_is_a_dark_route(void)
{
    printf("a dark route exists\n");

    /*
     * THE LEVEL DESIGN, AS AN ASSERTION.
     *
     * Three lamps whose circles cover the whole floor would make the game
     * unplayable rather than hard: there would be no route across the room
     * that is ever in shadow, and the stealth meter would be a timer. So the
     * floor is sampled and at least some of it has to be below the threshold
     * at which a watchman counts as having seen you.
     *
     * The number is deliberately a floor and not a target -- "a quarter of the
     * room is dark" is a claim about this level, and a later milestone that
     * adds lamps has to come back and decide here rather than discover it in
     * play.
     */
    const Lamp *lamps = level_lamps();
    const Box3 room = level_bounds();
    int dark = 0;
    int sampled = 0;
    int ix;
    int iz;

    for (ix = 0; ix <= 40; ix++) {
        for (iz = 0; iz <= 40; iz++) {
            Vec3 at;
            float exposure;
            at.x = room.min.x + (room.max.x - room.min.x) * (float) ix / 40.0f;
            at.y = 0.0f;
            at.z = room.min.z + (room.max.z - room.min.z) * (float) iz / 40.0f;
            if (level_blocked(at, COURIER_RADIUS)) {
                continue;
            }
            exposure = stealth_exposure_at(
                at, lamps, level_lamp_count(), LAMP_RADIUS, LAMP_BRIGHTNESS,
                EXPOSURE_AMBIENT, false, EXPOSURE_CROUCH_SCALE);
            sampled++;
            if (exposure < EXPOSURE_SEEN_THRESHOLD) {
                dark++;
            }
        }
    }

    CHECK_MSG(sampled > 500,
              "the sampler should have found a lot of open floor");
    CHECK_MSG(dark * 4 > sampled, "at least a quarter of the open floor must "
                                  "be below the seen threshold");

    /*
     * AND SOME OF IT IS LIT, which stops the assertion above from passing a
     * level with no lamps at all -- in which case the whole mechanic would be
     * inert and every test here would still be green.
     */
    CHECK_MSG(dark < sampled,
              "some of the floor must be lit, or the lamps do nothing");
}

/* ------------------------------------------------------------- the queries */

static void test_blocked_and_occluded(void)
{
    printf("blocked and occluded\n");

    const Box3 *crates = level_crates();

    /* The centre of a crate is blocked; a point well clear of everything is
     * not. Both directions, so a predicate that refused everything would not
     * pass. */
    CHECK(level_blocked(box3_centre(crates[0]), COURIER_RADIUS));
    CHECK(!level_blocked(level_spawn(), COURIER_RADIUS));

    /*
     * THE RADIUS MATTERS: a hair outside a crate is clear for a point and
     * blocked for a body. That is what stops the courier's shoulders passing
     * through a box its centre is clear of.
     *
     * The probe SEARCHES for a crate face with open space beside it rather
     * than using crate 0, which is how the first draft of this test broke: the
     * level has two crates side by side near the spawn, so crate 0's -x face
     * is against its neighbour and a point just outside it is inside the
     * neighbour. A test that hardcodes a face is a test that breaks every time
     * somebody moves a crate, for a reason that has nothing to do with what it
     * checks.
     */
    {
        int found = 0;
        int i;
        for (i = 0; i < level_crate_count() && !found; i++) {
            Vec3 beside = crates[i].min;
            beside.y = 0.5f;
            beside.x -= 0.1f;
            if (!level_blocked(beside, 0.0f)) {
                CHECK_MSG(level_blocked(beside, COURIER_RADIUS),
                          "a body's radius must block where a point is clear");
                found = 1;
            }
        }
        CHECK_MSG(found, "no crate in the level has open space beside it");
    }

    /*
     * A sight line through a crate is occluded; one across open floor at head
     * height is not.
     *
     * FIRED FROM THE MIDDLE OF THE ROOM, deliberately. The first draft fired
     * from five units either side of a crate's centre -- and the crate it
     * picked sits near a corner, so the start point landed INSIDE the
     * perimeter wall. segment_hits_box3 reports t = 0 for a segment that
     * starts inside, which is correct and made the "partway along" assertion
     * fail for a reason that had nothing to do with the crate.
     */
    {
        const Vec3 cluster = box3_centre(crates[2]); /* the mid-room cluster */
        Vec3 a = cluster;
        Vec3 b = cluster;
        float t = -1.0f;
        a.x -= 4.0f;
        b.x += 4.0f;
        CHECK_MSG(!level_blocked(a, 0.0f), "the ray must start in open space");
        CHECK(level_occluded(a, b, &t));
        CHECK_MSG(t > 0.0f && t < 1.0f, "the hit should be partway along");

        /* ABOVE the room, where nothing is -- the walls stop at WALL_HEIGHT. */
        a.y = WALL_HEIGHT + 2.0f;
        b.y = WALL_HEIGHT + 2.0f;
        CHECK(!level_occluded(a, b, NULL));
    }
}

static void test_occluded_returns_the_NEAREST_hit(void)
{
    printf("nearest hit\n");

    /*
     * NOT THE FIRST ONE FOUND. The watchman only needs the boolean, but the
     * camera needs to know how far it may come -- and stopping at the first
     * solid in array order would put the camera inside whichever one happened
     * to be listed later.
     *
     * Fired along a line that crosses the mid-room cluster, so several crates
     * are candidates.
     */
    const Vec3 from = {-12.0f, 0.5f, -1.0f};
    const Vec3 to = {12.0f, 0.5f, -1.0f};
    float t = -1.0f;

    CHECK(level_occluded(from, to, &t));
    CHECK(t >= 0.0f && t <= 1.0f);

    /* The nearest hit must be at or before the point where a hit is known to
     * exist: the first crate of the cluster sits at x = -1, which is 11 of the
     * 24 units along. */
    CHECK_MSG(t < 0.55f,
              "the reported hit should be the NEAREST solid, not a later one");
}

int main(void)
{
    printf("test_level\n");
    test_counts_agree();
    test_crates_are_crates();
    test_everything_is_inside_the_room();
    test_crates_do_not_overlap_each_other();
    test_the_spawn_is_clear();
    test_the_exit_is_clear_and_far();
    test_the_patrol_is_walkable();
    test_there_is_a_dark_route();
    test_blocked_and_occluded();
    test_occluded_returns_the_NEAREST_hit();
    return test_report("stealth-3d/level");
}
