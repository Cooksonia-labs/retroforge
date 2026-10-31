/*
 * test_enemy.c -- the five homing behaviours and the boss, on the host.
 *
 *     make test
 *
 * Two failure modes matter here and neither is visible from a screenshot.
 *
 * An enemy that cannot actually REACH the player is scenery: the stage
 * becomes impossible to lose and the difficulty curve stops meaning
 * anything. So every behaviour has to close the distance.
 *
 * And five behaviours that all end up moving like a chaser are one
 * behaviour wearing five colours -- the prompt's "new enemy types" would be
 * a lie, and every assertion about the schedule in test_stages.c would be
 * describing a difference that does not exist. So they are also checked for
 * being DIFFERENT from each other, which is the half a homing test usually
 * forgets.
 */

#include "arena.h"
#include "config.h"
#include "enemy.h"
#include "stages.h"
#include "test_util.h"

#include <string.h>

/* From config.h, not literals -- this file is compiled against both the Wii
 * template's 640x480 config and the PS1 template's 320x240 one, and the five
 * behaviours are checked inside an arena the size the console really has.
 * Several of these tests are about an enemy staying inside the arena, which a
 * hard-coded 640x480 would check in a playfield twice the PS1's. See the
 * fuller note on SCREEN_W in test_arena.c. */
#define SCREEN_W ((float) SCREEN_WIDTH)
#define SCREEN_H ((float) SCREEN_HEIGHT)

/* Long enough for a sprinter to wait and dash several times. */
#define LONG_RUN 600

static Rect test_arena(void)
{
    return arena_make(SCREEN_W, SCREEN_H);
}

static Vec2 arena_centre(Rect a)
{
    return (Vec2) {a.x + a.w * 0.5f, a.y + a.h * 0.5f};
}

static float gap(Vec2 a, Vec2 b)
{
    const float dx = a.x - b.x, dy = a.y - b.y;

    /* Squared: no libm anywhere in this template. */
    return dx * dx + dy * dy;
}

/* Spawns one enemy in a corner with the player at the arena's centre, which
 * is the longest approach the arena allows. */
static Enemy far_corner_enemy(EnemyType type, Rect a, float speed)
{
    Enemy e;

    enemy_spawn(&e, type, (Vec2) {a.x, a.y}, speed, 1, 1);
    return e;
}

static bool inside(Rect arena, Rect box)
{
    return box.x >= arena.x - 0.01f && box.y >= arena.y - 0.01f &&
           box.x + box.w <= arena.x + arena.w + 0.01f &&
           box.y + box.h <= arena.y + arena.h + 0.01f;
}

/* --------------------------------------------------------------- spawning */

static void test_spawn(void)
{
    const Rect a = test_arena();

    for (int t = 0; t < ENEMY_TYPE_COUNT; t++) {
        Enemy e;
        enemy_spawn(&e, (EnemyType) t, (Vec2) {a.x, a.y}, 2.0f, t + 1, 1);

        CHECK(e.alive);
        CHECK(e.type == (EnemyType) t);
        CHECK(e.age == 0);
        CHECK(e.hp == 1);
        CHECK(e.max_hp == 1);
        CHECK_MSG(e.phase >= 0.0f && e.phase <= 1.0f,
                  "the phase offset is a fraction of a cycle");

        if (t == ENEMY_BOSS) {
            CHECK_NEAR(e.body.size.x, BOSS_SIZE, 0.001);
            CHECK_MSG(e.speed < 2.0f,
                      "the boss is slower than the stage's enemies");
        } else {
            CHECK_NEAR(e.body.size.x, ENEMY_SIZE, 0.001);
            CHECK_NEAR(e.speed, 2.0f, 0.001);
        }
    }

    /* A nonsense type is a caller bug, not a game state: fall back to the
     * one behaviour every stage can cope with rather than leaving a struct
     * that enemy_step() will silently ignore for the whole stage. */
    Enemy odd;
    enemy_spawn(&odd, (EnemyType) 99, (Vec2) {a.x, a.y}, 2.0f, 1, 1);
    CHECK(odd.type == ENEMY_CHASER);
    enemy_spawn(&odd, (EnemyType) -3, (Vec2) {a.x, a.y}, 2.0f, 1, 1);
    CHECK(odd.type == ENEMY_CHASER);

    /* A boss with no HP would die to the first pickup and the climax would
     * be a formality. */
    Enemy boss;
    enemy_spawn(&boss, ENEMY_BOSS, (Vec2) {a.x, a.y}, 2.0f, 1, 0);
    CHECK_MSG(boss.hp >= 1, "an enemy always has at least one hit in it");

    /* Two of a kind spawned together must not move as one. */
    Enemy p, q;
    enemy_spawn(&p, ENEMY_WEAVER, (Vec2) {a.x, a.y}, 2.0f, 1, 1);
    enemy_spawn(&q, ENEMY_WEAVER, (Vec2) {a.x, a.y}, 2.0f, 2, 1);
    CHECK_MSG(p.phase != q.phase,
              "two enemies of a kind need different phases, or they move "
              "in lockstep and read as one thing");
}

