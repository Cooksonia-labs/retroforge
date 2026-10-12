/*
 * test_target.c -- the movement patterns and the hit-scan, on the host.
 *
 *     make test
 *
 * Six patterns, each with one property that matters and is invisible from a
 * screenshot: a weave must not slide flat along the wall it was clamped
 * into, a strafe must still be able to escape, a boss must never be able to,
 * and a dive must actually accelerate rather than merely fall. Those are the
 * assertions below. The hit-scan gets the same treatment: overlapping
 * targets must resolve to one specific target, not to whichever the loop
 * happened to see last.
 *
 * All of it is float arithmetic over config.h's constants, so it runs here
 * rather than in an emulator.
 */

#include "config.h"
#include "target.h"
#include "wave.h"
#include "test_util.h"

/* A 640x480 arena, the Wii's usual framebuffer. */
#define SCREEN_W 640.0f
#define SCREEN_H 480.0f

/* Long enough for a weave or an orbit to complete several cycles. */
#define LONG_RUN 600

static Rect test_arena(void)
{
    return arena_make(SCREEN_W, SCREEN_H);
}

/*
 * Builds a target on one chosen pattern, whatever the wave schedule would
 * have picked -- the patterns have to be testable one at a time.
 *
 * This goes through the real target_spawn() rather than fixing `pattern` up
 * afterwards. Doing it afterwards is how the first version of this file hid
 * a genuine defect: spawn sets the starting velocity from the pattern, so a
 * target re-labelled after the fact had a weave's standing start driving a
 * strafe, and the "strafe" sat motionless while the test believed it was
 * checking one.
 */
static Target spawn_with(PatternId pattern, int wave, int seq)
{
    const WaveSpec spec = wave_spec(wave);

    return target_spawn(&spec, test_arena(), pattern, seq);
}

static bool inside_horizontally(const Target *t, Rect arena)
{
    const Rect b = sprite_bounds(&t->sprite);

    return b.x >= arena.x - 0.01f && b.x + b.w <= arena.x + arena.w + 0.01f;
}

/* ------------------------------------------------------------------ arena */

static void test_arena_sits_below_the_hud(void)
{
    const Rect a = test_arena();

    CHECK_NEAR(a.x, ARENA_MARGIN_X, 0.001);
    CHECK_NEAR(a.y, HUD_HEIGHT, 0.001);
    CHECK_NEAR(a.w, SCREEN_W - 2.0f * ARENA_MARGIN_X, 0.001);
    CHECK_NEAR(a.h, SCREEN_H - HUD_HEIGHT, 0.001);

    /* The HUD band is never part of the playfield, so nothing can hide
     * behind the score. */
    CHECK(a.y >= HUD_HEIGHT);

    /* A nonsense video mode must not produce a negative arena: every
     * overlap test in collide.h reports false for one, which would read as
     * "nothing is ever hit" rather than as an error. */
    const Rect tiny = arena_make(1.0f, 1.0f);
    CHECK(tiny.w > 0.0f);
    CHECK(tiny.h > 0.0f);
}

/* --------------------------------------------------------------- spawning */

static void test_spawn_lands_inside_the_arena(void)
{
    const Rect a = test_arena();

    for (int w = 1; w <= WAVE_COUNT; w++) {
        const WaveSpec spec = wave_spec(w);

        for (int seq = 0; seq < 40; seq++) {
            /* Exactly how main.c spawns: the schedule picks the pattern. */
            const PatternId pattern = wave_pick_pattern(w, seq);
            const Target t = target_spawn(&spec, a, pattern, seq);

            CHECK(t.alive);
            CHECK(!t.is_boss);
            CHECK(t.hp == 1);
            CHECK(t.age == 0);
            CHECK_MSG(inside_horizontally(&t, a),
                      "a target must spawn wholly inside the arena");
            CHECK_MSG(t.sprite.pos.y >= a.y,
                      "a target must never spawn inside the HUD band");
            CHECK_NEAR(t.sprite.size.x, spec.size, 0.001);
            CHECK_NEAR(t.sprite.size.y, spec.size, 0.001);
            CHECK(t.pattern >= 0 && t.pattern < PATTERN_BOSS);
        }
    }
}

