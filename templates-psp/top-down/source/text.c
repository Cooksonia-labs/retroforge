#include "text.h"

#include <stdarg.h>
#include <stdio.h>

#include "draw.h"
#include "font8x8.h"

/*
 * The longest line this game draws, plus room to be wrong about that.
 *
 * 60 characters is what a 480-pixel screen fits at scale 1, and every string
 * in hud.c is written to that. 80 leaves headroom for a score that grows more
 * digits than expected, and vsnprintf truncates rather than overflowing if
 * even that is not enough.
 */
#define TEXT_MAX 80

/*
 * The span buffer, and why it is static rather than on the stack.
 *
 * A glyph row is eight pixels, so it holds at most four runs of lit pixels
 * (alternating on and off). Eighty characters of eight rows is therefore
 * bounded at 80 * 8 * 4 spans -- about 20 KB of RfSpan. That is too much to
 * put on a thread stack on a console whose default is 16 KB, and it is
 * single-use within one call, so one file-scope buffer is both cheaper and
 * safer. Nothing here is re-entrant and nothing on this console threads into
 * it.
 */
#define MAX_SPANS (TEXT_MAX * FONT_GLYPH_HEIGHT * 4)
static RfSpan spans[MAX_SPANS];

/*
 * Fold to what the font actually has.
 *
 * FONT8X8 covers ASCII 32..95 and is indexed by (c - 32) with no bounds check
 * of its own, so a lowercase letter would read past the end of a 64-entry
 * array. Lowercase folds to uppercase because that is what the player meant;
 * anything else outside the range becomes '?', which is visible rather than
 * silently absent. The same rule as templates/common/text.c's sanitise().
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

/*
 * One string into merged horizontal spans, then one draw call.
 *
 * MERGING RUNS RATHER THAN EMITTING A SPRITE PER PIXEL is the whole reason
 * text is cheap here. "SCORE 1250" at scale 1 is about 200 lit pixels; as
 * individual sprites that is 200 quads, and as merged runs it is roughly 50.
 * Across a title screen of six lines the difference is thousands of vertices
 * either way, and the merge is six lines of code.
 */
static void blit(int x, int y, unsigned rgba, int scale, const char *text)
{
    int count = 0;
    int pen = x;

    if (scale < 1) {
        return;
    }

    for (const char *p = text; *p != '\0'; p++) {
        const int glyph = glyph_of(*p);

        for (int row = 0; row < FONT_GLYPH_HEIGHT; row++) {
            const unsigned char bits = FONT8X8[glyph][row];
            int col = 0;

            /* A blank row is most of most glyphs. */
            if (bits == 0u) {
                continue;
            }

            while (col < FONT_GLYPH_WIDTH) {
                /* Most significant bit is the leftmost pixel, matching the
                 * note at the top of font8x8.c. */
                if ((bits & (0x80u >> col)) == 0u) {
                    col++;
                    continue;
                }

                const int run_start = col;
                while (col < FONT_GLYPH_WIDTH &&
                       (bits & (0x80u >> col)) != 0u) {
                    col++;
                }

                if (count >= MAX_SPANS) {
                    /* Draw what fits rather than overrunning. A string long
                     * enough to reach here is already wider than the screen,
                     * so the tail would not be visible anyway. */
                    draw_spans(spans, count, rgba);
                    return;
                }

                spans[count].x = (short) (pen + run_start * scale);
                spans[count].y = (short) (y + row * scale);
                spans[count].w = (short) ((col - run_start) * scale);
                spans[count].h = (short) scale;
                count++;
            }
        }

        pen += FONT_GLYPH_WIDTH * scale;
    }

    draw_spans(spans, count, rgba);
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
