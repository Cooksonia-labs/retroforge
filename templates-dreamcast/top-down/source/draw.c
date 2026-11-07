#include "draw.h"

#include <kos.h>

#include "config.h"
#include "gfx.h"

/*
 * TWO FRAMEBUFFERS IN VIDEO MEMORY, AND KallistiOS MOVES THE POINTER.
 *
 * `vram_s` is a uint16_t* that KallistiOS points at the framebuffer for the
 * CPU to write; `vid_flip(n)` displays buffer n and repoints vram_s at the
 * next one. A Dreamcast has 8 MB of video memory and a 640x480 RGB565 frame
 * is 614400 bytes, so two buffers cost 1.2 MB of it and there is no question
 * of fitting.
 *
 * SO THIS PORT DOES NOT HOLD ITS OWN BUFFER POINTERS, unlike the DS's, which
 * tracks two VRAM banks itself and flips a map base. Here the SDK owns the
 * bookkeeping and `vram_s` is simply read fresh on each use -- which is why
 * the span() helper below reads it rather than caching it in a static. A
 * cached copy would be correct until the first vid_flip and silently wrong
 * after.
 */

/*
 * A config.h literal is 0xRRGGBBAA; this console wants 5-6-5 with no alpha.
 *
 * SIX BITS OF GREEN, which is the only 16-bit target here that gets them --
 * the DS is 5-5-5. Green is the channel the eye resolves best, so a colour on
 * this console is closer to the literal than on any other 16-bit console in
 * the repo.
 */
static inline uint16 colour(unsigned rgba)
{
    return (uint16) ((((rgba >> 24) & 0xF8u) << 8) |
                     (((rgba >> 16) & 0xFCu) << 3) |
                     (((rgba >> 8) & 0xF8u) >> 3));
}

void draw_init(void)
{
    /* Nothing to set up: vid_set_mode() has already pointed vram_s at a
     * buffer, and draw_flush() is what advances it. Kept as a function
     * because draw.h is shared with two other consoles that do need one. */
}

void draw_flush(void)
{
    /*
     * WAIT, THEN FLIP -- the opposite order from the DS's, and both are
     * right for their hardware.
     *
     * On the DS the flip is a register the hardware latches at the next
     * blank, so writing it first and waiting second costs nothing. Here
     * vid_flip() takes effect immediately, so flipping before the blank would
     * change the buffer the beam is part way through reading and tear. So the
     * blank is waited for first and the flip happens inside it.
     *
     * -1 means "the buffer that is not being displayed", which is also what
     * repoints vram_s for the next frame.
     */
    vid_waitvbl();
    vid_flip(-1);
}

/*
 * ONE CLIPPED HORIZONTAL SPAN, WHICH EVERY PRIMITIVE BELOW IS BUILT FROM.
 *
 * Clipping once, here, rather than in each primitive: this writes into video
 * memory and a run past the end of a row lands in the next row or past the
 * buffer. The shared game logic keeps the player inside the arena, but text.c
 * draws glyphs at coordinates hud.c computes from a score's width, and a long
 * number at the right-hand edge is exactly the case that runs off.
 *
 * vram_s is read on every call rather than cached -- see the note at the top
 * of this file.
 */
static void span(int x, int y, int w, uint16 c)
{
    if (y < 0 || y >= SCREEN_HEIGHT || w <= 0) {
        return;
    }
    if (x < 0) {
        w += x;
        x = 0;
    }
    if (x + w > SCREEN_WIDTH) {
        w = SCREEN_WIDTH - x;
    }
    if (w <= 0) {
        return;
    }

    uint16 *p = vram_s + (y * SCREEN_WIDTH) + x;

    for (int i = 0; i < w; i++) {
        p[i] = c;
    }
}

void draw_clear(unsigned rgba)
{
    const uint16 c = colour(rgba);

    for (int y = 0; y < SCREEN_HEIGHT; y++) {
        span(0, y, SCREEN_WIDTH, c);
    }
}

