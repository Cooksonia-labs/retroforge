/*
 * level.h -- the test level, as data.
 *
 * ONE ROOM, and that is the starter's job rather than a shortcut. Prompt 34
 * asks for "one small test level" alongside the mechanics, because what has to
 * be demonstrated is a chase camera that cannot enter a wall, a patrol, a
 * vision cone and an exposure meter -- and a second room would add nothing to
 * any of them while doubling what a reader has to hold in their head. Growing
 * it is a milestone in PLAN.md.
 *
 * EVERYTHING IS A TABLE, read through accessors. The level is the content file
 * of this template -- the equivalent of top-down's stages.c or platformer's
 * levels.h -- so it is the file somebody edits to make a different level, and
 * nothing about it is computed at startup. The accessors exist so that
 * test/stealth-3d/ can iterate the real level rather than a copy of it: a
 * suite that checked a fixture would pass a level whose crates had been moved
 * on top of the spawn.
 *
 * NO CONSOLE DEPENDENCY. Plain C99 over templates/common/collide3.h, so the
 * geometry is checkable by `make test` -- which on this machine is the only
 * place it can be checked, since nothing here can run a GameCube binary.
 */

#ifndef STEALTH_3D_LEVEL_H
#define STEALTH_3D_LEVEL_H

#include "collide3.h"

/* A lamp: a position and how far its light reaches. The brightness curve is
 * in stealth.c, which is the file that owns what light MEANS. */
typedef struct {
    Vec3 at;
    float radius;
} Lamp;

/* How many solid boxes the level has: four walls plus the crates. Fixed so the
 * collision loop has no allocation and the budget test has a number. */
#define LEVEL_SOLID_COUNT 12
#define LEVEL_CRATE_COUNT 8
#define LEVEL_LAMP_COUNT 3
#define LEVEL_WAYPOINT_COUNT 4

/* Every solid in the level, walls and crates together.
 *
 * ONE LIST, because every consumer wants both: the courier collides with
 * walls and crates alike, the camera is blocked by either, and the watchman's
 * line of sight is broken by either. Two lists would mean three places that
 * each had to remember to check the second one. */
const Box3 *level_solids(void);
int level_solid_count(void);

/* The crates alone, for drawing -- they are the only solids with a model; the
 * walls are drawn as the room. */
const Box3 *level_crates(void);
int level_crate_count(void);

const Lamp *level_lamps(void);
int level_lamp_count(void);

/* The watchman's patrol, in order, as a closed loop: the last waypoint leads
 * back to the first. */
const Vec3 *level_waypoints(void);
int level_waypoint_count(void);

/* Where the courier starts, and where it is trying to reach. */
Vec3 level_spawn(void);
Vec3 level_exit(void);

/* The floor, as the box the courier is kept inside. Its y extent is the room's
 * height, so the camera's ray test treats the ceiling as solid too. */
Box3 level_bounds(void);

/*
 * Is this point inside any solid, with `radius` of clearance?
 *
 * The one function the courier's movement needs, and it takes a radius rather
 * than a box so a caller cannot build the body's shape slightly differently
 * from the way the collision does -- which is how a character ends up able to
 * walk into one wall and not another.
 */
bool level_blocked(Vec3 at, float radius);

/*
 * Does anything in the level stand between these two points?
 *
 * Used twice, for two different jobs: the watchman's line of sight, and the
 * chase camera's pull-in. Both want the same answer, and `out_t` gives the
 * camera the distance it needs without a second traversal.
 */
bool level_occluded(Vec3 from, Vec3 to, float *out_t);

#endif /* STEALTH_3D_LEVEL_H */
