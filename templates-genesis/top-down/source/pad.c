#include "pad.h"

#include <genesis.h>

/*
 * ---------------------------------------------------------------------------
 * pad.h WRITES THE BUTTON BITS OUT BY HAND. THIS IS WHAT MAKES THAT SAFE.
 *
 * That header deliberately includes no SDK header, so a template's config.h
 * -- which names its buttons and is also compiled on the host -- does not
 * drag SGDK into a laptop build. The price is eight hardware constants
 * transcribed from joy.h, and CLAUDE.md is blunt about transcribing an SDK
 * from memory: "an invented function signature that happens to compile is
 * worse than one that does not."
 *
 * So every one is checked against SGDK's own value here, in the one file that
 * has both in scope. A slip is a compile error naming the button, not a
 * control that quietly does the wrong thing -- and a wrong D-pad bit is
 * exactly the class of bug that cannot be found without a human holding the
 * console.
 * ---------------------------------------------------------------------------
 */
_Static_assert(RF_BTN_A == BUTTON_A, "RF_BTN_A does not match SGDK's BUTTON_A");
_Static_assert(RF_BTN_B == BUTTON_B, "RF_BTN_B does not match SGDK's BUTTON_B");
_Static_assert(RF_BTN_2 == BUTTON_C, "RF_BTN_2 does not match SGDK's BUTTON_C");
_Static_assert(RF_BTN_PLUS == BUTTON_START,
               "RF_BTN_PLUS does not match SGDK's BUTTON_START");
_Static_assert(RF_UPRIGHT_UP == BUTTON_UP,
               "RF_UPRIGHT_UP does not match SGDK's BUTTON_UP");
_Static_assert(RF_UPRIGHT_DOWN == BUTTON_DOWN,
               "RF_UPRIGHT_DOWN does not match SGDK's BUTTON_DOWN");
_Static_assert(RF_UPRIGHT_LEFT == BUTTON_LEFT,
               "RF_UPRIGHT_LEFT does not match SGDK's BUTTON_LEFT");
_Static_assert(RF_UPRIGHT_RIGHT == BUTTON_RIGHT,
               "RF_UPRIGHT_RIGHT does not match SGDK's BUTTON_RIGHT");

/*
 * Every bit this shim exposes has to be inside BUTTON_ALL, which is a
 * separate claim from the eight above and not implied by them.
 *
 * This is the one way a correct constant could still produce a dead button:
 * a bit outside the mask SGDK fills in would pass its equality assertion and
 * still never be reported, because `held` would simply never show it. The GBA
 * shim makes the same assertion against KEY_MASK for the same reason.
 */
_Static_assert(((RF_BTN_A | RF_BTN_B | RF_BTN_2 | RF_BTN_PLUS | RF_UPRIGHT_UP |
                 RF_UPRIGHT_DOWN | RF_UPRIGHT_LEFT | RF_UPRIGHT_RIGHT) &
                ~(unsigned) BUTTON_ALL) == 0u,
               "a button this shim exposes lies outside BUTTON_ALL, so "
               "controls_scan() would never report it");

static Controls state;
static uint32_t previous;

void controls_init(int screen_w, int screen_h, uint32_t needs)
{
    (void) screen_w;
    (void) screen_h;
    (void) needs;

    state = (Controls) {0};

    JOY_init();

    /*
     * One read before the first frame, so the edge detection in
     * controls_scan() has a previous state to compare against.
     *
     * Without it `previous` starts at zero, which means "nothing held" -- and
     * a button already down when the console powers on would read as newly
     * pressed on frame one. Holding A while flicking the power switch would
     * start the run and then immediately confirm the title screen. The GBA
     * shim calls key_poll() once here for exactly this reason; the mechanism
     * differs because SGDK reports a level and libtonc reports an edge.
     */
    previous = JOY_readJoypad(JOY_1);
}

void controls_scan(void)
{
    /*
     * SGDK reads the pads in its own vertical-blank handler, so
     * JOY_readJoypad() returns the state as of the last frame boundary rather
     * than polling the hardware here. main.c calls this at the top of the
     * loop and SYS_doVBlankProcess() at the bottom, so the value is one
     * refresh old at most.
     *
     * JOY_update() is deliberately NOT called: it would poll the pad lines a
     * second time, mid-frame, and the Mega Drive's pad is read by toggling a
     * select line and waiting -- doing that outside the blanking interval is
     * how a six-button pad gets mis-detected.
     */
    const uint32_t now = JOY_readJoypad(JOY_1) & (uint32_t) BUTTON_ALL;

    /* Active high, and SGDK has already undone the pad's active-low lines and
     * its multiplexing. `pressed` is the rising edge, which is what every
     * menu in main.c reads. */
    state.held = now;
    state.pressed = now & ~previous;
    previous = now;

    state.stick_present = false;
    state.pointer_valid = false;
}

const Controls *controls(void)
{
    return &state;
}
