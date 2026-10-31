/*
 * gfx.h -- the display and the frame boundary.
 *
 * What GRRLIB_Init() and GRRLIB_Render() are to the Wii build.
 *
 *     gfx_init();
 *     while (1) {
 *         ... draw.c / text.c calls ...
 *         gfx_frame_end();     // wait for vblank, show it, start the next
 *     }
 *
 * ---------------------------------------------------------------------------
 * MODE 4, DOUBLE BUFFERED, AND WHY NOT HARDWARE SPRITES.
 *
 * The obvious GBA answer for a game with moving things is mode 0 with tiled
 * backgrounds and OAM sprites, which is what the hardware is built for. It is
 * the wrong answer for THIS game. top-down ships no sprite art at all -- its
 * entire drawing requirement is a screen clear, a filled rectangle, a
 * one-pixel outline, a filled disc, a dimming overlay and an 8x8 glyph. A
 * hardware sprite cannot express an outline or a disc, so a tiled port would
 * mean generating tile art for shapes the Wii draws with two numbers and a
 * colour, and the game would stop being the same game.
 *
 * A bitmap mode draws those directly. Of the three:
 *
 *   mode 3  240x160, 16bpp, ONE buffer -- every frame tears, because there is
 *           nowhere to draw that is not already on screen
 *   mode 5  160x128, 16bpp, two buffers -- the right shape, the wrong size
 *   mode 4  240x160, 8bpp,  two buffers
 *
 * Mode 4 wins on both counts that matter: it is full resolution and it is
 * page-flipped, so nothing half-drawn is ever visible. Its cost is being
 * PALETTED, which this game pays easily -- config.h holds eighteen fixed
 * colour literals and no art, so the whole palette is known at compile time.
 * See draw.c. The 8bpp buffer is also half the bytes of mode 3's, which on a
 * machine clearing 240x160 every frame is not a small thing.
 * ---------------------------------------------------------------------------
 */

#ifndef RF_GFX_H
#define RF_GFX_H

void gfx_init(void);

/*
 * Wait for the vertical blank, show the frame just drawn, and start drawing
 * the other page.
 *
 * This is the frame boundary and the clock every timer in main.c counts in,
 * the role GRRLIB_Render() plays on the Wii. VBlankIntrWait() is the single
 * wait; a second one anywhere in the loop would halve the frame rate and,
 * because the stage clocks and the spawn timers are all frame counts, halve
 * the speed of the whole game.
 */
void gfx_frame_end(void);

#endif /* RF_GFX_H */
