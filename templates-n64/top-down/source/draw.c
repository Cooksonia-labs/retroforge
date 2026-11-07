#include "draw.h"

#include <libdragon.h>

#include "config.h"
#include "gfx.h"

/*
 * THE FRAME'S SURFACE, ACQUIRED LAZILY AND SHOWN ONCE.
 *
 * libdragon's display_get() BLOCKS until a buffer is free, so when it is
 * called decides where the frame waits. Calling it at the top of the loop
 * would mean waiting before reading the pad; calling it on the first DRAW of
 * a frame means the wait happens after the game has already decided what this
 * frame contains, which is the shape every other port has.
 *
 * Every screen in hud.c begins with draw_clear(), so in practice the acquire
 * happens there -- but any primitive will do it, which is what keeps
 * hud_draw_banner() (drawn after the world, with no clear of its own)
 * correct.
 */
static surface_t *frame;

static surface_t *target(void)
{
    if (frame == NULL) {
        frame = display_get();
    }
    return frame;
}

/*
 * A config.h literal is 0xRRGGBBAA; libdragon wants the four bytes
 * separately. The alpha is dropped for everything but the veil, because a
 * 16-bit framebuffer has one bit of it and none of these shapes is
 * translucent.
 */
static uint32_t colour(unsigned rgba)
{
    return graphics_make_color((int) ((rgba >> 24) & 0xFFu),
                               (int) ((rgba >> 16) & 0xFFu),
                               (int) ((rgba >> 8) & 0xFFu), 255);
}

void draw_init(void)
{
    frame = NULL;
}

void draw_flush(void)
{
    /*
     * Nothing to show is not an error: a frame in which the game drew
     * nothing at all never acquired a buffer, and showing a surface that was
     * never acquired would be a null dereference rather than a blank screen.
     */
    if (frame != NULL) {
        display_show(frame);
        frame = NULL;
    }
}

void draw_clear(unsigned rgba)
{
    graphics_fill_screen(target(), colour(rgba));
}

void draw_rect(float x, float y, float w, float h, unsigned rgba)
{
    if (w <= 0.0f || h <= 0.0f) {
        return;
    }
    graphics_draw_box(target(), (int) (x + 0.5f), (int) (y + 0.5f),
                      (int) (w + 0.5f), (int) (h + 0.5f), colour(rgba));
}

void draw_frame(float x, float y, float w, float h, unsigned rgba)
{
    const int ix = (int) (x + 0.5f), iy = (int) (y + 0.5f);
    const int iw = (int) (w + 0.5f), ih = (int) (h + 0.5f);
    const uint32_t c = colour(rgba);
    surface_t *s = target();

    if (iw <= 0 || ih <= 0) {
        return;
    }

    /*
     * Four one-pixel boxes rather than four lines.
     *
     * graphics_draw_line would do it and takes a slope it does not need here;
     * a box of height 1 is the same pixels through the straight run. The
     * corners are covered twice, which costs two pixels and removes the
     * off-by-one that every hand-written rectangle outline gets wrong once.
     */
    graphics_draw_box(s, ix, iy, iw, 1, c);
    graphics_draw_box(s, ix, iy + ih - 1, iw, 1, c);
    graphics_draw_box(s, ix, iy, 1, ih, c);
    graphics_draw_box(s, ix + iw - 1, iy, 1, ih, c);
}

void draw_disc(float cx, float cy, float r, unsigned rgba)
{
    const int icx = (int) (cx + 0.5f), icy = (int) (cy + 0.5f);
    const int ir = (int) (r + 0.5f);
    const uint32_t c = colour(rgba);
    surface_t *s = target();

    if (ir <= 0) {
        return;
    }

    /*
     * One horizontal span per row, which is the cheap way to fill a circle
     * and the only one that does not leave gaps.
     *
     * The half-pixel offsets are what centre it: a disc of radius r spans
     * 2r pixels, so the centre sits BETWEEN pixels and testing
     * (dy + 0.5) against r keeps the top and bottom rows the same width as
     * each other. Plotting per pixel with a distance test would be the same
     * shape and several thousand more function calls a frame.
     */
    for (int dy = -ir; dy < ir; dy++) {
        const float fy = (float) dy + 0.5f;
        const float inside = (float) (ir * ir) - fy * fy;

        if (inside <= 0.0f) {
            continue;
        }

        int half = (int) (__builtin_sqrtf(inside) + 0.5f);

        if (half <= 0) {
            continue;
        }
        graphics_draw_box(s, icx - half, icy + dy, half * 2, 1, c);
    }
}

void draw_veil(unsigned rgba)
{
    /*
     * A real blend, and the alpha byte is read rather than ignored.
     *
     * graphics_draw_box_trans mixes each pixel with what is already there, so
     * COL_VEIL's 0x96 arrives on screen as 0x96 -- the first time since the
     * Wii that this call means what hud.c thinks it means. The GBA stipples
     * because it cannot blend, and the Mega Drive reaches for a hardware
     * shadow bit instead.
     */
    graphics_draw_box_trans(target(), 0, 0, SCREEN_WIDTH, SCREEN_HEIGHT,
                            graphics_make_color((int) ((rgba >> 24) & 0xFFu),
                                                (int) ((rgba >> 16) & 0xFFu),
                                                (int) ((rgba >> 8) & 0xFFu),
                                                (int) (rgba & 0xFFu)));
}

void draw_pixel(int x, int y, unsigned rgba)
{
    graphics_draw_pixel(target(), x, y, colour(rgba));
}
