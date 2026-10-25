#include "controls.h"

/*
 * The hardware half of the input shim. Everything in here is a call into
 * libogc and therefore unprovable on a laptop; everything that could be
 * arithmetically wrong lives in controls_math.c, where `make test` runs it.
 *
 * Not wrapped in #ifdef GEKKO: this file is only ever compiled by a template's
 * device Makefile, the same way sound.c and text.c are. It is not in the host
 * Makefile's COMMON_SRC and must not be added to it.
 */

#ifdef GEKKO

/* Channel one. Both consoles support four; no template is multiplayer yet, and
 * a second player is a game design change rather than a shim change. */
#ifdef HW_RVL
#define RF_CHAN WPAD_CHAN_0
#else
#define RF_CHAN PAD_CHAN0
#endif

static Controls state;
static int screen_w;
static int screen_h;
static u32 wanted;

#ifndef HW_RVL
/*
 * How fast the synthetic cursor crosses the screen, in pixels per frame.
 *
 * GAMECUBE ONLY, AND IT EXISTS BECAUSE THE CONSOLE HAS NO POINTER. On a Wii
 * the player aims by pointing and the cursor is wherever the remote says; on
 * a GameCube the stick has to drive it, which turns an absolute input into a
 * relative one. There is no "correct" value -- 6 px/frame is 360 px/s, so a
 * 640-pixel screen takes about one and three quarter seconds to cross, which
 * is brisk without being twitchy.
 *
 * UNPLAYTESTED. This is the one number in the GameCube port that can only be
 * judged with a controller in hand, and it is deliberately a single constant
 * so that judgement is a one-line change.
 */
#define RF_GC_CURSOR_SPEED 6.0f
#endif

void controls_init(int screen_w_in, int screen_h_in, u32 needs)
{
    screen_w = screen_w_in;
    screen_h = screen_h_in;
    wanted = needs;

#ifdef HW_RVL
    WPAD_Init();

    /*
     * The data format decides what the remote reports, and asking for too
     * little fails SILENTLY: the expansion port is only polled by a format
     * that wants more than buttons, so a nunchuk read under WPAD_FMT_BTNS
     * reports no nunchuk rather than an error. Each template used to make
     * this choice inline in main.c; now it follows from what it asked for.
     */
    if (needs & RF_NEEDS_POINTER) {
        WPAD_SetDataFormat(RF_CHAN, WPAD_FMT_BTNS_ACC_IR);
        /*
         * This is what makes ir.x / ir.y arrive in SCREEN PIXELS instead of
         * the sensor bar's own units. Without it the pointer is unusable and
         * nothing says so.
         */
        WPAD_SetVRes(RF_CHAN, (u32) screen_w, (u32) screen_h);
    } else if (needs & RF_NEEDS_STICK) {
        WPAD_SetDataFormat(RF_CHAN, WPAD_FMT_BTNS_ACC);
    } else {
        WPAD_SetDataFormat(RF_CHAN, WPAD_FMT_BTNS);
    }
#else
    PAD_Init();

    /*
     * Start the cursor in the middle. A GameCube cursor has no absolute
     * position to adopt -- unlike a pointer, which is wherever the player is
     * aiming the moment they aim -- so it has to begin somewhere, and the
     * centre is the only choice that is never off to one side.
     */
    state.pointer_x = screen_w > 0 ? (float) screen_w * 0.5f : 0.0f;
    state.pointer_y = screen_h > 0 ? (float) screen_h * 0.5f : 0.0f;
#endif
}

void controls_scan(void)
{
#ifdef HW_RVL
    WPAD_ScanPads();

    state.pressed = WPAD_ButtonsDown(RF_CHAN);
    state.held = WPAD_ButtonsHeld(RF_CHAN);

    if (wanted & RF_NEEDS_POINTER) {
        ir_t ir;

        WPAD_IR(RF_CHAN, &ir);

        state.pointer_valid = ir.valid != 0;
        state.pointer_x = ir.x;
        state.pointer_y = ir.y;
    }

    if (wanted & RF_NEEDS_STICK) {
        /*
         * Probed every frame rather than once at startup, so a nunchuk
         * plugged in mid-game starts working and one pulled out stops being
         * read. WPAD_Probe is cheap; a stale answer costs the player their
         * controls until they restart the game.
         */
        u32 expansion = WPAD_EXP_NONE;

        state.stick_present =
            (WPAD_Probe(RF_CHAN, &expansion) == WPAD_ERR_NONE)
            && (expansion == WPAD_EXP_NUNCHUK);

        if (state.stick_present) {
            expansion_t exp;

            WPAD_Expansion(RF_CHAN, &exp);

            state.stick_angle_deg = exp.nunchuk.js.ang;
            state.stick_magnitude = exp.nunchuk.js.mag;
        } else {
            state.stick_angle_deg = 0.0f;
            state.stick_magnitude = 0.0f;
        }
    }
#else
    /*
     * PAD_ScanPads returns a mask of the pads it found, built from
     * PAD_CHAN0_BIT downward -- so this is also the "is anything plugged in"
     * answer, and there is no separate probe to call.
     */
    const u32 connected = PAD_ScanPads();

    state.pressed = PAD_ButtonsDown(RF_CHAN);
    state.held = PAD_ButtonsHeld(RF_CHAN);

    state.stick_present = (connected & PAD_CHAN0_BIT) != 0;
    state.stick_raw_x = PAD_StickX(RF_CHAN);
    state.stick_raw_y = PAD_StickY(RF_CHAN);

    if (wanted & RF_NEEDS_POINTER) {
        /*
         * No infrared pointer on this console, so the stick drives a cursor
         * and the game cannot tell the difference. The direction comes back
         * unit-length, which means the cursor moves at one speed in every
         * direction including the diagonals -- the same decision
         * input_from_stick() makes for walking.
         *
         * `pointer_valid` is true whenever a pad is connected rather than
         * whenever the stick is moving: a cursor that stopped being valid the
         * moment the player let go of the stick would blink out of existence
         * between movements.
         */
        const RfStick dir = rf_stick_from_raw(state.stick_raw_x,
                                              state.stick_raw_y);
        const RfPoint at = rf_cursor_step(
            state.pointer_x, state.pointer_y,
            dir.active ? dir.x * RF_GC_CURSOR_SPEED : 0.0f,
            dir.active ? dir.y * RF_GC_CURSOR_SPEED : 0.0f,
            screen_w, screen_h);

        state.pointer_x = at.x;
        state.pointer_y = at.y;
        state.pointer_valid = state.stick_present;
    }
#endif
}

const Controls *controls(void)
{
    return &state;
}

#endif /* GEKKO */
