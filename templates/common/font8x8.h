/*
 * font8x8.h -- dimensions of the bundled bitmap font. See font8x8.c.
 */

#ifndef RETROFORGE_FONT8X8_H
#define RETROFORGE_FONT8X8_H

/* ASCII 32..95 inclusive. */
#define FONT_FIRST_CHAR 32
#define FONT_GLYPH_COUNT 64
#define FONT_GLYPH_WIDTH 8
#define FONT_GLYPH_HEIGHT 8

/* The atlas is laid out row-major, which is how GRRLIB_DrawTile indexes it:
 * tile n sits at column (n % FONT_ATLAS_COLS), row (n / FONT_ATLAS_COLS). */
#define FONT_ATLAS_COLS 16
#define FONT_ATLAS_ROWS 4

extern const unsigned char FONT8X8[FONT_GLYPH_COUNT][FONT_GLYPH_HEIGHT];

#endif /* RETROFORGE_FONT8X8_H */