static void test_spawn_is_reproducible_but_varied(void)
{
    const WaveSpec spec = wave_spec(8);
    const Rect a = test_arena();

    /* The same spawn number gives the same target, every time: a run that
     * misbehaves can be watched again. */
    const Target first = target_spawn(&spec, a, wave_pick_pattern(8, 17), 17);
    const Target again = target_spawn(&spec, a, wave_pick_pattern(8, 17), 17);

    CHECK_NEAR(first.sprite.pos.x, again.sprite.pos.x, 0.0001);
    CHECK(first.pattern == again.pattern);
    CHECK_NEAR(first.phase, again.phase, 0.0001);

    /* And consecutive spawns do not stack up in one column -- the whole
     * point of seeding from the spawn number rather than using a constant. */
    int distinct_lanes = 0;
    for (int seq = 0; seq < 16; seq++) {
        const Target t = target_spawn(&spec, a, PATTERN_DRIFT, seq);
        const Target next = target_spawn(&spec, a, PATTERN_DRIFT, seq + 1);

        if (t.lane != next.lane) {
            distinct_lanes++;
        }
    }
    CHECK_MSG(distinct_lanes >= 15, "consecutive spawns must not share a lane");
}

static void test_ordinary_target_never_gets_the_boss_pattern(void)
{
    const WaveSpec spec = wave_spec(WAVE_COUNT);
    const Rect a = test_arena();

    /* PATTERN_BOSS never descends, so an ordinary target carrying it would
     * hover for the whole wave: unkillable pressure that costs nothing to
     * ignore and never escapes. Asked for one, we get a drifter. */
    const Target forced = target_spawn(&spec, a, PATTERN_BOSS, 3);
    CHECK(forced.pattern == PATTERN_DRIFT);
    CHECK(!forced.is_boss);

    /* The same goes for a pattern id that is not a pattern at all. */
    CHECK(target_spawn(&spec, a, PATTERN_COUNT, 3).pattern == PATTERN_DRIFT);
    CHECK(target_spawn(&spec, a, (PatternId) -4, 3).pattern == PATTERN_DRIFT);

    /* And the scheduler never hands one out in the first place. */
    for (int w = 1; w <= WAVE_COUNT; w++) {
        for (int seq = 0; seq < 20; seq++) {
            CHECK(wave_pick_pattern(w, seq) != PATTERN_BOSS);
        }
    }
}

static void test_boss_spawn(void)
{
    const Rect a = test_arena();
    const WaveSpec spec = wave_spec(BOSS_EVERY);
    const Target boss = target_spawn_boss(&spec, a);

    CHECK(boss.is_boss);
    CHECK(boss.pattern == PATTERN_BOSS);
    CHECK(boss.hp == spec.boss_hp);
    CHECK(boss.max_hp == spec.boss_hp);
    CHECK(boss.hp > 1);
    CHECK_MSG(boss.sprite.size.x > spec.size,
              "the boss must be bigger than an ordinary target");
    CHECK(inside_horizontally(&boss, a));
    CHECK(boss.sprite.pos.y >= a.y);

    /* A boss with no HP would die to one shot and the climax would be a
     * formality. wave_spec() guarantees it; this is the guard on that. */
    const WaveSpec broken = {BOSS_EVERY, 1,     1,    60, 600,
                             1.0f,       32.0f, true, 0,  1};
    const Target fallback = target_spawn_boss(&broken, a);
    CHECK(fallback.hp >= 1);
}

/* -------------------------------------------------------------- patterns */

