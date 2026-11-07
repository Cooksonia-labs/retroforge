/*
 * draw.h -- the shapes this game is made of, in tiles and sprites.
 *
 * The five primitives hud.c needs, taking the SAME 0xRRGGBBAA colour literals
 * config.h defines -- so hud.c here reads like hud.c on the Wii and passes
 * COL_PLAYER rather than a palette slot it would have to look up itself.
 * Translating a colour into a (bank, index) pair is this file's job; see
 * draw.c.
 *
 * Coordinates are floats because the game's are: sprite positions are floats
 * and rounding them at the call site would scatter the same `(int)` cast
 * across every draw in hud.c.
 *
 * ---------------------------------------------------------------------------
 * ONE RULE DECIDES WHETHER A RECTANGLE IS CELLS OR SPRITES, AND IT IS NOT A
 * SIZE THRESHOLD:
 *
 *     a rectangle aligned to the 8-pixel grid in BOTH position and size is
 *     drawn as tilemap CELLS; anything else is drawn as hardware SPRITES.
 *
 * Alignment rather than size, because alignment is the thing the hardware
 * actually cares about -- a cell cannot start half way through itself -- and
 * because it makes the routing a property of the caller's own numbers rather
 * than of a constant in here that hud.c cannot see.
 *
 * It also lands the right way round for this game. The screen fill, the arena
 * floor, its outline and the HUD panel are written in config.h and hud.c as
 * multiples of 8, so they take the cell path, which costs two bytes a cell.
 * The player, the enemies, the pickups, the life pips and the boss bar's fill
 * all have fractional positions, so they take the sprite path, which is
 * placed to the pixel.
 *
 * THE HUD BAND IS WHY IT CANNOT BE SPRITES ALL THE WAY DOWN. It is 320x24 --
 * 40 tiles wide. The VDP will draw at most 20 sprites or 320 pixels of sprite
 * on any one scanline, so a band of sprites would consume the entire
 * per-line budget for 24 lines and leave nothing for the game. As cells it
 * costs 120 cells, which is 240 bytes. gfx.h has the rest of that arithmetic.
 * ---------------------------------------------------------------------------
 */

#ifndef RF_DRAW_H
#define RF_DRAW_H

#include <stdint.h>

/*
 * Load the palettes and bake every tile the primitives below are made of.
 * Called by gfx_init(); nothing draws correctly before it.
 */
void draw_init(void);

/*
 * Queue this frame's two tilemaps and the sprite list for DMA.
 *
 * Called by gfx_frame_end() and nowhere else. Separate from the primitives
 * because a Mega Drive cannot be drawn to directly: everything above
 * accumulates into work RAM and this is the one place it reaches the VDP.
 */
void draw_flush(void);

/*
 * The bank and the pixel value this colour was assigned.
 *
 * hud.c does not need either -- the draw calls take colours -- but text.c
 * does, because it resolves a string's colour once and then names a hundred
 * glyph tiles with it rather than looking the colour up per glyph.
 */
uint8_t draw_index(unsigned rgba);
uint8_t draw_bank(unsigned rgba);

/*
 * The tilemap attribute a glyph cell of this colour and scale needs, with the
 * tile index of the font bank's first glyph already folded in: add the glyph
 * number for scale 1, or the glyph number times four for scale 2.
 *
 * Only text.c calls this. It lives here because the font banks are baked here
 * and a caller that had to know their layout would be a second copy of it.
 */
uint16_t draw_glyph_base(unsigned rgba, int scale);

/* One glyph cell, in cell coordinates. Out-of-range cells are dropped. Only
 * text.c calls this. */
void draw_glyph_cell(int cx, int cy, uint16_t attr);

/* The whole screen, which is also how a frame starts: it resets the sprite
 * list, clears the text plane and takes the display back out of shadow. */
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
 * Takes a colour for symmetry with the rest of this file and reads none of
 * it: see draw.c on why this console does the job in a register rather than
 * in pixels, and why it is the one place the Mega Drive manages this better
 * than the GBA rather than worse.
 */
void draw_veil(unsigned rgba);

#endif /* RF_DRAW_H */
