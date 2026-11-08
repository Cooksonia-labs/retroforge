/*
 * test_stealth.c -- the exposure curve and the meter.
 *
 *     make test
 *
 * THE CONJUNCTION IS THE GAME, and it is the first thing checked: the meter
 * rises only when the watchman can see you AND you are lit. Either condition
 * alone would make the other mechanic decoration -- lamps you can ignore by
 * staying behind the guard, or a guard you can ignore by staying in the dark
 * -- so all four combinations are asserted rather than the one that works.
 *
 * THE ASYMMETRY IS CHECKED BY SIMULATION, over whole seconds of frames,
 * because the pair of constants that sets it is the single most important
 * thing about how this plays and "rise is faster than fall" is a claim about
 * two numbers that a per-frame assertion cannot make.
 */

#include "../test_util.h"
#include "config.h"
#include "stealth.h"

static Vec3 v3(float x, float y, float z)
{
    const Vec3 out = {x, y, z};
    return out;
}

/* One lamp at the origin, so distance from it is the only variable. */
static const Lamp ONE_LAMP[1] = {{{0.0f, 2.6f, 0.0f}, LAMP_RADIUS}};

static float lit_at(Vec3 at, bool crouched)
{
    return stealth_exposure_at(at, ONE_LAMP, 1, LAMP_RADIUS, LAMP_BRIGHTNESS,
                               EXPOSURE_AMBIENT, crouched,
                               EXPOSURE_CROUCH_SCALE);
}

/* ---------------------------------------------------------------- exposure */

static void test_exposure_falls_off_with_distance(void)
{
    printf("exposure falls off\n");

    const float under = lit_at(v3(0.0f, 0.0f, 0.0f), false);
    const float near_edge = lit_at(v3(LAMP_RADIUS - 0.5f, 0.0f, 0.0f), false);
    const float outside = lit_at(v3(LAMP_RADIUS + 5.0f, 0.0f, 0.0f), false);

    CHECK_MSG(under > near_edge,
              "directly under the lamp is the brightest spot");
    CHECK_MSG(near_edge > outside,
              "the lamp's edge is brighter than outside it");

    /* Outside every lamp is AMBIENT, not zero. A courier who is perfectly
     * invisible outside a lamp's circle makes the whole game a map of circles,
     * and a watchman two metres away should see you regardless. */
    CHECK_NEAR(outside, EXPOSURE_AMBIENT, 1e-5);
    CHECK_MSG(EXPOSURE_AMBIENT > 0.0f,
              "total darkness must not be total invisibility");

    /* Bounded to [0,1] at the bright end, which is what the HUD's bar and the
     * threshold comparison both assume. */
    CHECK(under <= 1.0f);
    CHECK(outside >= 0.0f);
}

static void test_exposure_is_a_sum_over_lamps(void)
{
    printf("exposure sums over lamps\n");

    /*
     * BETWEEN TWO LAMPS IS WORSE THAN BESIDE ONE, which is what makes the
     * level's lamp placement the level design rather than decoration -- and
     * what makes the dark lane between the first two lamps a route instead of
     * an accident. A maximum rather than a sum would make a second lamp free.
     */
    const Lamp two[2] = {{{-2.0f, 2.6f, 0.0f}, LAMP_RADIUS},
                         {{2.0f, 2.6f, 0.0f}, LAMP_RADIUS}};
    const Vec3 middle = v3(0.0f, 0.0f, 0.0f);

    const float one =
        stealth_exposure_at(middle, two, 1, LAMP_RADIUS, LAMP_BRIGHTNESS,
                            EXPOSURE_AMBIENT, false, EXPOSURE_CROUCH_SCALE);
    const float both =
        stealth_exposure_at(middle, two, 2, LAMP_RADIUS, LAMP_BRIGHTNESS,
                            EXPOSURE_AMBIENT, false, EXPOSURE_CROUCH_SCALE);
    CHECK_MSG(both > one, "two lamps must be worse than one");
}

static void test_exposure_is_measured_on_the_floor(void)
{
    printf("exposure is flat\n");

    /*
     * FLATTENED TO THE FLOOR PLANE. A lamp hangs at 2.6 units; a 3D distance
     * would make the brightest spot under it dimmer than one a metre away at
     * the same height, because the vertical offset is constant and would only
     * ever shrink the lit circle. Flattening makes the number mean what the
     * player sees: a pool of light on the ground.
     */
    const float standing = lit_at(v3(0.0f, 0.0f, 0.0f), false);
    const float raised = lit_at(v3(0.0f, 1.5f, 0.0f), false);
    CHECK_NEAR(standing, raised, 1e-5);
}

