#include "pad.h"

#include <kos.h>
#include <math.h>

#include "config.h"

/*
 * EVERY BIT IN pad.h, CHECKED AGAINST THE SDK AT COMPILE TIME.
 *
 * pad.h cannot include <kos.h> -- config.h includes pad.h and config.h is
 * compiled by the host test group in the root Makefile, where no KallistiOS
 * exists. So the bits are literals there and this is where they are proved
 * right.
 *
 * On this console that matters more than on most. KallistiOS numbers the face
 * buttons C, B, A, START from bit 0, so A is bit 2 -- an ordering that looks
 * like a mistake next to the GBA's and the N64's and is simply what the
 * hardware reports. Copying another tree's pad.h here would compile cleanly
 * and silently remap every button in the game.
 */
_Static_assert(RF_BTN_C == CONT_C, "RF_BTN_C is not CONT_C");
_Static_assert(RF_BTN_B == CONT_B, "RF_BTN_B is not CONT_B");
_Static_assert(RF_BTN_A == CONT_A, "RF_BTN_A is not CONT_A");
_Static_assert(RF_BTN_PLUS == CONT_START, "RF_BTN_PLUS is not CONT_START");
_Static_assert(RF_UPRIGHT_UP == CONT_DPAD_UP,
               "RF_UPRIGHT_UP is not CONT_DPAD_UP");
_Static_assert(RF_UPRIGHT_DOWN == CONT_DPAD_DOWN,
               "RF_UPRIGHT_DOWN is not CONT_DPAD_DOWN");
_Static_assert(RF_UPRIGHT_LEFT == CONT_DPAD_LEFT,
               "RF_UPRIGHT_LEFT is not CONT_DPAD_LEFT");
_Static_assert(RF_UPRIGHT_RIGHT == CONT_DPAD_RIGHT,
               "RF_UPRIGHT_RIGHT is not CONT_DPAD_RIGHT");
_Static_assert(RF_BTN_1 == CONT_Z, "RF_BTN_1 is not CONT_Z");
_Static_assert(RF_BTN_2 == CONT_Y, "RF_BTN_2 is not CONT_Y");
_Static_assert(RF_BTN_MINUS == CONT_X, "RF_BTN_MINUS is not CONT_X");
_Static_assert(RF_BTN_D == CONT_D, "RF_BTN_D is not CONT_D");

/* And that no two of them name the same bit, which the assertions above
 * cannot say -- a copy-paste in pad.h alone, before the SDK is consulted, is
 * exactly the error this catches. */
_Static_assert((RF_BTN_A | RF_BTN_B | RF_BTN_C | RF_BTN_D | RF_BTN_PLUS |
                RF_BTN_MINUS | RF_BTN_1 | RF_BTN_2 | RF_UPRIGHT_UP |
                RF_UPRIGHT_DOWN | RF_UPRIGHT_LEFT | RF_UPRIGHT_RIGHT) ==
                   (RF_BTN_A + RF_BTN_B + RF_BTN_C + RF_BTN_D + RF_BTN_PLUS +
                    RF_BTN_MINUS + RF_BTN_1 + RF_BTN_2 + RF_UPRIGHT_UP +
                    RF_UPRIGHT_DOWN + RF_UPRIGHT_LEFT + RF_UPRIGHT_RIGHT),
               "two RF_ button bits in pad.h share a value");

/*
 * The stick's full deflection, as KallistiOS reports it.
 *
 * cont_state_t documents joyx and joyy as -128..127 with 0 centred, so the
 * magnitude is divided by this. 128 and not 127: the negative extreme is the
 * larger one, and dividing by 127 would let a hard left read as a magnitude
 * slightly over 1.0 -- which the shared input_from_stick() would then pass
 * through as a speed above RUN_SPEED.
 */
#define STICK_RANGE 128.0f

static Controls state;
static uint32_t wanted;
static uint32_t previous;

void controls_init(int screen_w, int screen_h, uint32_t needs)
{
    (void) screen_w;
    (void) screen_h;

    wanted = needs;
    previous = 0;

    state.pressed = 0;
    state.held = 0;

    /* No pointer device supported by this template. */
    state.pointer_valid = false;
    state.pointer_x = 0.0f;
    state.pointer_y = 0.0f;

    state.stick_present = false;
    state.stick_angle_deg = 0.0f;
    state.stick_magnitude = 0.0f;
}

/*
 * The first controller on the maple bus, or NULL.
 *
 * Looked up every frame rather than cached at init. A Dreamcast controller is
 * hot-pluggable -- the maple bus enumerates continuously and the VMU and
 * rumble pack sit in the same port -- so a pad plugged in after the game
 * started has to start working, and one pulled out has to stop rather than
 * leaving the last frame's buttons held forever.
 */
static cont_state_t *pad_state(void)
{
    maple_device_t *dev = maple_enum_type(0, MAPLE_FUNC_CONTROLLER);

    return dev == NULL ? NULL : (cont_state_t *) maple_dev_status(dev);
}

void controls_scan(void)
{
    const cont_state_t *st = pad_state();

    if (st == NULL) {
        /*
         * Nothing plugged in. Reported as "no buttons held" rather than left
         * stale, so unplugging a pad mid-run stops the player instead of
         * walking them into a wall at full speed.
         */
        state.held = 0;
        state.pressed = 0;
        state.stick_present = false;
        state.stick_magnitude = 0.0f;
        previous = 0;
        return;
    }

    /*
     * No per-bit conversion, and the static assertions at the top of this
     * file are what make that safe rather than lazy: pad.h's bits ARE
     * KallistiOS's bits, proven at compile time. If a future KallistiOS
     * renumbers the pad, those assertions fail and this line becomes a real
     * conversion.
     */
    const uint32_t now = (uint32_t) st->buttons;

    state.pressed = now & ~previous;
    state.held = now;
    previous = now;

    if ((wanted & RF_NEEDS_STICK) == 0u) {
        state.stick_present = false;
        state.stick_magnitude = 0.0f;
        return;
    }

    /*
     * The stick, converted to the Wii's polar form.
     *
     * joyy is POSITIVE DOWNWARD, as a screen axis rather than a mathematical
     * one, so it is negated on the way in: the shared convention's zero is
     * north. And the arguments to atan2f are swapped from the usual
     * atan2f(y, x) for the reason templates-n64/top-down/source/pad.c spells
     * out at length -- atan2f's zero is east and grows anticlockwise, while
     * the shared convention's zero is north and grows clockwise, and
     * atan2f(x, y) is exactly the conversion between them. It looks like a
     * typo until you know that.
     */
    const float sx = (float) st->joyx / STICK_RANGE;
    const float sy = -(float) st->joyy / STICK_RANGE;
    float magnitude = __builtin_sqrtf(sx * sx + sy * sy);

    if (magnitude > 1.0f) {
        /* A diagonal is longer than an axis on a square-reporting stick, and
         * the shared logic treats magnitude as a speed scale. Clamped so a
         * corner is not faster than a straight line. */
        magnitude = 1.0f;
    }

    state.stick_present = true;
    state.stick_magnitude = magnitude;
    state.stick_angle_deg = atan2f(sx, sy) * (180.0f / 3.14159265358979323846f);
}

const Controls *controls(void)
{
    return &state;
}
