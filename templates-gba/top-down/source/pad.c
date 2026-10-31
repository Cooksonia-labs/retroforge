#include "pad.h"

#include <tonc.h>
#include <string.h>

/*
 * ---------------------------------------------------------------------------
 * pad.h WRITES THE BUTTON BITS OUT BY HAND. THIS IS WHAT MAKES THAT SAFE.
 *
 * That header deliberately includes no SDK header, so a template's config.h
 * -- which names its buttons and is also compiled on the host -- does not
 * drag libtonc into a laptop build. The price is ten hardware constants
 * transcribed from tonc_memdef.h, and CLAUDE.md is blunt about transcribing
 * an SDK from memory: "an invented function signature that happens to compile
 * is worse than one that does not."
 *
 * So every one is checked against libtonc's own value here, in the one file
 * that has both in scope. A slip is a compile error naming the button, not a
 * control that quietly does the wrong thing -- and a wrong D-pad bit is
 * exactly the class of bug that cannot be found without a human holding the
 * console.
 * ---------------------------------------------------------------------------
 */
_Static_assert(RF_BTN_A == KEY_A, "RF_BTN_A does not match libtonc's KEY_A");
_Static_assert(RF_BTN_B == KEY_B, "RF_BTN_B does not match libtonc's KEY_B");
_Static_assert(RF_BTN_MINUS == KEY_SELECT,
               "RF_BTN_MINUS does not match libtonc's KEY_SELECT");
_Static_assert(RF_BTN_PLUS == KEY_START,
               "RF_BTN_PLUS does not match libtonc's KEY_START");
_Static_assert(RF_BTN_1 == KEY_L, "RF_BTN_1 does not match libtonc's KEY_L");
_Static_assert(RF_BTN_2 == KEY_R, "RF_BTN_2 does not match libtonc's KEY_R");
_Static_assert(RF_UPRIGHT_UP == KEY_UP,
               "RF_UPRIGHT_UP does not match libtonc's KEY_UP");
_Static_assert(RF_UPRIGHT_DOWN == KEY_DOWN,
               "RF_UPRIGHT_DOWN does not match libtonc's KEY_DOWN");
_Static_assert(RF_UPRIGHT_LEFT == KEY_LEFT,
               "RF_UPRIGHT_LEFT does not match libtonc's KEY_LEFT");
_Static_assert(RF_UPRIGHT_RIGHT == KEY_RIGHT,
               "RF_UPRIGHT_RIGHT does not match libtonc's KEY_RIGHT");

/*
 * Every bit this shim exposes has to be inside KEY_MASK, which is a separate
 * claim from the ten above and not implied by them.
 *
 * controls_scan() asks for KEY_MASK and nothing else, so a button defined
 * outside it would pass its equality assertion and still never be reported --
 * held would simply never show that bit. This is the one way a correct
 * constant could still produce a dead button.
 */
_Static_assert(((RF_BTN_A | RF_BTN_B | RF_BTN_MINUS | RF_BTN_PLUS | RF_BTN_1 |
                 RF_BTN_2 | RF_UPRIGHT_UP | RF_UPRIGHT_DOWN | RF_UPRIGHT_LEFT |
                 RF_UPRIGHT_RIGHT) &
                ~(unsigned) KEY_MASK) == 0u,
               "a button this shim exposes lies outside KEY_MASK, so "
               "controls_scan() would never report it");

static Controls state;

void controls_init(int screen_w, int screen_h, uint32_t needs)
{
    (void) screen_w;
    (void) screen_h;
    (void) needs;

    memset(&state, 0, sizeof(state));

    /*
     * One poll before the first frame, so key_hit() has a previous state to
     * compare against.
     *
     * Without it libtonc's __key_prev starts at zero, which means "nothing
     * held" -- and since REG_KEYINPUT is active low, a button already down
     * when the game boots would read as newly pressed on frame one. Holding A
     * through the Nintendo splash would start the run and then immediately
     * confirm the title screen.
     */
    key_poll();
}

void controls_scan(void)
{
    key_poll();

    /*
     * key_held()/key_hit() take a mask and return the masked bits, so passing
     * KEY_MASK asks for all ten at once rather than testing them one at a
     * time. They also do the active-low inversion internally, which is why
     * nothing here touches REG_KEYINPUT directly.
     */
    state.held = key_held(KEY_MASK);
    state.pressed = key_hit(KEY_MASK);

    state.stick_present = false;
    state.pointer_valid = false;
}

const Controls *controls(void)
{
    return &state;
}