void draw_rect(float x, float y, float w, float h, unsigned rgba)
{
    const int ix = (int) (x + 0.5f), iy = (int) (y + 0.5f);
    const int iw = (int) (w + 0.5f), ih = (int) (h + 0.5f);
    const uint16 c = colour(rgba);

    if (iw <= 0 || ih <= 0) {
        return;
    }
    for (int row = 0; row < ih; row++) {
        span(ix, iy + row, iw, c);
    }
}

void draw_frame(float x, float y, float w, float h, unsigned rgba)
{
    const int ix = (int) (x + 0.5f), iy = (int) (y + 0.5f);
    const int iw = (int) (w + 0.5f), ih = (int) (h + 0.5f);
    const uint16 c = colour(rgba);

    if (iw <= 0 || ih <= 0) {
        return;
    }

    /* Four one-pixel spans. The corners are covered twice, which costs four
     * pixels and removes the off-by-one every hand-written rectangle outline
     * gets wrong once. */
    span(ix, iy, iw, c);
    span(ix, iy + ih - 1, iw, c);
    for (int row = 0; row < ih; row++) {
        span(ix, iy + row, 1, c);
        span(ix + iw - 1, iy + row, 1, c);
    }
}

void draw_disc(float cx, float cy, float r, unsigned rgba)
{
    const int icx = (int) (cx + 0.5f), icy = (int) (cy + 0.5f);
    const int ir = (int) (r + 0.5f);
    const uint16 c = colour(rgba);

    if (ir <= 0) {
        return;
    }

    /*
     * One horizontal span per row, with the half-pixel offsets that centre
     * it -- the same arithmetic templates-n64 uses, and __builtin_sqrtf is
     * the right call HERE for the same reason it is there: an SH-4 has an
     * FPU, so that builtin is an instruction rather than a library call.
     *
     * templates-nds carries an integer isqrt instead, because an ARM946E-S
     * has no FPU. Do not copy that version here; do not copy this one there.
     */
    for (int dy = -ir; dy < ir; dy++) {
        const float fy = (float) dy + 0.5f;
        const float inside = (float) (ir * ir) - fy * fy;

        if (inside <= 0.0f) {
            continue;
        }

        const int half = (int) (__builtin_sqrtf(inside) + 0.5f);

        if (half <= 0) {
            continue;
        }
        span(icx - half, icy + dy, half * 2, c);
    }
}

void draw_veil(unsigned rgba)
{
    /*
     * A REAL PER-PIXEL BLEND, DONE IN SOFTWARE, AND THE ALPHA BYTE IS READ.
     *
     * RGB565 has no alpha bit, so there is no hardware blend to ask for --
     * and the PowerVR could do one, which would mean building a display list
     * for a game that otherwise never touches the 3D hardware. Reading the
     * framebuffer back and mixing is affordable because this template owns
     * the memory, and it only happens on paused frames.
     *
     * So COL_VEIL's 0x96 arrives on screen as 0x96, which is true on this
     * console, the DS, the N64 and the Wii, and on none of the other four.
     */
    const unsigned a = rgba & 0xFFu;

    if (a == 0u) {
        return;
    }
    if (a >= 255u) {
        draw_clear(rgba);
        return;
    }

    const unsigned inv = 255u - a;
    const unsigned vr = (rgba >> 27) & 0x1Fu; /* 5 bits */
    const unsigned vg = (rgba >> 18) & 0x3Fu; /* 6 bits */
    const unsigned vb = (rgba >> 11) & 0x1Fu; /* 5 bits */

    uint16 *fb = vram_s;

    for (int i = 0; i < SCREEN_WIDTH * SCREEN_HEIGHT; i++) {
        const uint16 px = fb[i];
        const unsigned pr = (px >> 11) & 0x1Fu;
        const unsigned pg = (px >> 5) & 0x3Fu;
        const unsigned pb = px & 0x1Fu;

        fb[i] = (uint16) ((((pr * inv + vr * a) / 255u) << 11) |
                          (((pg * inv + vg * a) / 255u) << 5) |
                          ((pb * inv + vb * a) / 255u));
    }
}

void draw_pixel(int x, int y, unsigned rgba)
{
    span(x, y, 1, colour(rgba));
}
