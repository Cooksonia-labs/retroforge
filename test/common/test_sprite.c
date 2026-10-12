/*
 * test_sprite.c -- sprite motion, checked on the host.
 *
 * sprite.c's drawing needs GRRLIB, but its arithmetic does not; the draw
 * functions sit behind #ifdef GEKKO so this file can compile and exercise
 * the rest with plain cc. Clamping and wrapping are exactly the sort of
 * off-by-one-prone code that is miserable to debug through an emulator.
 */

#include "sprite.h"
#include "test_util.h"

/* A 640x480-ish field, matching what a game actually passes in. */
static const Rect SCREEN = {0, 0, 640, 480};

static void test_make_and_bounds(void)
{
    const Sprite s = sprite_make(10, 20, 30, 40);

    CHECK_NEAR(s.pos.x, 10, 0.001);
    CHECK_NEAR(s.pos.y, 20, 0.001);
    CHECK_NEAR(s.size.x, 30, 0.001);
    CHECK_NEAR(s.size.y, 40, 0.001);
    CHECK_MSG(s.vel.x == 0.0f && s.vel.y == 0.0f,
              "a new sprite starts at rest");

    const Rect b = sprite_bounds(&s);
    CHECK_NEAR(b.x, 10, 0.001);
    CHECK_NEAR(b.w, 30, 0.001);

    const Vec2 c = sprite_centre(&s);
    CHECK_NEAR(c.x, 25, 0.001);
    CHECK_NEAR(c.y, 40, 0.001);
}

static void test_integrate(void)
{
    Sprite s = sprite_make(0, 0, 10, 10);
    s.vel.x = 2.5f;
    s.vel.y = -1.5f;

    sprite_integrate(&s);
    CHECK_NEAR(s.pos.x, 2.5, 0.001);
    CHECK_NEAR(s.pos.y, -1.5, 0.001);

    sprite_integrate(&s);
    CHECK_NEAR(s.pos.x, 5.0, 0.001);
    CHECK_NEAR(s.pos.y, -3.0, 0.001);

    CHECK_MSG(s.vel.x == 2.5f, "integrating does not change velocity");
}

static void test_clamp_keeps_sprite_whole(void)
{
    Sprite s = sprite_make(300, 200, 40, 40);
    sprite_clamp_to(&s, SCREEN);
    CHECK_MSG(s.pos.x == 300 && s.pos.y == 200,
              "a sprite already inside is left alone");

    s = sprite_make(-50, 100, 40, 40);
    sprite_clamp_to(&s, SCREEN);
    CHECK_NEAR(s.pos.x, 0, 0.001);

    /* The far edge is bounds.w minus the sprite's own width: clamping to
     * 640 would leave it hanging off the screen. */
    s = sprite_make(700, 100, 40, 40);
    sprite_clamp_to(&s, SCREEN);
    CHECK_NEAR(s.pos.x, 600, 0.001);

    s = sprite_make(100, -50, 40, 40);
    sprite_clamp_to(&s, SCREEN);
    CHECK_NEAR(s.pos.y, 0, 0.001);

    s = sprite_make(100, 700, 40, 40);
    sprite_clamp_to(&s, SCREEN);
    CHECK_NEAR(s.pos.y, 440, 0.001);
}

static void test_clamp_leaves_velocity_alone(void)
{
    Sprite s = sprite_make(700, 100, 40, 40);
    s.vel.x = 9.0f;
    sprite_clamp_to(&s, SCREEN);

    CHECK_MSG(s.vel.x == 9.0f,
              "clamp moves the sprite; stopping it is the caller's choice");
}

static void test_clamp_oversized_sprite(void)
{
    /* Wider than the field: the two constraints cannot both hold, so it
     * pins to the top-left instead of jittering. */
    Sprite s = sprite_make(100, 100, 800, 600);
    sprite_clamp_to(&s, SCREEN);

    CHECK_NEAR(s.pos.x, 0, 0.001);
    CHECK_NEAR(s.pos.y, 0, 0.001);
}

static void test_wrap_only_once_fully_gone(void)
{
    /* Still half on screen: must not move. Wrapping on first contact makes
     * a sprite blink across the screen while it is still visible. */
    Sprite s = sprite_make(-20, 100, 40, 40);
    sprite_wrap_in(&s, SCREEN);
    CHECK_MSG(s.pos.x == -20, "a partly visible sprite does not wrap");

    /* Trailing edge exactly on the boundary (x + w == 0) still counts as
     * touching, not gone. */
    s = sprite_make(-40, 100, 40, 40);
    sprite_wrap_in(&s, SCREEN);
    CHECK_MSG(s.pos.x == -40, "flush against the edge is not yet off-screen");

    /* One pixel further and it reappears on the right. */
    s = sprite_make(-41, 100, 40, 40);
    sprite_wrap_in(&s, SCREEN);
    CHECK_NEAR(s.pos.x, 640, 0.001);
}

static void test_wrap_both_directions(void)
{
    Sprite s = sprite_make(641, 100, 40, 40);
    sprite_wrap_in(&s, SCREEN);
    CHECK_MSG(s.pos.x == -40, "off the right reappears left, fully outside");

    s = sprite_make(100, -41, 40, 40);
    sprite_wrap_in(&s, SCREEN);
    CHECK_NEAR(s.pos.y, 480, 0.001);

    s = sprite_make(100, 481, 40, 40);
    sprite_wrap_in(&s, SCREEN);
    CHECK_NEAR(s.pos.y, -40, 0.001);
}

static void test_wrap_axes_are_independent(void)
{
    /* Off the left but vertically on screen: only x should change. */
    Sprite s = sprite_make(-41, 200, 40, 40);
    sprite_wrap_in(&s, SCREEN);
    CHECK_NEAR(s.pos.x, 640, 0.001);
    CHECK_MSG(s.pos.y == 200, "the untouched axis stays put");
}

static void test_is_offscreen(void)
{
    Sprite s = sprite_make(300, 200, 40, 40);
    CHECK(!sprite_is_offscreen(&s, SCREEN));

    s = sprite_make(-20, 200, 40, 40);
    CHECK_MSG(!sprite_is_offscreen(&s, SCREEN), "half on screen is on screen");

    s = sprite_make(-40, 200, 40, 40);
    CHECK_MSG(sprite_is_offscreen(&s, SCREEN),
              "flush against the edge touches nothing (half-open rects)");

    s = sprite_make(1000, 200, 40, 40);
    CHECK(sprite_is_offscreen(&s, SCREEN));
}

int main(void)
{
    test_make_and_bounds();
    test_integrate();

    test_clamp_keeps_sprite_whole();
    test_clamp_leaves_velocity_alone();
    test_clamp_oversized_sprite();

    test_wrap_only_once_fully_gone();
    test_wrap_both_directions();
    test_wrap_axes_are_independent();

    test_is_offscreen();

    return test_report("sprite");
}
