#include "text.h"

#include <psxgpu.h>
#include <stdarg.h>
#include <stdio.h>
#include <string.h>

#include "draw.h"
#include "font8x8.h"
#include "gpu.h"

/* Longest formatted string. The widest line this game draws is 40 characters
 * at scale 1; the slack is for a score that grows. */
#define TEXT_MAX 96

/* Anything the font cannot represent becomes this. '?' is ASCII 63, which is
 * inside the atlas, so the replacement itself is always drawable -- a
 * replacement character that was out of range would recurse into the bug it
 * exists to prevent. */
#define REPLACEMENT_CHAR '?'

/*
 * THE ATLAS IS 8 BY 8 GLYPHS HERE, NOT font8x8.h's 16 BY 4.
 *
 * Those constants describe the layout GRRLIB_DrawTile wants on the Wii. This
 * build chooses its own because of how PlayStation texture pages work: a
 * 16-bit texture page is 64 PIXELS wide, so a 16x4 atlas would be 128 pixels
 * across and straddle two pages, and every glyph in the right-hand half would
 * need a different page word and a U coordinate relative to it. An 8x8 grid
 * is 64x64 pixels -- exactly one page, one page word for the whole font, and
 * U and V that are just the column and row times eight.
 *
 * FONT_GLYPH_COUNT is 64 and 8 times 8 is 64, so the grid is full either way.
 */
#define ATLAS_COLS 8
#define ATLAS_ROWS 8
#define ATLAS_W (ATLAS_COLS * FONT_GLYPH_WIDTH)
#define ATLAS_H (ATLAS_ROWS * FONT_GLYPH_HEIGHT)

/*
 * THE GLYPH COLOUR IS MID-GREY, AND THAT IS NOT A COMPROMISE ON WHITE.
 *
 * A textured primitive's texel is MODULATED by the primitive's colour, as
 * (texel * colour) / 128 per channel, clamped at 255. So a texel of 128
 * passes the primitive's colour through EXACTLY, which is what per-string
 * tinting needs: one white font in VRAM, any colour on screen, no second copy
 * of the atlas per colour.
 *
 * A white texel would double every tint and saturate -- COL_DIM's 0x8C would
 * come out as 0xFF and every shade of grey in the HUD would render as the
 * same white. 16 in the GPU's 5-bit channels expands to 16 << 3 = 128, which
 * is why this specific value:
 *
 *     r=g=b=16  ->  16 | (16 << 5) | (16 << 10)  ->  0x4210
 *
 * Bit 15 is the semi-transparency flag and is left clear.
 */
#define GLYPH_TEXEL 0x4210u

/*
 * 0x0000 is the one texel value the hardware treats as FULLY TRANSPARENT on a
 * textured primitive, which is how the gaps inside and around a glyph let the
 * arena show through without this file blending anything itself.
 */
#define CLEAR_TEXEL 0x0000u

static bool ready;
static uint16_t font_tpage;

static int clamp_scale(int scale)
{
    /* Clamped, not rounded. A caller asking for scale 0 wants text it can
     * read, so giving it the smallest legible size is closer to its intent
     * than drawing nothing; a caller asking for 9 has made a mistake that
     * would run three lines of glyphs off the screen either way. */
    if (scale < 1) {
        return 1;
    }
    if (scale > 3) {
        return 3;
    }
    return scale;
}

bool text_init(void)
{
    /*
     * 8 KB of BSS for the duration, and the alternative is worse.
     *
     * This is only needed between building the atlas and handing it to
     * LoadImage, so a local would be tidier -- but 8 KB is a large stack
     * frame on a machine whose stack is a fixed region with nothing watching
     * its low end, and a stack overflow here would corrupt whatever sits
     * below it and surface somewhere unrelated. 8 KB of a 2 MB machine is a
     * price worth paying to keep it out of the stack.
     */
    static uint16_t atlas[ATLAS_H][ATLAS_W];

    for (int glyph = 0; glyph < FONT_GLYPH_COUNT; glyph++) {
        const int ox = (glyph % ATLAS_COLS) * FONT_GLYPH_WIDTH;
        const int oy = (glyph / ATLAS_COLS) * FONT_GLYPH_HEIGHT;

        for (int row = 0; row < FONT_GLYPH_HEIGHT; row++) {
            const unsigned char bits = FONT8X8[glyph][row];

            for (int col = 0; col < FONT_GLYPH_WIDTH; col++) {
                /* Most significant bit is the leftmost pixel -- the same
                 * reading templates/common/text.c takes of the same table,
                 * and the one thing here that must not be guessed at. */
                const bool on = (bits & (0x80u >> col)) != 0;

                atlas[oy + row][ox + col] = on ? GLYPH_TEXEL : CLEAR_TEXEL;
            }
        }
    }

    RECT area;

    /* For a 16-bit texture one pixel is one VRAM halfword, so the rectangle
     * is in pixels and needs no conversion. A 4-bit font would have been a
     * quarter of the VRAM and four times the arithmetic to get wrong. */
    setRECT(&area, FONT_VRAM_X, FONT_VRAM_Y, ATLAS_W, ATLAS_H);
    LoadImage(&area, (const uint32_t *) atlas);

    /*
     * Waited for, not assumed. LoadImage queues a transfer; drawing a glyph
     * before it lands would read whatever was in that VRAM beforehand, and
     * because it would be the FIRST frame only, the symptom is one flash of
     * garbage at boot that is almost impossible to catch on purpose.
     */
    DrawSync(0);

    /* 2 is the 16-bit colour mode and 0 the half-and-half blend, confirmed
     * against the SDK's own render2tex example rather than recalled. */
    font_tpage = getTPage(2, 0, FONT_VRAM_X, FONT_VRAM_Y);

    ready = true;
    return ready;
}

