/*
 * test_controls_math.c -- the GameCube half of the input shim, on the host.
 *
 *     make test
 *
 * There is no GameCube and no drivable emulator on the machine this was
 * written on, so this file is the ONLY thing standing between a wrong sign in
 * the stick conversion and a player discovering it. The cases below are
 * chosen to fail for exactly one reason each:
 *
 *   - the Y flip, because a stick that reports +Y as up and a screen that
 *     calls +Y down is the classic inverted-controls bug and it compiles
 *     perfectly either way
 *   - unit length, because scaling by the magnitude instead would make the
 *     stick play differently from the D-pad on the same stage curve
 *   - a CIRCULAR deadzone rather than libogc's per-axis one, which is a
 *     deliberate difference from PAD_Clamp and would otherwise be undetectable
 */

#include "controls_math.h"
#include "test_util.h"

/* Length of a returned direction. Written out rather than using the
 * implementation's own sqrt, so a broken rf_sqrt cannot hide behind itself. */
static double length_of(RfStick s)
{
    const double x = s.x;
    const double y = s.y;
    double r = 1.0;

    /* Crude bisection on x*x + y*y -- slow, obvious, and independent of
     * anything under test. */
    const double sq = x * x + y * y;
    double lo = 0.0;
    double hi = 4.0;

    for (int i = 0; i < 200; i++) {
        r = 0.5 * (lo + hi);
        if (r * r < sq) {
            lo = r;
        } else {
            hi = r;
        }
    }

    return r;
}

static void test_centred_stick_is_untouched(void)
{
    const RfStick dead = rf_stick_from_raw(0, 0);

    CHECK(!dead.active);
    CHECK(dead.x == 0.0f);
    CHECK(dead.y == 0.0f);
}

static void test_deadzone_boundary(void)
{
    /* RF_GC_STICK_DEADZONE is 15, so these two straddle it on one axis. A
     * deadzone moved in either direction fails one of them. */
    CHECK_MSG(!rf_stick_from_raw(14, 0).active, "14 is inside the deadzone");
    CHECK_MSG(rf_stick_from_raw(16, 0).active, "16 is outside the deadzone");

    /* And in every direction, not just the positive ones. */
    CHECK(!rf_stick_from_raw(-14, 0).active);
    CHECK(rf_stick_from_raw(-16, 0).active);
    CHECK(!rf_stick_from_raw(0, 14).active);
    CHECK(rf_stick_from_raw(0, -16).active);
}

static void test_deadzone_is_circular_not_per_axis(void)
{
    /*
     * THE TEST THAT DISTINGUISHES THIS FROM libogc's PAD_Clamp.
     *
     * (14, 14) has a magnitude of 19.8, which is outside a circular deadzone
     * of 15 and inside a per-axis one -- both axes being below 15. An
     * implementation that deadzoned each axis separately passes every other
     * case in this file and fails here.
     */
    CHECK_MSG(rf_stick_from_raw(14, 14).active,
              "a diagonal nudge is outside a circular deadzone even though "
              "neither axis is");

    /* The converse: inside the circle, so untouched, even though it is a
     * genuine two-axis reading. */
    CHECK_MSG(!rf_stick_from_raw(10, 10).active,
              "magnitude 14.1 is inside the deadzone");
}

static void test_screen_direction_of_each_cardinal(void)
{
    /*
     * The stick's +Y is UP; the screen's +Y is DOWN. Pushing the stick AWAY
     * from the player must move a sprite UP the screen, which is a NEGATIVE
     * y. Get this backwards and the game is unplayable while every build stays
     * green.
     */
    const RfStick up = rf_stick_from_raw(0, 60);
    CHECK_NEAR(up.x, 0.0, 1e-5);
    CHECK_MSG(up.y < 0.0f, "stick up is screen up, which is negative y");
    CHECK_NEAR(up.y, -1.0, 1e-5);

    const RfStick down = rf_stick_from_raw(0, -60);
    CHECK_NEAR(down.y, 1.0, 1e-5);

    const RfStick right = rf_stick_from_raw(60, 0);
    CHECK_NEAR(right.x, 1.0, 1e-5);
    CHECK_NEAR(right.y, 0.0, 1e-5);

    const RfStick left = rf_stick_from_raw(-60, 0);
    CHECK_NEAR(left.x, -1.0, 1e-5);
}

