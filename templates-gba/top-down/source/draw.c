#include "draw.h"

#include <tonc.h>

#include "config.h"

/*
 * ---------------------------------------------------------------------------
 * THE PALETTE, AND WHAT HAPPENS TO A COLOUR THAT IS NOT IN IT.
 *
 * Mode 4 is 8bpp: every pixel is an index, and the colour it shows comes from
 * this table. config.h holds eighteen colour literals and the game ships no
 * art, so the entire palette is known at compile time -- which is the whole
 * reason a paletted mode costs this game nothing.
 *
 * An unrecognised colour resolves to RF_PAL_UNMAPPED, which is MAGENTA. The
 * tempting alternative is a nearest-colour search, and it is the wrong call:
 * it would make a colour that was never added to this table come out
 * approximately right, so adding a nineteenth colour to config.h and
 * forgetting this file would look like it worked. Magenta is a colour this
 * game never uses on purpose, so it reads as a bug from across the room.
 *
 * Index 0 is the background because mode 4 shows palette entry 0 wherever
 * nothing has been drawn.
 * ---------------------------------------------------------------------------
 */
#define RF_PAL_BACKGROUND 0
#define RF_PAL_UNMAPPED 19

typedef struct {
    unsigned rgba;
    uint8_t index;
} PaletteEntry;

static const PaletteEntry PALETTE[] = {
    {COL_BACKGROUND, RF_PAL_BACKGROUND},
    {COL_ARENA_FLOOR, 1},
    {COL_ARENA_EDGE, 2},
    {COL_PLAYER, 3},
    {COL_PLAYER_HURT, 4},
    {COL_PICKUP, 5},
    {COL_HUD_PANEL, 6},
    {COL_TEXT, 7},
    {COL_DIM, 8},
    {COL_ACCENT, 9},
    {COL_WARN, 10},
    {COL_DANGER, 11},
    {COL_ENEMY_CHASER, 12},
    {COL_ENEMY_DRIFTER, 13},
    {COL_ENEMY_WEAVER, 14},
    {COL_ENEMY_SPRINTER, 15},
    {COL_ENEMY_ORBITER, 16},
    {COL_ENEMY_BOSS, 17},
    {COL_VEIL, 18},
};

#define PALETTE_COUNT ((int) (sizeof(PALETTE) / sizeof(PALETTE[0])))

/* 0xRRGGBBAA into the GBA's 15-bit BGR. The alpha byte is dropped: there is
 * no per-pixel alpha anywhere in this hardware's bitmap path. The >> 3 is the
 * quantisation from 8 bits a channel to 5 -- these are the same colours as
 * the Wii's, rounded to what the screen can show. */
static COLOR to_color(unsigned rgba)
{
    const int r = (int) ((rgba >> 24) & 0xFFu);
    const int g = (int) ((rgba >> 16) & 0xFFu);
    const int b = (int) ((rgba >> 8) & 0xFFu);

    return RGB15(r >> 3, g >> 3, b >> 3);
}

void draw_load_palette(void)
{
    for (int i = 0; i < PALETTE_COUNT; i++) {
        pal_bg_mem[PALETTE[i].index] = to_color(PALETTE[i].rgba);
    }

    /* Magenta, at full intensity, for anything this table does not know. */
    pal_bg_mem[RF_PAL_UNMAPPED] = RGB15(31, 0, 31);
}

uint8_t draw_index(unsigned rgba)
{
    for (int i = 0; i < PALETTE_COUNT; i++) {
        if (PALETTE[i].rgba == rgba) {
            return PALETTE[i].index;
        }
    }
    return RF_PAL_UNMAPPED;
}

/*
 * ---------------------------------------------------------------------------
 * CLIPPING, WHICH libtonc DOES NOT DO.
 *
 * tonc_video.h is explicit about it: m4_rect is "normalized, but not
 * clipped", and the same holds for m4_hline and m4_plot. An unclipped write
 * past the edge does not wrap or get dropped -- it runs off the end of the
 * row into the next one, and past the end of the page into whatever VRAM
 * follows.
 *
 * This game draws things that are legitimately part-way off the playfield:
 * enemies approach from outside the arena, and the arena is inset from the
 * screen but the HUD band and the veil span the whole width. So every
 * primitive here clips, once, in one place, rather than each caller
 * remembering to.
 *
 * tonc's rectangle convention is left/top INCLUSIVE, right/bottom EXCLUSIVE,
 * which is also the half-open convention templates/common/collide.h uses --
 * so a width is a width and nothing is off by one at the boundary.
 * ---------------------------------------------------------------------------
 */

