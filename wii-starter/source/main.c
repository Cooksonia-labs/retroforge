/*
 * wii-starter — minimal Wii homebrew game skeleton (GRRLIB + state machine)
 *
 * What it does:
 *   - TITLE      : press A to start, HOME to leave
 *   - PLAYING    : drive a block with the D-pad, point with the Wiimote,
 *                  HOME pauses
 *   - PAUSED     : HOME resumes, + ends the run
 *   - GAME OVER  : press A for the title, HOME to leave
 *
 * The state machine and the text drawing both come from templates/common,
 * so this file is only the game: what each state shows and what its buttons
 * do. See docs/ARCHITECTURE.md for how a .dol is made.
 */

#include <stdlib.h>
#include <gccore.h>
#include <grrlib.h>
#include <ogc/lwp_watchdog.h> /* gettime(), ticks_to_millisecs() */
#include <wiiuse/wpad.h>

#include "game_state.h"
#include "sound.h"
#include "text.h"

/* Colours are 0xRRGGBBAA; the RGBA() macro comes from grrlib.h. */
#define COL_BACKGROUND RGBA(24, 36, 72, 255)
#define COL_PLAYER RGBA(240, 176, 64, 255)
#define COL_CURSOR RGBA(255, 255, 255, 255)
#define COL_TEXT RGBA(235, 240, 255, 255)
#define COL_DIM RGBA(140, 160, 200, 255)
#define COL_ACCENT RGBA(140, 220, 160, 255)
#define COL_VEIL RGBA(0, 0, 0, 150) /* darkens the field behind PAUSED */

#define PLAYER_W 72.0f
#define PLAYER_H 48.0f
#define PLAYER_RADIUS 12.0f
#define PLAYER_SPEED 4.0f

#define CURSOR_RADIUS 10.0f
#define CURSOR_ARM 14.0f

static f32 screen_w, screen_h;
static f32 px, py;
static u32 pressed, held;
static ir_t ir;

static int fps, frames_this_second;
static u64 fps_window_start;

/* Stands in for a real score so GAME OVER has something to report. */
static int score;

/* Whether the player was already against a wall last frame. */
static bool was_bumping;

static f32 clampf(f32 v, f32 lo, f32 hi)
{
    return v < lo ? lo : (v > hi ? hi : v);
}

/* A rounded rectangle is not a GRRLIB primitive, so it is composed: a wide
 * bar, a tall bar, and a disc in each corner. */
static void draw_rounded_rect(f32 x, f32 y, f32 w, f32 h, f32 r, u32 colour)
{
    GRRLIB_Rectangle(x + r, y, w - 2 * r, h, colour, true);
    GRRLIB_Rectangle(x, y + r, w, h - 2 * r, colour, true);

    GRRLIB_Circle(x + r, y + r, r, colour, true);
    GRRLIB_Circle(x + w - r, y + r, r, colour, true);
    GRRLIB_Circle(x + r, y + h - r, r, colour, true);
    GRRLIB_Circle(x + w - r, y + h - r, r, colour, true);
}

static void quit_to_loader(void)
{
    sound_shutdown();
    text_exit();
    GRRLIB_Exit();
    exit(0);
}

/* ---------------------------------------------------------------- TITLE */

static void title_enter(void)
{
    music_play(MUSIC_TITLE);
}

static void title_update(void)
{
    if (pressed & WPAD_BUTTON_A) {
        gs_request(GS_PLAYING);
    }
    if (pressed & WPAD_BUTTON_HOME) {
        quit_to_loader();
    }
}

static void title_draw(void)
{
    GRRLIB_FillScreen(COL_BACKGROUND);
    text_draw_centred(screen_w / 2, 110, COL_TEXT, 3.0f, "WII STARTER");
    text_draw_centred(screen_w / 2, 190, COL_ACCENT, 2.0f, "PRESS A TO START");
    text_draw_centred(screen_w / 2, 330, COL_DIM, 1.0f, "HOME TO EXIT");
}

/* -------------------------------------------------------------- PLAYING */

static void playing_enter(void)
{
    px = (screen_w - PLAYER_W) / 2.0f;
    py = (screen_h - PLAYER_H) / 2.0f;
    score = 0;
    was_bumping = false;
    music_play(MUSIC_ACTION);
}

static void playing_update(void)
{
    if (pressed & WPAD_BUTTON_HOME) {
        gs_request(GS_PAUSED);
        return;
    }

    /* Straight mapping: the remote is held upright, pointing at the screen,
     * because that is what the IR cursor requires. */
    if (held & WPAD_BUTTON_UP) {
        py -= PLAYER_SPEED;
    }
    if (held & WPAD_BUTTON_DOWN) {
        py += PLAYER_SPEED;
    }
    if (held & WPAD_BUTTON_LEFT) {
        px -= PLAYER_SPEED;
    }
    if (held & WPAD_BUTTON_RIGHT) {
        px += PLAYER_SPEED;
    }

    if (pressed & WPAD_BUTTON_A) {
        sound_play(SFX_SHOOT);
    }

    /* Keep the whole block on screen, and notice when that actually had to
     * happen: clamping only changes the position if the player ran into an
     * edge, which is exactly the moment a bump should be audible. Comparing
     * before and after is cheaper and more honest than re-deriving the
     * same four edge tests here. */
    const f32 before_x = px, before_y = py;
    px = clampf(px, 0.0f, screen_w - PLAYER_W);
    py = clampf(py, 0.0f, screen_h - PLAYER_H);

    const bool bumped = (px != before_x) || (py != before_y);
    if (bumped && !was_bumping) {
        sound_play(SFX_HIT);
    }
    /* Edge-triggered: holding against a wall is one thud, not sixty a
     * second. */
    was_bumping = bumped;

    /* Something for the score to be, so GAME OVER is not always zero. */
    if (held & (WPAD_BUTTON_UP | WPAD_BUTTON_DOWN | WPAD_BUTTON_LEFT |
                WPAD_BUTTON_RIGHT)) {
        score++;
    }
}