static void test_every_pattern_stays_in_the_arena_sideways(void)
{
    const Rect a = test_arena();

    for (int p = 0; p < PATTERN_COUNT; p++) {
        Target t =
            (p == PATTERN_BOSS)
                ? target_spawn_boss(&(const WaveSpec) {15, 1, 1, 22, 600, 4.0f,
                                                       30.0f, true, 40, 0},
                                    a)
                : spawn_with((PatternId) p, 20, p + 1);
        bool left_sideways = false;

        for (int frame = 0; frame < LONG_RUN; frame++) {
            target_update(&t, a);

            /* Strafe is the one pattern allowed outside: it wraps, so it is
             * briefly past an edge by design. */
            if (p != PATTERN_STRAFE && !inside_horizontally(&t, a)) {
                left_sideways = true;
            }
        }

        CHECK_MSG(!left_sideways,
                  "only PATTERN_STRAFE may leave the arena sideways");
        CHECK(t.age == LONG_RUN);
    }
}

/*
 * Every weave, not one weave.
 *
 * The defect this is shaped around: the lane a weave descends in is chosen
 * from the arena width, and unless it is inset by the swing amplitude a lane
 * near a wall gets its swing clamped flat -- the target slides down the edge
 * in a straight line and the "weave" is a lie. A single spawn passes happily
 * because most lanes are nowhere near a wall, so the only honest test sweeps
 * the spawn numbers and demands that none of them comes out flat.
 */
static void test_weave_actually_weaves(void)
{
    const Rect a = test_arena();
    int flat = 0, not_descending = 0;

    for (int seq = 0; seq < 48; seq++) {
        Target t = spawn_with(PATTERN_WEAVE, 1, seq);
        float min_x = t.sprite.pos.x, max_x = t.sprite.pos.x;
        float previous_y = t.sprite.pos.y;

        for (int frame = 0; frame < LONG_RUN; frame++) {
            target_update(&t, a);

            if (t.sprite.pos.x < min_x) {
                min_x = t.sprite.pos.x;
            }
            if (t.sprite.pos.x > max_x) {
                max_x = t.sprite.pos.x;
            }
            if (t.sprite.pos.y <= previous_y) {
                not_descending++;
            }
            previous_y = t.sprite.pos.y;
        }

        /* osc() peaks at exactly +/-1, so a full swing is 2x amplitude.
         * Anything under one amplitude has been clamped by a wall. */
        if (max_x - min_x < WEAVE_AMPLITUDE * 1.9f) {
            flat++;
        }
    }

    CHECK_MSG(flat == 0,
              "no weave may have its swing clamped flat against a wall");
    CHECK_MSG(not_descending == 0, "a weave descends every frame");
}

static void test_dive_accelerates(void)
{
    const Rect a = test_arena();
    Target t = spawn_with(PATTERN_DIVE, 1, 5);
    const float start_speed = t.sprite.vel.y;

    for (int frame = 0; frame < 30; frame++) {
        target_update(&t, a);
    }
    const float mid_speed = t.sprite.vel.y;

    for (int frame = 0; frame < LONG_RUN; frame++) {
        target_update(&t, a);
    }

    CHECK_MSG(mid_speed > start_speed, "a dive must speed up, not just fall");
    CHECK_MSG(t.sprite.vel.y <= DIVE_SPEED_MAX + 0.001f,
              "terminal speed caps the fall");
}

/* Same sweep, same reason: one orbit could sit in a comfortable lane while
 * every other one scrapes a wall. */
