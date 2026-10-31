#include "pad.h"

#include <pspctrl.h>
#include <string.h>

/*
 * ---------------------------------------------------------------------------
 * pad.h WRITES THE BUTTON BITS OUT BY HAND. THIS IS WHAT MAKES THAT SAFE.
 *
 * Ten hardware constants transcribed from <pspctrl.h> so that header can stay
 * SDK-free for the host build. CLAUDE.md is blunt about transcribing an SDK
 * from memory, so every one is checked against the real value here, in the one
 * file that has both in scope. A slip is a compile error naming the button
 * rather than a control that quietly does the wrong thing -- and a wrong D-pad
 * bit is exactly the class of bug nobody finds without a console in hand.
 * ---------------------------------------------------------------------------
 */
_Static_assert(RF_BTN_A == PSP_CTRL_CROSS, "RF_BTN_A is not PSP_CTRL_CROSS");
_Static_assert(RF_BTN_B == PSP_CTRL_CIRCLE, "RF_BTN_B is not PSP_CTRL_CIRCLE");
_Static_assert(RF_BTN_1 == PSP_CTRL_SQUARE, "RF_BTN_1 is not PSP_CTRL_SQUARE");
_Static_assert(RF_BTN_2 == PSP_CTRL_TRIANGLE,
               "RF_BTN_2 is not PSP_CTRL_TRIANGLE");
_Static_assert(RF_BTN_PLUS == PSP_CTRL_START,
               "RF_BTN_PLUS is not PSP_CTRL_START");
_Static_assert(RF_BTN_MINUS == PSP_CTRL_SELECT,
               "RF_BTN_MINUS is not PSP_CTRL_SELECT");
_Static_assert(RF_UPRIGHT_UP == PSP_CTRL_UP,
               "RF_UPRIGHT_UP is not PSP_CTRL_UP");
_Static_assert(RF_UPRIGHT_DOWN == PSP_CTRL_DOWN,
               "RF_UPRIGHT_DOWN is not PSP_CTRL_DOWN");
_Static_assert(RF_UPRIGHT_LEFT == PSP_CTRL_LEFT,
               "RF_UPRIGHT_LEFT is not PSP_CTRL_LEFT");
_Static_assert(RF_UPRIGHT_RIGHT == PSP_CTRL_RIGHT,
               "RF_UPRIGHT_RIGHT is not PSP_CTRL_RIGHT");

static Controls state;

void controls_init(int screen_w, int screen_h, uint32_t needs)
{
    (void) screen_w;
    (void) screen_h;
    (void) needs;

    memset(&state, 0, sizeof(state));

    /*
     * Sample every frame, and DIGITAL mode because that is what this template
     * reads.
     *
     * PSP_CTRL_MODE_ANALOG is what fills Lx/Ly, and asking for it would be
     * claiming a stick path that pad.h explains is deliberately absent. A
     * cycle of 0 means "sampled once per frame by the system" rather than on a
     * timer of our own, which is what keeps controls_scan() cheap.
     */
    sceCtrlSetSamplingCycle(0);
    sceCtrlSetSamplingMode(PSP_CTRL_MODE_DIGITAL);

    /*
     * One read before the first frame, so key_hit's equivalent below has a
     * previous state to compare against. Without it a button already held at
     * boot -- which, on a handheld somebody just pressed X to launch, is
     * likely -- reads as newly pressed on frame one and skips the title
     * screen. The GBA port needed the same priming for the same reason.
     */
    SceCtrlData pad;
    sceCtrlPeekBufferPositive(&pad, 1);
    state.held = pad.Buttons;
}

void controls_scan(void)
{
    SceCtrlData pad;
    const uint32_t previous = state.held;

    /*
     * Peek rather than Read: Peek returns the latest sample without blocking,
     * Read waits for a fresh one. The frame is already paced by
     * sceDisplayWaitVblankStart in gfx_frame_end(), and a second thing in the
     * loop that waits is how a game ends up running at half speed.
     */
    sceCtrlPeekBufferPositive(&pad, 1);

    /* Active high, so no inversion -- unlike the PS1's shim. */
    state.held = pad.Buttons;
    state.pressed = state.held & ~previous;

    state.stick_present = false;
    state.pointer_valid = false;
}

const Controls *controls(void)
{
    return &state;
}
