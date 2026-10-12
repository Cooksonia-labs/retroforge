/*
 * sprite.h -- something with a position, a velocity and a size.
 *
 * The motion half of this file is plain C and compiles on a laptop, so the
 * wrap and clamp arithmetic is covered by `make test`. Only the two drawing
 * functions need GRRLIB, and they sit behind #ifdef GEKKO -- the define the
 * Wii build supplies via MACHDEP. Without that split, the fiddliest code
 * here would only be reachable through an emulator.
 *
 *     Sprite s = sprite_make(100, 50, 32, 32);
 *     s.vel = (Vec2){ 2.0f, 0.0f };
 *     sprite_integrate(&s);
 *     sprite_clamp_to(&s, screen);
 *     sprite_draw_rect(&s, RGBA(255,255,255,255));   // Wii only
 */

#ifndef RETROFORGE_SPRITE_H
#define RETROFORGE_SPRITE_H

#include "collide.h"

#ifdef GEKKO
#include <grrlib.h>
#endif

typedef struct {
    Vec2 pos;  /* top-left corner, matching Rect */
    Vec2 vel;  /* pixels per frame */
    Vec2 size; /* width and height */
} Sprite;

Sprite sprite_make(float x, float y, float w, float h);

/* The sprite's box, for anything in collide.h. */
Rect sprite_bounds(const Sprite *s);

Vec2 sprite_centre(const Sprite *s);

/* pos += vel. One frame of movement; no acceleration, no delta time -- the
 * Wii's frame rate is the clock (see docs/ARCHITECTURE.md). */
void sprite_integrate(Sprite *s);

/*
 * Keep the sprite wholly inside `bounds`. Position only: velocity is left
 * alone so the caller decides whether hitting a wall should stop, bounce or
 * keep pushing. If the sprite is larger than the bounds it is pinned to the
 * top-left rather than jittering between two impossible constraints.
 */
void sprite_clamp_to(Sprite *s, Rect bounds);

/*
 * Wrap around the edges of `bounds`, asteroids-style. The sprite only
 * reappears once it has left *completely* -- wrapping the instant it touched
 * an edge would make it blink across the screen while still half visible.
 */
void sprite_wrap_in(Sprite *s, Rect bounds);

/* True when no part of the sprite is inside `bounds`. */
bool sprite_is_offscreen(const Sprite *s, Rect bounds);

#ifdef GEKKO
void sprite_draw_rect(const Sprite *s, u32 colour);
void sprite_draw_texture(const Sprite *s, GRRLIB_texImg *tex);
#endif

#endif /* RETROFORGE_SPRITE_H */
