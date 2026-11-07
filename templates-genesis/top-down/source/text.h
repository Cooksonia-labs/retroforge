/*
 * text.h -- drawing words, from the bundled 8x8 font.
 *
 * templates/common/text.h does this job on the Wii and cannot be reused: it
 * is the one shared header that is NOT portable -- its #include <grrlib.h> is
 * unguarded and its signatures are written in libogc's f32 and u32 -- and
 * what it wraps is GRRLIB_Printf, which needs a texture atlas uploaded to a
 * GPU. There is no GPU here.
 *
 * templates/common/font8x8.c IS reused, verbatim and unmodified. It is a pure
 * data table -- 64 glyphs, ASCII 32..95, one byte per row with the most
 * significant bit on the left -- with no includes beyond its own header, so
 * every console can draw the same letters.
 *
 *     text_draw(16, 8, COL_TEXT, 1, "SCORE %d", score);
 *     text_draw_centred(SCREEN_WIDTH / 2, 56, COL_ACCENT, 2, "PAUSED");
 *
 * ---------------------------------------------------------------------------
 * A GLYPH IS A TILEMAP CELL HERE, SO POSITIONS LAND ON THE 8-PIXEL GRID.
 *
 * The GBA and the PSP blit glyph pixels and can put a word at any y. This
 * console draws text by NAMING a pre-baked glyph tile in a tilemap cell --
 * which is what makes a screenful of text cost 2 bytes a character instead of
 * 64, and is the only way text fits in the DMA budget gfx.h sets out -- and a
 * cell is 8 pixels wide and 8 pixels tall at a fixed offset.
 *
 * So x and y are still pixels, for a call site that reads the same on every
 * console, and they are DIVIDED DOWN to the grid here. hud.c's layout
 * constants are written as multiples of 8 so nothing is lost; a centred
 * string whose width makes its left edge land mid-cell rounds left by up to
 * seven pixels.
 *
 * SCALE IS AN INT, as it is on the GBA, and for a sharper version of the same
 * reason: 1 draws one cell per glyph from the single-size font and 2 draws a
 * 2x2 block from the double-size one. There is no bank for any other value,
 * so scale 3 would have nothing to name. Values above 2 are treated as 2.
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
