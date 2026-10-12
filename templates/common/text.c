#include "text.h"

#include <ctype.h>
#include <stdarg.h>
#include <stdio.h>
#include <string.h>

#include "font8x8.h"

#define ATLAS_W (FONT_ATLAS_COLS * FONT_GLYPH_WIDTH)
#define ATLAS_H (FONT_ATLAS_ROWS * FONT_GLYPH_HEIGHT)

/* Anything the font cannot represent becomes this rather than indexing off
 * the end of the atlas. */
#define REPLACEMENT_CHAR '?'

/* Matches GRRLIB_Printf's internal buffer, so sanitising cannot be the
 * thing that truncates a string. */
#define TEXT_MAX 1024

static GRRLIB_texImg *font_tex = NULL;

bool text_init(void)
{
    if (font_tex != NULL) {
        return true; /* already built */
    }

    font_tex = GRRLIB_CreateEmptyTexture(ATLAS_W, ATLAS_H);
    if (font_tex == NULL) {
        return false;
    }

    /*
     * Paint each glyph into its tile. Tile n lives at column n % COLS, row
     * n / COLS -- the same row-major arrangement GRRLIB_DrawTile assumes
     * when it turns a character into texture coordinates.
     *
     * Pixels are written white with full alpha and the background fully
     * transparent, so GRRLIB_Printf's colour argument tints the glyph.
     */
    for (int glyph = 0; glyph < FONT_GLYPH_COUNT; glyph++) {
        const int ox = (glyph % FONT_ATLAS_COLS) * FONT_GLYPH_WIDTH;
        const int oy = (glyph / FONT_ATLAS_COLS) * FONT_GLYPH_HEIGHT;

        for (int row = 0; row < FONT_GLYPH_HEIGHT; row++) {
            const unsigned char bits = FONT8X8[glyph][row];

            for (int col = 0; col < FONT_GLYPH_WIDTH; col++) {
                /* Most significant bit is the leftmost pixel. */
                const bool on = (bits & (0x80u >> col)) != 0;
                GRRLIB_SetPixelTotexImg(ox + col, oy + row, font_tex,
                                        on ? 0xFFFFFFFF : 0x00000000);
            }
        }
    }

    /* Without this the texture data never reaches the GPU and every string
     * draws as nothing. */
    GRRLIB_FlushTex(font_tex);

    GRRLIB_InitTileSet(font_tex, FONT_GLYPH_WIDTH, FONT_GLYPH_HEIGHT,
                       FONT_FIRST_CHAR);
    return true;
}

void text_exit(void)
{
    if (font_tex != NULL) {
        GRRLIB_FreeTexture(font_tex);
        font_tex = NULL;
    }
}

/*
 * Force every character into the range the atlas actually covers.
 * GRRLIB_Printf draws tile (c - tilestart) with no bounds check, so a stray
 * lowercase letter or accented character would read past the atlas and draw
 * whatever happened to be next in memory.
 */
static void sanitise(char *s)
{
    for (; *s != '\0'; s++) {
        unsigned char c = (unsigned char) *s;

        if (islower(c)) {
            c = (unsigned char) toupper(c);
        }
        if (c < FONT_FIRST_CHAR || c >= FONT_FIRST_CHAR + FONT_GLYPH_COUNT) {
            c = REPLACEMENT_CHAR;
        }
        *s = (char) c;
    }
}

static void format_and_draw(f32 x, f32 y, u32 colour, f32 scale,
                            const char *fmt, va_list args)
{
    char buf[TEXT_MAX];

    if (font_tex == NULL) {
        return; /* text_init() failed or was never called */
    }

    vsnprintf(buf, sizeof(buf), fmt, args);
    sanitise(buf);

    /* "%s" rather than passing buf as the format: the sanitised string is
     * data, and a game printing a '%' should not reinterpret it. */
    GRRLIB_Printf(x, y, font_tex, colour, scale, "%s", buf);
}

void text_draw(f32 x, f32 y, u32 colour, f32 scale, const char *fmt, ...)
{
    va_list args;
    va_start(args, fmt);
    format_and_draw(x, y, colour, scale, fmt, args);
    va_end(args);
}

void text_draw_centred(f32 centre_x, f32 y, u32 colour, f32 scale,
                       const char *fmt, ...)
{
    char buf[TEXT_MAX];
    va_list args;

    va_start(args, fmt);
    vsnprintf(buf, sizeof(buf), fmt, args);
    va_end(args);

    text_draw(centre_x - text_width(buf, scale) / 2.0f, y, colour, scale, "%s",
              buf);
}

f32 text_width(const char *text, f32 scale)
{
    return (f32) strlen(text) * FONT_GLYPH_WIDTH * scale;
}

f32 text_height(f32 scale)
{
    return FONT_GLYPH_HEIGHT * scale;
}
