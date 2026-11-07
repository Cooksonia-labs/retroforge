#include "draw.h"

#include <nds.h>

#include "config.h"
#include "gfx.h"

/*
 * THE TWO BUFFERS, AND WHY THE FLIP IS A MAP BASE RATHER THAN A VIDEO MODE.
 *
 * gfx.c maps VRAM banks A and B contiguously as main-engine background
 * memory -- A at 0x06000000, B at 0x06020000 -- and creates a 256x256 16-bit
 * bitmap background over them. A 256x256 16-bit bitmap is 0x20000 bytes, so
 * the two buffers are exactly the two banks and the second begins one bank
 * along.
 *
 * Flipping is therefore `bgSetMapBase`, not `videoSetMode`: for a bitmap
 * background the base is counted in 16 KB units, so buffer 0 is base 0 and
 * buffer 1 is base 8 (0x20000 / 0x4000). Nothing is copied either way; see
 * gfx.c for why this route rather than MODE_FB0, which produced a blank
 * screen.
 *
 * THE STRIDE IS 256 AND SO IS SCREEN_WIDTH, which is what lets span() index
 * with `y * SCREEN_WIDTH + x`. That is a coincidence of this console's panel
 * being 256 wide and the smallest bitmap background that holds 192 rows being
 * 256x256 -- so it is asserted rather than relied on.
 */
#define BUFFER_WORDS 0x10000 /* 0x20000 bytes, as u16 */
#define BUFFER_1_MAP_BASE 8  /* 0x20000 / 0x4000 */

_Static_assert(SCREEN_WIDTH == 256,
               "span() indexes a 256-wide bitmap background with SCREEN_WIDTH; "
               "a narrower screen needs an explicit stride");
_Static_assert(SCREEN_HEIGHT <= 256, "the bitmap background is 256 rows tall");

/* Where draw_* writes: always the buffer the panel is NOT reading. */
static u16 *back;

/* Which buffer the panel is reading, and the layer it reads it through. */
static int showing;
static int bg_layer;

/*
 * A config.h literal is 0xRRGGBBAA and the DS wants 5 bits a channel with an
 * opacity bit on top.
 *
 * THE LOW THREE BITS OF EVERY CHANNEL ARE DROPPED, which is a real loss and a
 * harmless one for this game: every colour in config.h is a flat UI tone with
 * no gradient in it to band. A photograph would need dithering.
 *
 * BIT 15 IS NOT OPTIONAL. In LCD framebuffer mode it is the per-pixel opacity
 * bit, and a pixel written without it is transparent -- which on a direct
 * framebuffer means black, not "shows what is underneath". Leaving it out
 * produces a screen that looks like nothing was drawn at all, and that is
 * exactly how it presents: the build succeeds, the game runs, the panel is
 * black. ARGB16's first argument is where it goes.
 */
static inline u16 colour(unsigned rgba)
{
    return ARGB16(1, (int) ((rgba >> 27) & 0x1Fu), (int) ((rgba >> 19) & 0x1Fu),
                  (int) ((rgba >> 11) & 0x1Fu));
}

void draw_init(int layer)
{
    /*
     * gfx.c created the background with mapBase 0, so the panel is reading
     * buffer 0 and the first frame is drawn into buffer 1. Set here rather
     * than assumed, because gfx_init() may run more than once --
     * forge/scaffold.js copies this template and a game is free to
     * re-initialise.
     */
    bg_layer = layer;
    showing = 0;
    back = BG_GFX + BUFFER_WORDS;
}

void draw_flush(void)
{
    /*
     * PRESENT, THEN WAIT -- in that order, and it matters.
     *
     * bgSetMapBase plus bgUpdate write the background control register, which
     * the hardware latches at the next vertical blank. Presenting first and
     * then waiting means the frame just drawn is on screen by the time this
     * returns, and the next frame's drawing starts into a buffer the panel is
     * no longer reading. Waiting first would show the PREVIOUS frame for one
     * extra refresh and then tear the new one into memory still being
     * scanned.
     */
    showing ^= 1;
    bgSetMapBase(bg_layer, showing ? BUFFER_1_MAP_BASE : 0);
    bgUpdate();

    back = showing ? BG_GFX : BG_GFX + BUFFER_WORDS;

    swiWaitForVBlank();
}

/*
 * ONE CLIPPED HORIZONTAL SPAN, WHICH EVERY PRIMITIVE BELOW IS BUILT FROM.
 *
 * Clipping here rather than in each primitive is not tidiness: `back` points
 * at a 128 KB VRAM bank and a write past the end of a row does not wrap, it
 * lands in the next row or past the bank entirely. The shared game logic
 * keeps the player inside the arena, but text.c draws glyphs at coordinates
 * hud.c computes from a score's width, and a long number at the right-hand
 * edge is exactly the case that runs off.
 *
 * So the bounds are enforced once, at the only place that touches memory.
 */
static void span(int x, int y, int w, u16 c)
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

    u16 *p = back + (y * SCREEN_WIDTH) + x;

    for (int i = 0; i < w; i++) {
        p[i] = c;
    }
}

