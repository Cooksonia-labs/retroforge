/*
 * collide.h -- overlap tests, and the shapes everything else here is made of.
 *
 * Deliberately free of any console dependency: plain C99 over float, no
 * GRRLIB, no libogc, not even <math.h>. The same source compiles for the Wii
 * and for your laptop, which is what lets `make test` check this arithmetic
 * in under a second instead of through an emulator.
 *
 * BOUNDARY RULES -- every interval here is half-open, [lo, hi):
 *
 *   - two rects that share exactly an edge do NOT overlap
 *   - two circles exactly tangent do NOT overlap
 *   - a point on a rect's left or top edge IS inside it
 *   - a point on a rect's right or bottom edge is NOT
 *   - a rect with zero or negative width/height overlaps nothing and
 *     contains nothing
 *
 * Picking one convention and applying it everywhere is what stops a player
 * from snagging on a wall they are merely touching, or a bullet from
 * registering a hit one pixel early.
 */

#ifndef RETROFORGE_COLLIDE_H
#define RETROFORGE_COLLIDE_H

#include <stdbool.h>

typedef struct {
    float x, y;
} Vec2;

/* Anchored at the top-left corner, as the screen is. */
typedef struct {
    float x, y, w, h;
} Rect;

typedef struct {
    float x, y, r;
} Circle;

/* Axis-aligned bounding boxes -- the workhorse for players, platforms and
 * pickups. */
bool rect_overlap(Rect a, Rect b);

/* Compares squared distances, so there is no sqrt and no libm. */
bool circle_overlap(Circle a, Circle b);

/* For IR aiming: is the pointer inside this button / target / hitbox? */
bool point_in_rect(Vec2 p, Rect r);

#endif /* RETROFORGE_COLLIDE_H */