/* Clamp a span to the screen, returning false when nothing is left of it. */
static bool clip_span(int *lo, int *hi, int limit)
{
    if (*lo < 0) {
        *lo = 0;
    }
    if (*hi > limit) {
        *hi = limit;
    }
    return *hi > *lo;
}

static void fill_rect_px(int left, int top, int right, int bottom, uint8_t idx)
{
    if (!clip_span(&left, &right, SCREEN_WIDTH)) {
        return;
    }
    if (!clip_span(&top, &bottom, SCREEN_HEIGHT)) {
        return;
    }
    m4_rect(left, top, right, bottom, idx);
}

static void hline_px(int x1, int x2, int y, uint8_t idx)
{
    if (y < 0 || y >= SCREEN_HEIGHT) {
        return;
    }
    if (!clip_span(&x1, &x2, SCREEN_WIDTH)) {
        return;
    }
    /* m4_hline's second x is INCLUSIVE, unlike m4_rect's. Converting here
     * keeps every caller in this file on the half-open convention. */
    m4_hline(x1, y, x2 - 1, idx);
}

void draw_clear(unsigned rgba)
{
    /* m4_fill writes the whole page as 32-bit words, which is far quicker
     * than a full-screen rectangle and needs no clipping. */
    m4_fill(draw_index(rgba));
}

void draw_rect(float x, float y, float w, float h, unsigned rgba)
{
    const int left = (int) x;
    const int top = (int) y;

    fill_rect_px(left, top, left + (int) w, top + (int) h, draw_index(rgba));
}

void draw_frame(float x, float y, float w, float h, unsigned rgba)
{
    const int left = (int) x;
    const int top = (int) y;
    const int right = left + (int) w;
    const int bottom = top + (int) h;
    const uint8_t idx = draw_index(rgba);

    /* Four clipped edges rather than m4_frame, which is not clipped either.
     * Drawn as spans so a frame whose left edge is off-screen still shows the
     * three edges that are not. */
    hline_px(left, right, top, idx);
    hline_px(left, right, bottom - 1, idx);
    fill_rect_px(left, top, left + 1, bottom, idx);
    fill_rect_px(right - 1, top, right, bottom, idx);
}

/*
 * An integer square root, because there is no libm here and there must not be.
 *
 * The shared logic already avoids math.h on every console -- enemy.c carries
 * its own sqrt approximation precisely so the game needs no libm anywhere --
 * and on a machine with no FPU, linking one in to draw a nine-pixel circle
 * would be absurd. This is the standard bit-by-bit method: exact for every
 * non-negative int, no division, no floats.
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
    const int centre_x = (int) cx;
    const int centre_y = (int) cy;
    const int radius = (int) r;
    const uint8_t idx = draw_index(rgba);

    if (radius <= 0) {
        return;
    }

    /*
     * Scanline-filled, because the GPU-less alternative is plotting the
     * circumference and flood-filling it. One horizontal span per row is a
     * single bmp8_hline call, and a pickup is six pixels across -- so a disc
     * costs six spans, not thirty-six pixel writes.
     */
    for (int dy = -radius; dy <= radius; dy++) {
        const int half = isqrt(radius * radius - dy * dy);

        hline_px(centre_x - half, centre_x + half + 1, centre_y + dy, idx);
    }
}

void draw_veil(unsigned rgba)
{
    const uint8_t idx = draw_index(rgba);

    /*
     * A SCANLINE DIM, NOT AN ALPHA BLEND, and the difference is the hardware.
     *
     * COL_VEIL's 0x96 alpha byte is read as a 59% alpha on the Wii, where
     * GRRLIB blends. Mode 4 writes land in a paletted framebuffer with
     * nothing in the path that could blend them, and the GBA's blending
     * hardware works on backgrounds and sprites rather than on bitmap writes.
     *
     * So every other row is overwritten with the veil colour, which dims the
     * frozen frame by half and leaves it legible underneath -- the honest
     * approximation of a 59% veil on a machine that has no 59%.
     *
     * Every other ROW rather than a checkerboard: a checkerboard is the
     * better-looking dither, but it cannot be drawn as spans. It would be
     * nineteen thousand read-modify-write pixel writes, because two
     * horizontally adjacent 8bpp pixels share one halfword of VRAM. Eighty
     * full-width spans do the same job for a fraction of the frame.
     */
    for (int y = 0; y < SCREEN_HEIGHT; y += 2) {
        hline_px(0, SCREEN_WIDTH, y, idx);
    }
}
