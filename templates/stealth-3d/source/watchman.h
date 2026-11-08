/*
 * watchman.h -- one guard: a patrol path, and a cone of vision.
 *
 * WHAT MAKES A GUARD FAIR. The whole game is a player predicting this thing,
 * so three properties are not negotiable and each is tested:
 *
 *   it is SLOWER than the courier, so the game is a dodge and not a
 *   countdown -- the reasoning top-down's config.h gives for its enemies;
 *
 *   it DWELLS at each waypoint, so there is a window to cross behind it, and
 *   the window is the same length every circuit;
 *
 *   it cannot see through a crate. The cone test is necessary and not
 *   sufficient: a point inside the cone is only visible if nothing is between
 *   the watchman's eye and it. A guard that skipped the line-of-sight test
 *   would be a guard that sees through the only cover in the level, which
 *   makes the level pointless rather than hard.
 *
 * IT DOES NOT CHASE, and that is deliberate for a starter. Detection raises
 * the exposure meter and the meter is the fail state; a pursuit state machine
 * is a milestone in PLAN.md, and adding it here would mean the thing being
 * demonstrated -- patrol, cone, meter -- shared a file with the thing that
 * makes all three hard to reason about.
 *
 * No console dependency, so `make test` can run a whole patrol circuit in
 * microseconds. On this machine that is the only way any of it is checked.
 */

#ifndef STEALTH_3D_WATCHMAN_H
#define STEALTH_3D_WATCHMAN_H

#include "collide3.h"

typedef struct {
    Vec3 at;

    /*
     * The direction it is looking, as a UNIT VECTOR flattened to the floor.
     *
     * A vector rather than an angle, which is the decision watchman.c's header
     * explains at length: it needs no libm, it takes the short way round a
     * turn by construction, and it is already the form point_in_cone3 and the
     * renderer's rotation matrix both want. Smoothed toward the next waypoint
     * rather than snapped, so a turn is something a player can see coming and
     * move behind.
     */
    Vec3 facing;

    /* Which waypoint it is walking toward, and how many frames of dwell are
     * left at the one it just reached. */
    int waypoint;
    int dwell_left;

    /* True on the frame it could see the courier. Recomputed every frame
     * rather than latched: latching would make a single frame of visibility
     * a permanent state, and the exposure meter is the thing that remembers. */
    bool sees;
} Watchman;

/* Puts the watchman at its first waypoint, facing its second. */
void watchman_reset(Watchman *w, const Vec3 *waypoints, int count);

/*
 * One frame of patrol.
 *
 * `reached` is how close counts as arrived, in units -- squared internally, so
 * there is no square root in the frame loop.
 */
void watchman_step(Watchman *w, const Vec3 *waypoints, int count, float speed,
                   float turn_lag, int dwell_frames, float reached);

/*
 * Can the watchman see this point?
 *
 * BOTH TESTS, IN THIS ORDER, and the order is the cheap one first: the cone is
 * a dot product and a compare, the line of sight walks every solid in the
 * level. A point behind the watchman costs one dot product to reject.
 *
 * `eye_height` lifts the apex off the floor, and `cos_half_angle`/`range` are
 * the cone from config.h. The occlusion test is a callback for the same reason
 * the camera's is: so this file can be tested against a room with one crate in
 * it, and so a later milestone can have two levels without this file knowing.
 */
bool watchman_can_see(const Watchman *w, Vec3 target, float eye_height,
                      float cos_half_angle, float range,
                      bool (*occluded)(Vec3 from, Vec3 to, float *out_t));

/* Where the cone's apex is: the watchman's eye. Exported because the HUD
 * draws the cone from it and the budget test counts it. */
Vec3 watchman_eye(const Watchman *w, float eye_height);

/* The unit vector the watchman is facing, for the cone test and for drawing. */
Vec3 watchman_forward(const Watchman *w);

/* +z. What a watchman faces when its patrol cannot say -- a degenerate path,
 * or no waypoints at all. Exported so the zero vector, which would blind the
 * cone, has exactly one replacement and every caller uses it. */
Vec3 watchman_default_facing(void);

#endif /* STEALTH_3D_WATCHMAN_H */
