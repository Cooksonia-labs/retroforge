#include "draw.h"

#include <psxgpu.h>

#include "gpu.h"

/* The widest and tallest a primitive may be, so a bad extent is refused
 * rather than wrapped. The GPU's width and height fields are 16-bit and the
 * screen is 320x240; nothing this game draws is legitimately bigger. */
#define MAX_EXTENT 1024

void draw_rgb(unsigned rgba, uint8_t *r, uint8_t *g, uint8_t *b)
{
    *r = (uint8_t) ((rgba >> 24) & 0xFFu);
    *g = (uint8_t) ((rgba >> 16) & 0xFFu);
    *b = (uint8_t) ((rgba >> 8) & 0xFFu);
}

/*
 * floor(sqrt(n)), by trying every candidate.
 *
 * Deliberately the dullest implementation available. The alternatives are
 * psxgte's SquareRoot0 -- which is in the one PSn00bSDK library this build
 * refuses to link, for the legal reason CMakeLists.txt sets out -- or a
 * Newton iteration, which needs its initial guess and its termination
 * thought about. This runs at most 26 times for the largest radius the game
 * draws (the boss, at 13) and is correct by inspection.
 */
static int isqrt_floor(int n)
{
    int r = 0;

    if (n <= 0) {
        return 0;
    }
    while (r < MAX_EXTENT && (r + 1) * (r + 1) <= n) {
        r++;
    }
    return r;
}

void draw_rect(int x, int y, int w, int h, unsigned rgba)
{
    /*
     * A zero or negative extent draws NOTHING rather than reaching the GPU.
     * TILE's w and h are unsigned, so a width of -1 would arrive as 65535 and
     * paint the whole screen in a colour the frame never asked for -- which
     * reads as a rendering bug miles from the arithmetic that caused it. The
     * Wii's GRRLIB_Rectangle is forgiving about this; the hardware is not.
     */
    if (w <= 0 || h <= 0 || w > MAX_EXTENT || h > MAX_EXTENT) {
        return;
    }

    TILE *p = (TILE *) gpu_alloc(sizeof(TILE));

    if (p == NULL) {
        return; /* the frame's buffer is full; gpu_dropped() reports it */
    }

    setTile(p);
    setXY0(p, (int16_t) x, (int16_t) y);
    setWH(p, (int16_t) w, (int16_t) h);

    uint8_t r, g, b;
    draw_rgb(rgba, &r, &g, &b);
    setRGB0(p, r, g, b);

    gpu_add(p);
}

void draw_rect_outline(int x, int y, int w, int h, unsigned rgba)
{
    if (w <= 0 || h <= 0) {
        return;
    }

    /* Top and bottom span the full width; the sides are inset by one at each
     * end so the four pieces meet exactly once at each corner instead of
     * double-covering it. Double coverage is invisible on an opaque colour
     * and wrong the moment somebody makes the outline semi-transparent. */
    draw_rect(x, y, w, 1, rgba);
    draw_rect(x, y + h - 1, w, 1, rgba);
    draw_rect(x, y + 1, 1, h - 2, rgba);
    draw_rect(x + w - 1, y + 1, 1, h - 2, rgba);
}

void draw_disc(int cx, int cy, int r, unsigned rgba)
{
    if (r <= 0 || r > MAX_EXTENT) {
        return;
    }

    const int rr = r * r;

    for (int dy = -r; dy <= r; dy++) {
        const int half = isqrt_floor(rr - dy * dy);

        if (half <= 0) {
            /* The single pixel at the very top and bottom of the disc. Drawn
             * rather than skipped: without it a small disc has two flat
             * notches, which at a radius of four is most of its outline. */
            draw_rect(cx, cy + dy, 1, 1, rgba);
            continue;
        }
        draw_rect(cx - half, cy + dy, half * 2, 1, rgba);
    }
}

void draw_veil(unsigned rgba)
{
    /*
     * The blend mode, set explicitly.
     *
     * An untextured primitive with its semi-transparency bit set blends using
     * whatever mode the LAST texture page word selected -- so a veil that
     * trusted the default would quietly change appearance the first time
     * text.c's font page was given a different abr, and the symptom would be
     * a pause screen that got brighter for no reason anybody could point at.
     *
     * abr 0 is the even half-and-half mix. tp is 0 and the page coordinates
     * are 0 because no texture is being selected here; only the blend field
     * of this word matters, and the next textured primitive sets its own page
     * anyway.
     */
    DR_TPAGE *mode = (DR_TPAGE *) gpu_alloc(sizeof(DR_TPAGE));

    if (mode != NULL) {
        setDrawTPage(mode, 0, 1, getTPage(0, 0, 0, 0));
        gpu_add(mode);
    }

    TILE *p = (TILE *) gpu_alloc(sizeof(TILE));

    if (p == NULL) {
        return;
    }

    setTile(p);
    setXY0(p, 0, 0);
    setWH(p, (int16_t) SCREEN_W, (int16_t) SCREEN_H);

    uint8_t r, g, b;
    draw_rgb(rgba, &r, &g, &b);
    setRGB0(p, r, g, b);

    /* The one bit that makes this a veil rather than a solid curtain. */
    setSemiTrans(p, 1);

    gpu_add(p);
}