static void test_orbit_circles_while_sinking(void)
{
    const Rect a = test_arena();
    int flat = 0, never_rose = 0, never_sank = 0;

    for (int seq = 0; seq < 48; seq++) {
        Target t = spawn_with(PATTERN_ORBIT, 1, seq);
        float min_x = t.sprite.pos.x, max_x = t.sprite.pos.x;
        float previous_y = t.sprite.pos.y;
        const float start_y = t.sprite.pos.y;
        bool rose = false;

        for (int frame = 0; frame < LONG_RUN; frame++) {
            target_update(&t, a);

            if (t.sprite.pos.x < min_x) {
                min_x = t.sprite.pos.x;
            }
            if (t.sprite.pos.x > max_x) {
                max_x = t.sprite.pos.x;
            }
            if (t.sprite.pos.y < previous_y) {
                rose = true;
            }
            previous_y = t.sprite.pos.y;
        }

        if (max_x - min_x < ORBIT_RADIUS * 1.9f) {
            flat++;
        }
        if (!rose) {
            never_rose++;
        }
        if (t.sprite.pos.y <= start_y) {
            never_sank++;
        }
    }

    CHECK_MSG(flat == 0, "no orbit may be clamped into a flat line");
    CHECK_MSG(never_rose == 0,
              "an orbit rises through part of each lap -- otherwise it is a "
              "weave with extra steps");
    CHECK_MSG(never_sank == 0, "but the centre of the lap sinks");
}

static void test_strafe_wraps_and_can_still_escape(void)
{
    const Rect a = test_arena();
    Target t = spawn_with(PATTERN_STRAFE, 10, 4);
    int wraps = 0;
    float previous_x = t.sprite.pos.x;

    for (int frame = 0; frame < LONG_RUN * 4; frame++) {
        target_update(&t, a);

        /* A wrap is the one place x moves further in a frame than the
         * target could possibly travel. */
        const float jump = t.sprite.pos.x - previous_x;
        if (jump > a.w * 0.5f || jump < -a.w * 0.5f) {
            wraps++;
        }
        previous_x = t.sprite.pos.x;
    }

    CHECK_MSG(wraps > 0, "a strafing target must wrap at the sides");

    /* The bug this exists for: using sprite_wrap_in() here wraps the y axis
     * too, so a strafing target reappears at the top forever and the wave
     * loses its only way to punish a player who ignores it. */
    CHECK_MSG(target_escaped(&t, a),
              "a strafing target must eventually fall out of the arena");
}

static void test_boss_patrols_and_never_escapes(void)
{
    const Rect a = test_arena();
    const WaveSpec spec = wave_spec(WAVE_COUNT);
    Target boss = target_spawn_boss(&spec, a);
    float min_x = boss.sprite.pos.x, max_x = boss.sprite.pos.x;
    float min_y = boss.sprite.pos.y, max_y = boss.sprite.pos.y;
    const int run = BOSS_TELEPORT_FRAMES * 4;
    int frames_it_moved = 0;
    float previous_x = boss.sprite.pos.x;

    for (int frame = 0; frame < run; frame++) {
        target_update(&boss, a);

        if (boss.sprite.pos.x != previous_x) {
            frames_it_moved++;
        }
        previous_x = boss.sprite.pos.x;

        if (boss.sprite.pos.x < min_x) {
            min_x = boss.sprite.pos.x;
        }
        if (boss.sprite.pos.x > max_x) {
            max_x = boss.sprite.pos.x;
        }
        if (boss.sprite.pos.y < min_y) {
            min_y = boss.sprite.pos.y;
        }
        if (boss.sprite.pos.y > max_y) {
            max_y = boss.sprite.pos.y;
        }

        CHECK_MSG(!target_escaped(&boss, a),
                  "a boss has to be killed, not waited out");
    }

    CHECK_MSG(max_x - min_x > a.w * 0.25f,
              "the boss must cover ground, not hover in one place");

    /* Range alone is not enough: a frozen boss that only ever moves when it
     * teleports would still cover ground three times a minute. It has to be
     * tracking across almost every frame. */
    CHECK_MSG(frames_it_moved >= run * 9 / 10,
              "the boss tracks across continuously, not only by teleporting");

    CHECK_MSG(max_y - min_y > 1.0f, "the boss bobs within its band");
    CHECK_MSG(max_y - min_y <= BOSS_BOB_AMPLITUDE * 2.0f + 1.0f,
              "but stays inside the band it patrols");

    /* The is_boss guard in target_escaped(), tested rather than assumed:
     * put the boss below the arena by hand and it still has not escaped.
     * Without this the guard would be unreachable code, because
     * PATTERN_BOSS never descends -- and a reskin that gave the boss a
     * descent would silently turn the climax into something you can
     * out-wait. */
    boss.sprite.pos.y = a.y + a.h + 500.0f;
    CHECK_MSG(!target_escaped(&boss, a),
              "a boss below the arena is still not an escape");
}

