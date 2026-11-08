/*
 * collide3.h -- the 3D arithmetic a stealth game is made of.
 *
 * The sibling of collide.h, and console-free for the same reason: plain C99
 * over float, no GRRLIB, no libogc, no <math.h>. That is what lets `make test`
 * check a vision cone and a camera ray in under a second instead of through an
 * emulator nobody here can drive -- and on this machine that is not a
 * convenience, it is the only way any of this gets checked at all.
 *
 * NO <math.h>, AND THAT SHAPES THE API. Three consequences, each of which is a
 * design choice rather than a restriction worked around:
 *
 *   - distances are compared SQUARED. `vec3_dist_sq` and a squared range,
 *     never a sqrt. Same answer, no libm, and on a 486 MHz Gekko a square root
 *     per guard per frame is real money.
 *   - a cone is tested by DOT PRODUCT against a cosine, not by an angle. The
 *     caller supplies cos(half_angle) as a constant -- which it is, being a
 *     tuning value in config.h -- so the per-frame cost is a dot product and a
 *     compare. `acosf` would be the same answer, slower, in the frame loop.
 *   - there is no `vec3_normalise`, because it would need a square root.
 *     `vec3_scaled_by_inv` takes an ALREADY-COMPUTED inverse length instead,
 *     so the one caller that genuinely needs a unit vector pays for its own
 *     reciprocal square root in the one place that does. Nothing in the frame
 *     loop calls it.
 *
 * BOUNDARY RULES, matching collide.h's so the two cannot disagree. Every
 * interval is half-open, [lo, hi):
 *
 *   - two boxes that share exactly a face do NOT overlap
 *   - a point on a box's minimum face IS inside it; on its maximum face it is
 *     NOT
 *   - a box with zero or negative extent on any axis overlaps nothing and
 *     contains nothing
 *   - a ray exactly grazing a face counts as a MISS, which is the safe
 *     direction for a line-of-sight test: a guard that cannot quite see you
 *     through the corner of a crate is better than one who can
 *
 * HANDEDNESS AND UNITS, written down because nothing here can check them and
 * everything depends on them. Right-handed, +y up, one unit is roughly a
 * metre, and the meshes in templates/stealth-3d/data stand with their feet at
 * y = 0. A rotation of 0 faces +z.
 */

#ifndef RETROFORGE_COLLIDE3_H
#define RETROFORGE_COLLIDE3_H

#include <stdbool.h>
/* For NULL, which segment_hits_box3's optional out-parameter is documented
 * against. <stddef.h> and not <stdio.h>: this header is included by host
 * tests and by console code, and it must drag in nothing either of them has
 * to have an opinion about. */
#include <stddef.h>

typedef struct {
    float x, y, z;
} Vec3;

/* Min/max corners rather than centre/extent: a level is authored as corners,
 * and a ray test wants the slabs this form already is. */
typedef struct {
    Vec3 min, max;
} Box3;

/* ------------------------------------------------------------ vector maths */

Vec3 vec3_add(Vec3 a, Vec3 b);
Vec3 vec3_sub(Vec3 a, Vec3 b);
Vec3 vec3_scale(Vec3 v, float k);
float vec3_dot(Vec3 a, Vec3 b);

/* Squared, because every caller here compares against a squared constant. */
float vec3_len_sq(Vec3 v);
float vec3_dist_sq(Vec3 a, Vec3 b);

/*
 * Linear interpolation, for the camera's spring follow. `t` is NOT clamped:
 * the caller owns its own timestep, and silently clamping would hide a
 * lag constant that had been set above 1 -- which reads as a camera that
 * overshoots rather than as a bad number.
 */
Vec3 vec3_lerp(Vec3 a, Vec3 b, float t);

/*
 * Scales by an inverse length the caller computed. An inv_len of 0 returns the
 * zero vector rather than dividing.
 */
Vec3 vec3_scaled_by_inv(Vec3 v, float inv_len);