/* ------------------------------------------------------- they all close in */

static void test_every_behaviour_closes_the_distance(void)
{
    const Rect a = test_arena();
    const Vec2 player = arena_centre(a);

    for (int t = 0; t < ENEMY_TYPE_COUNT; t++) {
        Enemy e = far_corner_enemy((EnemyType) t, a, 2.2f);
        const float start = gap(sprite_centre(&e.body), player);
        float closest = start;

        for (int i = 0; i < LONG_RUN; i++) {
            enemy_step(&e, player, a);

            const float d = gap(sprite_centre(&e.body), player);
            if (d < closest) {
                closest = d;
            }

            CHECK_MSG(inside(a, sprite_bounds(&e.body)),
                      "an enemy must stay inside the arena -- outside it is "
                      "both unreachable and un-dodgeable");
        }

        /*
         * The gate. An enemy that cannot reach a stationary player is
         * scenery: the stage cannot be lost and the curve means nothing.
         * Every behaviour, including the orbiter that closes rather than
         * charges, must get near.
         */
        CHECK_MSG(closest < start * 0.25f,
                  "every behaviour must close most of the distance to a "
                  "stationary player");
        CHECK(e.age == LONG_RUN);
    }
}

static void test_the_behaviours_are_actually_different(void)
{
    const Rect a = test_arena();
    const Vec2 player = arena_centre(a);

    /*
     * Five behaviours that all reduce to a chaser would pass every homing
     * assertion above while making the prompt's "new enemy types" a lie --
     * and every distinctness assertion in test_stages.c would be describing
     * a difference that does not exist.
     *
     * Record each one's path and demand the paths differ.
     *
     * The WINDOW matters, and 120 frames was too short. An orbiter heads
     * for its orbit before it starts circling, so from a far corner its
     * first two seconds are indistinguishable from a chaser's -- the two
     * came out 5 pixels apart and the test reported them as the same
     * behaviour. They are not; the window simply ended before the orbiter
     * had arrived anywhere to orbit. Long enough for every behaviour to
     * express itself, measured rather than guessed.
     */
#define COMPARE_FRAMES 400
    static float path_x[ENEMY_TYPE_COUNT][COMPARE_FRAMES];
    static float path_y[ENEMY_TYPE_COUNT][COMPARE_FRAMES];

    for (int t = 0; t < ENEMY_TYPE_COUNT; t++) {
        Enemy e = far_corner_enemy((EnemyType) t, a, 2.2f);

        for (int i = 0; i < COMPARE_FRAMES; i++) {
            enemy_step(&e, player, a);
            path_x[t][i] = e.body.pos.x;
            path_y[t][i] = e.body.pos.y;
        }
    }

    for (int x = 0; x < ENEMY_TYPE_COUNT; x++) {
        for (int y = x + 1; y < ENEMY_TYPE_COUNT; y++) {
            float worst = 0.0f;

            for (int i = 0; i < COMPARE_FRAMES; i++) {
                const float dx = path_x[x][i] - path_x[y][i];
                const float dy = path_y[x][i] - path_y[y][i];
                const float d = dx * dx + dy * dy;

                if (d > worst) {
                    worst = d;
                }
            }

            /* At least a tile and a half apart at some point. The boss
             * and the chaser share a behaviour deliberately -- the boss IS
             * a big slow chaser -- so those two are allowed to differ only
             * by speed and size, which is still well over this bar. */
            CHECK_MSG(worst > 100.0f,
                      "no two enemy types may trace the same path");
        }
    }
}

/* --------------------------------------------------- behaviour by behaviour */

