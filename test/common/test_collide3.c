/*
 * test_collide3.c -- the 3D arithmetic, on the host.
 *
 *     make test
 *
 * EVERY ONE OF THESE IS CHECKED IN BOTH DIRECTIONS, because a predicate that
 * refuses everything passes any suite of negative tests and a predicate that
 * accepts everything passes any suite of positive ones. The two that matter
 * most, and the reason this file is longer than the code it checks:
 *
 *   THE CONE MUST NOT SEE BACKWARDS. The squared form of the angle test loses
 *   the sign, so a target directly behind the guard has a negative dot whose
 *   SQUARE is large and positive -- and the squared test alone reports it as
 *   visible. That is not a subtle wrongness; it is a guard who sees through
 *   the back of its own head, and a suite that only tested targets in front
 *   would never meet it.
 *
 *   THE SLAB TEST MUST WORK ALONG THE AXES. A segment with zero delta on an
 *   axis divides by zero; the result is a NaN, and `NaN > x` is false for every
 *   x, so one NaN turns the whole test into a silent "no hit". In a stealth
 *   game that is a guard who cannot see down a corridor -- and an axis-aligned
 *   corridor is the only kind this level has.
 *
 * Nothing here needs a console, an emulator or a screen, which on this machine
 * is the only reason any of it gets checked at all: Dolphin's emulated machine
 * never starts here, so arithmetic a host can run is arithmetic somebody can
 * actually trust.
 */

#include "../test_util.h"
#include "collide3.h"

static Vec3 v3(float x, float y, float z)
{
    const Vec3 out = {x, y, z};
    return out;
}

static Box3 box(float x0, float y0, float z0, float x1, float y1, float z1)
{
    const Box3 out = {{x0, y0, z0}, {x1, y1, z1}};
    return out;
}

/* A unit cube from the origin, the shape most of these use. */
static Box3 unit(void)
{
    return box(0.0f, 0.0f, 0.0f, 1.0f, 1.0f, 1.0f);
}

/* ------------------------------------------------------------ vector maths */

static void test_vectors(void)
{
    printf("vectors\n");

    const Vec3 a = v3(1.0f, 2.0f, 3.0f);
    const Vec3 b = v3(10.0f, 20.0f, 30.0f);

    CHECK(vec3_add(a, b).x == 11.0f);
    CHECK(vec3_add(a, b).z == 33.0f);
    CHECK(vec3_sub(b, a).y == 18.0f);
    CHECK(vec3_scale(a, 2.0f).z == 6.0f);
    CHECK(vec3_dot(a, b) == 10.0f + 40.0f + 90.0f);

    /* Squared throughout, which is the point: no sqrt anywhere in this file's
     * subject, so no libm on a console that would have to link it. */
    CHECK(vec3_len_sq(v3(3.0f, 4.0f, 0.0f)) == 25.0f);
    CHECK(vec3_dist_sq(v3(0.0f, 0.0f, 0.0f), v3(0.0f, 3.0f, 4.0f)) == 25.0f);

    /* Symmetric, because a distance that depends on argument order is a bug
     * that only shows up when two callers disagree. */
    CHECK(vec3_dist_sq(a, b) == vec3_dist_sq(b, a));
}

static void test_lerp(void)
{
    printf("lerp\n");

    const Vec3 from = v3(0.0f, 0.0f, 0.0f);
    const Vec3 to = v3(10.0f, 20.0f, -40.0f);

    /* The endpoints exactly, which is what a camera at rest depends on: a lerp
     * that fell short at t = 1 would leave the camera permanently trailing. */
    CHECK(vec3_lerp(from, to, 0.0f).x == 0.0f);
    CHECK(vec3_lerp(from, to, 1.0f).x == 10.0f);
    CHECK(vec3_lerp(from, to, 1.0f).z == -40.0f);
    CHECK_NEAR(vec3_lerp(from, to, 0.5f).y, 10.0f, 1e-5);

    /*
     * NOT CLAMPED, asserted. The caller owns its own timestep, and silently
     * clamping would hide a lag constant set above 1 -- which reads as a
     * camera that overshoots rather than as a bad number in config.h.
     */
    CHECK_MSG(
        vec3_lerp(from, to, 2.0f).x == 20.0f,
        "t is deliberately unclamped; clamping would hide a bad constant");
}