void draw_clear(unsigned rgba)
{
    const u16 c = colour(rgba);

    /*
     * A plain loop over every pixel. dmaFillWords would be faster and is
     * deliberately not used: it fills in 32-bit units, so it can only write
     * an EVEN number of 16-bit pixels, and a 256-wide screen makes that true
     * by luck rather than by construction. A later edit to SCREEN_WIDTH would
     * turn a fast clear into a half-cleared screen. The ARM9 clears 49152
     * words a frame without difficulty.
     */
    for (int y = 0; y < SCREEN_HEIGHT; y++) {
        span(0, y, SCREEN_WIDTH, c);
    }
}

void draw_rect(float x, float y, float w, float h, unsigned rgba)
{
    const int ix = (int) (x + 0.5f), iy = (int) (y + 0.5f);
    const int iw = (int) (w + 0.5f), ih = (int) (h + 0.5f);
    const u16 c = colour(rgba);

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
    const u16 c = colour(rgba);

    if (iw <= 0 || ih <= 0) {
        return;
    }

    /*
     * Four one-pixel spans rather than a loop with a conditional. The corners
     * are covered twice, which costs four pixels and removes the off-by-one
     * that every hand-written rectangle outline gets wrong once -- the same
     * shape templates-n64's draw_frame uses.
     */
    span(ix, iy, iw, c);
    span(ix, iy + ih - 1, iw, c);
    for (int row = 0; row < ih; row++) {
        span(ix, iy + row, 1, c);
        span(ix + iw - 1, iy + row, 1, c);
    }
}

/*
 * An integer square root, because there is no libm linked here and there must
 * not be -- the same function templates-gba carries, for the same reason.
 *
 * THE N64's COPY OF THIS FILE USES __builtin_sqrtf AND THAT WOULD BE WRONG
 * HERE. An N64 has an FPU, so that builtin is one instruction; the DS's ARM9
 * has none, so it becomes a call into soft-float libm -- which would both
 * pull a maths library into a program that otherwise needs none and spend
 * hundreds of cycles per row of a ten-pixel circle. The shared logic already
 * avoids math.h on every console (enemy.c carries its own approximation
 * precisely so that holds), and this keeps that true on the one target where
 * copying the N64 would have quietly broken it.
 *
 * The standard bit-by-bit method: exact for every non-negative int, no
 * division, no floats.
 */
static int isqrt(int n)
{
    if (n <= 0) {
        return 0;
    }

    int rem = 0;
    int root = 0;

    for (int i = 0; i < 16; i++) {
        root <<= 1;
        rem = (rem << 2) | ((n >> 30) & 3);
        n <<= 2;
        if (root < rem) {
            rem -= root + 1;
            root += 2;
        }
    }
    return root >> 1;
}

void draw_disc(float cx, float cy, float r, unsigned rgba)
{
    const int icx = (int) (cx + 0.5f), icy = (int) (cy + 0.5f);
    const int ir = (int) (r + 0.5f);
    const u16 c = colour(rgba);

    if (ir <= 0) {
        return;
    }

    /*
     * One horizontal span per row, which is the cheap way to fill a circle
     * and the only one that does not leave gaps.
     *
     * Integer throughout, unlike the N64's half-pixel version: with isqrt
     * there is no float to take a half-pixel offset in, so the row width is
     * sqrt(r^2 - dy^2) and the circle is symmetric about its centre ROW
     * rather than about the gap between two rows. At these radii the two are
     * a pixel apart and this one costs no soft-float call.
     */
    for (int dy = -ir; dy <= ir; dy++) {
        const int half = isqrt(ir * ir - dy * dy);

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
     * The Wii blends in hardware; the GBA stipples because it cannot blend at
     * all; the Mega Drive reaches for a shadow bit; the N64 has
     * graphics_draw_box_trans. This console has hardware blending too -- but
     * only between BACKGROUND LAYERS, and MODE_FB0 has no layers: the panel
     * reads VRAM directly. BLDCNT has nothing to blend.
     *
     * So the framebuffer is read back and mixed here. That is affordable
     * precisely because we own the memory: one read, one multiply-add per
     * channel, one write, for 49152 pixels, and only on the frames where the
     * game is paused.
     *
     * COL_VEIL's 0x96 therefore arrives on screen as 0x96, which is the
     * second time after the N64 that this call means what hud.c thinks it
     * means.
     */
    const unsigned a = rgba & 0xFFu;
    const unsigned vr = (rgba >> 27) & 0x1Fu;
    const unsigned vg = (rgba >> 19) & 0x1Fu;
    const unsigned vb = (rgba >> 11) & 0x1Fu;

    if (a == 0u) {
        return;
    }
    if (a >= 255u) {
        draw_clear(rgba);
        return;
    }

    const unsigned inv = 255u - a;

    for (int i = 0; i < SCREEN_WIDTH * SCREEN_HEIGHT; i++) {
        const u16 px = back[i];
        const unsigned pr = px & 0x1Fu;
        const unsigned pg = (px >> 5) & 0x1Fu;
        const unsigned pb = (px >> 10) & 0x1Fu;

        back[i] = (u16) ARGB16(1, (int) ((pr * inv + vr * a) / 255u),
                               (int) ((pg * inv + vg * a) / 255u),
                               (int) ((pb * inv + vb * a) / 255u));
    }
}

void draw_pixel(int x, int y, unsigned rgba)
{
    span(x, y, 1, colour(rgba));
}
