#include "controls_math.h"

/*
 * sqrt without libm, for the same reason top-down/source/input.c writes out
 * 1/sqrt(2) and rolls its own sine: nothing in the shared layer links libm,
 * and a host test that needed -lm would be the only one in the suite.
 *
 * Newton-Raphson, which doubles its correct digits per step. The largest
 * value this is ever handed is a squared magnitude of two sign-extended
 * bytes, 128*128 + 128*128 = 32768, and twelve steps from a seed of max(v, 1)
 * is far past float precision for anything in that range. Twelve fixed steps
 * rather than a convergence test: it runs once a frame, and a loop that
 * always does the same work cannot fail to terminate on a weird input.
 */
static float rf_sqrt(float v)
{
    if (v <= 0.0f) {
        return 0.0f;
    }

    float r = v > 1.0f ? v : 1.0f;

    for (int i = 0; i < 12; i++) {
        r = 0.5f * (r + v / r);
    }

    return r;
}

RfStick rf_stick_from_raw(int raw_x, int raw_y)
{
    RfStick out = {0.0f, 0.0f, false};

    /*
     * Screen order. The stick's +Y is UP and the screen's +Y is DOWN, and
     * getting this wrong is the classic inverted-controls bug -- which is
     * invisible in a build log and obvious within one second of play.
     */
    const float x = (float) raw_x;
    const float y = (float) -raw_y;

    const float magnitude = rf_sqrt(x * x + y * y);

    /*
     * The deadzone is not optional. A worn stick rests slightly off centre,
     * and without this the player drifts while nobody is touching the
     * controller -- which reads as the game cheating rather than as hardware.
     */
    if (magnitude < RF_GC_STICK_DEADZONE) {
        return out;
    }

    /*
     * Unit length. Dividing by the magnitude rather than by full scale is
     * what makes this a direction and not a speed: see RfStick's header
     * comment for why analogue speed is the wrong answer here.
     */
    out.x = x / magnitude;
    out.y = y / magnitude;
    out.active = true;

    return out;
}

RfPoint rf_cursor_step(float x, float y, float dx, float dy, int width,
                       int height)
{
    RfPoint out;

    /*
     * A zero-sized axis pins to 0. Without this the maximum below is -1 and
     * the cursor is clamped to a negative coordinate, which is a worse answer
     * than the corner.
     */
    const float max_x = width > 0 ? (float) (width - 1) : 0.0f;
    const float max_y = height > 0 ? (float) (height - 1) : 0.0f;

    out.x = x + dx;
    out.y = y + dy;

    if (out.x < 0.0f) {
        out.x = 0.0f;
    } else if (out.x > max_x) {
        out.x = max_x;
    }

    if (out.y < 0.0f) {
        out.y = 0.0f;
    } else if (out.y > max_y) {
        out.y = max_y;
    }

    return out;
}
