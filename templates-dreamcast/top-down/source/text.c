#include "text.h"

#include <stdarg.h>
#include <stdio.h>

#include "config.h"
#include "draw.h"
#include "font8x8.h"

/*
 * The longest line this game draws, plus room to be wrong about that.
 *
 * 40 characters is what a 320-pixel screen fits at 8 pixels a glyph, and
 * every string in hud.c is written to that. 64 leaves headroom for a score
 * that grows more digits than expected, and vsnprintf truncates rather than
 * overflowing if even that is not enough.
 */
#define TEXT_MAX 64

/*
 * Fold to what the font actually has.
 *
 * FONT8X8 covers ASCII 32..95: space, punctuation, digits and uppercase. The
 * table is indexed by (c - 32) with no bounds check of its own, so a
 * lowercase letter would read past the end of a 64-entry array. Lowercase
 * folds to uppercase because that is what the player meant; anything else
 * outside the range becomes '?', which is visible rather than silently
 * absent. The same rule as templates/common/text.c's sanitise().
 */
static int glyph_of(char c)
{
    unsigned char u = (unsigned char) c;

    if (u >= 'a' && u <= 'z') {
        u = (unsigned char) (u - 'a' + 'A');
    }
    if (u < FONT_FIRST_CHAR || u >= FONT_FIRST_CHAR + FONT_GLYPH_COUNT) {
        u = (unsigned char) '?';
    }
    return (int) u - FONT_FIRST_CHAR;
}

static void blit(int x, int y, unsigned rgba, int scale, const char *text)
{
    int pen = x;

    if (scale < 1) {
        return;
    }

    for (const char *p = text; *p != '\0'; p++) {
        const int glyph = glyph_of(*p);

        for (int row = 0; row < FONT_GLYPH_HEIGHT; row++) {
            const unsigned char bits = FONT8X8[glyph][row];

            /* A blank row is most of most glyphs, and skipping it saves eight
             * tests per row rather than eight draws. */
            if (bits == 0u) {
                continue;
            }

            for (int col = 0; col < FONT_GLYPH_WIDTH; col++) {
                /* Most significant bit is the leftmost pixel, matching the
                 * comment at the top of font8x8.c and every other port's
                 * unpacking. */
                if ((bits & (0x80u >> col)) == 0u) {
                    continue;
                }

                if (scale == 1) {
                    draw_pixel(pen + col, y + row, rgba);
                } else {
                    /* One glyph pixel becomes an N-by-N block. A rectangle
                     * rather than N*N pixel calls: draw_rect is one
                     * span through draw.c and the inner loop is the hot one on
                     * a screen with this much text. */
                    draw_rect((float) (pen + col * scale),
                              (float) (y + row * scale), (float) scale,
                              (float) scale, rgba);
                }
            }
        }
        pen += FONT_GLYPH_WIDTH * scale;
    }
}

void text_draw(int x, int y, unsigned rgba, int scale, const char *fmt, ...)
{
    char buffer[TEXT_MAX];
    va_list args;

    va_start(args, fmt);
    vsnprintf(buffer, sizeof(buffer), fmt, args);
    va_end(args);

    blit(x, y, rgba, scale, buffer);
}

void text_draw_centred(int centre_x, int y, unsigned rgba, int scale,
                       const char *fmt, ...)
{
    char buffer[TEXT_MAX];
    va_list args;

    va_start(args, fmt);
    vsnprintf(buffer, sizeof(buffer), fmt, args);
    va_end(args);

    blit(centre_x - (text_width(buffer, scale) / 2), y, rgba, scale, buffer);
}

int text_width(const char *text, int scale)
{
    int count = 0;

    for (const char *p = text; *p != '\0'; p++) {
        count++;
    }
    return count * FONT_GLYPH_WIDTH * (scale < 1 ? 1 : scale);
}

int text_height(int scale)
{
    return FONT_GLYPH_HEIGHT * (scale < 1 ? 1 : scale);
}
