#include "level.h"

#include "config.h"

/*
 * THE ROOM, AS CORNERS.
 *
 * Written out rather than computed from LEVEL_WIDTH/LEVEL_DEPTH, because this
 * is the content file: somebody reskinning the level edits these numbers, and
 * a table of arithmetic is harder to edit than a table of positions. The
 * dimensions are still in config.h so the floor the room is drawn on and the
 * bounds the courier is kept inside cannot disagree.
 *
 * The walls sit INSIDE the floor's footprint, which is what makes
 * level_bounds() minus the courier's radius a place the courier can actually
 * stand: a wall centred on the boundary would leave half of it outside the
 * room and the usable floor a wall-thickness smaller than the number in
 * config.h says.
 */
#define HALF_W (LEVEL_WIDTH * 0.5f)
#define HALF_D (LEVEL_DEPTH * 0.5f)
#define WT WALL_THICKNESS
#define CRATE_HALF (CRATE_SIZE * 0.5f)

/* A crate at (x, z), standing on the floor. */
#define CRATE_AT(x, z)                                                         \
    {                                                                          \
        {(x) - CRATE_HALF, 0.0f, (z) - CRATE_HALF},                            \
        {                                                                      \
            (x) + CRATE_HALF, CRATE_SIZE, (z) + CRATE_HALF                     \
        }                                                                      \
    }

/*
 * Walls first, then crates, so level_crates() can be a pointer into the middle
 * of this array rather than a second copy. The ORDER is therefore load-bearing
 * and test_level.c asserts it -- a crate moved above a wall here would make
 * level_crates() return a wall, and the game would draw a crate model
 * stretched across the room.
 */
static const Box3 SOLIDS[LEVEL_SOLID_COUNT] = {
    /* The four perimeter walls, inside the floor's footprint. */
    {{-HALF_W, 0.0f, -HALF_D}, {HALF_W, WALL_HEIGHT, -HALF_D + WT}}, /* -z */
    {{-HALF_W, 0.0f, HALF_D - WT}, {HALF_W, WALL_HEIGHT, HALF_D}},   /* +z */
    {{-HALF_W, 0.0f, -HALF_D}, {-HALF_W + WT, WALL_HEIGHT, HALF_D}}, /* -x */
    {{HALF_W - WT, 0.0f, -HALF_D}, {HALF_W, WALL_HEIGHT, HALF_D}},   /* +x */

    /*
     * Eight crates, placed to make the mechanics demonstrable rather than to
     * make a good level -- which is a different job and a later milestone.
     * Specifically: two near the spawn to hide behind on the way out, a
     * cluster mid-room that breaks the watchman's line of sight across its
     * longest patrol leg, and two by the exit so the last few metres are not
     * a sprint across open floor.
     */
    /*
     * Two side by side near the spawn: a short wall to start behind.
     *
     * The second one was at (-5.5, -6.5) until test_level.c's patrol sweep
     * caught it -- the watchman's leg from (6,-6) to (-8,-6) runs at z = -6,
     * and a crate whose face is at z = -6.0 blocks it once the courier's
     * radius is added. A blocked patrol leg stalls the watchman at that corner
     * forever, which stops the whole game being a game after one lap, and it
     * would have taken a lap to notice.
     */
    CRATE_AT(-7.0f, -8.0f),
    CRATE_AT(-8.0f, -8.0f),

    CRATE_AT(-1.0f, -1.0f),
    CRATE_AT(0.5f, -1.0f),
    CRATE_AT(-1.0f, 0.5f),

    CRATE_AT(4.5f, 3.0f),

    CRATE_AT(7.0f, 7.5f),
    CRATE_AT(5.5f, 8.5f),
};

/* Where level_crates() begins: after the four walls. */
#define FIRST_CRATE 4

/*
 * Three lamps, and their placement IS the level design.
 *
 * Exposure is the sum over lamps, so the gap between the first two is the one
 * route across the room that is dark on both sides, and the third sits over
 * the exit so the last stretch has to be timed against the patrol rather than
 * walked. Move these and the game changes more than moving a crate does.
 */