/*
 * 1 / |v|, by Newton's method, without libm.
 *
 * THE ONE PLACE IN THIS LAYER THAT TAKES A SQUARE ROOT, and it is here rather
 * than in the callers for the reason every other duplication in this repo gets
 * collapsed: three callers would be three chances to write the iteration
 * slightly differently, and a reciprocal square root that is subtly wrong
 * produces a direction that is subtly not unit -- which point_in_cone3's
 * contract depends on, and which would show up as a vision cone a few degrees
 * off and nothing else.
 *
 * A zero-length vector returns 0, which vec3_scaled_by_inv turns into the zero
 * vector. That is the "there is no direction here" answer, and it is why these
 * two are a pair.
 *
 * test/common/test_collide3.c checks it against libm's sqrtf across five
 * decades, so its accuracy is a measured number rather than a hope.
 */
float vec3_inv_len(Vec3 v);

/* A unit vector, or the zero vector when there is no direction. The pair
 * above, applied -- so no caller has to remember the order. */
Vec3 vec3_normalise(Vec3 v);

/* ------------------------------------------------------------------- boxes */

bool box3_overlap(Box3 a, Box3 b);
bool point_in_box3(Vec3 p, Box3 b);

/* Grown on every axis, for testing a body's radius against a wall without
 * building a second shape. A negative amount shrinks, and a box shrunk past
 * empty contains nothing -- which box3_overlap already handles. */
Box3 box3_expand(Box3 b, float amount);

Vec3 box3_centre(Box3 b);

/* -------------------------------------------------------------------- rays */

/*
 * The slab test: does the segment from `from` to `to` enter the box?
 *
 * A SEGMENT, not an infinite ray, because every caller has two endpoints --
 * eye to subject, camera to player. An infinite-ray version would need every
 * caller to range-check the hit afterwards, and the one that forgot would
 * report a wall behind the camera as an occluder.
 *
 * `out_t`, when not NULL, receives how far along the segment the entry
 * happened, in [0, 1]. A segment starting INSIDE the box hits at t = 0.
 */
bool segment_hits_box3(Vec3 from, Vec3 to, Box3 box, float *out_t);

/* ------------------------------------------------------------------- cones */

/*
 * Is `target` inside the cone at `apex` facing `forward`, within range?
 *
 * `cos_half_angle` is the cosine of the cone's HALF angle, so a 60-degree cone
 * of vision passes cos(30 degrees) = 0.866. The caller supplies it as a
 * constant because it is one -- a tuning value, not something that changes per
 * frame -- which keeps the per-frame cost to a dot product and a compare.
 *
 * `forward` must be unit length. Nothing here can check that without a square
 * root, so it is the caller's contract, and the test suite holds it.
 *
 * Range is compared SQUARED against `range_sq`.
 *
 * A target exactly AT the apex is not visible: direction is undefined there,
 * and returning true would make a guard see through the floor it is standing
 * on. A target exactly at the range limit is NOT visible -- half-open, like
 * every other boundary here.
 *
 * THE ANGLE'S EDGE IS NOT A BOUNDARY ANYBODY CAN DEPEND ON, and that is a
 * property of floats rather than of this function. The comparison is strict,
 * so "on the edge" is out -- but `cos(45 degrees)` is 0.7071067811865476 and
 * the nearest float is 0.7071067690849304, BELOW it, so a cone built from that
 * constant is a hair wider than the angle its author wrote down and a target
 * at exactly 45 degrees falls inside. Do not write a caller that turns on it.
 * An epsilon here would be worse than the ambiguity: the cone's width would
 * depend on a fudge factor nobody tuned, in a game where that width is the
 * difference between fair and unfair.
 */
bool point_in_cone3(Vec3 apex, Vec3 forward, float cos_half_angle,
                    float range_sq, Vec3 target);

#endif /* RETROFORGE_COLLIDE3_H */
