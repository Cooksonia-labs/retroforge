/*
 * draw.h -- the shapes this game is made of, into a framebuffer.
 *
 * The five primitives hud.c needs, taking the SAME 0xRRGGBBAA colour literals
 * config.h defines -- so hud.c here reads like hud.c on the Wii and passes
 * COL_PLAYER rather than anything it would have to look up itself.
 *
 * Coordinates are floats because the game's are: sprite positions are floats
 * and rounding them at the call site would scatter the same cast across every
 * draw in hud.c.
 *
 * ---------------------------------------------------------------------------
 * NO PALETTE, NO TILE GRID, NO INDEX TABLE.
 *
 * templates-gba maps every colour to a mode-4 palette index and draws a
 * colour it does not know as magenta; templates-genesis assigns each a (bank,
 * index) pair across two banks of sixteen and does the same. Neither applies
 * here: libdragon's graphics_make_color takes the red, green and blue bytes
 * straight off a config.h literal, so a nineteenth colour would simply work
 * and there is nothing to keep in step.
 *
 * What this file does instead is the arithmetic those two do not have to:
 * clipping. libdragon's primitives clip to the surface, so a rectangle that
 * runs off the arena edge is safe -- which is why draw.c carries none of the
 * span maths templates-gba needs.
 * ---------------------------------------------------------------------------
 */

#ifndef RF_DRAW_H
#define RF_DRAW_H

#include <stdint.h>

/* Called by gfx_init(); nothing draws correctly before it. */
void draw_init(void);

/* Show the frame. Called by gfx_frame_end() and nowhere else. */
void draw_flush(void);

/* The whole screen, which is also how a frame starts. */
void draw_clear(unsigned rgba);

/* A filled rectangle. */
void draw_rect(float x, float y, float w, float h, unsigned rgba);

/* A one-pixel outline, so the wall the player is clamped against is somewhere
 * they can see rather than somewhere they discover. */
void draw_frame(float x, float y, float w, float h, unsigned rgba);

/* A filled disc, which is what a pickup is. */
void draw_disc(float cx, float cy, float r, unsigned rgba);

/*
 * Dim the whole frame, for the pause screen drawn over a frozen world.
 *
 * READS THE ALPHA BYTE AND MEANS IT. This is the first console since the Wii
 * where COL_VEIL's 0x96 is a real blend rather than something approximated --
 * the GBA stipples, the Mega Drive uses a hardware shadow bit, and libdragon
 * has graphics_draw_box_trans.
 */
void draw_veil(unsigned rgba);

/* One pixel, which is all text.c needs from this file. */
void draw_pixel(int x, int y, unsigned rgba);

#endif /* RF_DRAW_H */
