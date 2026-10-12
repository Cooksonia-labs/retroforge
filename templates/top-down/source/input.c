#include "input.h"

#include "config.h"

/*
 * THE ONE THING IN THIS TEMPLATE NOBODY HAS SEEN RUN.
 *
 * input_from_stick() reads wiiuse's joystick_t: `js.ang` is documented in
 * wiiuse.h only as "angle the joystick is being held" and `js.mag` as
 * "magnitude of the joystick (range 0-1)". The units of `ang` are not
 * stated in the header, and there is no nunchuk, no Wii and no drivable
 * emulator on the machine this was written on -- so the convention below
 * is an ASSUMPTION, written down rather than hidden:
 *
 *     degrees, 0 = up (away from the player), increasing CLOCKWISE
 *
 * That is wiiuse's convention as its own source uses it. If it is wrong on
 * real hardware the symptom is obvious and the fix is one line: controls
 * rotated by a quarter turn means swapping the sin and cos below; mirrored
 * left-to-right means negating x; inverted up-down means negating y.
 *
 * Everything about this path is arranged so that being wrong is survivable.
 * main.c only calls it when WPAD_Probe reports a nunchuk, a magnitude
 * inside the deadzone reads as untouched, and the D-pad is always live
 * alongside it -- so a bad angle convention costs the player the stick,
 * never the game.
 */

static float absf(float v)
{
    return v < 0.0f ? -v : v;
}

/*
 * sin and cos for an angle in turns, without libm: the same triangle wave
 * rounded by tri*(2-|tri|) that enemy.c uses. Bounded to [-1,1], so the
 * returned direction can never exceed unit length by more than the
 * approximation's own error.
 */
static float osc(float t)
{
    t -= (float) (int) t;
    if (t < 0.0f) {
        t += 1.0f;
    }

    const float u = 4.0f * t;
    float tri;

    if (u < 1.0f) {
        tri = u;
    } else if (u < 3.0f) {
        tri = 2.0f - u;
    } else {
        tri = u - 4.0f;
    }

    return tri * (2.0f - absf(tri));
}

/* 1/sqrt(2), for normalising a diagonal. Written out rather than computed,
 * because nothing here links libm. */
#define INV_ROOT2 0.70710678f

MoveInput input_from_dpad(bool up, bool down, bool left, bool right)
{
    MoveInput in = {0.0f, 0.0f, false};

    /* Opposite directions cancel, which is what a thumb rolling across the
     * middle of a D-pad expects. */
    if (left != right) {
        in.x = right ? 1.0f : -1.0f;
    }
    if (up != down) {
        in.y = down ? 1.0f : -1.0f;
    }

    /*
     * Normalise the diagonal. Without this, holding two directions gives a
     * vector of length 1.41 and the player moves 41% faster diagonally --
     * the oldest bug in top-down movement, and invisible until somebody
     * notices they never travel in straight lines.
     */
    if (in.x != 0.0f && in.y != 0.0f) {
        in.x *= INV_ROOT2;
        in.y *= INV_ROOT2;
    }

    in.active = (in.x != 0.0f) || (in.y != 0.0f);
    return in;
}

MoveInput input_from_stick(float angle_deg, float magnitude)
{
    MoveInput in = {0.0f, 0.0f, false};

    /*
     * The deadzone is not optional. A worn stick rests slightly off centre,
     * and without this the player drifts into an enemy while nobody is
     * touching the controller -- which reads as the game cheating rather
     * than as hardware.
     */
    if (magnitude < STICK_DEADZONE) {
        return in;
    }

    /* Degrees to turns. See the warning at the top of this file: 0 is up
     * and the angle increases clockwise, so x is the sine and y is the
     * NEGATIVE cosine -- screen y grows downward. */
    const float turns = angle_deg / 360.0f;

    in.x = osc(turns);
    in.y = -osc(turns + 0.25f);

    /*
     * Unit length regardless of how far the stick is pushed. Scaling by the
     * magnitude would be analogue movement, which sounds nicer and is not
     * what this game wants: the D-pad gives exactly RUN_SPEED, and a stick
     * that gave anything less would make the two input paths play
     * differently on the same stage curve.
     */
    in.active = true;
    return in;
}
