/*
 * text.h -- drawing words, from the bundled 8x8 font.
 *
 * templates/common/text.h does this job on the Wii and cannot be reused:
 * it is the one shared header that is NOT portable -- its #include <grrlib.h>
 * is unguarded and its signatures are written in libogc's f32 and u32 -- and
 * what it wraps is GRRLIB_Printf, which needs a texture atlas uploaded to a
 * GPU. There is no GPU here and no texture; a glyph is eight bytes blitted
 * into a bitmap.
 *
 * templates/common/font8x8.c IS reused, verbatim and unmodified. It is a pure
 * data table -- 64 glyphs, ASCII 32..95, one byte per row with the most
 * significant bit on the left -- with no includes beyond its own header, so
 * every console can draw the same letters.
 *
 *     text_draw(4, 2, COL_TEXT, 1, "SCORE %d", score);
 *     text_draw_centred(SCREEN_WIDTH / 2, 40, COL_ACCENT, 2, "PAUSED");
 */

#ifndef RF_TEXT_H
#define RF_TEXT_H

/*
 * SCALE IS AN INT HERE, where the Wii's is an f32.
 *
 * GRRLIB scales a textured quad, so 1.5 is a meaningful request there. This
 * blits whole pixels into a paletted bitmap, where a glyph pixel becomes an
 * N-by-N block and a fractional N is not a thing that can be drawn. Taking a
 * float would accept 1.5 and silently floor it, so the type says what the
 * function can actually do.
 *
 * The practical sizes are 1 and 2. At 8 pixels a glyph, a 240-pixel screen
 * fits 30 characters at scale 1 and 15 at scale 2, which is what every string
 * in hud.c is written to.
 */
void text_draw(int x, int y, unsigned rgba, int scale, const char *fmt, ...);

void text_draw_centred(int centre_x, int y, unsigned rgba, int scale,
                       const char *fmt, ...);

/* Width in pixels a string will occupy at the given scale. */
int text_width(const char *text, int scale);

/* Height of one line at the given scale. */
int text_height(int scale);

#endif /* RF_TEXT_H */
