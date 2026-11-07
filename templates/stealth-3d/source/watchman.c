#include "watchman.h"

/*
 * FACING IS A UNIT VECTOR, NOT AN ANGLE, and that one decision deletes three
 * problems at once.
 *
 * The obvious design stores a heading in radians, turns it toward the target
 * with atan2f, and reads sin/cos back out to get a direction. That needs libm
 * -- which templates/common/collide3.h is deliberately without, so the whole
 * 3D core compiles from one source for the host and two consoles -- and the
 * libm-free version of it is a sine table plus a search to recover an angle,
 * which is 256 table lookups a frame to answer a question nothing actually
 * asked. The first draft of this file did exactly that.
 *
 * It also needs the shortest-turn wrap: a watchman at 350 degrees turning to
 * 10 has a raw delta of -340, so without wrapping it takes the long way round
 * -- a three-quarter spin, at one waypoint, on every single lap. That reads as
 * the guard being confused rather than as arithmetic.
 *
 * Interpolating the VECTOR and renormalising has none of that. It is two
 * lerps and one reciprocal square root, it takes the short way round by
 * construction because a lerp between two directions always does, and the
 * result is the unit vector point_in_cone3 wants without a conversion. The
 * renderer builds its rotation matrix from the same vector, so there is no
 * angle anywhere in this template.
 *
 * The one thing it cannot do is turn through exactly 180 degrees: two opposite
 * directions lerp to the zero vector, and a zero direction has no normal. That
 * is handled explicitly below rather than left to produce a NaN.
 */

/* A heading turned a fraction of the way toward a target direction. */
static Vec3 turn_toward(Vec3 facing, Vec3 want, float lag)
{
    Vec3 blended;
    float len_sq;

    blended = vec3_lerp(facing, want, lag);
    len_sq = vec3_len_sq(blended);

    /*
     * EXACTLY OPPOSITE IS THE ONE DEGENERATE CASE. Lerping between two
     * directions 180 degrees apart passes through the zero vector at t = 0.5,
     * and normalising zero has no answer -- so without this the watchman's
     * facing would become the zero vector and point_in_cone3 would reject
     * everything, i.e. the guard would go permanently blind at one particular
     * waypoint. Keeping the old facing for one frame makes the turn start on
     * the next one, from a direction that is no longer opposite.
     */
    if (len_sq < 1e-8f) {
        return facing;
    }
    return vec3_normalise(blended);
}

/* The direction from `from` to `to`, flattened to the floor plane.
 *
 * FLATTENED, because a watchman walks and looks level: a direction with a y
 * component would tilt the cone toward a target's feet and make a crouching
 * courier easier to see rather than harder. */
static Vec3 flat_direction(Vec3 from, Vec3 to)
{
    Vec3 d = vec3_sub(to, from);
    d.y = 0.0f;
    return vec3_normalise(d);
}

void watchman_reset(Watchman *w, const Vec3 *waypoints, int count)
{
    if (w == NULL || waypoints == NULL || count <= 0) {
        return;
    }

    w->at = waypoints[0];
    w->waypoint = count > 1 ? 1 : 0;
    w->facing = count > 1 ? flat_direction(waypoints[0], waypoints[1])
                          : watchman_default_facing();
    w->dwell_left = 0;
    w->sees = false;

    /* A degenerate patrol -- two waypoints in the same place -- would leave
     * facing as the zero vector, which blinds the cone. Caught here rather
     * than per frame. */
    if (vec3_len_sq(w->facing) < 0.5f) {
        w->facing = watchman_default_facing();
    }
}

void watchman_step(Watchman *w, const Vec3 *waypoints, int count, float speed,
                   float turn_lag, int dwell_frames, float reached)
{
    Vec3 goal;
    Vec3 to_goal;
    float dist_sq;

    if (w == NULL || waypoints == NULL || count <= 0) {
        return;
    }

    goal = waypoints[w->waypoint];

    /*
     * DWELL FIRST, AND IT STILL TURNS WHILE DWELLING.
     *
     * The pause is what gives the player a window to cross behind it, and
     * turning during the pause is what makes the window usable: a watchman
     * that stood frozen and then snapped to its new heading would give no
     * warning at all, so the only way to learn the patrol would be to be
     * caught by it.
     */
    if (w->dwell_left > 0) {
        w->dwell_left--;
        w->facing =
            turn_toward(w->facing, flat_direction(w->at, goal), turn_lag);
        return;
    }

    w->facing = turn_toward(w->facing, flat_direction(w->at, goal), turn_lag);

    to_goal = vec3_sub(goal, w->at);
    dist_sq = vec3_len_sq(to_goal);

    if (dist_sq <= reached * reached) {
        /* Arrived. SNAPPED to the waypoint so the error cannot accumulate
         * across laps -- a patrol that drifted a centimetre a circuit would
         * eventually walk into a crate, after long enough that nobody would
         * connect the two. */
        w->at = goal;
        w->dwell_left = dwell_frames;
        w->waypoint = (w->waypoint + 1) % count;
        return;
    }

    /*
     * MOVED ALONG THE STRAIGHT LINE TO THE WAYPOINT, not along the facing.
     *
     * Walking along a smoothed heading means a watchman that has just turned a
     * corner walks a curve -- and a curve that misses its waypoint never
     * arrives, so the patrol stalls at that corner forever. It is a failure
     * that only appears after a lap or two, which is exactly long enough for
     * nobody to be watching when it happens.
     */
    w->at = vec3_add(w->at, vec3_scale(vec3_normalise(to_goal), speed));
}

Vec3 watchman_default_facing(void)
{
    const Vec3 z = {0.0f, 0.0f, 1.0f};
    return z;
}

Vec3 watchman_eye(const Watchman *w, float eye_height)
{
    Vec3 eye;
    if (w == NULL) {
        const Vec3 zero = {0.0f, 0.0f, 0.0f};
        return zero;
    }
    eye = w->at;
    eye.y += eye_height;
    return eye;
}

Vec3 watchman_forward(const Watchman *w)
{
    if (w == NULL) {
        return watchman_default_facing();
    }
    /* Already unit, which is point_in_cone3's contract. Returned as stored
     * rather than renormalised: turn_toward is the only thing that writes it
     * and it normalises there, so a renormalise here would be hiding whether
     * that is true. */
    return w->facing;
}

bool watchman_can_see(const Watchman *w, Vec3 target, float eye_height,
                      float cos_half_angle, float range,
                      bool (*occluded)(Vec3 from, Vec3 to, float *out_t))
{
    Vec3 eye;

    if (w == NULL) {
        return false;
    }

    eye = watchman_eye(w, eye_height);

    /*
     * THE CONE FIRST, BECAUSE IT IS THE CHEAP ONE. A dot product and two
     * compares reject everything behind the watchman and everything out of
     * range, which is most of the level most of the time. The occlusion walk
     * is twelve slab tests, and it only runs for a target already in the cone.
     */
    if (!point_in_cone3(eye, watchman_forward(w), cos_half_angle, range * range,
                        target)) {
        return false;
    }

    /*
     * AND THE LINE OF SIGHT, WHICH IS NOT OPTIONAL. The cone is necessary and
     * not sufficient. A watchman that stopped at the cone would see through
     * the only cover the level has -- which does not make the game harder, it
     * makes the crates furniture and the level pointless.
     */
    if (occluded != NULL && occluded(eye, target, NULL)) {
        return false;
    }

    return true;
}