/* Shared by PLAYING and PAUSED: pause draws the frozen field underneath. */
static void draw_field(void)
{
    GRRLIB_FillScreen(COL_BACKGROUND);
    draw_rounded_rect(px, py, PLAYER_W, PLAYER_H, PLAYER_RADIUS, COL_PLAYER);

    /* Only valid while the remote is actually aimed at the sensor bar. */
    if (ir.valid) {
        GRRLIB_Circle(ir.x, ir.y, CURSOR_RADIUS, COL_CURSOR, false);
        GRRLIB_Line(ir.x - CURSOR_ARM, ir.y, ir.x + CURSOR_ARM, ir.y,
                    COL_CURSOR);
        GRRLIB_Line(ir.x, ir.y - CURSOR_ARM, ir.x, ir.y + CURSOR_ARM,
                    COL_CURSOR);
    }

    text_draw(16, 16, COL_ACCENT, 1.0f, "FPS %d", fps);
    text_draw(16, 34, COL_TEXT, 1.0f, "SCORE %d", score);
}

static void playing_draw(void)
{
    draw_field();
    text_draw_centred(screen_w / 2, screen_h - 32, COL_DIM, 1.0f,
                      "HOME TO PAUSE");
}

/* --------------------------------------------------------------- PAUSED */

static void paused_update(void)
{
    if (pressed & WPAD_BUTTON_HOME) {
        gs_request(GS_PLAYING);
    }
    if (pressed & WPAD_BUTTON_PLUS) {
        gs_request(GS_GAME_OVER);
    }
}

static void paused_draw(void)
{
    draw_field();

    /* Veil the frozen field so the overlay reads clearly. */
    GRRLIB_Rectangle(0, 0, screen_w, screen_h, COL_VEIL, true);

    text_draw_centred(screen_w / 2, 150, COL_TEXT, 3.0f, "PAUSED");
    text_draw_centred(screen_w / 2, 230, COL_ACCENT, 1.0f, "HOME TO RESUME");
    text_draw_centred(screen_w / 2, 254, COL_ACCENT, 1.0f, "+ TO END THE RUN");
}

/* ------------------------------------------------------------ GAME OVER */

static void game_over_enter(void)
{
    music_stop();
    sound_play(SFX_GAME_OVER);
}

static void game_over_update(void)
{
    if (pressed & WPAD_BUTTON_A) {
        gs_request(GS_TITLE);
    }
    if (pressed & WPAD_BUTTON_HOME) {
        quit_to_loader();
    }
}

static void game_over_draw(void)
{
    GRRLIB_FillScreen(COL_BACKGROUND);
    text_draw_centred(screen_w / 2, 120, COL_TEXT, 3.0f, "GAME OVER");
    text_draw_centred(screen_w / 2, 200, COL_ACCENT, 2.0f, "SCORE %d", score);
    text_draw_centred(screen_w / 2, 300, COL_DIM, 1.0f, "A FOR TITLE");
    text_draw_centred(screen_w / 2, 324, COL_DIM, 1.0f, "HOME TO EXIT");
}

/* ----------------------------------------------------------------- main */

static const GameStateDef STATES[GS_COUNT] = {
    [GS_TITLE] = {title_enter, title_update, title_draw, "TITLE"},
    [GS_PLAYING] = {playing_enter, playing_update, playing_draw, "PLAYING"},
    [GS_PAUSED] = {NULL, paused_update, paused_draw, "PAUSED"},
    [GS_GAME_OVER] = {game_over_enter, game_over_update, game_over_draw,
                      "GAME OVER"},
};

int main(int argc, char **argv)
{
    (void) argc;
    (void) argv;

    if (GRRLIB_Init() < 0) {
        exit(1);
    }

    WPAD_Init();
    WPAD_SetDataFormat(WPAD_CHAN_0, WPAD_FMT_BTNS_ACC_IR);

    /* rmode is GRRLIB's global, valid once GRRLIB_Init() has run. Giving
     * WPAD the same resolution means ir.x / ir.y arrive in screen pixels. */
    screen_w = rmode->fbWidth;
    screen_h = rmode->xfbHeight;
    WPAD_SetVRes(WPAD_CHAN_0, rmode->fbWidth, rmode->xfbHeight);

    if (!text_init()) {
        GRRLIB_Exit();
        exit(1);
    }

    /* Audio is not worth aborting over: a silent game still plays. */
    sound_init();

    fps_window_start = gettime();
    gs_init(STATES, GS_TITLE);

    while (1) {
        /* Read input once per frame, where every state can see it. */
        WPAD_ScanPads();
        pressed = WPAD_ButtonsDown(WPAD_CHAN_0);
        held = WPAD_ButtonsHeld(WPAD_CHAN_0);
        WPAD_IR(WPAD_CHAN_0, &ir);

        gs_tick();
        gs_draw();

        /* GRRLIB_Render() flips the framebuffer AND waits for vsync -- it is
         * the frame boundary. Do not add VIDEO_WaitVSync() here: the extra
         * wait would halve the frame rate, and the counter would report 30
         * as though something were slow. */
        GRRLIB_Render();

        frames_this_second++;
        if (ticks_to_millisecs(gettime() - fps_window_start) >= 1000) {
            fps = frames_this_second;
            frames_this_second = 0;
            fps_window_start = gettime();
        }
    }

    return 0;
}