static void test_the_chaser_goes_straight_at_you(void)
{
    const Rect a = test_arena();
    const Vec2 player = arena_centre(a);
    Enemy e = far_corner_enemy(ENEMY_CHASER, a, 2.0f);

    float previous = gap(sprite_centre(&e.body), player);
    int went_backwards = 0;
    int steps = 0;

    /*
     * THE APPROACH IS WHAT IS UNDER TEST, SO THE LOOP ENDS AT CONTACT.
     *
     * Squared, because gap() is. Once the chaser is this close it is touching
     * the player, and in the game that is a life gone and the stage restarted
     * -- there is no "frame 93" for it to close on. Running past that point
     * measures an enemy sitting on top of its target and jittering, which no
     * invariant here claims anything about.
     *
     * This became load-bearing in Prompt 30 and is not a cosmetic tidy-up.
     * The loop bound of 150 frames at 2.0 px/frame was silently calibrated to
     * the Wii's arena: 300 pixels of travel against a 367-pixel corner-to-
     * centre diagonal, so the chaser never arrived and monotonicity held for
     * all 150 frames. The PS1 arena is half the size -- 183 pixels -- so the
     * same chaser arrives at frame 92 and spends the remaining 58 frames
     * overshooting, which failed this check the moment test_arena() started
     * taking its size from config.h. The behaviour was never wrong; the test
     * was measuring the wrong interval.
     */
    const float contact = ((ENEMY_SIZE + PLAYER_SIZE) * 0.5f)
                          * ((ENEMY_SIZE + PLAYER_SIZE) * 0.5f);

    for (int i = 0; i < 150 && previous > contact; i++) {
        enemy_step(&e, player, a);
        const float d = gap(sprite_centre(&e.body), player);

        if (d > previous + 0.01f) {
            went_backwards++;
        }
        previous = d;
        steps++;
    }

    /* Without this, anything that stopped the loop early -- a chaser that
     * spawned already touching, a contact threshold mis-scaled by a later
     * config edit -- would leave went_backwards at 0 and pass for no reason.
     * The shorter of the two consoles' approaches is ~86 frames. */
    CHECK_MSG(steps > 50, "the chaser must get a real approach to be judged on");

    /* The simplest behaviour, and the one with no excuse: a chaser must
     * close every single frame of its approach. */
    CHECK_MSG(went_backwards == 0, "a chaser must never increase its distance");
}

static void test_the_drifter_overshoots(void)
{
    const Rect a = test_arena();
    const Vec2 player = arena_centre(a);
    Enemy e = far_corner_enemy(ENEMY_DRIFTER, a, 2.0f);

    float previous = gap(sprite_centre(&e.body), player);
    int frames_receding = 0;
    float fastest = 0.0f;

    for (int i = 0; i < 400; i++) {
        enemy_step(&e, player, a);

        const float d = gap(sprite_centre(&e.body), player);
        if (d > previous + 0.01f) {
            frames_receding++;
        }
        previous = d;

        const float speed =
            e.body.vel.x * e.body.vel.x + e.body.vel.y * e.body.vel.y;
        if (speed > fastest) {
            fastest = speed;
        }
    }

    /* Momentum is the whole behaviour: a drifter that never overshoots is
     * just a chaser with extra arithmetic. */
    CHECK_MSG(frames_receding > 10,
              "a drifter must overshoot and have to come back");

    /* And the speed cap holds -- on the SPEED, not per axis, or a diagonal
     * drifter would travel 1.41x faster than one going straight. */
    const float cap = 2.0f * DRIFTER_MAX_FACTOR;
    CHECK_MSG(fastest <= cap * cap + 0.1f,
              "a drifter's speed is capped as a magnitude");
}

static void test_the_weaver_weaves(void)
{
    const Rect a = test_arena();
    const Vec2 player = arena_centre(a);

    /* Against a chaser from the same spot: the weaver must leave the
     * straight line, which is the only thing that makes it a weaver. */
    Enemy w = far_corner_enemy(ENEMY_WEAVER, a, 2.0f);
    Enemy c = far_corner_enemy(ENEMY_CHASER, a, 2.0f);
    float furthest_off_line = 0.0f;

    for (int i = 0; i < 200; i++) {
        enemy_step(&w, player, a);
        enemy_step(&c, player, a);

        const float d = gap(sprite_centre(&w.body), sprite_centre(&c.body));
        if (d > furthest_off_line) {
            furthest_off_line = d;
        }
    }

    CHECK_MSG(furthest_off_line > 400.0f,
              "a weaver must leave the chaser's straight line by a visible "
              "margin");
}

