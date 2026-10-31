/*
 * test_arena.c -- the playfield and the spawn placer, on the host.
 *
 *     make test
 *
 * arena_free_spot() is the most load-bearing function in this template.
 * Every template so far has had one failure mode that stays invisible until
 * you play far enough; here it is an enemy appearing on top of the player --
 * a life gone with nothing on screen to explain it, which reads as the game
 * cheating rather than as a bug.
 *
 * So the clearance is asserted, and -- the half usually skipped -- the
 * avoid-list is proved to BITE: fill the arena so no legal spot exists and
 * the placer must report failure rather than quietly returning an
 * overlapping one.
 */

#include "arena.h"
#include "config.h"
#include "stages.h"
#include "test_util.h"

#include <string.h>

/*
 * FROM config.h, NOT a literal -- and that is the whole difference between
 * this file testing a game and testing a number.
 *
 * This source is compiled twice: once against templates/top-down's 640x480
 * config and once against templates-ps1/top-down's 320x240 one. While the
 * two lines below were `#define SCREEN_W 640.0f`, the PS1 build was asserting
 * that a 640x480 arena could hold spawns at 320x240's clearance -- which it
 * can with four times the room to spare, so every check passed and none of
 * them was about the PlayStation. Mutating the PS1 clearance from 48 to the
 * Wii's 96 failed nothing.
 */
#define SCREEN_W ((float) SCREEN_WIDTH)
#define SCREEN_H ((float) SCREEN_HEIGHT)

static Rect test_arena(void)
{
    return arena_make(SCREEN_W, SCREEN_H);
}

static float centre_gap(Rect a, Rect b)
{
    const float dx = (a.x + a.w * 0.5f) - (b.x + b.w * 0.5f);
    const float dy = (a.y + a.h * 0.5f) - (b.y + b.h * 0.5f);

    /* Squared, to stay clear of <math.h> -- collide.h links no libm and
     * neither does anything in this template. */
    return dx * dx + dy * dy;
}

static Rect box_at(Vec2 p, float size)
{
    return (Rect) {p.x, p.y, size, size};
}

static bool inside(Rect arena, Rect box)
{
    return box.x >= arena.x - 0.01f && box.y >= arena.y - 0.01f &&
           box.x + box.w <= arena.x + arena.w + 0.01f &&
           box.y + box.h <= arena.y + arena.h + 0.01f;
}

/* ------------------------------------------------------------- the arena */

static void test_the_arena_sits_below_the_hud(void)
{
    const Rect a = test_arena();

    CHECK_NEAR(a.x, ARENA_MARGIN, 0.001);
    CHECK_NEAR(a.y, HUD_HEIGHT + ARENA_MARGIN, 0.001);

    /* Nothing may hide behind the score. */
    CHECK_MSG(a.y >= HUD_HEIGHT, "the arena starts below the HUD band");
    CHECK(a.x + a.w <= SCREEN_W);
    CHECK(a.y + a.h <= SCREEN_H);
    CHECK(a.w > 0.0f && a.h > 0.0f);

    /* A nonsense video mode must not produce a negative arena: every
     * overlap test in collide.h reports false for one, which reads as
     * "nothing is ever touching" rather than as an error. */
    const Rect tiny = arena_make(1.0f, 1.0f);
    CHECK(tiny.w > 0.0f);
    CHECK(tiny.h > 0.0f);

    /* Big enough to actually play in: the clearance rule below is
     * unsatisfiable in an arena smaller than the clearance itself, and
     * every spawn would silently fail. */
    CHECK_MSG(a.w > SPAWN_CLEARANCE * 2.0f,
              "the arena must be wider than two clearances");
    CHECK_MSG(a.h > SPAWN_CLEARANCE,
              "and taller than one, or nothing can ever spawn");
}

/* ------------------------------------------------------ the spawn placer */