static void test_scaled_by_inv(void)
{
    printf("scaled_by_inv\n");

    CHECK_NEAR(vec3_scaled_by_inv(v3(3.0f, 4.0f, 0.0f), 0.2f).x, 0.6f, 1e-6);

    /* A zero inverse length is the "I could not normalise this" signal, and
     * returning a zero vector is the only answer that is not a division. */
    CHECK(vec3_scaled_by_inv(v3(3.0f, 4.0f, 0.0f), 0.0f).x == 0.0f);
    CHECK(vec3_scaled_by_inv(v3(3.0f, 4.0f, 0.0f), 0.0f).y == 0.0f);
}

/* ------------------------------------------------------------------- boxes */

static void test_box_overlap(void)
{
    printf("box overlap\n");

    CHECK(box3_overlap(unit(), box(0.5f, 0.5f, 0.5f, 1.5f, 1.5f, 1.5f)));
    CHECK(box3_overlap(unit(), unit()));

    /* Fully apart on exactly one axis is enough. Checked on all three,
     * because a test that only separated on x would pass an implementation
     * that forgot z -- and in a 3D level, z is the axis the corridor runs
     * along. */
    CHECK(!box3_overlap(unit(), box(2.0f, 0.0f, 0.0f, 3.0f, 1.0f, 1.0f)));
    CHECK(!box3_overlap(unit(), box(0.0f, 2.0f, 0.0f, 1.0f, 3.0f, 1.0f)));
    CHECK(!box3_overlap(unit(), box(0.0f, 0.0f, 2.0f, 1.0f, 1.0f, 3.0f)));

    /* Sharing exactly a face is NOT an overlap -- the same convention
     * collide.h uses for rects, so a player cannot snag on a wall they are
     * merely touching. On all three axes, for the reason above. */
    CHECK(!box3_overlap(unit(), box(1.0f, 0.0f, 0.0f, 2.0f, 1.0f, 1.0f)));
    CHECK(!box3_overlap(unit(), box(0.0f, 1.0f, 0.0f, 1.0f, 2.0f, 1.0f)));
    CHECK(!box3_overlap(unit(), box(0.0f, 0.0f, 1.0f, 1.0f, 1.0f, 2.0f)));

    /* And overlapping by a hair IS. Without this the three above would pass an
     * implementation that had stopped detecting overlaps entirely. */
    CHECK(box3_overlap(unit(), box(0.999f, 0.0f, 0.0f, 2.0f, 1.0f, 1.0f)));

    /* An empty box touches nothing, on each axis in turn. */
    CHECK(!box3_overlap(unit(), box(0.5f, 0.5f, 0.5f, 0.5f, 1.5f, 1.5f)));
    CHECK(!box3_overlap(unit(), box(0.5f, 0.5f, 0.5f, 1.5f, 0.5f, 1.5f)));
    CHECK(!box3_overlap(unit(), box(0.5f, 0.5f, 0.5f, 1.5f, 1.5f, 0.5f)));
    /* Inverted, which is what a level typo produces. */
    CHECK(!box3_overlap(unit(), box(1.5f, 1.5f, 1.5f, 0.5f, 0.5f, 0.5f)));
}

