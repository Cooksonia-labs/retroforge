#include "pad.h"

#include <libdragon.h>
#include <math.h>

/*
 * ---------------------------------------------------------------------------
 * pad.h NAMES ITS OWN BITS. THIS IS WHERE THEY MEET THE HARDWARE'S.
 *
 * The Mega Drive and GBA shims transcribe their console's real button mask
 * and assert each constant against the SDK's. There is nothing to transcribe
 * here: libdragon hands back a `joypad_buttons_t`, a struct of one-bit
 * fields, and the bit ORDER inside it is an implementation detail with no
 * documented numbering. So this file does the opposite -- it builds the mask
 * from the NAMED fields, which cannot be wrong about a position because it
 * never mentions one.
 *
 * The static assertions below are therefore about the shim's own mask being
 * self-consistent: every bit distinct, and every bit inside the set `held`
 * can report. A duplicated constant would silently merge two buttons, which
 * is the failure the GBA's KEY_MASK assertion catches by a different route.
 * ---------------------------------------------------------------------------
 */
#define RF_ALL_BUTTONS                                                         \
    (RF_BTN_A | RF_BTN_B | RF_BTN_2 | RF_BTN_PLUS | RF_BTN_1 | RF_BTN_MINUS |  \
     RF_UPRIGHT_UP | RF_UPRIGHT_DOWN | RF_UPRIGHT_LEFT | RF_UPRIGHT_RIGHT)

/* Ten buttons, ten distinct bits: the population count of the union must be
 * ten, which it cannot be if any two constants collide. */
_Static_assert(__builtin_popcount(RF_ALL_BUTTONS) == 10,
               "two RF_BTN_/RF_UPRIGHT_ constants share a bit, so two buttons "
               "would report as one");

/* The stick's full deflection, as libdragon reports it. joypad_inputs_t's
 * stick_x/stick_y are signed 8-bit-ish values; the physical range is about
 * +-85 and the documented maximum is 127. Dividing by 85 and clamping is what
 * makes a fully-deflected stick read as magnitude 1.0 rather than 0.67. */
#define STICK_FULL 85.0f

static Controls state;
static uint32_t previous;

static uint32_t mask_of(joypad_buttons_t b)
{
    uint32_t m = 0;

    if (b.a) {
        m |= RF_BTN_A;
    }
    if (b.b) {
        m |= RF_BTN_B;
    }
    if (b.z) {
        m |= RF_BTN_2;
    }
    if (b.start) {
        m |= RF_BTN_PLUS;
    }
    if (b.l) {
        m |= RF_BTN_1;
    }
    if (b.r) {
        m |= RF_BTN_MINUS;
    }
    if (b.d_up) {
        m |= RF_UPRIGHT_UP;
    }
    if (b.d_down) {
        m |= RF_UPRIGHT_DOWN;
    }
    if (b.d_left) {
        m |= RF_UPRIGHT_LEFT;
    }
    if (b.d_right) {
        m |= RF_UPRIGHT_RIGHT;
    }
    return m;
}

void controls_init(int screen_w, int screen_h, uint32_t needs)
{
    (void) screen_w;
    (void) screen_h;
    (void) needs;

    state = (Controls) {0};

    joypad_init();

    /*
     * One poll before the first frame, so the edge detection in
     * controls_scan() has a previous state to compare against. Without it a
     * button already down at power-on reads as newly pressed on frame one,
     * and holding A through the boot would start the run and immediately
     * confirm the title screen.
     */
    joypad_poll();
    previous = mask_of(joypad_get_buttons_held(JOYPAD_PORT_1));
}

void controls_scan(void)
{
    joypad_poll();

    const uint32_t now = mask_of(joypad_get_buttons_held(JOYPAD_PORT_1));

    state.held = now;
    state.pressed = now & ~previous;
    previous = now;

    state.pointer_valid = false;

    /*
     * THE STICK, CONVERTED TO THE WII'S POLAR FORM.
     *
     * input_from_stick() takes wiiuse's angle-and-magnitude because that is
     * what a nunchuk reports; libdragon reports Cartesian x and y. Converting
     * here rather than adding a second entry point is what lets the N64 use
     * the SAME shared input code the Wii does -- the function that every
     * other port compiles and never calls.
     *
     * atan2f's zero is east and it grows anticlockwise; wiiuse's zero is
     * NORTH and it grows clockwise. `atan2f(x, y)` with the arguments in that
     * order is exactly that rotation and reflection in one step, which is
     * cheaper and harder to get wrong than correcting afterwards.
     */
    const joypad_inputs_t in = joypad_get_inputs(JOYPAD_PORT_1);
    const float sx = (float) in.stick_x / STICK_FULL;
    const float sy = (float) in.stick_y / STICK_FULL;
    float mag = sqrtf(sx * sx + sy * sy);

    if (mag > 1.0f) {
        mag = 1.0f;
    }

    state.stick_present = true;
    state.stick_magnitude = mag;
    state.stick_angle_deg = atan2f(sx, sy) * (180.0f / 3.14159265358979323846f);
    if (state.stick_angle_deg < 0.0f) {
        state.stick_angle_deg += 360.0f;
    }
}

const Controls *controls(void)
{
    return &state;
}
