/*
 * gfx.h -- the display and the frame boundary.
 *
 * What GRRLIB_Init() and GRRLIB_Render() are to the Wii build.
 *
 *     gfx_init();
 *     while (TRUE) {
 *         ... draw.c / text.c calls ...
 *         gfx_frame_end();     // send the frame, wait for vblank
 *     }
 *
 * ---------------------------------------------------------------------------
 * THERE IS NO FRAMEBUFFER ON THIS CONSOLE, AND SGDK'S SOFTWARE ONE IS TOO
 * SLOW FOR THIS GAME. THE ARITHMETIC, NOT A PREFERENCE:
 *
 * Every other port of this template draws pixels. The Wii has a GPU, the PS1
 * has a display list, the GBA and the PSP have bitmap modes. The Mega Drive
 * has none of that: the VDP composes two scrolling tile planes and a sprite
 * list out of 8x8 tiles held in 64 KB of VRAM, and the 68000 cannot touch
 * that VRAM except through a port, at a transfer rate the hardware fixes.
 *
 * SGDK does ship a software bitmap engine, and its own documentation in
 * bmp.h is what rules it out:
 *
 *   - 256x160 pixels, ~41 KB of work RAM
 *   - "it takes approximately 10 frames to blit an entire buffer"
 *   - with the blanking area extended to help it, "20 times per second in
 *     NTSC" -- and extending the blank shrinks the active display to
 *     scanlines 32..191
 *
 * Twenty blits a second is a third of the frame rate this game is written
 * for, and every stage clock and spawn interval in config.h is an integer
 * FRAME COUNT. A third of the frame rate is a third of the speed of the whole
 * game, which is the same failure main.c warns about for a second vblank
 * wait, arrived at from the other direction.
 *
 * The DMA budget is where that figure comes from and it is worth writing
 * down, because it is also what makes the design below work. VRAM transfer
 * during vertical blank is about 7.8 KB a frame on NTSC H40. A 256x160
 * four-bit buffer is 20 KB, hence three frames at best. A full-screen
 * 40x28 TILEMAP, though, is 1120 cells of two bytes -- 2.2 KB -- because a
 * cell NAMES a tile instead of containing one. Tilemap cells are sixteen
 * times cheaper than tile pixels, and that is the whole reason this port is
 * shaped the way it is.
 *
 * ---------------------------------------------------------------------------
 * SO: SCENERY IS CELLS, MOVING THINGS ARE SPRITES.
 *
 *   BG_B    the scenery -- the screen fill, the arena floor, its one-pixel
 *           outline, the HUD panel. Snapped to the 8-pixel tile grid, which
 *           is why every size in config.h that gets drawn is a multiple of 8
 *           and why hud.c's layout constants are too.
 *
 *   sprites the player, the enemies, the pickups, the life pips, the boss
 *           bar's fill -- everything whose position is a fraction. A sprite
 *           is placed at a PIXEL even though its size is a count of tiles,
 *           so motion stays smooth where it matters.
 *
 *   BG_A    the text, one cell per glyph, at HIGH priority so it sits above
 *           both the sprites and the scenery.
 *
 * draw.c carries the rule that routes a rectangle to one or the other, and
 * the reason a rectangle the size of the HUD band cannot be sprites.
 * ---------------------------------------------------------------------------
 */

#ifndef RF_GFX_H
#define RF_GFX_H

/* The screen in tiles. 40x28 is H40 at 224 lines, which is what config.h's
 * SCREEN_WIDTH and SCREEN_HEIGHT say in pixels; config_check.c asserts the
 * two agree and that neither divides unevenly. */
#define GFX_CELLS_X 40
#define GFX_CELLS_Y 28

/*
 * Hardware sprites the VDP can show at once in H40 mode.
 *
 * Also a budget draw.c spends: at most two sprites per enemy, two for the
 * player, one per pickup, one per life pip and four for the boss bar's fill,
 * which with config.h's MAX_ENEMY_SLOTS of 16 comes to 44 at the very worst.
 * The per-SCANLINE limit is the tighter one -- 20 sprites or 320 pixels of
 * them on any one line -- and the arena is 304 pixels wide, so a line holding
 * every enemy at once is the case that would clip. The hardware drops the
 * extras for that line and recovers on the next, which is the gentlest way
 * this can fail.
 */
#define GFX_SPRITE_MAX 80

void gfx_init(void);

/*
 * Send the frame that was just drawn, then wait for the vertical blank.
 *
 * This is the frame boundary and the clock every timer in main.c counts in,
 * the role GRRLIB_Render() plays on the Wii. SYS_doVBlankProcess() is the
 * single wait; a second one anywhere in the loop would halve the frame rate
 * and, because the stage clocks and the spawn timers are all frame counts,
 * halve the speed of the whole game.
 *
 * The tilemaps and the sprite list are queued for DMA rather than written
 * through the CPU, so the transfers happen inside the blanking interval where
 * there is bandwidth for them -- which is the same reason the Wii's build
 * renders between a GRRLIB_Render() and the next draw.
 */
void gfx_frame_end(void);

/*
 * Frames drawn in the last second, measured against a clock that is not the
 * frame.
 *
 * Wrapped rather than called directly because main.c includes no SDK header
 * on this console -- SGDK's types.h and the shared game's collide.h both
 * define a `Circle`, so the two cannot meet in one translation unit, and
 * source/rf_prelude.h carries the whole story. This is the one SDK fact the
 * rules half of the game wants, so it comes through here.
 */
int gfx_fps(void);

#endif /* RF_GFX_H */
