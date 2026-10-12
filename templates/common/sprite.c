#include "sprite.h"

#include <stddef.h> /* NULL */

Sprite sprite_make(float x, float y, float w, float h)
{
    Sprite s;
    s.pos.x = x;
    s.pos.y = y;
    s.vel.x = 0.0f;
    s.vel.y = 0.0f;
    s.size.x = w;
    s.size.y = h;
    return s;
}

Rect sprite_bounds(const Sprite *s)
{
    Rect r;
    r.x = s->pos.x;
    r.y = s->pos.y;
    r.w = s->size.x;
    r.h = s->size.y;
    return r;
}

Vec2 sprite_centre(const Sprite *s)
{
    Vec2 c;
    c.x = s->pos.x + s->size.x / 2.0f;
    c.y = s->pos.y + s->size.y / 2.0f;
    return c;
}

void sprite_integrate(Sprite *s)
{
    s->pos.x += s->vel.x;
    s->pos.y += s->vel.y;
}

void sprite_clamp_to(Sprite *s, Rect bounds)
{
    const float max_x = bounds.x + bounds.w - s->size.x;
    const float max_y = bounds.y + bounds.h - s->size.y;

    /* Clamp the far edge first, then the near one. Order matters when the
     * sprite is wider than the bounds: max_x is then less than bounds.x, and
     * doing it this way pins the sprite to the top-left instead of leaving
     * it stuck to whichever edge happened to be tested last. */
    if (s->pos.x > max_x) {
        s->pos.x = max_x;
    }
    if (s->pos.x < bounds.x) {
        s->pos.x = bounds.x;
    }

    if (s->pos.y > max_y) {
        s->pos.y = max_y;
    }
    if (s->pos.y < bounds.y) {
        s->pos.y = bounds.y;
    }
}

void sprite_wrap_in(Sprite *s, Rect bounds)
{
    /* Only once the sprite is entirely past an edge: its trailing edge has
     * to clear the boundary before the leading edge comes back in on the
     * other side. Wrapping on first contact makes it flicker across the
     * screen while still half on it. */
    if (s->pos.x + s->size.x < bounds.x) {
        s->pos.x = bounds.x + bounds.w;
    } else if (s->pos.x > bounds.x + bounds.w) {
        s->pos.x = bounds.x - s->size.x;
    }

    if (s->pos.y + s->size.y < bounds.y) {
        s->pos.y = bounds.y + bounds.h;
    } else if (s->pos.y > bounds.y + bounds.h) {
        s->pos.y = bounds.y - s->size.y;
    }
}

bool sprite_is_offscreen(const Sprite *s, Rect bounds)
{
    return !rect_overlap(sprite_bounds(s), bounds);
}

#ifdef GEKKO

void sprite_draw_rect(const Sprite *s, u32 colour)
{
    GRRLIB_Rectangle(s->pos.x, s->pos.y, s->size.x, s->size.y, colour, true);
}

void sprite_draw_texture(const Sprite *s, GRRLIB_texImg *tex)
{
    if (tex == NULL) {
        return;
    }
    GRRLIB_DrawImg(s->pos.x, s->pos.y, tex, 0.0f, 1.0f, 1.0f, 0xFFFFFFFF);
}

#endif /* GEKKO */