static void test_escape_is_the_bottom_edge_only(void)
{
    const Rect a = test_arena();
    Target t = spawn_with(PATTERN_DIVE, 1, 1);

    CHECK(!target_escaped(&t, a));

    /* Hard against the left wall is not an escape. */
    t.sprite.pos.x = a.x - t.sprite.size.x * 2.0f;
    CHECK_MSG(!target_escaped(&t, a), "leaving sideways is not an escape");

    /* One pixel above the bottom edge is not an escape; on it, is. */
    t.sprite.pos.x = a.x;
    t.sprite.pos.y = a.y + a.h - 1.0f;
    CHECK(!target_escaped(&t, a));

    t.sprite.pos.y = a.y + a.h;
    CHECK(target_escaped(&t, a));
}

/* -------------------------------------------------------------- shooting */

static void test_target_hit_kills_at_zero(void)
{
    Target t = spawn_with(PATTERN_DRIFT, 1, 1);

    CHECK_MSG(target_hit(&t), "one hit kills an ordinary target");
    CHECK(!t.alive);
    CHECK(t.hp == 0);
    CHECK(t.flash == FLASH_FRAMES);

    /* Shooting a corpse is not a kill -- otherwise one target could be
     * scored twice in the frame it died. */
    CHECK(!target_hit(&t));

    const WaveSpec spec = wave_spec(BOSS_EVERY);
    Target boss = target_spawn_boss(&spec, test_arena());

    for (int i = 1; i < spec.boss_hp; i++) {
        CHECK_MSG(!target_hit(&boss), "the boss survives until its last HP");
    }
    CHECK_MSG(target_hit(&boss), "the final hit kills the boss");
    CHECK(!boss.alive);
}

static void test_shot_resolve_hits_and_misses(void)
{
    Target targets[3];

    for (int i = 0; i < 3; i++) {
        targets[i] = spawn_with(PATTERN_DRIFT, 1, i);
        targets[i].sprite =
            sprite_make(100.0f * (float) i + 100.0f, 200.0f, 40.0f, 40.0f);
    }

    /* Dead centre of the middle target. */
    CHECK(shot_resolve(targets, 3, (Vec2) {220.0f, 220.0f}) == 1);

    /* Empty space. */
    CHECK(shot_resolve(targets, 3, (Vec2) {0.0f, 0.0f}) == -1);
    CHECK(shot_resolve(targets, 3, (Vec2) {220.0f, 400.0f}) == -1);

    /* A dead target is not shootable, and the shot passes through to
     * nothing rather than registering on the corpse. */
    targets[1].alive = false;
    CHECK(shot_resolve(targets, 3, (Vec2) {220.0f, 220.0f}) == -1);

    /* Zero targets is a miss, not an out-of-bounds read. */
    CHECK(shot_resolve(targets, 0, (Vec2) {220.0f, 220.0f}) == -1);
}