static void test_crouching_helps(void)
{
    printf("crouching\n");

    const Vec3 lit = v3(1.0f, 0.0f, 0.0f);
    CHECK_MSG(lit_at(lit, true) < lit_at(lit, false),
              "crouching must reduce exposure, or there is no reason to do it");
    CHECK_NEAR(lit_at(lit, true), lit_at(lit, false) * EXPOSURE_CROUCH_SCALE,
               1e-5);

    /* It helps in the dark too, which is what makes the crouch a general
     * choice rather than a lamp-only one. */
    const Vec3 dark = v3(50.0f, 0.0f, 0.0f);
    CHECK(lit_at(dark, true) < lit_at(dark, false));
}

static void test_no_lamps_is_still_ambient(void)
{
    printf("no lamps\n");

    CHECK_NEAR(stealth_exposure_at(v3(0.0f, 0.0f, 0.0f), NULL, 0, LAMP_RADIUS,
                                   LAMP_BRIGHTNESS, EXPOSURE_AMBIENT, false,
                                   EXPOSURE_CROUCH_SCALE),
               EXPOSURE_AMBIENT, 1e-5);
    /* A radius of zero is a lamp that lights nothing, not a division. */
    CHECK_NEAR(stealth_exposure_at(v3(0.0f, 0.0f, 0.0f), ONE_LAMP, 1, 0.0f,
                                   LAMP_BRIGHTNESS, EXPOSURE_AMBIENT, false,
                                   EXPOSURE_CROUCH_SCALE),
               EXPOSURE_AMBIENT, 1e-5);
}

/* ------------------------------------------------------------- the meter */

static void test_the_conjunction(void)
{
    printf("the conjunction -- seen AND lit\n");

    const float lit = 1.0f;
    const float dark = 0.0f;
    Stealth s;

    /* Seen and lit: it rises. */
    stealth_reset(&s);
    stealth_step(&s, true, lit, EXPOSURE_SEEN_THRESHOLD, EXPOSURE_RISE_FRAMES,
                 EXPOSURE_FALL_FRAMES);
    CHECK_MSG(s.meter > 0.0f, "seen and lit must raise the meter");
    CHECK(s.seen);

    /*
     * Seen but in the dark: it does NOT. Without this the lamps would be
     * decoration -- the whole game would be staying behind the guard.
     */
    stealth_reset(&s);
    stealth_step(&s, true, dark, EXPOSURE_SEEN_THRESHOLD, EXPOSURE_RISE_FRAMES,
                 EXPOSURE_FALL_FRAMES);
    CHECK_MSG(s.meter == 0.0f, "seen in the dark must not raise the meter");
    CHECK(!s.seen);

    /*
     * Lit but unseen: it does NOT. Without this the watchman would be
     * decoration -- the whole game would be staying out of the light.
     */
    stealth_reset(&s);
    stealth_step(&s, false, lit, EXPOSURE_SEEN_THRESHOLD, EXPOSURE_RISE_FRAMES,
                 EXPOSURE_FALL_FRAMES);
    CHECK_MSG(s.meter == 0.0f, "lit but unseen must not raise the meter");
    CHECK(!s.seen);

    /* Neither. */
    stealth_reset(&s);
    stealth_step(&s, false, dark, EXPOSURE_SEEN_THRESHOLD, EXPOSURE_RISE_FRAMES,
                 EXPOSURE_FALL_FRAMES);
    CHECK(s.meter == 0.0f);
}

static void test_the_threshold(void)
{
    printf("the threshold\n");

    Stealth s;

    /* Just under the threshold is shadow; just over it is exposure. Both
     * directions, so a threshold that rejected everything would not pass. */
    stealth_reset(&s);
    stealth_step(&s, true, EXPOSURE_SEEN_THRESHOLD - 0.01f,
                 EXPOSURE_SEEN_THRESHOLD, EXPOSURE_RISE_FRAMES,
                 EXPOSURE_FALL_FRAMES);
    CHECK(!s.seen);

    stealth_reset(&s);
    stealth_step(&s, true, EXPOSURE_SEEN_THRESHOLD + 0.01f,
                 EXPOSURE_SEEN_THRESHOLD, EXPOSURE_RISE_FRAMES,
                 EXPOSURE_FALL_FRAMES);
    CHECK(s.seen);

    /* The threshold has to sit above ambient, or standing in the dark is being
     * seen -- which would make the lamps irrelevant from the other direction.
     * Asserted against the constants so a tuning pass has to notice. */
    CHECK_MSG(EXPOSURE_SEEN_THRESHOLD > EXPOSURE_AMBIENT,
              "total darkness must be below the seen threshold");
}

