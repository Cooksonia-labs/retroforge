/*
 * test_input.c -- turning buttons and a stick into a direction, on the host.
 *
 *     make test
 *
 * Two bugs live here, and both are invisible without an assertion.
 *
 * A diagonal of length 1.41 makes corner-running 41% faster than
 * straight-running. Nobody reports it as a bug; players just quietly
 * discover that moving diagonally is correct, and the stage curve is
 * balanced against a speed the game does not actually have.
 *
 * A deadzone that does not deadzone lets a worn stick walk the player into
 * an enemy while nobody is touching the controller -- which reads as the
 * game cheating.
 *
 * And one thing this file CANNOT settle: whether the stick's angle
 * convention matches real hardware. See input.c. What is tested here is
 * that the convention the code commits to is the one it implements, and
 * that every failure of the stick path degrades to "no input" rather than
 * to something wrong.
 */

#include "config.h"
#include "input.h"
#include "test_util.h"

/* A direction's length, squared. No libm in this template. */
static float len_sq(MoveInput in)
{
    return in.x * in.x + in.y * in.y;
}

/* ---------------------------------------------------------------- D-pad */

static void test_the_dpad_gives_eight_directions(void)
{
    const MoveInput up = input_from_dpad(true, false, false, false);
    const MoveInput down = input_from_dpad(false, true, false, false);
    const MoveInput left = input_from_dpad(false, false, true, false);
    const MoveInput right = input_from_dpad(false, false, false, true);

    /* Screen y grows DOWNWARD, so "up" is negative. Getting this backwards
     * inverts the controls, and a unit test is the only place it shows
     * before somebody picks up a remote. */
    CHECK_MSG(up.y < 0.0f, "up is negative y, because the screen grows down");
    CHECK_MSG(down.y > 0.0f, "and down is positive");
    CHECK(up.x == 0.0f && down.x == 0.0f);

    CHECK_MSG(left.x < 0.0f, "left is negative x");
    CHECK_MSG(right.x > 0.0f, "and right is positive");
    CHECK(left.y == 0.0f && right.y == 0.0f);

    CHECK(up.active && down.active && left.active && right.active);

    /* All four orthogonals are exactly unit length. */
    CHECK_NEAR(len_sq(up), 1.0, 0.0001);
    CHECK_NEAR(len_sq(down), 1.0, 0.0001);
    CHECK_NEAR(len_sq(left), 1.0, 0.0001);
    CHECK_NEAR(len_sq(right), 1.0, 0.0001);

    /* And the four diagonals point into the right quadrants. */
    const MoveInput up_right = input_from_dpad(true, false, false, true);
    CHECK(up_right.x > 0.0f && up_right.y < 0.0f);
    const MoveInput down_left = input_from_dpad(false, true, true, false);
    CHECK(down_left.x < 0.0f && down_left.y > 0.0f);
}

static void test_a_diagonal_is_not_faster_than_a_straight_line(void)
{
    /*
     * THE bug of top-down movement. Pressing two directions gives a vector
     * of length sqrt(2) unless it is normalised, so the player moves 41%
     * faster diagonally than straight. Nobody files it; they just learn
     * that corners are quicker, and every speed in the stage curve is
     * measured against a number the game does not honour.
     */
    const MoveInput straight = input_from_dpad(false, false, false, true);

    for (int up = 0; up < 2; up++) {
        for (int left = 0; left < 2; left++) {
            const MoveInput diag =
                input_from_dpad(up != 0, up == 0, left != 0, left == 0);

            CHECK_MSG(diag.active, "a diagonal is an input");
            CHECK_NEAR(len_sq(diag), (double) len_sq(straight), 0.0001);
            CHECK_MSG(len_sq(diag) < 1.01f,
                      "a diagonal must not be longer than a unit vector");
        }
    }
}

static void test_opposite_directions_cancel(void)
{
    const MoveInput both_x = input_from_dpad(false, false, true, true);
    const MoveInput both_y = input_from_dpad(true, true, false, false);
    const MoveInput all = input_from_dpad(true, true, true, true);
    const MoveInput none = input_from_dpad(false, false, false, false);

    /* A thumb rolling across the middle of a D-pad hits two opposites for a
     * frame or two. Cancelling is what stops that reading as a lurch. */
    CHECK(both_x.x == 0.0f && both_x.y == 0.0f && !both_x.active);
    CHECK(both_y.x == 0.0f && both_y.y == 0.0f && !both_y.active);
    CHECK(all.x == 0.0f && all.y == 0.0f && !all.active);
    CHECK(none.x == 0.0f && none.y == 0.0f && !none.active);

    /* But one axis cancelling must not kill the other. */
    const MoveInput mixed = input_from_dpad(true, true, false, true);
    CHECK_MSG(mixed.x > 0.0f, "a cancelled axis must not cancel the other");
    CHECK(mixed.y == 0.0f);
    CHECK(mixed.active);
    CHECK_NEAR(len_sq(mixed), 1.0, 0.0001);
}

/* ---------------------------------------------------------------- stick */