static void test_a_spot_is_always_inside_the_arena(void)
{
    const Rect a = test_arena();

    for (int seq = 0; seq < 200; seq++) {
        Vec2 p;

        CHECK(arena_free_spot(a, NULL, 0, ENEMY_SIZE, seq, &p));
        CHECK_MSG(inside(a, box_at(p, ENEMY_SIZE)),
                  "a spawned box must sit wholly inside the arena");

        CHECK(arena_free_spot(a, NULL, 0, PICKUP_SIZE, seq, &p));
        CHECK(inside(a, box_at(p, PICKUP_SIZE)));

        CHECK(arena_free_spot(a, NULL, 0, BOSS_SIZE, seq, &p));
        CHECK_MSG(inside(a, box_at(p, BOSS_SIZE)),
                  "including the boss, which is twice the size");
    }
}

static void test_a_spot_keeps_clear_of_the_player(void)
{
    const Rect a = test_arena();
    const float clearance_sq = SPAWN_CLEARANCE * SPAWN_CLEARANCE;

    /* The player in a few different places, including the corners, because
     * a corner is where the arena has least room to find an alternative. */
    const Vec2 spots[] = {
        {a.x + a.w * 0.5f, a.y + a.h * 0.5f},
        {a.x, a.y},
        {a.x + a.w - PLAYER_SIZE, a.y},
        {a.x, a.y + a.h - PLAYER_SIZE},
        {a.x + a.w - PLAYER_SIZE, a.y + a.h - PLAYER_SIZE},
    };

    for (unsigned i = 0; i < sizeof(spots) / sizeof(*spots); i++) {
        const Rect player = box_at(spots[i], PLAYER_SIZE);
        int placed = 0;

        for (int seq = 0; seq < 120; seq++) {
            Vec2 p;

            if (!arena_free_spot(a, &player, 1, ENEMY_SIZE, seq, &p)) {
                continue; /* legitimately crowded; the next test covers it */
            }
            placed++;

            const Rect box = box_at(p, ENEMY_SIZE);
            CHECK_MSG(centre_gap(box, player) >= clearance_sq - 0.5f,
                      "an enemy must never spawn within SPAWN_CLEARANCE of "
                      "the player");
            CHECK(inside(a, box));
            CHECK_MSG(!arena_touching(box, player),
                      "and obviously must not spawn touching them");
        }

        CHECK_MSG(placed > 100,
                  "with one player to avoid, nearly every attempt should "
                  "find a spot -- a placer that mostly fails would starve "
                  "the stage of enemies");
    }
}

static void test_a_spot_keeps_clear_of_everything_already_there(void)
{
    const Rect a = test_arena();
    const float clearance_sq = SPAWN_CLEARANCE * SPAWN_CLEARANCE;

    /* A player plus a few enemies, as a mid-stage arena looks. */
    Rect avoid[4];
    avoid[0] = box_at((Vec2) {a.x + 40.0f, a.y + 40.0f}, PLAYER_SIZE);
    avoid[1] = box_at((Vec2) {a.x + 200.0f, a.y + 60.0f}, ENEMY_SIZE);
    avoid[2] = box_at((Vec2) {a.x + 300.0f, a.y + 200.0f}, ENEMY_SIZE);
    avoid[3] = box_at((Vec2) {a.x + 80.0f, a.y + 250.0f}, ENEMY_SIZE);

    int placed = 0;
    for (int seq = 0; seq < 200; seq++) {
        Vec2 p;

        if (!arena_free_spot(a, avoid, 4, ENEMY_SIZE, seq, &p)) {
            continue;
        }
        placed++;

        const Rect box = box_at(p, ENEMY_SIZE);
        for (int i = 0; i < 4; i++) {
            CHECK_MSG(centre_gap(box, avoid[i]) >= clearance_sq - 0.5f,
                      "a spot must clear EVERY avoided box, not just the "
                      "first one");
        }
        CHECK(inside(a, box));
    }

    CHECK_MSG(placed > 0, "a four-entity arena still has room");
}

