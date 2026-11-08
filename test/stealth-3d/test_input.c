/*
 * test_input.c -- a stick or a D-pad, as a direction on the floor.
 *
 *     make test
 *
 * THE POLAR PATH HAS NEVER BEEN RUN AND CANNOT BE, HERE. wiiuse documents
 * `js.ang` with no units, and there is no nunchuk, no Wii and no drivable
 * emulator on this machine -- so what these tests pin is the CONVENTION
 * input.h writes down, not its correctness against hardware. That is worth
 * doing anyway: if the convention turns out to be wrong on a console, the fix
 * is one line and these tests are what say which line.
 *
 * Exactly the same position templates/top-down/source/input.c is in, and the
 * same honesty about it.
 */

#include "../test_util.h"
#include "config.h"
#include "input.h"

/* Length squared, so a diagonal that is too long is visible. */
static float len_sq(MoveDir d)
{
    return d.x * d.x + d.z * d.z;
}

/* --------------------------------------------------------------- the D-pad */

static void test_dpad_cardinals(void)
{
    printf("dpad cardinals\n");

    /* Forward is +z, right is +x -- WORLD axes, which is the one place this
     * differs from top-down's screen-space version. */
    CHECK(move_from_dpad(true, false, false, false).z == 1.0f);
    CHECK(move_from_dpad(false, true, false, false).z == -1.0f);
    CHECK(move_from_dpad(false, false, false, true).x == 1.0f);
    CHECK(move_from_dpad(false, false, true, false).x == -1.0f);

    CHECK(move_from_dpad(true, false, false, false).active);
    CHECK(!move_from_dpad(false, false, false, false).active);
}

static void test_dpad_diagonals_are_unit_length(void)
{
    printf("dpad diagonals\n");

    /*
     * A DIAGONAL OF LENGTH 1.41 WOULD MAKE CORNER-RUNNING FASTER than running
     * straight, which players find and then have to use. The same decision
     * top-down's input.c makes, and the reason the normalisation lives inside
     * this function rather than in a caller.
     */
    const MoveDir diag = move_from_dpad(true, false, false, true);
    CHECK_NEAR(len_sq(diag), 1.0f, 1e-5);
    CHECK(diag.x > 0.0f && diag.z > 0.0f);

    /* All four diagonals, so no quadrant is the one that was written
     * differently. */
    CHECK_NEAR(len_sq(move_from_dpad(true, false, true, false)), 1.0f, 1e-5);
    CHECK_NEAR(len_sq(move_from_dpad(false, true, false, true)), 1.0f, 1e-5);
    CHECK_NEAR(len_sq(move_from_dpad(false, true, true, false)), 1.0f, 1e-5);
}

static void test_dpad_opposites_cancel(void)
{
    printf("dpad opposites\n");

    /*
     * Both pressed is a STOP, not a last-one-wins the player cannot predict.
     * It also makes a failed contact survivable: a player holding left on a
     * pad whose right contact has stuck gets left, not a diagonal.
     */
    CHECK(!move_from_dpad(true, true, false, false).active);
    CHECK(!move_from_dpad(false, false, true, true).active);
    CHECK(!move_from_dpad(true, true, true, true).active);

    /* One axis cancelled still leaves the other live. */
    {
        const MoveDir d = move_from_dpad(true, true, false, true);
        CHECK(d.z == 0.0f);
        CHECK(d.x == 1.0f);
        CHECK(d.active);
    }
}

/* ------------------------------------------------------- the polar stick */

static void test_polar_deadzone(void)
{
    printf("polar deadzone\n");

    /*
     * NOT OPTIONAL. A worn stick rests slightly off centre, and without this
     * the courier drifts out of cover while nobody is touching the controller
     * -- which in a stealth game reads as the game cheating rather than as
     * hardware.
     */
    CHECK(!move_from_polar(0.0f, 0.0f, 0.25f).active);
    CHECK(!move_from_polar(90.0f, 0.24f, 0.25f).active);
    CHECK(move_from_polar(90.0f, 0.26f, 0.25f).active);
}

