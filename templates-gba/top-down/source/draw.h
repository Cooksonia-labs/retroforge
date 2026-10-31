/*
 * draw.h -- the shapes this game is made of, in mode 4.
 *
 * The five primitives hud.c needs, taking the SAME 0xRRGGBBAA colour literals
 * config.h defines -- so hud.c here reads like hud.c on the Wii and passes
 * COL_PLAYER rather than a palette index it would have to look up itself.
 * Translating a colour into an index is this file's job; see draw.c.
 *
 * Coordinates are floats because the game's are: sprite positions are floats
 * and rounding them at the call site would scatter the same `(int)` cast
 * across every draw in hud.c.
 */

#ifndef RF_DRAW_H
#define RF_DRAW_H

#include <stdint.h>

/* Writes the palette mode 4 reads every pixel through. Called by gfx_init();
 * nothing draws correctly before it. */
void draw_load_palette(void);

/*
 * The palette index for one of config.h's colour literals.
 *
 * hud.c does not need this -- the draw calls below take colours -- but text.c
 * does, because it resolves a string's colour once and then blits a hundred
 * glyphs with it rather than looking the colour up per glyph.
 */
uint8_t draw_index(unsigned rgba);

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
 * Takes a colour for symmetry with the rest of this file, but reads only its
 * RGB: see draw.c on why the alpha byte in COL_VEIL cannot mean here what it
 * means on the Wii.
 */
void draw_veil(unsigned rgba);

#endif /* RF_DRAW_H */
