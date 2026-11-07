#include "input.h"

/*
 * sin and cos WITHOUT libm, for the one path that needs an angle.
 *
 * The same triangle-wave technique templates/top-down/source/input.c uses,
 * and for the same reason: nothing in this template's core may depend on a
 * maths library, because that core compiles for the host and for two consoles
 * from one source. Everything else here is vectors -- see watchman.c's header
 * -- and this is the single exception, because wiiuse hands over an ANGLE and
 * there is nothing to be done about that.
 *
 * tri() is a triangle wave over one turn; rounding it with tri*(2-|tri|) gives
 * a shape within about 0.056 of a true sine, bounded to [-1, 1] so the
 * direction it builds can never exceed unit length by more than that error.
 * For a movement direction read off a thumbstick, 3 degrees of angular error
 * is far below what a hand can hold.
 */
static float absf(float v)
{
    return v < 0.0f ? -v : v;
}

/* A triangle wave in [-1, 1] over `turns`, peaking at a quarter turn. */
static float tri(float turns)
{
    float t = turns - (float) (int) turns; /* fractional turns, sign kept */
    if (t < 0.0f) {
        t += 1.0f;
    }
    t *= 4.0f;
    if (t < 1.0f) {
        return t;
    }
    if (t < 3.0f) {
        return 2.0f - t;
    }
    return t - 4.0f;
}

/* The rounded wave: a sine, near enough for a thumbstick. */
static float osc(float turns)
{
    const float t = tri(turns);
    return t * (2.0f - absf(t));
}

static MoveDir none(void)
{
    const MoveDir out = {0.0f, 0.0f, false};
    return out;
}

/*
 * Normalised to length 1, or left at 0.
 *
 * A diagonal of length 1.41 would make corner-running faster than
 * straight-running, which players find and then have to use. Done here, once,
 * so no caller can build a direction that skips it.
 *
 * The constant is 1/sqrt(2) written out rather than computed: this file has no
 * libm, and the only non-unit length the D-pad can produce is a diagonal.
 */
#define INV_ROOT_2 0.70710678f

MoveDir move_from_dpad(bool up, bool down, bool left, bool right)
{
    MoveDir out = none();

    /*
     * OPPOSITES CANCEL, which is what makes a stuck direction survivable: a
     * player holding left on a pad whose right contact has failed gets left,
     * not a diagonal. It also means both-pressed is a stop rather than a
     * last-one-wins the player cannot predict.
     */
    if (up && !down) {
        out.z = 1.0f;
    } else if (down && !up) {
        out.z = -1.0f;
    }
    if (right && !left) {
        out.x = 1.0f;
    } else if (left && !right) {
        out.x = -1.0f;
    }

    if (out.x != 0.0f && out.z != 0.0f) {
        out.x *= INV_ROOT_2;
        out.z *= INV_ROOT_2;
    }
    out.active = (out.x != 0.0f) || (out.z != 0.0f);
    return out;
}

MoveDir move_from_polar(float angle_deg, float magnitude, float deadzone)
{
    MoveDir out = none();
    float turns;

    /*
     * THE DEADZONE IS NOT OPTIONAL. A worn stick rests slightly off centre,
     * and without this the courier drifts out of cover while nobody is
     * touching the controller -- which in a stealth game reads as the game
     * cheating rather than as hardware.
     */
    if (magnitude < deadzone) {
        return out;
    }

    /* Degrees to turns. See input.h's warning: 0 is away from the player and
     * the angle increases clockwise, so x is the sine and z is the cosine --
     * and unlike top-down's screen-space version, z is NOT negated, because
     * world +z is forward rather than down a screen. */
    turns = angle_deg / 360.0f;
    out.x = osc(turns);
    out.z = osc(turns + 0.25f); /* cos(x) == sin(x + quarter turn) */
    out.active = true;
    return out;
}

MoveDir move_from_screen(float x, float y_down, bool active)
{
    MoveDir out = none();
    if (!active) {
        return out;
    }
    out.x = x;
    /* The shim reports screen order, where +y is DOWN. Forward on the stick
     * is therefore -y, and forward in the world is +z. */
    out.z = -y_down;
    out.active = (out.x != 0.0f) || (out.z != 0.0f);
    return out;
}