static void test_rise_and_fall_are_asymmetric(void)
{
    printf("rise and fall\n");

    Stealth s;
    int rise_frames = 0;
    int fall_frames = 0;
    int i;

    /* How long to be caught from zero, in full light and full view. */
    stealth_reset(&s);
    for (i = 0; i < 10000 && !stealth_caught(&s); i++) {
        stealth_step(&s, true, 1.0f, EXPOSURE_SEEN_THRESHOLD,
                     EXPOSURE_RISE_FRAMES, EXPOSURE_FALL_FRAMES);
        rise_frames++;
    }
    CHECK_MSG(stealth_caught(&s),
              "standing in the open in view must eventually catch you");
    CHECK_NEAR((float) rise_frames, (float) EXPOSURE_RISE_FRAMES, 2.0);

    /* And how long to recover from full, hidden. */
    for (i = 0; i < 10000 && s.meter > 0.0f; i++) {
        stealth_step(&s, false, 0.0f, EXPOSURE_SEEN_THRESHOLD,
                     EXPOSURE_RISE_FRAMES, EXPOSURE_FALL_FRAMES);
        fall_frames++;
    }
    CHECK_MSG(s.meter == 0.0f, "hiding must eventually clear the meter");
    CHECK_NEAR((float) fall_frames, (float) EXPOSURE_FALL_FRAMES, 2.0);

    /*
     * THE ASYMMETRY, which is the single most important thing about how this
     * plays. Rising faster than it falls means a glance across a lamplit floor
     * is survivable and standing in one is not. The other way round reads as a
     * game that forgives nothing and then forgets instantly, which is worse
     * than either extreme -- so the direction is asserted, not just the pair.
     */
    CHECK_MSG(
        rise_frames < fall_frames,
        "being caught must be faster than recovering, or a glance is fatal");
}

static void test_a_glance_is_survivable(void)
{
    printf("a glance is survivable\n");

    /*
     * The property the asymmetry buys, stated as a scenario rather than as a
     * ratio: twenty frames in the light and in view -- a third of a second --
     * must not be fatal, and must clear.
     */
    Stealth s;
    int i;

    stealth_reset(&s);
    for (i = 0; i < 20; i++) {
        stealth_step(&s, true, 1.0f, EXPOSURE_SEEN_THRESHOLD,
                     EXPOSURE_RISE_FRAMES, EXPOSURE_FALL_FRAMES);
    }
    CHECK_MSG(!stealth_caught(&s),
              "a third of a second in view must not be fatal");
    CHECK(s.meter > 0.0f);

    for (i = 0; i < EXPOSURE_FALL_FRAMES + 10; i++) {
        stealth_step(&s, false, 0.0f, EXPOSURE_SEEN_THRESHOLD,
                     EXPOSURE_RISE_FRAMES, EXPOSURE_FALL_FRAMES);
    }
    CHECK(s.meter == 0.0f);
}

static void test_meter_is_bounded_and_caught_is_definite(void)
{
    printf("bounds\n");

    Stealth s;
    int i;

    /* It cannot pass 1 however long you stand there, which the HUD's bar
     * width depends on. */
    stealth_reset(&s);
    for (i = 0; i < 1000; i++) {
        stealth_step(&s, true, 1.0f, EXPOSURE_SEEN_THRESHOLD,
                     EXPOSURE_RISE_FRAMES, EXPOSURE_FALL_FRAMES);
    }
    CHECK(s.meter <= 1.0f);
    CHECK(stealth_caught(&s));

    /* Nor below 0. */
    for (i = 0; i < 1000; i++) {
        stealth_step(&s, false, 0.0f, EXPOSURE_SEEN_THRESHOLD,
                     EXPOSURE_RISE_FRAMES, EXPOSURE_FALL_FRAMES);
    }
    CHECK(s.meter >= 0.0f);
    CHECK(!stealth_caught(&s));

    /* A zero rise is instant, which is a legitimate thing to configure and
     * must not divide. */
    stealth_reset(&s);
    stealth_step(&s, true, 1.0f, EXPOSURE_SEEN_THRESHOLD, 0,
                 EXPOSURE_FALL_FRAMES);
    CHECK(stealth_caught(&s));

    CHECK(!stealth_caught(NULL));
    stealth_reset(NULL);
    stealth_step(NULL, true, 1.0f, 0.3f, 10, 10);
}

int main(void)
{
    printf("test_stealth\n");
    test_exposure_falls_off_with_distance();
    test_exposure_is_a_sum_over_lamps();
    test_exposure_is_measured_on_the_floor();
    test_crouching_helps();
    test_no_lamps_is_still_ambient();
    test_the_conjunction();
    test_the_threshold();
    test_rise_and_fall_are_asymmetric();
    test_a_glance_is_survivable();
    test_meter_is_bounded_and_caught_is_definite();
    return test_report("stealth-3d/stealth");
}