static void test_the_deadzone_actually_deadzones(void)
{
    /*
     * A worn stick rests slightly off centre. Without a deadzone the player
     * drifts while nobody is touching the controller, walks into an enemy,
     * and loses a life to what looks like the game cheating.
     */
    for (float mag = 0.0f; mag < STICK_DEADZONE; mag += 0.01f) {
        for (float ang = 0.0f; ang < 360.0f; ang += 30.0f) {
            const MoveInput in = input_from_stick(ang, mag);

            CHECK_MSG(!in.active, "inside the deadzone the stick is idle");
            CHECK(in.x == 0.0f && in.y == 0.0f);
        }
    }

    /* And just outside it, the stick works -- a deadzone that swallowed
     * everything would be the same bug from the other side. */
    const MoveInput live = input_from_stick(0.0f, STICK_DEADZONE + 0.05f);
    CHECK_MSG(live.active, "just past the deadzone the stick must respond");
    CHECK_NEAR(len_sq(live), 1.0, 0.02);

    /* The deadzone is a real fraction of the range, not a token one. */
    CHECK(STICK_DEADZONE > 0.05f);
    CHECK_MSG(STICK_DEADZONE < 0.6f,
              "a deadzone past half the range makes the stick feel broken");
}

static void test_the_stick_is_unit_length_however_hard_it_is_pushed(void)
{
    /*
     * Not analogue, deliberately. The D-pad gives exactly RUN_SPEED, and a
     * stick that gave anything less would make the two input paths play
     * differently against the same stage curve -- so a half-pushed stick
     * moves at full speed, like a D-pad.
     */
    for (float mag = STICK_DEADZONE + 0.01f; mag <= 1.0f; mag += 0.05f) {
        for (float ang = 0.0f; ang < 360.0f; ang += 15.0f) {
            const MoveInput in = input_from_stick(ang, mag);

            CHECK(in.active);
            /* The oscillator is a 4%-accurate sine, so the length is unit
             * to within its own error rather than exactly. */
            CHECK_MSG(len_sq(in) > 0.85f && len_sq(in) < 1.15f,
                      "a stick direction is unit length at any magnitude");
        }
    }
}

static void test_the_stick_angle_convention_is_the_one_documented(void)
{
    const float mag = 1.0f;

    /*
     * input.c commits in writing to: degrees, 0 = up, increasing clockwise.
     * Whether that matches real hardware CANNOT be settled on this machine
     * -- no nunchuk, no Wii, no drivable emulator -- and input.c says so.
     *
     * What this pins is that the code implements the convention it claims.
     * If the hardware turns out to disagree, these four assertions are
     * exactly the ones to flip, and the comment in input.c names which
     * line to change for each symptom.
     */
    const MoveInput north = input_from_stick(0.0f, mag);
    CHECK_MSG(north.y < -0.8f, "0 degrees must be up");
    CHECK_NEAR(north.x, 0.0, 0.2);

    const MoveInput east = input_from_stick(90.0f, mag);
    CHECK_MSG(east.x > 0.8f, "90 degrees must be right -- clockwise");
    CHECK_NEAR(east.y, 0.0, 0.2);

    const MoveInput south = input_from_stick(180.0f, mag);
    CHECK_MSG(south.y > 0.8f, "180 degrees must be down");

    const MoveInput west = input_from_stick(270.0f, mag);
    CHECK_MSG(west.x < -0.8f, "270 degrees must be left");

    /* The angle wraps, so a driver reporting 361 or -90 is not a crash. */
    const MoveInput wrapped = input_from_stick(360.0f, mag);
    CHECK_NEAR(wrapped.x, (double) north.x, 0.1);
    CHECK_NEAR(wrapped.y, (double) north.y, 0.1);

    const MoveInput negative = input_from_stick(-90.0f, mag);
    CHECK_MSG(negative.x < -0.8f, "-90 degrees is the same as 270");

    /* And a magnitude outside the documented 0..1 does not produce a
     * longer-than-unit direction, which would let a misbehaving driver
     * make the player faster than the stage curve allows. */
    const MoveInput overdriven = input_from_stick(45.0f, 5.0f);
    CHECK_MSG(len_sq(overdriven) < 1.15f,
              "an out-of-range magnitude must not exceed unit length");
}

static void test_the_two_input_paths_agree(void)
{
    /*
     * The D-pad and the stick must produce the same speed, or the game
     * plays differently depending on what is plugged in -- and the stage
     * curve was balanced against only one of them.
     */
    const MoveInput dpad_right = input_from_dpad(false, false, false, true);
    const MoveInput stick_right = input_from_stick(90.0f, 1.0f);

    CHECK_NEAR(len_sq(dpad_right), (double) len_sq(stick_right), 0.2);

    const MoveInput dpad_up = input_from_dpad(true, false, false, false);
    const MoveInput stick_up = input_from_stick(0.0f, 1.0f);
    CHECK_NEAR(len_sq(dpad_up), (double) len_sq(stick_up), 0.2);

    /* Same sign conventions on both paths, or an unplugged nunchuk would
     * invert the controls. */
    CHECK(dpad_up.y < 0.0f && stick_up.y < 0.0f);
    CHECK(dpad_right.x > 0.0f && stick_right.x > 0.0f);
}

int main(void)
{
    test_the_dpad_gives_eight_directions();
    test_a_diagonal_is_not_faster_than_a_straight_line();
    test_opposite_directions_cancel();
    test_the_deadzone_actually_deadzones();
    test_the_stick_is_unit_length_however_hard_it_is_pushed();
    test_the_stick_angle_convention_is_the_one_documented();
    test_the_two_input_paths_agree();

    return test_report("top-down/input");
}