static void test_the_sprinter_waits_then_dashes(void)
{
    const Rect a = test_arena();
    const Vec2 player = arena_centre(a);
    Enemy e = far_corner_enemy(ENEMY_SPRINTER, a, 2.0f);

    int still_frames = 0, moving_frames = 0;
    float fastest = 0.0f;

    for (int i = 0; i < (SPRINTER_WAIT_FRAMES + SPRINTER_DASH_FRAMES) * 3;
         i++) {
        const Vec2 before = {e.body.pos.x, e.body.pos.y};
        enemy_step(&e, player, a);
        const float moved = gap(before, (Vec2) {e.body.pos.x, e.body.pos.y});

        if (moved < 0.0001f) {
            still_frames++;
        } else {
            moving_frames++;
            if (moved > fastest) {
                fastest = moved;
            }
        }
    }

    /* Both halves of the cycle have to exist. A sprinter that never stops
     * is a fast chaser, and one that never dashes is scenery -- and the
     * wait is the tell that makes the dash dodgeable. */
    CHECK_MSG(still_frames > SPRINTER_WAIT_FRAMES,
              "a sprinter must spend real time waiting");
    CHECK_MSG(moving_frames > SPRINTER_DASH_FRAMES / 2,
              "and real time dashing");

    /* The dash is genuinely faster than an ordinary enemy's walk. */
    CHECK_MSG(fastest > 2.0f * 2.0f,
              "the dash must be faster than the base speed");
}

static void test_the_sprinters_dash_does_not_track(void)
{
    const Rect a = test_arena();
    Enemy e;

    /*
     * The property that makes a sprinter fair: once it commits, the dash
     * goes where the player WAS, so moving out of the line dodges it.
     *
     * Nothing checked this until a mutation that turned the dash into
     * high-speed homing survived the whole suite -- it still waited, still
     * dashed, and still moved fast, so every other sprinter assertion was
     * satisfied. A tracking dash is undodgeable, and at
     * SPRINTER_DASH_FACTOR times the speed it is also unoutrunnable.
     */
    enemy_spawn(&e, ENEMY_SPRINTER, (Vec2) {a.x + 40.0f, a.y + 40.0f}, 2.0f, 1,
                1);

    /* Wind-up against a stationary player, so the aim is locked in. */
    Vec2 player = {a.x + 300.0f, a.y + 40.0f};
    for (int i = 0; i < SPRINTER_WAIT_FRAMES; i++) {
        enemy_step(&e, player, a);
    }

    const Vec2 committed = {e.body.vel.x, e.body.vel.y};
    CHECK_MSG(committed.x != 0.0f || committed.y != 0.0f,
              "the wind-up must leave a velocity to dash on");

    /* Now move the player a long way perpendicular and keep stepping. */
    player.y += 220.0f;

    float worst_drift = 0.0f;
    for (int i = 0; i < SPRINTER_DASH_FRAMES - 1; i++) {
        enemy_step(&e, player, a);

        const float dx = e.body.vel.x - committed.x;
        const float dy = e.body.vel.y - committed.y;
        const float drift = dx * dx + dy * dy;

        if (drift > worst_drift) {
            worst_drift = drift;
        }
    }

    CHECK_MSG(worst_drift < 0.01f,
              "a dash in progress must not re-aim at the player");
}

static void test_the_orbiter_circles_before_it_closes(void)
{
    const Rect a = test_arena();
    const Vec2 player = arena_centre(a);
    Enemy e;

    /* Started at its own orbit radius, so it is already circling. */
    enemy_spawn(&e, ENEMY_ORBITER, (Vec2) {player.x + ORBITER_RADIUS, player.y},
                2.0f, 1, 1);

    int quadrants = 0;
    bool seen[4] = {false, false, false, false};

    for (int i = 0; i < 400; i++) {
        enemy_step(&e, player, a);

        const Vec2 c = sprite_centre(&e.body);
        const int q = (c.x > player.x ? 1 : 0) + (c.y > player.y ? 2 : 0);
        if (!seen[q]) {
            seen[q] = true;
            quadrants++;
        }
    }

    /* Circling means visiting every side of the player. A behaviour that
     * only approached would stay in one quadrant the whole time. */
    CHECK_MSG(quadrants >= 3,
              "an orbiter must come round at least three sides of the "
              "player");

    /* And the radius shrinks, so it closes rather than hovering for ever. */
    CHECK_MSG(e.radius < ORBITER_RADIUS,
              "the orbit must tighten -- a fixed radius never threatens");
}