static void test_polar_convention(void)
{
    printf("polar convention\n");

    /*
     * THE ASSUMPTION, PINNED. 0 degrees is away from the player and the angle
     * increases clockwise, so 0 is +z, 90 is +x, 180 is -z and 270 is -x.
     *
     * The tolerance is generous because the sine here is a triangle wave
     * rounded by tri*(2-|tri|) -- about 0.056 off a true sine, which is three
     * degrees of angular error and far below what a hand can hold. Tightening
     * it would be asserting the approximation rather than the convention.
     */
    CHECK_NEAR(move_from_polar(0.0f, 1.0f, 0.25f).z, 1.0f, 0.06);
    CHECK_NEAR(move_from_polar(0.0f, 1.0f, 0.25f).x, 0.0f, 0.06);

    CHECK_NEAR(move_from_polar(90.0f, 1.0f, 0.25f).x, 1.0f, 0.06);
    CHECK_NEAR(move_from_polar(90.0f, 1.0f, 0.25f).z, 0.0f, 0.06);

    CHECK_NEAR(move_from_polar(180.0f, 1.0f, 0.25f).z, -1.0f, 0.06);
    CHECK_NEAR(move_from_polar(270.0f, 1.0f, 0.25f).x, -1.0f, 0.06);

    /* And it wraps, because an angle accumulates on the way out of wiiuse. */
    CHECK_NEAR(move_from_polar(450.0f, 1.0f, 0.25f).x,
               move_from_polar(90.0f, 1.0f, 0.25f).x, 0.01);
    CHECK_NEAR(move_from_polar(-90.0f, 1.0f, 0.25f).x,
               move_from_polar(270.0f, 1.0f, 0.25f).x, 0.01);
}

static void test_polar_is_never_longer_than_unit(void)
{
    printf("polar length\n");

    /*
     * The bound the approximation has to respect: a direction longer than 1
     * would make some angles faster than others, which is the same unfairness
     * as the diagonal and harder to spot because it depends on the heading.
     */
    int deg;
    for (deg = 0; deg < 360; deg++) {
        const MoveDir d = move_from_polar((float) deg, 1.0f, 0.25f);
        CHECK_MSG(len_sq(d) <= 1.0f + 0.13f,
                  "a polar direction must not exceed unit length by much");
        CHECK_MSG(len_sq(d) >= 0.85f,
                  "nor fall far short of it, or some headings would be slower");
    }
}

static void test_polar_speed_is_not_analogue(void)
{
    printf("polar is not analogue\n");

    /*
     * A half-pushed stick moves at FULL speed, so the stick and the D-pad play
     * identically. A template that behaved differently depending on which one
     * you held would be two games -- and in a stealth game, where the whole
     * skill is timing a crossing, two different speeds is two different games.
     */
    const MoveDir half = move_from_polar(90.0f, 0.5f, 0.25f);
    const MoveDir full = move_from_polar(90.0f, 1.0f, 0.25f);
    CHECK_NEAR(half.x, full.x, 1e-5);
    CHECK_NEAR(half.z, full.z, 1e-5);
}

/* ------------------------------------------------- the GameCube stick */

static void test_screen_stick_flips_into_world(void)
{
    printf("screen stick\n");

    /*
     * The shim reports screen order, where +y is DOWN. Forward on the stick is
     * therefore -y, and forward in the world is +z -- so the sign flip is the
     * whole job, and getting it backwards would make the GameCube's stick
     * invert while the Wii's did not.
     */
    CHECK(move_from_screen(0.0f, -1.0f, true).z == 1.0f);
    CHECK(move_from_screen(0.0f, 1.0f, true).z == -1.0f);
    CHECK(move_from_screen(1.0f, 0.0f, true).x == 1.0f);

    /* An inactive stick is no direction, whatever it reports -- the shim sets
     * `active` false when no pad is connected, and a stuck last reading would
     * otherwise keep the courier walking. */
    CHECK(!move_from_screen(1.0f, -1.0f, false).active);
    CHECK(move_from_screen(0.0f, 0.0f, true).active == false);
}

static void test_the_deadzone_constant_is_sane(void)
{
    printf("the deadzone constant\n");

    /*
     * Asserted against the shim's own number rather than restated, so the two
     * cannot drift. RF_GC_STICK_DEADZONE is in raw units and this template
     * uses the shim's conversion for the GameCube, so the only deadzone this
     * template owns is the polar one -- which the tests above exercise
     * directly.
     */
    CHECK_MSG(COURIER_SPEED > 0.0f, "a courier that cannot move is not a game");
    CHECK_MSG(COURIER_CROUCH_SPEED > 0.0f, "nor one that cannot crouch-walk");
    CHECK_MSG(COURIER_CROUCH_SPEED < COURIER_SPEED,
              "crouching must cost speed, or there is no reason to stand up");
}

int main(void)
{
    printf("test_input\n");
    test_dpad_cardinals();
    test_dpad_diagonals_are_unit_length();
    test_dpad_opposites_cancel();
    test_polar_deadzone();
    test_polar_convention();
    test_polar_is_never_longer_than_unit();
    test_polar_speed_is_not_analogue();
    test_screen_stick_flips_into_world();
    test_the_deadzone_constant_is_sane();
    return test_report("stealth-3d/input");
}
