#include "pad.h"

#include <nds.h>

#include "config.h"

/*
 * EVERY BIT IN pad.h, CHECKED AGAINST THE SDK AT COMPILE TIME.
 *
 * pad.h cannot include <nds.h> -- config.h includes pad.h and config.h is
 * compiled by the host test groups in the root Makefile, where no libnds
 * exists. So the bits are literals there and this is where they are proved
 * right.
 *
 * It matters more here than it looks. calico's keypad bits are the Game Boy
 * Advance's, inherited through the DS's KEYINPUT register, so pad.h's values
 * are currently IDENTICAL to the SDK's and mask_of() below is an identity
 * map. That makes a mistake invisible by inspection: if one of these numbers
 * were wrong, the game would still read a button, just the wrong one, and
 * nothing in the build or the host tests would notice. These assertions are
 * the only thing standing between that and a shipped ROM where START quits.
 */
_Static_assert(RF_BTN_A == KEY_A, "RF_BTN_A is not KEY_A");
_Static_assert(RF_BTN_B == KEY_B, "RF_BTN_B is not KEY_B");
_Static_assert(RF_BTN_MINUS == KEY_SELECT, "RF_BTN_MINUS is not KEY_SELECT");
_Static_assert(RF_BTN_PLUS == KEY_START, "RF_BTN_PLUS is not KEY_START");
_Static_assert(RF_BTN_2 == KEY_R, "RF_BTN_2 is not KEY_R");
_Static_assert(RF_BTN_1 == KEY_L, "RF_BTN_1 is not KEY_L");
_Static_assert(RF_UPRIGHT_RIGHT == KEY_RIGHT,
               "RF_UPRIGHT_RIGHT is not KEY_RIGHT");
_Static_assert(RF_UPRIGHT_LEFT == KEY_LEFT, "RF_UPRIGHT_LEFT is not KEY_LEFT");
_Static_assert(RF_UPRIGHT_UP == KEY_UP, "RF_UPRIGHT_UP is not KEY_UP");
_Static_assert(RF_UPRIGHT_DOWN == KEY_DOWN, "RF_UPRIGHT_DOWN is not KEY_DOWN");
_Static_assert(RF_BTN_X == KEY_X, "RF_BTN_X is not KEY_X");
_Static_assert(RF_BTN_Y == KEY_Y, "RF_BTN_Y is not KEY_Y");

/*
 * And the one thing the assertions above cannot say: that no two of them name
 * the same bit. A copy-paste that gave RF_BTN_1 the value of RF_BTN_2 would
 * satisfy both of those lines only if the SDK agreed, which it would not --
 * but a copy-paste in pad.h ALONE, before the SDK is consulted, is exactly
 * the error this catches.
 */
_Static_assert((RF_BTN_A | RF_BTN_B | RF_BTN_MINUS | RF_BTN_PLUS | RF_BTN_1 |
                RF_BTN_2 | RF_UPRIGHT_UP | RF_UPRIGHT_DOWN | RF_UPRIGHT_LEFT |
                RF_UPRIGHT_RIGHT | RF_BTN_X | RF_BTN_Y) ==
                   (RF_BTN_A + RF_BTN_B + RF_BTN_MINUS + RF_BTN_PLUS +
                    RF_BTN_1 + RF_BTN_2 + RF_UPRIGHT_UP + RF_UPRIGHT_DOWN +
                    RF_UPRIGHT_LEFT + RF_UPRIGHT_RIGHT + RF_BTN_X + RF_BTN_Y),
               "two RF_ button bits in pad.h share a value");

static Controls state;

/* What this console can be asked for, kept so controls_scan() does not read
 * the touch screen for a game that never looks at it. */
static uint32_t wanted;

/* The screen the pointer is reported in. Stored rather than read from
 * config.h so a game that renders smaller than the screen can say so. */
static int pointer_w = SCREEN_WIDTH;
static int pointer_h = SCREEN_HEIGHT;

void controls_init(int screen_w, int screen_h, uint32_t needs)
{
    wanted = needs;
    pointer_w = screen_w > 0 ? screen_w : SCREEN_WIDTH;
    pointer_h = screen_h > 0 ? screen_h : SCREEN_HEIGHT;

    state.pressed = 0;
    state.held = 0;
    state.pointer_valid = false;
    state.pointer_x = 0.0f;
    state.pointer_y = 0.0f;

    /* A DS has no analogue stick. Set once rather than per frame, so the
     * shared input_from_stick() is never reached. */
    state.stick_present = false;

    /*
     * The keypad has to be read once before keysDown() means anything:
     * libnds computes "newly pressed" by differencing against the previous
     * scan, and the first scan differences against zero. Without this, a
     * button already held at startup -- which is the normal state when a
     * loader hands over while the player is still pressing A -- would read as
     * a fresh press and skip the title screen.
     */
    scanKeys();
}

void controls_scan(void)
{
    scanKeys();

    /*
     * No per-bit conversion, and the static assertions at the top of this
     * file are what make that safe rather than lazy: pad.h's bits ARE the
     * SDK's bits, proven at compile time, so a mapping loop would be a loop
     * that cannot change anything. If a future calico renumbers the keypad,
     * those assertions fail and this line becomes a real conversion.
     */
    state.held = keysHeld();
    state.pressed = keysDown();

    if ((wanted & RF_NEEDS_POINTER) == 0u) {
        /* Not asked for, so not read. Left false rather than stale: a game
         * that stops asking for the pointer should not keep seeing the last
         * place it was touched. */
        state.pointer_valid = false;
        return;
    }

    /*
     * touchRead() returns false when the stylus is lifted and fills the
     * struct only when it does not. The coordinates are already in screen
     * pixels on the touch screen, and gfx.c has put the game's framebuffer on
     * that same screen, so they need no transform -- see the note in pad.h.
     *
     * Clamped to the reported screen anyway. The digitiser can return a pixel
     * just outside the panel at the very edge, and the shared logic treats
     * pointer_x/y as a position inside the arena.
     */
    TouchData touch;

    if (!touchRead(&touch)) {
        state.pointer_valid = false;
        return;
    }

    int px = (int) touch.px;
    int py = (int) touch.py;

    if (px < 0) {
        px = 0;
    } else if (px > pointer_w - 1) {
        px = pointer_w - 1;
    }
    if (py < 0) {
        py = 0;
    } else if (py > pointer_h - 1) {
        py = pointer_h - 1;
    }

    state.pointer_valid = true;
    state.pointer_x = (float) px;
    state.pointer_y = (float) py;
}

const Controls *controls(void)
{
    return &state;
}
