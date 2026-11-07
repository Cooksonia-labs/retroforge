#include "collide3.h"

/* ------------------------------------------------------------ vector maths */

Vec3 vec3_add(Vec3 a, Vec3 b)
{
    const Vec3 out = {a.x + b.x, a.y + b.y, a.z + b.z};
    return out;
}

Vec3 vec3_sub(Vec3 a, Vec3 b)
{
    const Vec3 out = {a.x - b.x, a.y - b.y, a.z - b.z};
    return out;
}

Vec3 vec3_scale(Vec3 v, float k)
{
    const Vec3 out = {v.x * k, v.y * k, v.z * k};
    return out;
}

float vec3_dot(Vec3 a, Vec3 b)
{
    return a.x * b.x + a.y * b.y + a.z * b.z;
}

float vec3_len_sq(Vec3 v)
{
    return vec3_dot(v, v);
}

float vec3_dist_sq(Vec3 a, Vec3 b)
{
    return vec3_len_sq(vec3_sub(b, a));
}

Vec3 vec3_lerp(Vec3 a, Vec3 b, float t)
{
    return vec3_add(a, vec3_scale(vec3_sub(b, a), t));
}

Vec3 vec3_scaled_by_inv(Vec3 v, float inv_len)
{
    if (inv_len == 0.0f) {
        const Vec3 zero = {0.0f, 0.0f, 0.0f};
        return zero;
    }
    return vec3_scale(v, inv_len);
}

float vec3_inv_len(Vec3 v)
{
    const float len_sq = vec3_len_sq(v);
    float inv = 1.0f;
    float scaled = len_sq;
    int i;

    if (len_sq == 0.0f) {
        return 0.0f;
    }

    /*
     * A SEED BY HALVING THE EXPONENT, then Newton.
     *
     * The classic bit-twiddling seed reinterprets the float's bits as an
     * integer, which is undefined behaviour in C99 through a cast and needs a
     * union or memcpy to do legally -- and would then depend on the host and
     * the target agreeing about float representation, which is exactly the
     * class of assumption CLAUDE.md's rule about type widths exists to stop.
     *
     * So the seed is arithmetic: scale len_sq into [0.5, 2) by factors of four
     * while scaling `inv` by the matching factors of two. Since 1/sqrt of
     * anything in [0.5, 2) is in (0.707, 1.414], that leaves the seed within
     * 41% of the answer for any input. The loops run twice for a room-sized
     * distance and at most a few dozen times across a float's whole range.
     *
     * SIX ITERATIONS, AND THE NUMBER IS MEASURED RATHER THAN CHOSEN. Newton's
     * convergence here is quadratic, so from a 41% seed the error runs 25%,
     * 9.5%, 1.4%, 2.7e-4, 1.1e-7 -- and the first draft of this used three,
     * which measured 1.9e-2 against libm. That is a unit vector that is 2% too
     * long, which point_in_cone3's contract requires not to happen and which
     * would have shown up as a vision cone a couple of degrees off and nothing
     * else. Swept against libm over nine decades: 3 steps 1.9e-2, 4 steps
     * 5.6e-4, 5 steps 5.3e-7, 6 steps 1.2e-7 -- which is float's own floor, so
     * a seventh buys nothing.
     */
    while (scaled > 2.0f) {
        scaled *= 0.25f;
        inv *= 0.5f;
    }
    while (scaled < 0.5f) {
        scaled *= 4.0f;
        inv *= 2.0f;
    }

    /* x <- x * (1.5 - 0.5 * a * x^2), which converges to 1/sqrt(a). */
    for (i = 0; i < 6; i++) {
        inv = inv * (1.5f - 0.5f * len_sq * inv * inv);
    }
    return inv;
}

Vec3 vec3_normalise(Vec3 v)
{
    return vec3_scaled_by_inv(v, vec3_inv_len(v));
}

/* ------------------------------------------------------------------- boxes */

/* A box with no extent on any axis cannot overlap or contain anything.
 * Without this an empty box at the origin would still "touch" things
 * straddling it -- the same failure rect_is_empty() exists for in collide.c,
 * where it is how a destroyed object keeps scoring hits. */
static bool box3_is_empty(Box3 b)
{
    return b.max.x <= b.min.x || b.max.y <= b.min.y || b.max.z <= b.min.z;
}

bool box3_overlap(Box3 a, Box3 b)
{
    if (box3_is_empty(a) || box3_is_empty(b)) {
        return false;
    }

    /* Strict <, so sharing a face is not an overlap. */
    return a.min.x < b.max.x && b.min.x < a.max.x && a.min.y < b.max.y &&
           b.min.y < a.max.y && a.min.z < b.max.z && b.min.z < a.max.z;
}

bool point_in_box3(Vec3 p, Box3 b)
{
    if (box3_is_empty(b)) {
        return false;
    }

    /* Half-open: the minimum faces belong to the box, the maximum faces
     * belong to whatever is next to it. Tiling boxes this way means no point
     * is in two of them and none is in neither. */
    return p.x >= b.min.x && p.x < b.max.x && p.y >= b.min.y && p.y < b.max.y &&
           p.z >= b.min.z && p.z < b.max.z;
}

