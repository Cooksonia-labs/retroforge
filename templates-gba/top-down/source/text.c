#include "text.h"

#include <stdarg.h>
#include <stdio.h>
#include <tonc.h>

#include "config.h"
#include "draw.h"
#include "font8x8.h"

/*
 * The longest line this game draws, plus room to be wrong about that.
 *
 * 30 characters is what a 240-pixel screen fits at 8 pixels a glyph, and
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
 * lowercase letter would read past the end of a 64-entry array and draw
 * whatever followed it in memory. Lowercase folds to uppercase because that
 * is what the player meant; anything else outside the range becomes '?',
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
    const uint8_t idx = draw_index(rgba);
    int pen = x;

    if (scale < 1) {
        return;
    }

    for (const char *p = text; *p != '\0'; p++) {
        const int glyph = glyph_of(*p);

        for (int row = 0; row < FONT_GLYPH_HEIGHT; row++) {
            const unsigned char bits = FONT8X8[glyph][row];

            if (bits == 0u) {
                /* A blank row is most of most glyphs, and skipping it saves
                 * eight tests per row rather than eight writes. */
                continue;
            }

            for (int col = 0; col < FONT_GLYPH_WIDTH; col++) {
                /* Most significant bit is the leftmost pixel, matching the
                 * comment at the top of font8x8.c and the Wii's unpacking. */
                if ((bits & (0x80u >> col)) == 0u) {
                    continue;
                }

                const int px = pen + col * scale;
                const int py = y + row * scale;

                if (scale == 1) {
                    /* Clipped, because m4_plot is not. */
                    if (px >= 0 && px < SCREEN_WIDTH && py >= 0 &&
                        py < SCREEN_HEIGHT) {
                        m4_plot(px, py, idx);
                    }
                } else {
                    /* draw_rect clips for us. */
                    draw_rect((float) px, (float) py, (float) scale,
                              (float) scale, rgba);
                }
            }
        }

        pen += FONT_GLYPH_WIDTH * scale;
    }
}

int text_width(const char *text, int scale)
{
    int n = 0;

    for (const char *p = text; *p != '\0'; p++) {
        n++;
    }
    return n * FONT_GLYPH_WIDTH * scale;
}

int text_height(int scale)
{
    return FONT_GLYPH_HEIGHT * scale;
}

void text_draw(int x, int y, unsigned rgba, int scale, const char *fmt, ...)
{
    char buf[TEXT_MAX];
    va_list args;

    va_start(args, fmt);
    vsnprintf(buf, sizeof(buf), fmt, args);
    va_end(args);

    blit(x, y, rgba, scale, buf);
}

void text_draw_centred(int centre_x, int y, unsigned rgba, int scale,
                       const char *fmt, ...)
{
    char buf[TEXT_MAX];
    va_list args;

    va_start(args, fmt);
    vsnprintf(buf, sizeof(buf), fmt, args);
    va_end(args);

    /* Measured after formatting, not before: "SCORE %d" and "SCORE 1250" are
     * different widths and it is the second one being centred. */
    blit(centre_x - text_width(buf, scale) / 2, y, rgba, scale, buf);
}