static const Lamp LAMPS[LEVEL_LAMP_COUNT] = {
    {{-6.0f, 2.6f, 2.0f}, LAMP_RADIUS},
    {{3.0f, 2.6f, -5.0f}, LAMP_RADIUS},
    {{8.0f, 2.6f, 9.0f}, LAMP_RADIUS},
};

/*
 * The patrol, as a closed loop. Four legs, so the watchman's back is turned
 * for a predictable stretch of each circuit -- which is what makes timing a
 * crossing possible at all. A two-waypoint patrol would be a guard pacing,
 * and a guard pacing can see the whole room from either end.
 */
static const Vec3 WAYPOINTS[LEVEL_WAYPOINT_COUNT] = {
    {-8.0f, 0.0f, 6.0f},
    {6.0f, 0.0f, 6.0f},
    {6.0f, 0.0f, -6.0f},
    {-8.0f, 0.0f, -6.0f},
};

const Box3 *level_solids(void)
{
    return SOLIDS;
}

int level_solid_count(void)
{
    return LEVEL_SOLID_COUNT;
}

const Box3 *level_crates(void)
{
    return &SOLIDS[FIRST_CRATE];
}

int level_crate_count(void)
{
    return LEVEL_CRATE_COUNT;
}

const Lamp *level_lamps(void)
{
    return LAMPS;
}

int level_lamp_count(void)
{
    return LEVEL_LAMP_COUNT;
}

const Vec3 *level_waypoints(void)
{
    return WAYPOINTS;
}

int level_waypoint_count(void)
{
    return LEVEL_WAYPOINT_COUNT;
}

Vec3 level_spawn(void)
{
    /* The far corner from the exit, behind the first pair of crates. */
    const Vec3 at = {-9.0f, 0.0f, -9.5f};
    return at;
}

Vec3 level_exit(void)
{
    const Vec3 at = {9.0f, 0.0f, 9.5f};
    return at;
}

Box3 level_bounds(void)
{
    const Box3 room = {{-HALF_W, 0.0f, -HALF_D}, {HALF_W, WALL_HEIGHT, HALF_D}};
    return room;
}

bool level_blocked(Vec3 at, float radius)
{
    const Box3 *solids = level_solids();
    const int count = level_solid_count();

    /*
     * THE BODY IS A POINT AND THE SOLIDS ARE GROWN, rather than the other way
     * round. Both give the same answer for an axis-aligned box, and this way
     * the body's shape exists in exactly one place -- a caller that built its
     * own box could build it a little differently, which is how a character
     * ends up able to walk into one wall and not another.
     *
     * It does mean the courier is treated as a sphere at a corner rather than
     * a box, so it can get a few centimetres closer to a corner than to a
     * face. That is the right way round for a game: a body that catches on
     * corners is the thing players notice.
     */
    for (int i = 0; i < count; i++) {
        if (point_in_box3(at, box3_expand(solids[i], radius))) {
            return true;
        }
    }
    return false;
}

bool level_occluded(Vec3 from, Vec3 to, float *out_t)
{
    const Box3 *solids = level_solids();
    const int count = level_solid_count();
    float nearest = 1.0f;
    bool hit = false;

    /*
     * THE NEAREST hit, not the first one found. The watchman only needs the
     * boolean, but the camera needs to know how far it may come -- and
     * stopping at the first solid in array order would put the camera inside
     * whichever wall happened to be listed later. Walking all twelve is 12
     * slab tests, which against a 60fps budget is nothing.
     */
    for (int i = 0; i < count; i++) {
        float t;
        if (segment_hits_box3(from, to, solids[i], &t)) {
            hit = true;
            if (t < nearest) {
                nearest = t;
            }
        }
    }

    if (hit && out_t != NULL) {
        *out_t = nearest;
    }
    return hit;
}