Box3 box3_expand(Box3 b, float amount)
{
    Box3 out;
    out.min.x = b.min.x - amount;
    out.min.y = b.min.y - amount;
    out.min.z = b.min.z - amount;
    out.max.x = b.max.x + amount;
    out.max.y = b.max.y + amount;
    out.max.z = b.max.z + amount;
    return out;
}

Vec3 box3_centre(Box3 b)
{
    const Vec3 out = {(b.min.x + b.max.x) * 0.5f, (b.min.y + b.max.y) * 0.5f,
                      (b.min.z + b.max.z) * 0.5f};
    return out;
}

/* -------------------------------------------------------------------- rays */

/*
 * One axis of the slab test, narrowing [near, far] or rejecting.
 *
 * THE PARALLEL CASE IS THE WHOLE DIFFICULTY HERE. When the segment does not
 * move along this axis at all, 1/d is an infinity and the usual arithmetic
 * produces a NaN at the first multiply -- and `NaN > x` is false for every x,
 * so a NaN silently turns every subsequent comparison into "no hit". That is a
 * guard who cannot see along the axes, which is exactly the direction a
 * stealth game must not be wrong in. So the degenerate case is taken first and
 * answered without dividing: either the start is between the slabs, and this
 * axis constrains nothing, or it is outside them and nothing on this segment
 * can be inside the box.
 */
static bool slab(float start, float delta, float lo, float hi, float *near,
                 float *far)
{
    /* Not an epsilon. A delta of exactly 0 is the case that divides badly; a
     * tiny non-zero delta divides to a large but finite number, and the
     * comparisons below handle it correctly. An epsilon here would reject
     * near-parallel segments that do genuinely cross the slab. */
    if (delta == 0.0f) {
        return start >= lo && start < hi;
    }

    float t0 = (lo - start) / delta;
    float t1 = (hi - start) / delta;
    if (t0 > t1) {
        const float swap = t0;
        t0 = t1;
        t1 = swap;
    }

    if (t0 > *near) {
        *near = t0;
    }
    if (t1 < *far) {
        *far = t1;
    }
    return *near < *far;
}

bool segment_hits_box3(Vec3 from, Vec3 to, Box3 box, float *out_t)
{
    if (box3_is_empty(box)) {
        return false;
    }

    /* A segment that starts inside hits at once. Checked up front because the
     * slab arithmetic below would report near < 0 for it, and a caller reading
     * out_t would get a negative distance for something it is already touching.
     */
    if (point_in_box3(from, box)) {
        if (out_t != NULL) {
            *out_t = 0.0f;
        }
        return true;
    }

    const Vec3 d = vec3_sub(to, from);
    float near = 0.0f;
    float far = 1.0f;

    if (!slab(from.x, d.x, box.min.x, box.max.x, &near, &far) ||
        !slab(from.y, d.y, box.min.y, box.max.y, &near, &far) ||
        !slab(from.z, d.z, box.min.z, box.max.z, &near, &far)) {
        return false;
    }

    /* near and far are both inside [0, 1] by construction -- they start there
     * and only narrow -- so a hit here is on the SEGMENT and not on the
     * infinite line through it. That is the difference that stops a wall
     * behind the camera being reported as an occluder. */
    if (out_t != NULL) {
        *out_t = near;
    }
    return true;
}

/* ------------------------------------------------------------------- cones */

bool point_in_cone3(Vec3 apex, Vec3 forward, float cos_half_angle,
                    float range_sq, Vec3 target)
{
    const Vec3 to_target = vec3_sub(target, apex);
    const float dist_sq = vec3_len_sq(to_target);

    /* AT the apex is not visible. The direction to the target is undefined
     * there, and the dot product below would be 0 against any forward -- which
     * for a cone wider than 180 degrees would read as "inside". A guard
     * standing on the player is a guard seeing through the floor. */
    if (dist_sq == 0.0f) {
        return false;
    }

    /* Strict <, so exactly at the range limit is out of range. */
    if (dist_sq >= range_sq) {
        return false;
    }

    /*
     * THE COMPARISON, WITHOUT A SQUARE ROOT OR AN ACOS.
     *
     * The angle test is dot(forward, normalise(to_target)) > cos_half_angle,
     * and normalising needs a square root. Squaring both sides removes it:
     *
     *     dot(f, t) / |t|  >  c
     *     dot(f, t)        >  c * |t|
     *     dot(f, t)^2      >  c^2 * |t|^2
     *
     * That last step is only valid while both sides are non-negative.
     *
     * THE SIGN CONDITION IS NOT OPTIONAL and is the bug this comment exists to
     * prevent. Squaring loses the sign, so a target directly BEHIND the guard
     * has a negative dot whose square is large and positive -- and the squared
     * test alone reports it as visible. A guard who can see behind itself is
     * not a stealth game. So the dot is required to be positive first, which
     * also bounds this to cones narrower than 180 degrees; that is every cone
     * of vision anybody wants, and a wider one would need the unsquared form.
     */
    const float along = vec3_dot(forward, to_target);
    if (along <= 0.0f) {
        return false;
    }

    /* Strict >, so exactly on the cone's edge is outside it. */
    return (along * along) > (cos_half_angle * cos_half_angle * dist_sq);
}