/* ------------------------------------------------------- contact and damage */

static void test_contact_and_damage(void)
{
    const Rect a = test_arena();
    Enemy e;

    enemy_spawn(&e, ENEMY_CHASER, (Vec2) {100.0f, 100.0f}, 2.0f, 1, 1);

    const Rect on_top = {100.0f, 100.0f, PLAYER_SIZE, PLAYER_SIZE};
    const Rect far_away = {500.0f, 400.0f, PLAYER_SIZE, PLAYER_SIZE};

    CHECK(enemy_touches(&e, on_top));
    CHECK(!enemy_touches(&e, far_away));

    /* A dead enemy touches nothing: otherwise the frame it dies in also
     * costs a life. */
    CHECK_MSG(enemy_hit(&e), "one hit kills an ordinary enemy");
    CHECK(!e.alive);
    CHECK(!enemy_touches(&e, on_top));
    CHECK_MSG(!enemy_hit(&e), "and hitting a corpse is not a kill");

    /* The boss takes its full HP and no more -- the climax must be
     * winnable, and must not end early. */
    Enemy boss;
    const int hp = 7;
    enemy_spawn(&boss, ENEMY_BOSS, (Vec2) {100.0f, 100.0f}, 2.0f, 1, hp);

    for (int i = 1; i < hp; i++) {
        CHECK_MSG(!enemy_hit(&boss), "the boss survives until its last HP");
        CHECK(boss.alive);
    }
    CHECK_MSG(enemy_hit(&boss), "and the final hit kills it");
    CHECK(!boss.alive);
    CHECK(boss.hp == 0);

    /* A dead boss stops moving, so the ending is not drawn over a boss
     * still walking about. */
    const Vec2 resting = {boss.body.pos.x, boss.body.pos.y};
    for (int i = 0; i < 60; i++) {
        enemy_step(&boss, arena_centre(a), a);
    }
    CHECK(boss.body.pos.x == resting.x && boss.body.pos.y == resting.y);
}

static void test_colours_tell_the_types_apart(void)
{
    unsigned colours[ENEMY_TYPE_COUNT];

    for (int t = 0; t < ENEMY_TYPE_COUNT; t++) {
        Enemy e;
        enemy_spawn(&e, (EnemyType) t, (Vec2) {0.0f, 0.0f}, 1.0f, 1, 1);
        colours[t] = enemy_colour(&e);

        CHECK(colours[t] != 0u);
        /* Fully opaque: an enemy faded into the floor cannot be dodged, and
         * an alpha typo is invisible in the source. */
        CHECK_MSG((colours[t] & 0xFFu) == 0xFFu, "enemies are fully opaque");
    }

    for (int x = 0; x < ENEMY_TYPE_COUNT; x++) {
        for (int y = x + 1; y < ENEMY_TYPE_COUNT; y++) {
            CHECK_MSG(colours[x] != colours[y],
                      "a player reads a behaviour from its colour, so no "
                      "two types may share one");
        }
    }
}

static void test_a_coincident_target_does_not_teleport_anything(void)
{
    const Rect a = test_arena();

    /*
     * The player standing exactly on an enemy has no "which way" answer,
     * and dividing by that zero length is how an enemy ends up at infinity
     * -- or at NaN, which then propagates into the clamp and the enemy
     * vanishes from the arena entirely.
     */
    for (int t = 0; t < ENEMY_TYPE_COUNT; t++) {
        Enemy e;
        const Vec2 spot = arena_centre(a);

        enemy_spawn(&e, (EnemyType) t, spot, 2.0f, 1, 1);

        for (int i = 0; i < 30; i++) {
            enemy_step(&e, sprite_centre(&e.body), a);
        }

        CHECK_MSG(inside(a, sprite_bounds(&e.body)),
                  "an enemy standing on its target must stay in the arena");
    }
}

int main(void)
{
    test_spawn();
    test_every_behaviour_closes_the_distance();
    test_the_behaviours_are_actually_different();
    test_the_chaser_goes_straight_at_you();
    test_the_drifter_overshoots();
    test_the_weaver_weaves();
    test_the_sprinter_waits_then_dashes();
    test_the_sprinters_dash_does_not_track();
    test_the_orbiter_circles_before_it_closes();
    test_contact_and_damage();
    test_colours_tell_the_types_apart();
    test_a_coincident_target_does_not_teleport_anything();

    return test_report("top-down/enemy");
}
