/*
 * wii-starter — minimal Wii homebrew game skeleton (GRRLIB graphics)
 *
 * What it does:
 *   - Brings up GRRLIB, the friendly wrapper over the Wii's GX hardware
 *   - Fills the screen with a colour every frame
 *   - Draws a rounded rectangle the D-pad moves, clamped to the screen
 *   - Draws a crosshair wherever the Wiimote is pointing
 *   - Shows frames-per-second in the top-left corner
 *   - HOME exits back to the Homebrew Channel
 *
 * This is the file every game template copies, so it is deliberately one
 * screen of ideas: init, a frame loop, input, and drawing built out of
 * primitives. See docs/ARCHITECTURE.md for how a .dol is made and what
 * libogc/GRRLIB each do.
 */

#include <stdlib.h>
#include <gccore.h>
#include <grrlib.h>
#include <ogc/lwp_watchdog.h> /* gettime(), ticks_to_millisecs() */
#include <wiiuse/wpad.h>

/* Colours are 0xRRGGBBAA; the RGBA() macro comes from grrlib.h. */
#define COL_BACKGROUND RGBA(24, 36, 72, 255) /* deep blue field       */
#define COL_PLAYER RGBA(240, 176, 64, 255)   /* warm amber block      */
#define COL_CURSOR RGBA(255, 255, 255, 255)
#define COL_FPS RGBA(140, 220, 160, 255)

#define PLAYER_W 72.0f
#define PLAYER_H 48.0f
#define PLAYER_RADIUS 12.0f
#define PLAYER_SPEED 4.0f

#define CURSOR_RADIUS 10.0f
#define CURSOR_ARM 14.0f

/*
 * A rounded rectangle is not a GRRLIB primitive, so it is composed: a wide
 * bar, a tall bar, and a disc in each corner. Building shapes out of
 * primitives like this is the technique every sprite routine here reuses.
 */
static void draw_rounded_rect(f32 x, f32 y, f32 w, f32 h, f32 r, u32 colour)
{
    GRRLIB_Rectangle(x + r, y, w - 2 * r, h, colour, true);
    GRRLIB_Rectangle(x, y + r, w, h - 2 * r, colour, true);

    GRRLIB_Circle(x + r, y + r, r, colour, true);
    GRRLIB_Circle(x + w - r, y + r, r, colour, true);
    GRRLIB_Circle(x + r, y + h - r, r, colour, true);
    GRRLIB_Circle(x + w - r, y + h - r, r, colour, true);
}

/*
 * Seven-segment digits, drawn from rectangles.
 *
 * GRRLIB can render real text, but only via a font you ship yourself —
 * either a tile-set image for GRRLIB_Printf or a TTF embedded for
 * GRRLIB_PrintfTTF. Neither belongs in a starter that should build with no
 * assets at all, so the FPS readout draws its own digits. When the shared
 * engine lands it will own a font properly and this can go.
 *
 * Bit order per segment: 0=top 1=top-right 2=bottom-right 3=bottom
 *                        4=bottom-left 5=top-left 6=middle
 */
static const unsigned char DIGIT_SEGMENTS[10] = {
    0x3F, 0x06, 0x5B, 0x4F, 0x66, 0x6D, 0x7D, 0x07, 0x7F, 0x6F,
};

static void draw_digit(f32 x, f32 y, f32 w, f32 h, f32 t, int digit, u32 col)
{
    const unsigned char seg = DIGIT_SEGMENTS[digit % 10];
    const f32 mid = y + (h - t) / 2.0f;

    if (seg & 0x01)
        GRRLIB_Rectangle(x, y, w, t, col, true); /* top          */
    if (seg & 0x02)
        GRRLIB_Rectangle(x + w - t, y, t, h / 2.0f, col, true); /* top right */
    if (seg & 0x04)
        GRRLIB_Rectangle(x + w - t, mid, t, h / 2.0f, col,
                         true); /* bottom right */
    if (seg & 0x08)
        GRRLIB_Rectangle(x, y + h - t, w, t, col, true); /* bottom       */
    if (seg & 0x10)
        GRRLIB_Rectangle(x, mid, t, h / 2.0f, col, true); /* bottom left  */
    if (seg & 0x20)
        GRRLIB_Rectangle(x, y, t, h / 2.0f, col, true); /* top left     */
    if (seg & 0x40)
        GRRLIB_Rectangle(x, mid, w, t, col, true); /* middle       */
}