static void test_the_placer_gives_up_rather_than_cheating(void)
{
    const Rect a = test_arena();

    /*
     * The control. Everything above would pass just as happily if
     * arena_free_spot() ignored the avoid list and returned the first
     * position it generated -- those tests only look at spots it DID
     * return. So: crowd the arena until no legal spot exists and demand a
     * refusal.
     *
     * A grid of boxes one clearance apart leaves nowhere at least a full
     * clearance from all of them. If this came back true, every clearance
     * assertion above would be worthless.
     */
    /*
     * Spacing matters, and getting it wrong is how this control failed on
     * its first run. At SPAWN_CLEARANCE * 0.5 the grid needed 117 boxes to
     * span a 612x404 arena, the array held 64, and the loop therefore
     * crowded only the top third -- leaving the bottom wide open, so the
     * placer legitimately found a spot and the control "failed".
     *
     * One clearance of spacing is what actually covers the plane: the
     * furthest any point can then be from the nearest blocker is half a
     * cell diagonal, 0.707 * SPAWN_CLEARANCE, which is inside the
     * clearance. That needs about 48 boxes for this arena.
     */
    Rect avoid[160];
    int n = 0;
    float reached_x = a.x, reached_y = a.y;

    for (float y = a.y; y < a.y + a.h && n < 160; y += SPAWN_CLEARANCE) {
        for (float x = a.x; x < a.x + a.w && n < 160; x += SPAWN_CLEARANCE) {
            avoid[n++] = box_at((Vec2) {x, y}, ENEMY_SIZE);
            if (x > reached_x) {
                reached_x = x;
            }
            if (y > reached_y) {
                reached_y = y;
            }
        }
    }

    /* Assert the fixture COVERS the arena rather than merely containing a
     * lot of boxes. "n is big" is what let the broken version through. */
    CHECK_MSG(reached_x >= a.x + a.w - SPAWN_CLEARANCE,
              "the crowding grid must reach the right-hand edge");
    CHECK_MSG(reached_y >= a.y + a.h - SPAWN_CLEARANCE,
              "and the bottom edge, or part of the arena is still free");
    CHECK(n < 160);

    Vec2 p;
    CHECK_MSG(!arena_free_spot(a, avoid, n, ENEMY_SIZE, 1, &p),
              "a full arena must REFUSE a spot, not return an unsafe one");

    /* And refusing leaves the caller's variable alone, so a caller that
     * ignores the return value gets its own stale value rather than a
     * position on top of the player. */
    const Vec2 sentinel = {-999.0f, -999.0f};
    Vec2 untouched = sentinel;
    CHECK(!arena_free_spot(a, avoid, n, ENEMY_SIZE, 7, &untouched));
    CHECK_MSG(untouched.x == sentinel.x && untouched.y == sentinel.y,
              "a refused placement must not write to *out");
}

static void test_nonsense_arguments_are_refused(void)
{
    const Rect a = test_arena();
    Vec2 p;

    CHECK(!arena_free_spot(a, NULL, 0, ENEMY_SIZE, 0, NULL));
    CHECK(!arena_free_spot(a, NULL, 0, 0.0f, 0, &p));
    CHECK(!arena_free_spot(a, NULL, 0, -5.0f, 0, &p));

    /* A thing bigger than the arena cannot be placed, and saying so beats
     * returning a position half outside the world. */
    CHECK_MSG(!arena_free_spot(a, NULL, 0, a.w + 10.0f, 0, &p),
              "something larger than the arena must be refused");
}

