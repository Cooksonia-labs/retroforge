/*
 * gfx.h -- the display and the frame boundary.
 *
 * What GRRLIB_Init() and GRRLIB_Render() are to the Wii build.
 *
 *     gfx_init();
 *     while (1) {
 *         ... draw.c / text.c calls ...
 *         gfx_frame_end();     // show this frame, wait for the next buffer
 *     }
 *
 * ---------------------------------------------------------------------------
 * A REAL FRAMEBUFFER, WHICH MAKES THIS THE SIMPLEST PORT IN THE REPO.
 *
 * The Mega Drive has no framebuffer at all and had to be rebuilt out of
 * tilemap cells and hardware sprites; the GBA has a paletted one and clips
 * every span by hand; the PlayStation builds a display list. The N64 has 4 MB
 * of RDRAM and libdragon hands out a `surface_t` you draw into directly, with
 * primitives that happen to be almost exactly the five this game needs --
 * graphics_fill_screen, graphics_draw_box, graphics_draw_line,
 * graphics_draw_pixel and graphics_draw_box_trans.
 *
 * So draw.c here is a thin translation rather than an engine, and it is the
 * only port whose veil is a real per-pixel blend rather than an
 * approximation.
 *
 * 320x240 AND NOT 640x480, which this console can also do. At 16 bits a pixel
 * the higher mode is a 600 KB framebuffer pair, and every primitive here is a
 * CPU loop rather than an RDP command -- four times the pixels is four times
 * the time, for a game whose art is solid rectangles. config.h's geometry is
 * written for 320x240, which is also exactly the PlayStation's, so the two
 * configs are identical by construction.
 * ---------------------------------------------------------------------------
 */

#ifndef RF_GFX_H
#define RF_GFX_H

void gfx_init(void);

/*
 * Show the frame that was just drawn.
 *
 * This is the frame boundary and the clock every timer in main.c counts in,
 * the role GRRLIB_Render() plays on the Wii. The wait is inside libdragon:
 * display_get() blocks until a buffer is free, which with two buffers means
 * the next frame's first draw call waits for this one to be scanned out.
 * Adding a second wait anywhere in the loop would halve the frame rate and,
 * because the stage clocks and spawn timers are frame counts, halve the speed
 * of the whole game.
 */
void gfx_frame_end(void);

/*
 * Frames drawn in the last second, measured against a clock that is not the
 * frame.
 *
 * libdragon measures this itself from the CPU count register, so unlike the
 * GBA -- which sets up a hardware timer by hand for it -- there is nothing to
 * configure. Counting frames and dividing by 60 would be circular; this is
 * not.
 */
int gfx_fps(void);

#endif /* RF_GFX_H */
