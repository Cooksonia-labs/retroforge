#include "draw.h"

#include <pspgu.h>
#include <stddef.h>

#include "config.h"

/*
 * The vertex the whole game is drawn with.
 *
 * FIELD ORDER IS DICTATED BY THE HARDWARE, not by taste. The GU reads a vertex
 * as weights, then texture, then COLOUR, then normal, then POSITION, and
 * skips whatever the vertex-type flags say is absent. So with
 * GU_COLOR_8888|GU_VERTEX_16BIT the colour must come first and the three
 * shorts after it. Swapping them compiles and draws nonsense -- the position
 * is read out of the colour bytes.
 *
 * z is present because GU_VERTEX_16BIT means three shorts, not two, even in
 * GU_TRANSFORM_2D where the value is ignored.
 */
typedef struct {
    unsigned int colour;
    short x, y, z;
} RfVertex;

/*
 * 0xRRGGBBAA, which is how config.h writes a colour, into the GU's 0xAABBGGRR.
 *
 * The PSP framebuffer is 32-bit, so unlike the GBA's palette lookup and the
 * PS1's 15-bit quantisation nothing is lost here -- this is a byte swap and
 * not an approximation. It is also why COL_VEIL's alpha survives: the GU reads
 * the top byte as alpha and blends with it.
 */
static unsigned int gu_colour(unsigned rgba)
{
    const unsigned r = (rgba >> 24) & 0xFFu;
    const unsigned g = (rgba >> 16) & 0xFFu;
    const unsigned b = (rgba >> 8) & 0xFFu;
    const unsigned a = rgba & 0xFFu;

    return (a << 24) | (b << 16) | (g << 8) | r;
}

/*
 * NOTHING IN THIS FILE CLIPS, and that is correct rather than an omission.
 *
 * gfx_init() sets sceGuScissor to the visible screen and enables
 * GU_SCISSOR_TEST, so the hardware discards fragments outside it. The GBA port
 * carries a clip_span() helper and a comment about libtonc's primitives being
 * documented "not clipped"; here the equivalent code would be dead.
 *
 * It matters because this game really does draw past the edges: enemies
 * approach from outside the arena, and draw_disc emits spans computed from a
 * radius without checking whether the pickup is near a wall.
 */
void draw_spans(const RfSpan *spans, int count, unsigned rgba)
{
    if (count <= 0) {
        return;
    }

    /*
     * Two vertices per sprite -- GU_SPRITES is a top-left/bottom-right pair --
     * allocated from the display list itself. sceGuGetMemory is the right
     * allocator here precisely because the lifetime wanted is "until this
     * frame's list has been consumed", which is exactly what it gives.
     */
    RfVertex *v =
        (RfVertex *) sceGuGetMemory((size_t) count * 2 * sizeof(RfVertex));
    if (v == NULL) {
        return;
    }

    const unsigned int colour = gu_colour(rgba);

    for (int i = 0; i < count; i++) {
        RfVertex *tl = &v[i * 2];
        RfVertex *br = &v[i * 2 + 1];

        tl->colour = colour;
        tl->x = spans[i].x;
        tl->y = spans[i].y;
        tl->z = 0;

        br->colour = colour;
        /* Exclusive, so a width is a width: the half-open convention
         * templates/common/collide.h uses throughout. */
        br->x = (short) (spans[i].x + spans[i].w);
        br->y = (short) (spans[i].y + spans[i].h);
        br->z = 0;
    }

    sceGuDrawArray(GU_SPRITES,
                   GU_COLOR_8888 | GU_VERTEX_16BIT | GU_TRANSFORM_2D, count * 2,
                   0, v);
}

void draw_clear(unsigned rgba)
{
    /*
     * The GU's own clear rather than a full-screen sprite: it writes the
     * buffer without going through the rasteriser, and GU_FAST_CLEAR_BIT lets
     * it do so in wide blocks.
     *
     * sceGuClearColor wants the same ABGR order as a vertex colour.
     */
    sceGuClearColor(gu_colour(rgba));
    sceGuClear(GU_COLOR_BUFFER_BIT | GU_FAST_CLEAR_BIT);
}

void draw_rect(float x, float y, float w, float h, unsigned rgba)
{
    const RfSpan span = {(short) x, (short) y, (short) w, (short) h};

    draw_spans(&span, 1, rgba);
}

void draw_frame(float x, float y, float w, float h, unsigned rgba)
{
    const short left = (short) x;
    const short top = (short) y;
    const short width = (short) w;
    const short height = (short) h;

    /* Four one-pixel edges, batched: the top and bottom run the full width and
     * the sides fill in between them. */
    const RfSpan edges[4] = {
        {left, top, width, 1},
        {left, (short) (top + height - 1), width, 1},
        {left, top, 1, height},
        {(short) (left + width - 1), top, 1, height},
    };

    draw_spans(edges, 4, rgba);
}

/*
 * An integer square root, because there is no libm here and there must not be.
 *
 * The same function the GBA port carries, for the same reason: the shared
 * logic avoids math.h on every console -- enemy.c has its own sqrt
 * approximation precisely so the game needs no libm anywhere -- and pulling
 * one in to draw a ten-pixel circle would invite its use elsewhere. Bit-by-bit
 * method: exact for every non-negative int, no division, no floats.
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

    if (radius <= 0) {
        return;
    }

    /*
     * Scanline-filled, one span per row, batched into a single draw call.
     *
     * PICKUP_SIZE is 10, so a pickup is five rows above centre and five below
     * -- eleven spans. The alternative on hardware with no circle primitive is
     * a triangle fan, which would need a sin table this game does not have and
     * would look worse at this size.
     */
    RfSpan rows[(int) PICKUP_SIZE * 2 + 3];
    const int capacity = (int) (sizeof(rows) / sizeof(rows[0]));
    int count = 0;

    for (int dy = -radius; dy <= radius && count < capacity; dy++) {
        const int half = isqrt(radius * radius - dy * dy);

        rows[count].x = (short) (centre_x - half);
        rows[count].y = (short) (centre_y + dy);
        rows[count].w = (short) (half * 2 + 1);
        rows[count].h = 1;
        count++;
    }

    draw_spans(rows, count, rgba);
}

void draw_veil(unsigned rgba)
{
    /*
     * ONE SPRITE, AND THE ALPHA IS REAL.
     *
     * The GBA dims alternate scanlines because a mode-4 write cannot blend;
     * the PS1 uses a fixed 50/50 hardware mode because that is the closest of
     * the four it has. The GU blends per pixel against the colour already in
     * the buffer, so COL_VEIL's 0x96 arrives as 0x96 and the frozen game shows
     * through at exactly the intended strength. gfx_init() leaves GU_BLEND on
     * for the whole run so this needs no state change.
     */
    draw_rect(0.0f, 0.0f, (float) SCREEN_WIDTH, (float) SCREEN_HEIGHT, rgba);
}