static void test_point_in_box(void)
{
    printf("point in box\n");

    CHECK(point_in_box3(v3(0.5f, 0.5f, 0.5f), unit()));

    /* Half-open, checked on every face so no axis can be the one that was
     * written the other way round: minimum faces are in, maximum faces are
     * out. Tiling boxes this way means no point is in two of them. */
    CHECK(point_in_box3(v3(0.0f, 0.5f, 0.5f), unit()));
    CHECK(point_in_box3(v3(0.5f, 0.0f, 0.5f), unit()));
    CHECK(point_in_box3(v3(0.5f, 0.5f, 0.0f), unit()));
    CHECK(!point_in_box3(v3(1.0f, 0.5f, 0.5f), unit()));
    CHECK(!point_in_box3(v3(0.5f, 1.0f, 0.5f), unit()));
    CHECK(!point_in_box3(v3(0.5f, 0.5f, 1.0f), unit()));

    CHECK(!point_in_box3(v3(-0.001f, 0.5f, 0.5f), unit()));
    CHECK(!point_in_box3(v3(0.5f, 0.5f, 0.5f),
                         box(0.0f, 0.0f, 0.0f, 0.0f, 1.0f, 1.0f)));
}

static void test_box_helpers(void)
{
    printf("box helpers\n");

    const Box3 grown = box3_expand(unit(), 0.25f);
    CHECK(grown.min.x == -0.25f);
    CHECK(grown.max.z == 1.25f);
    /* A point just outside the box is inside the grown one -- which is the
     * whole purpose, testing a body's radius against a wall without building
     * a second shape. */
    CHECK(!point_in_box3(v3(-0.1f, 0.5f, 0.5f), unit()));
    CHECK(point_in_box3(v3(-0.1f, 0.5f, 0.5f), grown));

    /* Shrinking past empty gives a box that contains nothing, rather than an
     * inverted one that contains everything. */
    CHECK(!box3_overlap(box3_expand(unit(), -0.6f), unit()));

    CHECK(box3_centre(unit()).x == 0.5f);
    CHECK(box3_centre(box(-2.0f, 0.0f, 4.0f, 2.0f, 2.0f, 6.0f)).z == 5.0f);
}

/* -------------------------------------------------------------------- rays */

static void test_segment_misses(void)
{
    printf("segment misses\n");

    /* Short of the box, past it, and beside it. The first is the one that
     * matters: a test against the infinite LINE rather than the segment would
     * report a hit, which is how a wall behind the camera becomes an
     * occluder. */
    CHECK_MSG(!segment_hits_box3(v3(-5.0f, 0.5f, 0.5f), v3(-2.0f, 0.5f, 0.5f),
                                 unit(), NULL),
              "a segment that stops short of the box must not hit it");
    CHECK(!segment_hits_box3(v3(3.0f, 0.5f, 0.5f), v3(6.0f, 0.5f, 0.5f), unit(),
                             NULL));
    CHECK(!segment_hits_box3(v3(-1.0f, 5.0f, 0.5f), v3(2.0f, 5.0f, 0.5f),
                             unit(), NULL));

    /* Exactly grazing a face is a MISS, which is the safe direction for a
     * line of sight: a guard who cannot quite see you through the corner of a
     * crate is better than one who can. */
    CHECK(!segment_hits_box3(v3(-1.0f, 1.0f, 0.5f), v3(2.0f, 1.0f, 0.5f),
                             unit(), NULL));

    /* An empty box is never hit. */
    CHECK(!segment_hits_box3(v3(-1.0f, 0.5f, 0.5f), v3(2.0f, 0.5f, 0.5f),
                             box(0.0f, 0.0f, 0.0f, 0.0f, 1.0f, 1.0f), NULL));
}

