/*
 * test_collide.c -- the collision math, checked on the host.
 *
 *     make test
 *
 * The interesting cases are all on the boundary. collide.h commits to
 * half-open intervals, and the tests below exist to hold it to that: an
 * implementation that changed one `<` to `<=` would still pass every
 * "clearly overlapping" and "clearly apart" case and break only here.
 */

#include "collide.h"
#include "test_util.h"

static void test_rect_overlap_obvious(void)
{
    const Rect a = {0, 0, 10, 10};

    CHECK(rect_overlap(a, (Rect) {5, 5, 10, 10}));   /* corner into corner */
    CHECK(rect_overlap(a, (Rect) {-5, -5, 10, 10})); /* from the other side */
    CHECK(rect_overlap(a, a));                       /* itself              */

    CHECK(!rect_overlap(a, (Rect) {100, 0, 10, 10})); /* far to the right */
    CHECK(!rect_overlap(a, (Rect) {0, 100, 10, 10})); /* far below        */
}

static void test_rect_overlap_needs_both_axes(void)
{
    const Rect a = {0, 0, 10, 10};

    /* Overlapping on one axis only is the classic bug: an implementation
     * that forgets an axis passes everything except these two. */
    CHECK_MSG(!rect_overlap(a, (Rect) {5, 50, 10, 10}),
              "x ranges overlap but y ranges do not");
    CHECK_MSG(!rect_overlap(a, (Rect) {50, 5, 10, 10}),
              "y ranges overlap but x ranges do not");
}

static void test_rect_overlap_edges(void)
{
    const Rect a = {0, 0, 10, 10};

    /* Touching exactly: a's right edge is at x=10, b starts at x=10. */
    CHECK_MSG(!rect_overlap(a, (Rect) {10, 0, 10, 10}),
              "sharing a vertical edge is not an overlap");
    CHECK_MSG(!rect_overlap(a, (Rect) {0, 10, 10, 10}),
              "sharing a horizontal edge is not an overlap");
    CHECK_MSG(!rect_overlap(a, (Rect) {-10, 0, 10, 10}),
              "sharing an edge from the left is not an overlap");

    /* One unit closer and they do overlap, which is what makes the above
     * a boundary rather than an off-by-one. */
    CHECK(rect_overlap(a, (Rect) {9, 0, 10, 10}));
    CHECK(rect_overlap(a, (Rect) {0, 9, 10, 10}));
}

static void test_rect_overlap_containment(void)
{
    const Rect big = {0, 0, 100, 100};
    const Rect small = {40, 40, 10, 10};

    CHECK(rect_overlap(big, small));
    CHECK_MSG(rect_overlap(small, big), "containment is symmetric");
}

static void test_rect_overlap_degenerate(void)
{
    const Rect a = {0, 0, 10, 10};

    CHECK_MSG(!rect_overlap(a, (Rect) {5, 5, 0, 10}),
              "zero width hits nothing");
    CHECK_MSG(!rect_overlap(a, (Rect) {5, 5, 10, 0}),
              "zero height hits nothing");
    CHECK_MSG(!rect_overlap(a, (Rect) {5, 5, -10, -10}),
              "negative size hits nothing");
    CHECK_MSG(!rect_overlap((Rect) {0, 0, 0, 0}, (Rect) {0, 0, 0, 0}),
              "two empty rects at the same spot still do not overlap");
}

static void test_circle_overlap(void)
{
    const Circle a = {0, 0, 5};

    CHECK(circle_overlap(a, (Circle) {0, 0, 5}));   /* concentric       */
    CHECK(circle_overlap(a, (Circle) {6, 0, 5}));   /* clearly touching */
    CHECK(circle_overlap(a, (Circle) {0, 0, 1}));   /* one inside other */
    CHECK(!circle_overlap(a, (Circle) {50, 0, 5})); /* far apart       */
}

static void test_circle_overlap_tangent(void)
{
    const Circle a = {0, 0, 5};

    /* Centres 10 apart, radii 5 and 5: exactly tangent. */
    CHECK_MSG(!circle_overlap(a, (Circle) {10, 0, 5}),
              "exactly tangent circles do not overlap");
    CHECK(circle_overlap(a, (Circle) {9.9f, 0, 5}));

    /* 3-4-5 triangle: centres exactly 5 apart on the diagonal. Catches an
     * implementation that compares against the wrong squared term. */
    CHECK_MSG(!circle_overlap((Circle) {0, 0, 2}, (Circle) {3, 4, 3}),
              "diagonal tangency at distance 5 with radii 2+3");
    CHECK(circle_overlap((Circle) {0, 0, 2.1f}, (Circle) {3, 4, 3}));
}

static void test_circle_overlap_degenerate(void)
{
    CHECK_MSG(!circle_overlap((Circle) {0, 0, 0}, (Circle) {0, 0, 5}),
              "zero radius hits nothing");
    CHECK_MSG(!circle_overlap((Circle) {0, 0, -5}, (Circle) {0, 0, 5}),
              "negative radius hits nothing");
}

static void test_point_in_rect(void)
{
    const Rect r = {10, 20, 30, 40}; /* x 10..40, y 20..60 */

    CHECK(point_in_rect((Vec2) {25, 40}, r)); /* middle */

    CHECK(!point_in_rect((Vec2) {9, 40}, r));  /* left of  */
    CHECK(!point_in_rect((Vec2) {41, 40}, r)); /* right of */
    CHECK(!point_in_rect((Vec2) {25, 19}, r)); /* above    */
    CHECK(!point_in_rect((Vec2) {25, 61}, r)); /* below    */
}

static void test_point_in_rect_edges(void)
{
    const Rect r = {10, 20, 30, 40};

    /* Half-open: near edges belong to this rect, far edges to the next one.
     * Tiling rects this way puts every pixel in exactly one of them. */
    CHECK_MSG(point_in_rect((Vec2) {10, 20}, r), "top-left corner is inside");
    CHECK_MSG(point_in_rect((Vec2) {10, 40}, r), "left edge is inside");
    CHECK_MSG(point_in_rect((Vec2) {25, 20}, r), "top edge is inside");

    CHECK_MSG(!point_in_rect((Vec2) {40, 40}, r), "right edge is outside");
    CHECK_MSG(!point_in_rect((Vec2) {25, 60}, r), "bottom edge is outside");
    CHECK_MSG(!point_in_rect((Vec2) {40, 60}, r),
              "bottom-right corner is outside");

    /* The pixel just inside each far edge still counts. */
    CHECK(point_in_rect((Vec2) {39, 59}, r));
}

static void test_point_in_rect_degenerate(void)
{
    CHECK_MSG(!point_in_rect((Vec2) {0, 0}, (Rect) {0, 0, 0, 0}),
              "an empty rect contains nothing, not even its own corner");
}

int main(void)
{
    test_rect_overlap_obvious();
    test_rect_overlap_needs_both_axes();
    test_rect_overlap_edges();
    test_rect_overlap_containment();
    test_rect_overlap_degenerate();

    test_circle_overlap();
    test_circle_overlap_tangent();
    test_circle_overlap_degenerate();

    test_point_in_rect();
    test_point_in_rect_edges();
    test_point_in_rect_degenerate();

    return test_report("collide");
}