/* Fold one character into the 64 the atlas holds. ASCII arithmetic rather
 * than <ctype.h> so there is no question of what a locale might do to it. */
static unsigned char fold(unsigned char c)
{
    if (c >= 'a' && c <= 'z') {
        c = (unsigned char) (c - 'a' + 'A');
    }
    if (c < FONT_FIRST_CHAR || c >= FONT_FIRST_CHAR + FONT_GLYPH_COUNT) {
        c = REPLACEMENT_CHAR;
    }
    return c;
}

static void draw_string(int x, int y, unsigned rgba, int scale, const char *s)
{
    const int size = FONT_GLYPH_WIDTH * scale;

    uint8_t r, g, b;
    draw_rgb(rgba, &r, &g, &b);

    for (int i = 0; s[i] != '\0'; i++) {
        const unsigned char c = fold((unsigned char) s[i]);
        const int glyph = c - FONT_FIRST_CHAR;

        /* A space is a run of transparent texels: drawing it would cost a
         * 52-byte primitive to paint nothing at all, and the HUD's centred
         * strings are full of them. */
        if (c == ' ') {
            continue;
        }

        POLY_FT4 *p = (POLY_FT4 *) gpu_alloc(sizeof(POLY_FT4));

        if (p == NULL) {
            return; /* buffer full -- gpu_dropped() says so on the pause screen */
        }

        setPolyFT4(p);
        setXYWH(p, (int16_t) (x + i * size), (int16_t) y, (int16_t) size,
                (int16_t) size);
        setUVWH(p, (uint8_t) ((glyph % ATLAS_COLS) * FONT_GLYPH_WIDTH),
                (uint8_t) ((glyph / ATLAS_COLS) * FONT_GLYPH_HEIGHT),
                (uint8_t) FONT_GLYPH_WIDTH, (uint8_t) FONT_GLYPH_HEIGHT);
        p->tpage = font_tpage;

        /* The tint. setShadeTex is deliberately NOT called: leaving the
         * texture-blend bit clear is what keeps modulation on, and
         * modulation is the whole mechanism behind GLYPH_TEXEL above. */
        setRGB0(p, r, g, b);

        /* A glyph's transparent texels are only transparent when the
         * primitive is semi-transparent. Without this the 0x0000 background
         * of every character draws as solid black and each word sits in a
         * black box. */
        setSemiTrans(p, 1);

        gpu_add(p);
    }
}

static void format_and_draw(int x, int y, unsigned rgba, int scale,
                            const char *fmt, va_list args)
{
    char buf[TEXT_MAX];

    if (!ready) {
        return;
    }

    vsnprintf(buf, sizeof(buf), fmt, args);
    draw_string(x, y, rgba, clamp_scale(scale), buf);
}

void text_draw(int x, int y, unsigned rgba, int scale, const char *fmt, ...)
{
    va_list args;

    va_start(args, fmt);
    format_and_draw(x, y, rgba, scale, fmt, args);
    va_end(args);
}

void text_draw_centred(int centre_x, int y, unsigned rgba, int scale,
                       const char *fmt, ...)
{
    char buf[TEXT_MAX];
    va_list args;

    if (!ready) {
        return;
    }

    va_start(args, fmt);
    vsnprintf(buf, sizeof(buf), fmt, args);
    va_end(args);

    /* Formatted once and drawn as data. Passing buf back through as a format
     * string would make a '%' in a game's own text reinterpret whatever
     * followed it on the stack. */
    draw_string(centre_x - text_width(buf, scale) / 2, y, rgba,
                clamp_scale(scale), buf);
}

int text_width(const char *text, int scale)
{
    return (int) strlen(text) * FONT_GLYPH_WIDTH * clamp_scale(scale);
}

int text_height(int scale)
{
    return FONT_GLYPH_HEIGHT * clamp_scale(scale);
}
