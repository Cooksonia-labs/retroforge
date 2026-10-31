#include "gpu.h"

#include <psxgpu.h>

#include "config.h"

/*
 * The primitive buffer, per frame.
 *
 * Sized from the worst frame this game draws, which is the title screen: six
 * lines of text, and a POLY_FT4 per glyph at 52 bytes each. Forty characters
 * is the widest line a 320-pixel screen fits at 8 pixels a glyph, so six
 * lines is at most 240 glyphs, about 12 KB. The live game is far cheaper --
 * sixteen enemies, three pickups and a short HUD come to well under 1 KB of
 * TILEs -- so 24 KB is roughly double the peak, and gpu_dropped() reports it
 * if that estimate is ever wrong rather than leaving it to be guessed at.
 */
#define PRIBUFF_SIZE 24576

static DISPENV disp[2];
static DRAWENV draw[2];

static uint8_t pribuff[2][PRIBUFF_SIZE];
static uint8_t *nextpri;

/*
 * One tag word per frame, standing in front of the list.
 *
 * A primitive's tag carries the word count and the address of the next
 * primitive, so a list could just as well start at its first primitive. A
 * dedicated head with a length of zero means gpu_begin() can leave an EMPTY
 * list in a valid state -- a frame that draws nothing is a frame that draws
 * nothing, not a frame that sends the GPU a stale pointer.
 */
static uint32_t list_head[2];
static void *list_tail;

static int db;
static int dropped;
static int dropped_last;

/* 0xRRGGBBAA, which is how config.h writes a colour, into the three bytes a
 * primitive wants. The alpha byte is dropped: this hardware has no per-pixel
 * alpha, and draw_veil() is what handles the one colour that needed it. */
static void clear_colour(uint8_t *r, uint8_t *g, uint8_t *b, unsigned rgba)
{
    *r = (uint8_t) ((rgba >> 24) & 0xFFu);
    *g = (uint8_t) ((rgba >> 16) & 0xFFu);
    *b = (uint8_t) ((rgba >> 8) & 0xFFu);
}

void gpu_init(void)
{
    ResetGraph(0);
    SetVideoMode(MODE_NTSC);

    /*
     * The two buffers, stacked in VRAM: one displays while the other is
     * drawn into, and they swap every frame. draw[i] deliberately targets
     * the buffer disp[i] is NOT showing -- pairing them the other way round
     * would draw into the picture currently on screen and tear every frame.
     */
    SetDefDispEnv(&disp[0], 0, 0, SCREEN_W, SCREEN_H);
    SetDefDrawEnv(&draw[0], 0, SCREEN_H, SCREEN_W, SCREEN_H);
    SetDefDispEnv(&disp[1], 0, SCREEN_H, SCREEN_W, SCREEN_H);
    SetDefDrawEnv(&draw[1], 0, 0, SCREEN_W, SCREEN_H);

    for (int i = 0; i < 2; i++) {
        /* The draw area is cleared to the background colour as part of
         * putting the environment, which is both faster than a full-screen
         * primitive and one less thing for hud.c to remember. It is why
         * there is no draw_clear(). */
        draw[i].isbg = 1;
        clear_colour(&draw[i].r0, &draw[i].g0, &draw[i].b0, COL_BACKGROUND);
    }

    db = 0;
    nextpri = pribuff[0];
    dropped = 0;
    dropped_last = 0;

    SetDispMask(1);
}

void gpu_begin(void)
{
    nextpri = pribuff[db];
    dropped = 0;

    setlen(&list_head[db], 0);
    termPrim(&list_head[db]);
    list_tail = &list_head[db];
}

void *gpu_alloc(size_t size)
{
    /* Rounded up so the next primitive starts word-aligned: the GPU reads
     * display lists as 32-bit words and an odd offset would misread every
     * primitive after it. */
    const size_t need = (size + 3u) & ~(size_t) 3u;

    if ((size_t) (nextpri - pribuff[db]) + need > PRIBUFF_SIZE) {
        dropped++;
        return NULL;
    }

    void *p = nextpri;
    nextpri += need;
    return p;
}

void gpu_add(void *prim)
{
    if (prim == NULL) {
        return;
    }

    /*
     * Terminated as it is appended, so the list is walkable at every point
     * during the frame rather than only once gpu_end() has tidied it. If a
     * draw function returns early the list that reaches the GPU is still a
     * list.
     */
    termPrim(prim);
    setaddr(list_tail, prim);
    list_tail = prim;
}

void gpu_end(void)
{
    dropped_last = dropped;

    /* Both waits, in this order and once each: DrawSync for the GPU to
     * finish the PREVIOUS frame's list, VSync for the display to reach the
     * blanking interval where a flip is invisible. */
    DrawSync(0);
    VSync(0);

    PutDispEnv(&disp[db]);
    PutDrawEnv(&draw[db]);

    DrawOTag(&list_head[db]);

    db ^= 1;
    nextpri = pribuff[db];
}

int gpu_dropped(void)
{
    return dropped_last;
}
