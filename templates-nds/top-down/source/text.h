/*
 * text.h -- drawing words, from the bundled 8x8 font.
 *
 * templates/common/text.h does this job on the Wii and cannot be reused: it
 * is the one shared header that is NOT portable -- its #include <grrlib.h> is
 * unguarded and its signatures are written in libogc's f32 and u32.
 *
 * templates/common/font8x8.c IS reused, verbatim and unmodified: 64 glyphs,
 * ASCII 32..95, one byte per row with the most significant bit on the left.
 *
 *     text_draw(8, 3, COL_TEXT, 1, "SCORE %d", score);
 *     text_draw_centred(SCREEN_WIDTH / 2, 60, COL_ACCENT, 2, "PAUSED");
 *
 * ---------------------------------------------------------------------------
 * NOT libnds's OWN TEXT, WHICH THIS CONSOLE DOES HAVE -- AND WHICH IT ALSO
 * USES, ON THE OTHER SCREEN.
 *
 * libnds has a tile-based text console, and gfx.c uses it for the static
 * panel on the TOP screen. It is deliberately not used for the game: that
 * console draws libnds's own font into a tilemap on the sub engine, and the
 * arena is a bitmap on the main engine, so it could not reach these pixels
 * even if the glyphs matched. And they would not match: the Wii, the
 * GameCube, the PlayStation, the GBA, the PSP, the Mega Drive and the N64 all
 * draw the SAME 64 glyphs out of templates/common/font8x8.c, and a console whose
 * letters were shaped differently would be the one place a player could tell
 * the ports apart without being told. The font is eight bytes a glyph and
 * blitting it is twenty lines.
 *
 * SCALE IS AN INT, as on every other port: a glyph pixel becomes an N-by-N
 * block and a fractional N is not a thing that can be drawn. 1 and 2 are what
 * hud.c uses -- at 320 pixels wide that is 40 characters or 20.
 * ---------------------------------------------------------------------------
 */

#ifndef RF_TEXT_H
#define RF_TEXT_H

void text_draw(int x, int y, unsigned rgba, int scale, const char *fmt, ...);

void text_draw_centred(int centre_x, int y, unsigned rgba, int scale,
                       const char *fmt, ...);

/* Width in pixels a string will occupy at the given scale. */
int text_width(const char *text, int scale);

/* Height of one line at the given scale. */
int text_height(int scale);

#endif /* RF_TEXT_H */