static void test_every_direction_is_unit_length(void)
{
    /*
     * Not "about 1" for the cardinals and unchecked elsewhere: a diagonal of
     * length 1.41 is the bug that makes corner-running 41% faster, and it is
     * invisible until somebody notices they never travel in straight lines.
     *
     * Sweeping the whole circle also exercises rf_sqrt across its range,
     * which nothing else here does.
     */
    for (int x = -80; x <= 80; x += 7) {
        for (int y = -80; y <= 80; y += 7) {
            const RfStick s = rf_stick_from_raw(x, y);

            if (!s.active) {
                continue;
            }
            CHECK_NEAR(length_of(s), 1.0, 1e-4);
        }
    }
}

static void test_direction_not_speed(void)
{
    /*
     * A half-pushed stick and a fully-pushed one point the same way and
     * report the same vector. That is a decision, not an accident -- see
     * RfStick in controls_math.h -- and an implementation that divided by
     * RF_GC_STICK_FULL instead of by the magnitude would fail this.
     */
    const RfStick half = rf_stick_from_raw(36, 0);
    const RfStick full = rf_stick_from_raw(72, 0);

    CHECK_NEAR(half.x, full.x, 1e-5);
    CHECK_NEAR(half.x, 1.0, 1e-5);
}

static void test_beyond_full_scale_is_still_unit_length(void)
{
    /*
     * A pad whose stick reads past 72 must not produce a direction longer
     * than 1 -- that would be a speed multiplier nobody asked for. 127 is the
     * largest a sign-extended byte can report.
     */
    const RfStick hard = rf_stick_from_raw(127, 127);

    CHECK(hard.active);
    CHECK_NEAR(length_of(hard), 1.0, 1e-4);
}

static void test_cursor_steps_and_clamps(void)
{
    /* An ordinary step just adds. */
    const RfPoint moved = rf_cursor_step(100.0f, 50.0f, 6.0f, -6.0f, 640, 480);
    CHECK_NEAR(moved.x, 106.0, 1e-5);
    CHECK_NEAR(moved.y, 44.0, 1e-5);

    /* The far edge is width-1, so the cursor can reach the last pixel. */
    const RfPoint at_far =
        rf_cursor_step(639.0f, 479.0f, 50.0f, 50.0f, 640, 480);
    CHECK_NEAR(at_far.x, 639.0, 1e-5);
    CHECK_NEAR(at_far.y, 479.0, 1e-5);

    /* And the near edge is 0, not a negative coordinate. */
    const RfPoint at_near =
        rf_cursor_step(1.0f, 1.0f, -50.0f, -50.0f, 640, 480);
    CHECK_NEAR(at_near.x, 0.0, 1e-5);
    CHECK_NEAR(at_near.y, 0.0, 1e-5);
}

static void test_cursor_on_a_zero_sized_screen(void)
{
    /*
     * controls_init() is called with rmode's framebuffer size, and a template
     * that called it before GRRLIB_Init() would pass zeroes. Pinning to 0
     * beats clamping to -1, which is what a bare `width - 1` would give.
     */
    const RfPoint at = rf_cursor_step(5.0f, 5.0f, 1.0f, 1.0f, 0, 0);

    CHECK_NEAR(at.x, 0.0, 1e-5);
    CHECK_NEAR(at.y, 0.0, 1e-5);
}

int main(void)
{
    test_centred_stick_is_untouched();
    test_deadzone_boundary();
    test_deadzone_is_circular_not_per_axis();
    test_screen_direction_of_each_cardinal();
    test_every_direction_is_unit_length();
    test_direction_not_speed();
    test_beyond_full_scale_is_still_unit_length();
    test_cursor_steps_and_clamps();
    test_cursor_on_a_zero_sized_screen();

    return test_report("controls_math");
}