static void test_segment_hits(void)
{
    printf("segment hits\n");

    float t = -1.0f;
    CHECK(segment_hits_box3(v3(-1.0f, 0.5f, 0.5f), v3(2.0f, 0.5f, 0.5f), unit(),
                            &t));
    /* Entering at x = 0 from x = -1 over a length of 3 is one third along. */
    CHECK_NEAR(t, 1.0f / 3.0f, 1e-5);

    /* A segment starting INSIDE hits at 0. Checked because the slab
     * arithmetic alone reports a negative near for it, and a caller reading
     * out_t would get a negative distance to something it is already
     * touching. */
    t = -1.0f;
    CHECK(segment_hits_box3(v3(0.5f, 0.5f, 0.5f), v3(9.0f, 0.5f, 0.5f), unit(),
                            &t));
    CHECK(t == 0.0f);

    /* Diagonally through a corner. */
    CHECK(segment_hits_box3(v3(-1.0f, -1.0f, -1.0f), v3(2.0f, 2.0f, 2.0f),
                            unit(), NULL));

    /* And NULL for out_t is accepted, since most callers only want the
     * boolean -- a crash here would only show up on the console. */
    CHECK(segment_hits_box3(v3(-1.0f, 0.5f, 0.5f), v3(2.0f, 0.5f, 0.5f), unit(),
                            NULL));
}

static void test_segment_along_the_axes(void)
{
    printf("segment along the axes -- the division by zero\n");

    /*
     * THE NaN CASE, on all three axes and in both directions.
     *
     * A segment travelling along x has delta.y == delta.z == 0, so the slab
     * test for those axes divides by zero. The quotient is an infinity, the
     * next multiply or subtract makes a NaN, and `NaN > x` is false for every
     * x -- so ONE unhandled axis turns the whole test into a silent "no hit".
     *
     * In this game that is a guard who cannot see down a corridor, and every
     * corridor in the level is axis-aligned. It would not crash, warn or look
     * like a bug in the maths; the guards would simply be blind, and somebody
     * would spend a day on the vision cone.
     */
    CHECK_MSG(segment_hits_box3(v3(-2.0f, 0.5f, 0.5f), v3(2.0f, 0.5f, 0.5f),
                                unit(), NULL),
              "straight along +x: delta.y and delta.z are both zero");
    CHECK(segment_hits_box3(v3(2.0f, 0.5f, 0.5f), v3(-2.0f, 0.5f, 0.5f), unit(),
                            NULL));
    CHECK(segment_hits_box3(v3(0.5f, -2.0f, 0.5f), v3(0.5f, 2.0f, 0.5f), unit(),
                            NULL));
    CHECK(segment_hits_box3(v3(0.5f, 2.0f, 0.5f), v3(0.5f, -2.0f, 0.5f), unit(),
                            NULL));
    CHECK(segment_hits_box3(v3(0.5f, 0.5f, -2.0f), v3(0.5f, 0.5f, 2.0f), unit(),
                            NULL));
    CHECK(segment_hits_box3(v3(0.5f, 0.5f, 2.0f), v3(0.5f, 0.5f, -2.0f), unit(),
                            NULL));

    /*
     * And the other half, which stops the six above from passing an
     * implementation that answered "hit" for every axis-aligned segment: an
     * axis-aligned segment that MISSES must still miss.
     */
    CHECK_MSG(!segment_hits_box3(v3(-2.0f, 7.0f, 0.5f), v3(2.0f, 7.0f, 0.5f),
                                 unit(), NULL),
              "along +x but well above the box");
    CHECK(!segment_hits_box3(v3(7.0f, -2.0f, 0.5f), v3(7.0f, 2.0f, 0.5f),
                             unit(), NULL));
    CHECK(!segment_hits_box3(v3(0.5f, 7.0f, -2.0f), v3(0.5f, 7.0f, 2.0f),
                             unit(), NULL));

    /* A zero-length segment: delta is zero on every axis at once. Inside
     * hits, outside misses. */
    CHECK(segment_hits_box3(v3(0.5f, 0.5f, 0.5f), v3(0.5f, 0.5f, 0.5f), unit(),
                            NULL));
    CHECK(!segment_hits_box3(v3(5.0f, 5.0f, 5.0f), v3(5.0f, 5.0f, 5.0f), unit(),
                             NULL));
}

/* ------------------------------------------------------------------- cones */

