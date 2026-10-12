#include "collide.h"

/* A rect with no area cannot overlap or contain anything. Without this an
 * empty rect at the origin would still "touch" things straddling it, which
 * is how a destroyed object keeps scoring hits. */
static bool rect_is_empty(Rect r)
{
    return r.w <= 0.0f || r.h <= 0.0f;
}

bool rect_overlap(Rect a, Rect b)
{
    if (rect_is_empty(a) || rect_is_empty(b)) {
        return false;
    }

    /* Strict <, so sharing an edge is not an overlap. */
    return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h &&
           b.y < a.y + a.h;
}

bool circle_overlap(Circle a, Circle b)
{
    if (a.r <= 0.0f || b.r <= 0.0f) {
        return false;
    }

    const float dx = b.x - a.x;
    const float dy = b.y - a.y;
    const float reach = a.r + b.r;

    /* Squared on both sides: same answer, no sqrt, no libm. Strict <, so
     * exactly tangent is not an overlap. */
    return (dx * dx + dy * dy) < (reach * reach);
}

bool point_in_rect(Vec2 p, Rect r)
{
    if (rect_is_empty(r)) {
        return false;
    }

    /* Half-open: the left and top edges belong to the rect, the right and
     * bottom edges belong to whatever is next to it. Tiling rects this way
     * means no pixel is in two of them and none is in neither. */
    return p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h;
}