/* Draws a non-negative number right-aligned-ish from the given origin. */
static void draw_number(f32 x, f32 y, int value, u32 colour)
{
    const f32 w = 14.0f, h = 24.0f, thickness = 4.0f, gap = 6.0f;
    int digits[4];
    int count = 0;

    if (value < 0)
        value = 0;

    do {
        digits[count++] = value % 10;
        value /= 10;
    } while (value > 0 && count < 4);

    /* digits[] came out least-significant first, so walk it backwards. */
    while (count-- > 0) {
        draw_digit(x, y, w, h, thickness, digits[count], colour);
        x += w + gap;
    }
}

int main(int argc, char **argv)
{
    (void) argc;
    (void) argv;

    if (GRRLIB_Init() < 0) {
        /* Nothing is on screen yet, so there is nowhere to report this. */
        exit(1);
    }

    WPAD_Init();
    /* Ask the Wiimote for IR (pointer) + accelerometer data too. */
    WPAD_SetDataFormat(WPAD_CHAN_0, WPAD_FMT_BTNS_ACC_IR);

    /*
     * rmode is GRRLIB's global, valid once GRRLIB_Init() has run. Giving
     * WPAD the same resolution means ir.x / ir.y arrive in screen pixels
     * and can be drawn at directly.
     */
    const f32 screen_w = rmode->fbWidth;
    const f32 screen_h = rmode->xfbHeight;
    WPAD_SetVRes(WPAD_CHAN_0, rmode->fbWidth, rmode->xfbHeight);

    f32 px = (screen_w - PLAYER_W) / 2.0f;
    f32 py = (screen_h - PLAYER_H) / 2.0f;

    /* FPS is counted over a one-second window; a per-frame reciprocal
     * jitters too much to read. */
    int fps = 0, frames_this_second = 0;
    u64 window_start = gettime();

    while (1) {
        WPAD_ScanPads();
        const u32 pressed = WPAD_ButtonsDown(WPAD_CHAN_0);
        const u32 held = WPAD_ButtonsHeld(WPAD_CHAN_0);

        if (pressed & WPAD_BUTTON_HOME) {
            GRRLIB_Exit();
            exit(0); /* back to Homebrew Channel */
        }

        /*
         * Straight mapping: the remote is held upright here, pointing at
         * the screen, because that is what the IR cursor below requires.
         * (A sideways, NES-style grip would need this rotated a quarter
         * turn -- but then there is no pointer.)
         */
        if (held & WPAD_BUTTON_UP)
            py -= PLAYER_SPEED;
        if (held & WPAD_BUTTON_DOWN)
            py += PLAYER_SPEED;
        if (held & WPAD_BUTTON_LEFT)
            px -= PLAYER_SPEED;
        if (held & WPAD_BUTTON_RIGHT)
            px += PLAYER_SPEED;

        /* Keep the whole block on screen. */
        if (px < 0.0f)
            px = 0.0f;
        if (py < 0.0f)
            py = 0.0f;
        if (px > screen_w - PLAYER_W)
            px = screen_w - PLAYER_W;
        if (py > screen_h - PLAYER_H)
            py = screen_h - PLAYER_H;

        ir_t ir;
        WPAD_IR(WPAD_CHAN_0, &ir);

        /* ---- draw ---- */
        GRRLIB_FillScreen(COL_BACKGROUND);

        draw_rounded_rect(px, py, PLAYER_W, PLAYER_H, PLAYER_RADIUS,
                          COL_PLAYER);

        /* Only valid while the remote is actually aimed at the sensor bar. */
        if (ir.valid) {
            GRRLIB_Circle(ir.x, ir.y, CURSOR_RADIUS, COL_CURSOR, false);
            GRRLIB_Line(ir.x - CURSOR_ARM, ir.y, ir.x + CURSOR_ARM, ir.y,
                        COL_CURSOR);
            GRRLIB_Line(ir.x, ir.y - CURSOR_ARM, ir.x, ir.y + CURSOR_ARM,
                        COL_CURSOR);
        }

        draw_number(16.0f, 16.0f, fps, COL_FPS);

        /*
         * GRRLIB_Render() flips the framebuffer AND waits for vsync -- it
         * is the frame boundary. Do not add VIDEO_WaitVSync() here: the
         * extra wait would halve the frame rate, and the counter above
         * would report 30 as though something were slow.
         */
        GRRLIB_Render();

        frames_this_second++;
        if (ticks_to_millisecs(gettime() - window_start) >= 1000) {
            fps = frames_this_second;
            frames_this_second = 0;
            window_start = gettime();
        }
    }

    return 0;
}