static void test_placement_is_reproducible_but_spread_out(void)
{
    const Rect a = test_arena();
    Vec2 first, again;

    /* The same seq gives the same spot: a spawn that lands somewhere unfair
     * can be watched a second time instead of described. */
    CHECK(arena_free_spot(a, NULL, 0, ENEMY_SIZE, 42, &first));
    CHECK(arena_free_spot(a, NULL, 0, ENEMY_SIZE, 42, &again));
    CHECK(first.x == again.x && first.y == again.y);

    /*
     * And consecutive seqs are spread across the arena rather than marching
     * down its diagonal -- which is what happens if x and y come from the
     * same hash. Measure the spread on each axis separately, because a
     * diagonal march has a wide spread overall and would pass a single
     * bounding-box check.
     */
    float min_x = 1e9f, max_x = -1e9f, min_y = 1e9f, max_y = -1e9f;
    int diagonal_hits = 0;

    for (int seq = 0; seq < 60; seq++) {
        Vec2 p;
        CHECK(arena_free_spot(a, NULL, 0, ENEMY_SIZE, seq, &p));

        const float fx = (p.x - a.x) / (a.w - ENEMY_SIZE);
        const float fy = (p.y - a.y) / (a.h - ENEMY_SIZE);

        if (p.x < min_x) {
            min_x = p.x;
        }
        if (p.x > max_x) {
            max_x = p.x;
        }
        if (p.y < min_y) {
            min_y = p.y;
        }
        if (p.y > max_y) {
            max_y = p.y;
        }

        /* Both axes at nearly the same fraction = the diagonal. */
        const float d = fx - fy;
        if (d < 0.05f && d > -0.05f) {
            diagonal_hits++;
        }
    }

    CHECK_MSG(max_x - min_x > (a.w - ENEMY_SIZE) * 0.6f,
              "spots must spread across the arena's width");
    CHECK_MSG(max_y - min_y > (a.h - ENEMY_SIZE) * 0.6f, "and its height");
    CHECK_MSG(diagonal_hits < 30,
              "spots must not march down the diagonal -- x and y need "
              "different hashes");
}

static void test_every_stage_can_fill_its_enemy_quota(void)
{
    const Rect a = test_arena();

    /*
     * The stage curve asks for up to MAX_ENEMIES_CAP enemies at once, each
     * a clearance from the player and from each other. If the arena cannot
     * actually hold that many, late stages quietly spawn fewer enemies than
     * the curve says and the difficulty stops rising -- with nothing
     * failing anywhere.
     */
    for (int stage = 1; stage <= STAGE_COUNT; stage++) {
        const StageSpec spec = stage_spec(stage);
        Rect avoid[MAX_ENEMY_SLOTS + 1];
        int n = 0;

        /* The player in the middle, which is the worst case: it blocks the
         * most useful part of the arena. */
        avoid[n++] =
            box_at((Vec2) {a.x + a.w * 0.5f, a.y + a.h * 0.5f}, PLAYER_SIZE);

        int spawned = 0;
        for (int i = 0; i < spec.max_enemies; i++) {
            Vec2 p;
            if (!arena_free_spot(a, avoid, n, ENEMY_SIZE, i * 13 + stage, &p)) {
                break;
            }
            avoid[n++] = box_at(p, ENEMY_SIZE);
            spawned++;
        }

        CHECK_MSG(spawned == spec.max_enemies,
                  "the arena must hold every enemy the stage curve asks for");
    }
}

static void test_touching_follows_collide_h(void)
{
    const Rect a = {0, 0, 10, 10};

    CHECK(arena_touching(a, (Rect) {5, 5, 10, 10}));
    CHECK(!arena_touching(a, (Rect) {100, 0, 10, 10}));

    /* collide.h commits to half-open boxes, so sharing exactly an edge is
     * not touching. A wrapper that quietly disagreed would make contact
     * damage fire one pixel early. */
    CHECK_MSG(!arena_touching(a, (Rect) {10, 0, 10, 10}),
              "boxes sharing an edge are not touching");
}

int main(void)
{
    test_the_arena_sits_below_the_hud();
    test_a_spot_is_always_inside_the_arena();
    test_a_spot_keeps_clear_of_the_player();
    test_a_spot_keeps_clear_of_everything_already_there();
    test_the_placer_gives_up_rather_than_cheating();
    test_nonsense_arguments_are_refused();
    test_placement_is_reproducible_but_spread_out();
    test_every_stage_can_fill_its_enemy_quota();
    test_touching_follows_collide_h();

    return test_report("top-down/arena");
}