static void test_shot_resolve_boundary_matches_collide(void)
{
    Target t = spawn_with(PATTERN_DRIFT, 1, 1);

    t.sprite = sprite_make(100.0f, 100.0f, 40.0f, 40.0f);

    /* collide.h commits to half-open boxes: the left and top edges are
     * inside, the right and bottom are not. The hit-scan must agree, or a
     * shot on the edge of a target would score differently from the same
     * shot tested with point_in_rect(). */
    CHECK(shot_resolve(&t, 1, (Vec2) {100.0f, 100.0f}) == 0);
    CHECK(shot_resolve(&t, 1, (Vec2) {140.0f, 120.0f}) == -1);
    CHECK(shot_resolve(&t, 1, (Vec2) {120.0f, 140.0f}) == -1);
    CHECK(shot_resolve(&t, 1, (Vec2) {139.9f, 139.9f}) == 0);
}

static void test_shot_resolve_picks_the_nearest_centre(void)
{
    Target targets[2];

    for (int i = 0; i < 2; i++) {
        targets[i] = spawn_with(PATTERN_DRIFT, 1, i);
    }

    /* Two overlapping boxes. The crosshair is inside both, but much nearer
     * the second one's centre. Taking the first match -- the obvious
     * implementation -- gets this wrong, and in play it feels like the game
     * ignoring where you aimed. */
    targets[0].sprite = sprite_make(100.0f, 100.0f, 100.0f, 100.0f);
    targets[1].sprite = sprite_make(170.0f, 100.0f, 100.0f, 100.0f);

    CHECK(shot_resolve(targets, 2, (Vec2) {195.0f, 150.0f}) == 1);
    CHECK(shot_resolve(targets, 2, (Vec2) {175.0f, 150.0f}) == 0);

    /* An exact tie goes to the lower index, so the outcome never depends on
     * scan order. */
    targets[0].sprite = sprite_make(100.0f, 100.0f, 100.0f, 100.0f);
    targets[1].sprite = sprite_make(100.0f, 100.0f, 100.0f, 100.0f);
    CHECK(shot_resolve(targets, 2, (Vec2) {120.0f, 120.0f}) == 0);
}

/* --------------------------------------------------------------- colours */

static void test_each_pattern_looks_different(void)
{
    unsigned colours[PATTERN_COUNT];

    for (int p = 0; p < PATTERN_COUNT; p++) {
        /* The boss has to be made by target_spawn_boss(): asking
         * target_spawn() for PATTERN_BOSS gets a drifter, by design, and
         * would make this test compare drift's colour with itself. */
        const WaveSpec spec = wave_spec(BOSS_EVERY);
        const Target t = (p == PATTERN_BOSS)
                             ? target_spawn_boss(&spec, test_arena())
                             : spawn_with((PatternId) p, 1, 1);

        colours[p] = target_colour(&t);
        CHECK(colours[p] != 0u);

        /* Fully opaque: a target faded into the background cannot be aimed
         * at, and an alpha typo is invisible in the source. */
        CHECK_MSG((colours[p] & 0xFFu) == 0xFFu, "targets are fully opaque");
    }

    for (int a = 0; a < PATTERN_COUNT; a++) {
        for (int b = a + 1; b < PATTERN_COUNT; b++) {
            CHECK_MSG(colours[a] != colours[b],
                      "a player learns a pattern by its colour, so no two "
                      "may share one");
        }
    }
}

int main(void)
{
    test_arena_sits_below_the_hud();
    test_spawn_lands_inside_the_arena();
    test_spawn_is_reproducible_but_varied();
    test_ordinary_target_never_gets_the_boss_pattern();
    test_boss_spawn();
    test_every_pattern_stays_in_the_arena_sideways();
    test_weave_actually_weaves();
    test_dive_accelerates();
    test_orbit_circles_while_sinking();
    test_strafe_wraps_and_can_still_escape();
    test_boss_patrols_and_never_escapes();
    test_escape_is_the_bottom_edge_only();
    test_target_hit_kills_at_zero();
    test_shot_resolve_hits_and_misses();
    test_shot_resolve_boundary_matches_collide();
    test_shot_resolve_picks_the_nearest_centre();
    test_each_pattern_looks_different();

    return test_report("target");
}
