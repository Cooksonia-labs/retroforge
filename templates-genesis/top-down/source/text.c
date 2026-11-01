#include "text.h"

#include <genesis.h>
#include <stdarg.h>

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
 * lowercase letter would read past the end of a 64-entry array and name
 * whatever tile followed it in VRAM. Lowercase folds to uppercase because
 * that is what the player meant; anything else outside the range becomes '?',
 * which is visible rather than silently absent.
 *
 * The same rule as templates/common/text.c's sanitise(), for the same reason.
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
    const uint16_t base = draw_glyph_base(rgba, scale);
    const int cell_y = y / 8;
    int cell_x = x / 8;

    if (scale < 1) {
        return;
    }

    for (const char *p = text; *p != '\0'; p++) {
        const int glyph = glyph_of(*p);

        if (scale == 1) {
            draw_glyph_cell(cell_x, cell_y, (uint16_t) (base + glyph));
            cell_x += 1;
            continue;
        }

        /*
         * Four cells, in the order draw.c baked them: tile (glyph*4 + sy*2 +
         * sx). Writing them here rather than asking draw.c for each one keeps
         * the loop to one addition per cell, which matters at 40 columns of
         * double-size text on a 7 MHz 68000.
         */
        for (int sy = 0; sy < 2; sy++) {
            for (int sx = 0; sx < 2; sx++) {
                draw_glyph_cell(
                    cell_x + sx, cell_y + sy,
                    (uint16_t) (base + (glyph * 4) + (sy * 2) + sx));
            }
        }
        cell_x += 2;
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
    return count * FONT_GLYPH_WIDTH *
           ((scale < 1)   ? 1
            : (scale > 2) ? 2
                          : scale);
}

int text_height(int scale)
{
    return FONT_GLYPH_HEIGHT * ((scale < 1) ? 1 : (scale > 2) ? 2 : scale);
}