/* cos(30 degrees): a 60-degree cone of vision, which is roughly what a person
 * notices without turning their head. */
static const float COS_30 = 0.8660254f;

/* A 90-degree cone, for the boundary cases where 60 is awkward to reason
 * about: cos(45 degrees). */
static const float COS_45 = 0.70710678f;

static void test_cone_sees_forward(void)
{
    printf("cone sees forward\n");

    const Vec3 eye = v3(0.0f, 0.0f, 0.0f);
    const Vec3 forward = v3(0.0f, 0.0f, 1.0f);
    const float range_sq = 100.0f; /* ten units */

    /* Straight ahead, well inside. */
    CHECK(point_in_cone3(eye, forward, COS_30, range_sq, v3(0.0f, 0.0f, 5.0f)));
    /* Off to one side but inside 30 degrees: tan(30) * 5 is about 2.9. */
    CHECK(point_in_cone3(eye, forward, COS_30, range_sq, v3(2.0f, 0.0f, 5.0f)));
    /* Above, since the cone is a cone and not a wedge. */
    CHECK(point_in_cone3(eye, forward, COS_30, range_sq, v3(0.0f, 2.0f, 5.0f)));
}

static void test_cone_does_not_see_backwards(void)
{
    printf("cone does NOT see backwards -- the squared-sign bug\n");

    const Vec3 eye = v3(0.0f, 0.0f, 0.0f);
    const Vec3 forward = v3(0.0f, 0.0f, 1.0f);
    const float range_sq = 100.0f;

    /*
     * THE BUG THIS WHOLE FUNCTION EXISTS FOR.
     *
     * Squaring both sides of dot(f, t) > c * |t| removes the square root and
     * LOSES THE SIGN. A target directly behind the guard has dot = -5, whose
     * square is 25 -- large and positive -- so the squared comparison alone
     * reports it as visible. The implementation requires the dot to be
     * positive first, and these are what prove it.
     *
     * A suite that only tested targets in front of the guard would pass the
     * broken version completely, and the symptom on a console nobody here can
     * watch would be guards who see through the back of their own heads.
     */
    CHECK_MSG(
        !point_in_cone3(eye, forward, COS_30, range_sq, v3(0.0f, 0.0f, -5.0f)),
        "directly behind: the squared test alone would say visible");
    CHECK(
        !point_in_cone3(eye, forward, COS_30, range_sq, v3(2.0f, 0.0f, -5.0f)));
    CHECK(
        !point_in_cone3(eye, forward, COS_45, range_sq, v3(0.0f, 0.0f, -1.0f)));

    /* The mirror image of the same point IS visible, which is what makes the
     * three above about the SIGN rather than about the magnitude. */
    CHECK(point_in_cone3(eye, forward, COS_30, range_sq, v3(0.0f, 0.0f, 5.0f)));
    CHECK(point_in_cone3(eye, forward, COS_45, range_sq, v3(0.0f, 0.0f, 1.0f)));

    /* Exactly beside, at 90 degrees: dot is 0, so not visible either. */
    CHECK(
        !point_in_cone3(eye, forward, COS_45, range_sq, v3(5.0f, 0.0f, 0.0f)));
}

