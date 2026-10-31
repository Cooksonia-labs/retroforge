/*
 * text.h -- drawing words, from the bundled 8x8 font.
 *
 * templates/common/text.h does this job on the Wii and cannot be reused: it is
 * the one shared header that is NOT portable -- its #include <grrlib.h> is
 * unguarded and its signatures are written in libogc's f32 and u32 -- and what
 * it wraps is GRRLIB_Printf, which needs a texture atlas on a GPU.
 *
 * templates/common/font8x8.c IS reused, verbatim: a pure data table, 64
 * glyphs covering ASCII 32..95, one byte per row with the most significant bit
 * on the left, no includes beyond its own header. Every console draws the same
 * letters from it.
 *
 * NO TEXTURE, AND NO ATLAS. The PSP could hold a font texture in VRAM and draw
 * textured quads, which is what most homebrew does. This draws merged
 * horizontal RUNS of lit pixels as plain sprites instead, because the game
 * already needs sprites for everything else and a texture would add an upload
 * path, a palette, and a filter mode for one bitmap. One primitive type for
 * the whole template is worth more than the few hundred vertices it costs.
 *
 *     text_draw(4, 2, COL_TEXT, 1, "SCORE %d", score);
 *     text_draw_centred(SCREEN_WIDTH / 2, 60, COL_ACCENT, 2, "PAUSED");
 */

#ifndef RF_TEXT_H
#define RF_TEXT_H

/*
 * SCALE IS AN INT, where the Wii's is an f32.
 *
 * GRRLIB scales a textured quad, so 1.5 is meaningful there. Here a glyph
 * pixel becomes an N-by-N block of screen pixels, and a fractional N is not
 * something that can be drawn. Taking a float would accept 1.5 and silently
 * floor it, so the type says what the function can do.
 *
 * At 8 pixels a glyph a 480-pixel line holds 60 characters at scale 1 and 30
 * at scale 2 -- twice the GBA's budget, which is why this port needed almost
 * none of the GBA's HUD re-layout.
 */
void text_draw(int x, int y, unsigned rgba, int scale, const char *fmt, ...);

void text_draw_centred(int centre_x, int y, unsigned rgba, int scale,
                       const char *fmt, ...);

/* Width in pixels a string will occupy at the given scale. */
int text_width(const char *text, int scale);

/* Height of one line at the given scale. */
int text_height(int scale);

#endif /* RF_TEXT_H */
