#include "gfx.h"

#include <genesis.h>

#include "config.h"
#include "draw.h"

void gfx_init(void)
{
    /*
     * H40, 224 lines, which is what config.h's SCREEN_WIDTH and SCREEN_HEIGHT
     * say and what every layout constant in hud.c is written against.
     *
     * Asked for explicitly rather than inherited: SGDK's VDP_init() leaves the
     * width at whatever the VDP powered up in, and VDP_setScreenHeight224() is
     * a no-op on an NTSC machine and a real change on a PAL one. Setting both
     * means a PAL console runs the game in the mode the numbers were written
     * for -- 224 visible lines, with the 50 Hz refresh being the one thing
     * this template cannot do anything about.
     */
    VDP_setScreenWidth320();
    VDP_setScreenHeight224();

    /*
     * 64x32 cells per plane, which is the smallest layout that covers a
     * 40x28 screen, and `TRUE` to let SGDK place the tilemaps, the sprite
     * list and the horizontal-scroll table in VRAM for that size.
     *
     * The size matters to the DMA budget: a 64x32 plane is 4 KB and the
     * visible 40x28 window of it is 2.2 KB, which is what gets queued every
     * frame. A 64x64 plane would double the VRAM each plane costs and lower
     * the tile ceiling draw.c checks itself against, for a scrolling margin
     * this game has no use for -- nothing here scrolls.
     */
    VDP_setPlaneSize(64, 32, TRUE);

    /*
     * No scrolling, on either axis, for either plane.
     *
     * SGDK's default is per-line horizontal scrolling, which allocates and
     * reads a 1 KB scroll table every frame. This game draws a fixed screen,
     * so whole-plane mode is both cheaper and the honest description of it.
     */
    VDP_setScrollingMode(HSCROLL_PLANE, VSCROLL_PLANE);
    VDP_setHorizontalScroll(BG_A, 0);
    VDP_setHorizontalScroll(BG_B, 0);
    VDP_setVerticalScroll(BG_A, 0);
    VDP_setVerticalScroll(BG_B, 0);

    /* The palettes, the tiles every primitive is made of, and the two cell
     * arrays. draw.c owns all of it; see the VRAM budget there. */
    draw_init();
}

void gfx_frame_end(void)
{
    /*
     * Queue this frame's three transfers, THEN wait.
     *
     * In that order because DMA_QUEUE means "transfer at the next vertical
     * blank": the queue has to be filled before the wait that drains it, or
     * every frame would show the previous frame's cells. draw_flush() is what
     * fills it -- two tilemap rectangles and the sprite list -- and
     * SYS_doVBlankProcess() is what drains it and then returns once the beam
     * is back at the top.
     *
     * This is also the ONLY wait in the frame. main.c's loop depends on that;
     * so does every frame count in config.h.
     */
    draw_flush();
    SYS_doVBlankProcess();
}

int gfx_fps(void)
{
    /*
     * SYS_getFPS() counts the number of times it was called in the last
     * second, measured against SGDK's own clock rather than against the frame
     * -- which is what makes the figure worth showing. Counting frames and
     * dividing by 60 would be circular: it would report 60 no matter how long
     * a frame actually took.
     *
     * Its documentation requires exactly one call per frame, which main.c
     * does, and which is why this is a thin wrapper rather than something
     * that caches.
     *
     * The GBA port sets up a hardware timer by hand to get this number.
     * SGDK already has the independent clock, so there is nothing to set up.
     */
    return (int) SYS_getFPS();
}