static void test_cone_angle_boundary(void)
{
    printf("cone angle boundary\n");

    const Vec3 eye = v3(0.0f, 0.0f, 0.0f);
    const Vec3 forward = v3(0.0f, 0.0f, 1.0f);
    const float range_sq = 10000.0f;

    /*
     * A hair inside is in; a hair outside is out. Both directions, because a
     * cone that rejected its own edge and everything near it would pass the
     * first check alone.
     *
     * THE EXACT EDGE IS DELIBERATELY NOT TESTED, and the reason is worth
     * writing down because the first draft of this file did test it and
     * failed. `cos(45 degrees)` is 0.7071067811865476; the nearest float is
     * 0.7071067690849304, which is BELOW it -- so a cone built from that
     * constant is a hair WIDER than 45 degrees, and a target at exactly 45
     * degrees falls inside it. The arithmetic is right (25 > 24.99999914) and
     * the comparison is strict; what is not achievable is "exactly on the
     * edge", because the edge a float constant describes is never quite the
     * edge the caller meant.
     *
     * Adding an epsilon to the implementation to make this assertion pass
     * would be worse than not asserting it: the cone's width would then
     * depend on a fudge factor nobody tuned, in a game where the cone's width
     * is the difference between fair and unfair.
     */
    CHECK(point_in_cone3(eye, forward, COS_45, range_sq, v3(4.9f, 0.0f, 5.0f)));
    CHECK(
        !point_in_cone3(eye, forward, COS_45, range_sq, v3(5.1f, 0.0f, 5.0f)));

    /* A narrow cone sees less than a wide one, at the same point. Without
     * this, every angle test above would pass an implementation that ignored
     * cos_half_angle entirely. */
    const Vec3 off_axis = v3(3.0f, 0.0f, 5.0f);
    CHECK(point_in_cone3(eye, forward, COS_45, range_sq, off_axis));
    CHECK(!point_in_cone3(eye, forward, 0.99f, range_sq, off_axis));
}

static void test_cone_range(void)
{
    printf("cone range\n");

    const Vec3 eye = v3(0.0f, 0.0f, 0.0f);
    const Vec3 forward = v3(0.0f, 0.0f, 1.0f);
    const float range_sq = 25.0f; /* five units */

    CHECK(point_in_cone3(eye, forward, COS_30, range_sq, v3(0.0f, 0.0f, 4.9f)));
    /* Exactly at the limit is out, strictly. */
    CHECK(
        !point_in_cone3(eye, forward, COS_30, range_sq, v3(0.0f, 0.0f, 5.0f)));
    CHECK(
        !point_in_cone3(eye, forward, COS_30, range_sq, v3(0.0f, 0.0f, 5.1f)));

    /*
     * AT the apex is not visible. Direction is undefined there, and a guard
     * standing on the player is a guard seeing through the floor it is
     * standing on.
     */
    CHECK_MSG(!point_in_cone3(eye, forward, COS_30, range_sq, eye),
              "a target at the apex has no direction to test");

    /* A zero range sees nothing at all, which is how a blinded guard is
     * expressed without a second code path. */
    CHECK(!point_in_cone3(eye, forward, COS_30, 0.0f, v3(0.0f, 0.0f, 0.5f)));
}

static void test_cone_turns(void)
{
    printf("cone turns\n");

    /*
     * The same target, seen or not depending only on which way the guard
     * faces. This is what a patrol does every few seconds, and a cone that
     * ignored `forward` would pass everything above by facing +z forever.
     */
    const Vec3 eye = v3(0.0f, 0.0f, 0.0f);
    const Vec3 target = v3(5.0f, 0.0f, 0.0f);
    const float range_sq = 100.0f;

    CHECK(point_in_cone3(eye, v3(1.0f, 0.0f, 0.0f), COS_30, range_sq, target));
    CHECK(!point_in_cone3(eye, v3(0.0f, 0.0f, 1.0f), COS_30, range_sq, target));
    CHECK(
        !point_in_cone3(eye, v3(-1.0f, 0.0f, 0.0f), COS_30, range_sq, target));
    CHECK(!point_in_cone3(eye, v3(0.0f, 1.0f, 0.0f), COS_30, range_sq, target));
}

int main(void)
{
    printf("test_collide3\n");
    test_vectors();
    test_lerp();
    test_scaled_by_inv();
    test_box_overlap();
    test_point_in_box();
    test_box_helpers();
    test_segment_misses();
    test_segment_hits();
    test_segment_along_the_axes();
    test_cone_sees_forward();
    test_cone_does_not_see_backwards();
    test_cone_angle_boundary();
    test_cone_range();
    test_cone_turns();
    return test_report("collide3");
}
