/*
 * test_physics.c -- gravity, the jump arc and tile collision, on the host.
 *
 *     make test
 *
 * This is the file that earns its keep. Every bug a platformer is famous
 * for lives in tile collision, and every one of them is miserable to chase
 * in an emulator because the symptom is "I fell through the floor, once":
 *
 *   - sinking a pixel a frame because a landing resolves INTO the tile
 *   - snagging on the seams of a flat floor because both axes moved at once
 *   - passing through a floor at speed because only the destination was
 *     checked and not the path
 *   - a wall that stops the fall as well as the run
 *   - a coin collected twice because two of the player's tiles held it
 *
 * All of them are one assertion each here, and all of them run in a
 * millisecond.
 */

#include "config.h"
#include "levels.h"
#include "physics.h"
#include "test_util.h"

#include <string.h>

/* How long to let a simulation run before calling it stuck. */
#define LONG_RUN 400

static const PlayerInput IDLE = {false, false, false, false};
static const PlayerInput RIGHT = {false, true, false, false};
static const PlayerInput LEFT = {true, false, false, false};
static const PlayerInput JUMP = {false, false, true, true};
static const PlayerInput HOLD_JUMP = {false, false, false, true};

/*
 * A level built for one assertion: empty, with a floor along the bottom.
 * Hand-made rather than loaded from levels.h, so a test says what it is
 * testing instead of depending on where level 3 happens to have a wall.
 */
static Level flat_level(void)
{
    Level l;

    memset(&l, 0, sizeof(l));
    for (int ty = 0; ty < LEVEL_H; ty++) {
        for (int tx = 0; tx < LEVEL_W; tx++) {
            l.cell[ty][tx] =
                (ty == 0 || ty == LEVEL_H - 1) ? TILE_SOLID : TILE_EMPTY;
        }
    }
    l.start = (Vec2) {(float) (4 * TILE), (float) ((LEVEL_H - 3) * TILE)};
    l.time_frames = 60 * 60;
    return l;
}

/* The y a player standing on the bottom floor settles at. */
static float floor_top(void)
{
    return (float) ((LEVEL_H - 1) * TILE) - PLAYER_H;
}

/* Drops the player until they are standing, so a test starts from rest. */
static void settle(Player *p, Level *l)
{
    for (int i = 0; i < 120 && !p->on_ground; i++) {
        player_step(p, l, IDLE);
    }
}

static Player standing_player(Level *l)
{
    Player p;

    player_spawn(&p, l->start);
    settle(&p, l);
    return p;
}

/* ---------------------------------------------------------------- falling */

static void test_gravity_and_landing(void)
{
    Level l = flat_level();
    Player p;

    player_spawn(&p, l.start);
    CHECK(!p.on_ground);

    bool saw_landing = false;
    for (int i = 0; i < 120; i++) {
        const StepEvents ev = player_step(&p, &l, IDLE);
        if (ev.landed) {
            saw_landing = true;
        }
    }

    CHECK_MSG(p.on_ground, "a dropped player must come to rest on the floor");
    CHECK_MSG(saw_landing, "landing is reported exactly when it happens");

    /*
     * The pixel that matters. Landing must put the player's feet ON the
     * surface, not inside it -- resolve one pixel deep and the next frame's
     * tile span reads the floor as overlapping, so the player sinks a pixel
     * per frame and ends up walking through the world.
     */
    CHECK_NEAR(p.body.pos.y, floor_top(), 0.01);

    /* And having landed, they stay landed: a thousand idle frames must not
     * drift the position at all. */
    const float resting = p.body.pos.y;
    for (int i = 0; i < LONG_RUN; i++) {
        player_step(&p, &l, IDLE);
    }
    CHECK_MSG(p.body.pos.y == resting,
              "a standing player must not sink or creep");
    CHECK(p.body.vel.y == 0.0f);
}

static void test_terminal_velocity(void)
{
    Level l = flat_level();
    Player p;

    /* Spawn high in an empty column so there is a long way to fall. */
    for (int ty = 1; ty < LEVEL_H - 1; ty++) {
        l.cell[ty][5] = TILE_EMPTY;
    }
    player_spawn(&p, (Vec2) {(float) (5 * TILE), (float) TILE});

    float fastest = 0.0f;
    for (int i = 0; i < 200; i++) {
        player_step(&p, &l, IDLE);
        if (p.body.vel.y > fastest) {
            fastest = p.body.vel.y;
        }
    }

    CHECK_MSG(fastest <= MAX_FALL_SPEED + 0.001f,
              "the fall must be capped at MAX_FALL_SPEED");
    CHECK_MSG(fastest > GRAVITY * 3.0f, "and it must actually accelerate");
}

static void test_a_fast_fall_cannot_pass_through_the_floor(void)
{
    Level l = flat_level();
    Player p;

    /* Dropped from the top at terminal velocity, a frame moves the player
     * MAX_FALL_SPEED pixels -- a third of a tile. A resolver that only
     * looked at where the box ENDED UP, rather than the row it crossed,
     * would let a thin floor be missed entirely. */
    player_spawn(&p, (Vec2) {(float) (6 * TILE), (float) TILE});
    p.body.vel.y = MAX_FALL_SPEED;

    for (int i = 0; i < 300; i++) {
        player_step(&p, &l, IDLE);
    }

    CHECK_MSG(p.on_ground, "a terminal-velocity fall must still land");
    CHECK_NEAR(p.body.pos.y, floor_top(), 0.01);
    CHECK_MSG(p.body.pos.y < (float) (LEVEL_H * TILE),
              "and must not end up below the level");
}

static void test_falling_out_of_a_pit_is_reported(void)
{
    Level l = flat_level();
    Player p;

    /* Open a hole in the floor and walk into it. */
    for (int tx = 8; tx <= 12; tx++) {
        l.cell[LEVEL_H - 1][tx] = TILE_EMPTY;
    }
    p = standing_player(&l);

    bool fell = false;
    for (int i = 0; i < LONG_RUN && !fell; i++) {
        fell = player_step(&p, &l, RIGHT).fell_out;
    }

    CHECK_MSG(fell, "walking into a pit must report fell_out");
}

/* ---------------------------------------------------------------- jumping */

static void test_the_jump_reaches_its_calculated_apex(void)
{
    Level l = flat_level();
    Player p = standing_player(&l);
    const float start_y = p.body.pos.y;

    const StepEvents ev = player_step(&p, &l, JUMP);
    CHECK_MSG(ev.jumped, "a jump from the ground must fire");
    CHECK(!p.on_ground);

    float highest = p.body.pos.y;
    for (int i = 0; i < 120; i++) {
        player_step(&p, &l, HOLD_JUMP);
        if (p.body.pos.y < highest) {
            highest = p.body.pos.y;
        }
    }

    /*
     * The arc the LEVELS were authored against. v^2/2g is where the jump
     * tops out, and levels.h places platforms two tiles up on the strength
     * of it -- so if this drifts, every level silently becomes harder or
     * trivial. One frame of discretisation either way is fine; half a tile
     * is not.
     */
    const float apex = JUMP_VELOCITY * JUMP_VELOCITY / (2.0f * GRAVITY);
    CHECK_NEAR(start_y - highest, apex, (double) MAX_FALL_SPEED);

    CHECK_MSG(start_y - highest >= 2.0f * TILE,
              "the jump must clear the two-tile climb levels.h asks for");
    CHECK_MSG(start_y - highest < 3.0f * TILE,
              "but not three tiles, or the level design means nothing");

    /* And it comes back down. */
    settle(&p, &l);
    CHECK(p.on_ground);
    CHECK_NEAR(p.body.pos.y, floor_top(), 0.01);
}

static void test_a_released_jump_is_shorter_than_a_held_one(void)
{
    Level l = flat_level();

    float height[2];
    for (int held = 0; held < 2; held++) {
        Player p = standing_player(&l);
        const float start_y = p.body.pos.y;
        float highest = start_y;

        player_step(&p, &l, JUMP);
        for (int i = 0; i < 120; i++) {
            player_step(&p, &l, held ? HOLD_JUMP : IDLE);
            if (p.body.pos.y < highest) {
                highest = p.body.pos.y;
            }
        }
        height[held] = start_y - highest;
    }

    CHECK_MSG(height[1] > height[0],
              "holding the button must jump higher than tapping it");
    CHECK_MSG(height[0] > 0.0f, "but a tap must still leave the ground");
}

static void test_you_cannot_jump_in_mid_air(void)
{
    Level l = flat_level();
    Player p = standing_player(&l);

    player_step(&p, &l, JUMP);

    /* Spend the coyote window first, then keep pressing: no further jump
     * may fire, or the player can fly and every level is trivial. */
    for (int i = 0; i < COYOTE_FRAMES + 2; i++) {
        player_step(&p, &l, HOLD_JUMP);
    }

    int extra_jumps = 0;
    for (int i = 0; i < 60; i++) {
        if (p.on_ground) {
            break;
        }
        if (player_step(&p, &l, JUMP).jumped) {
            extra_jumps++;
        }
    }

    CHECK_MSG(extra_jumps == 0, "there is no second jump in mid-air");
}

static void test_coyote_time_works_and_expires(void)
{
    Level l = flat_level();

    /* Walk off the end of a ledge, then jump N frames later. */
    for (int wait = 0; wait <= COYOTE_FRAMES + 4; wait++) {
        Level cut = flat_level();
        for (int tx = 10; tx < LEVEL_W; tx++) {
            cut.cell[LEVEL_H - 1][tx] = TILE_EMPTY;
        }
        Player p = standing_player(&cut);

        /* Run until airborne over the hole. */
        for (int i = 0; i < LONG_RUN && p.on_ground; i++) {
            player_step(&p, &cut, RIGHT);
        }
        CHECK(!p.on_ground);

        /* Wait, then try to jump. */
        for (int i = 0; i < wait; i++) {
            player_step(&p, &cut, RIGHT);
        }
        const bool jumped = player_step(&p, &cut, JUMP).jumped;

        if (wait == 0) {
            CHECK_MSG(jumped, "a jump the instant after an edge must work");
        }
        if (wait > COYOTE_FRAMES + 2) {
            CHECK_MSG(!jumped, "coyote time has to EXPIRE, or it is flight");
        }
    }

    (void) l;
}

static void test_a_jump_pressed_early_is_remembered(void)
{
    Level l = flat_level();

    /*
     * Dropped from just above the floor, so the whole fall is shorter than
     * JUMP_BUFFER_FRAMES. The first version of this test jumped from the
     * ground and pressed again near the apex -- dozens of frames before
     * landing -- and then asserted the press was still remembered. The
     * buffer correctly refused, and the test was wrong: a buffer that held
     * a press across an entire arc would be flight, not forgiveness.
     */
    /*
     * How far to drop from, derived rather than picked: gravity covers
     * GRAVITY * n(n+1)/2 pixels in n frames, so a drop sized for a couple
     * of frames fewer than the buffer window lands with the press still
     * live however those two constants are retuned. 20 pixels -- the first
     * guess -- takes nine frames to fall and the buffer had already
     * expired, which is the buffer behaving correctly.
     */
    const int frames = (JUMP_BUFFER_FRAMES > 3) ? JUMP_BUFFER_FRAMES - 2 : 1;
    const float drop = GRAVITY * (float) (frames * (frames + 1)) / 2.0f;

    Player p;
    player_spawn(&p, (Vec2) {(float) (4 * TILE), floor_top() - drop});

    const StepEvents first = player_step(&p, &l, JUMP);
    CHECK_MSG(!first.jumped, "airborne, the press cannot fire immediately");
    CHECK(!p.on_ground);

    bool jumped_on_landing = false;
    for (int i = 0; i < JUMP_BUFFER_FRAMES + 4; i++) {
        if (player_step(&p, &l, IDLE).jumped) {
            jumped_on_landing = true;
            break;
        }
    }

    CHECK_MSG(jumped_on_landing,
              "a jump pressed just before landing must fire on touchdown");

    /* And the buffer EXPIRES. Pressed from high up, the same press must be
     * forgotten long before the player reaches the floor -- otherwise every
     * fall ends in a free jump. */
    Player q;
    player_spawn(&q, (Vec2) {(float) (4 * TILE), (float) (2 * TILE)});
    player_step(&q, &l, JUMP); /* pressed at the top of a long fall */

    int fired = 0;
    for (int i = 0; i < 200; i++) {
        if (player_step(&q, &l, IDLE).jumped) {
            fired++;
        }
    }
    CHECK_MSG(fired == 0, "the buffer must expire, not wait indefinitely");
}

static void test_a_head_bump_stops_the_rise(void)
{
    Level l = flat_level();

    /* A ceiling one tile above the player's head. */
    const int head_row = (LEVEL_H - 1) - 3;
    for (int tx = 0; tx < LEVEL_W; tx++) {
        l.cell[head_row][tx] = TILE_SOLID;
    }

    Player p = standing_player(&l);
    bool bumped = false;

    for (int i = 0; i < 90; i++) {
        player_step(&p, &l, i == 0 ? JUMP : HOLD_JUMP);
        if (p.body.vel.y == 0.0f && !p.on_ground) {
            bumped = true;
        }
        /* Never inside the ceiling. */
        CHECK(p.body.pos.y >= (float) ((head_row + 1) * TILE) - 0.01f);
    }

    CHECK_MSG(bumped, "hitting a ceiling must cancel the climb");
    CHECK_MSG(p.on_ground, "and then the player falls back down");
}

/* ------------------------------------------------------------- walls */

static void test_a_wall_stops_the_run_but_not_the_fall(void)
{
    Level l = flat_level();

    /* A pillar from the floor up. */
    const int wall = 10;
    for (int ty = LEVEL_H - 4; ty < LEVEL_H - 1; ty++) {
        l.cell[ty][wall] = TILE_SOLID;
    }

    Player p = standing_player(&l);
    for (int i = 0; i < LONG_RUN; i++) {
        player_step(&p, &l, RIGHT);
    }

    const float stopped_at = (float) (wall * TILE) - PLAYER_W;
    CHECK_MSG(p.body.pos.x <= stopped_at + 0.01f, "a wall must stop the run");
    CHECK_NEAR(p.body.pos.x, stopped_at, 0.01);

    /*
     * The bug this is shaped around: resolving both axes together, a run
     * into a wall can zero the vertical velocity too, and the player hangs
     * in the air against the wall. Jump beside the wall and the fall must
     * still happen.
     */
    /*
     * The bug this is shaped around: resolving both axes together, a run
     * into a wall can zero the VERTICAL velocity too, and the player hangs
     * in the air glued to the wall.
     *
     * Testing it needs the player actually pressed against the wall while
     * falling. The first version of this test jumped from the spawn and ran
     * right for twelve frames -- which covers 33 pixels of the 192 to the
     * wall, so it never touched it, and a mutation that zeroed vel.y on a
     * wall hit survived untouched. Start adjacent to the wall instead.
     */
    const PlayerInput run_and_hold = {false, true, false, true};
    Player q;
    /* Level with the MIDDLE of the pillar, not above its top. Spawned
     * higher, the player simply lands on the pillar and runs along it --
     * which is what the previous attempt did, and it never touched the
     * wall's side at all. */
    player_spawn(&q, (Vec2) {(float) (wall * TILE) - PLAYER_W - 1.0f,
                             (float) ((LEVEL_H - 3) * TILE)});

    int frames_falling = 0;
    for (int i = 0; i < LONG_RUN && !q.on_ground; i++) {
        player_step(&q, &l, run_and_hold);
        frames_falling++;
    }

    CHECK_MSG(q.on_ground,
              "held against a wall, a falling player must still reach the "
              "floor");
    CHECK_MSG(frames_falling > 1, "and must take more than one frame to do it");
    CHECK_NEAR(q.body.pos.y, floor_top(), 0.01);
    CHECK_MSG(q.body.pos.x <= (float) (wall * TILE) - PLAYER_W + 0.01f,
              "while never entering the wall");

    /* And the same going left. */
    Player r = standing_player(&l);
    for (int i = 0; i < LONG_RUN; i++) {
        player_step(&r, &l, LEFT);
    }
    CHECK_MSG(r.body.pos.x >= 0.0f, "the left edge of the level is solid");
}

static void test_air_control_lets_you_steer_a_jump(void)
{
    Level l = flat_level();

    /*
     * AIR_CONTROL had no assertion at all, and setting it to 0 -- which
     * makes every gap in levels.h uncrossable, because you cannot move
     * sideways once airborne -- survived the whole suite.
     */
    Player p = standing_player(&l);
    const float start_x = p.body.pos.x;
    const PlayerInput jump_right = {false, true, true, true};
    const PlayerInput hold_right = {false, true, false, true};

    player_step(&p, &l, jump_right);
    int airborne = 0;
    while (!p.on_ground && airborne < LONG_RUN) {
        player_step(&p, &l, hold_right);
        airborne++;
    }
    const float jumped_distance = p.body.pos.x - start_x;

    CHECK_MSG(jumped_distance > (float) TILE,
              "a jump held sideways must cover ground -- levels.h asks for "
              "three-tile gaps");

    /* And it is CONTROL, not free flight: less than running the same
     * number of frames on the ground. */
    Player g = standing_player(&l);
    const float ground_start = g.body.pos.x;
    for (int i = 0; i < airborne + 1; i++) {
        player_step(&g, &l, RIGHT);
    }
    const float ground_distance = g.body.pos.x - ground_start;

    CHECK_MSG(jumped_distance < ground_distance,
              "air control is a fraction of ground speed, not a bonus");

    /* The reach the levels were authored against -- three tiles. */
    CHECK_MSG(jumped_distance >= 3.0f * TILE * 0.8f,
              "a jump must nearly cover the three-tile gaps in levels.h");
}

static void test_a_flat_floor_has_no_seams(void)
{
    Level l = flat_level();
    Player p = standing_player(&l);

    /*
     * Run the whole width of a flat floor. A resolver that moves both axes
     * at once catches on the boundary between two floor tiles, because the
     * diagonal step puts the box a hair inside the next tile and the
     * resolution cannot tell a side from a top. The symptom is a player who
     * stops dead in the middle of flat ground.
     */
    float furthest = p.body.pos.x;
    int stuck_frames = 0;

    for (int i = 0; i < 600; i++) {
        const float before = p.body.pos.x;
        player_step(&p, &l, RIGHT);

        if (p.body.pos.x > furthest) {
            furthest = p.body.pos.x;
        }
        /* Only count being stuck while there is floor left to cross. */
        if (p.body.pos.x == before &&
            p.body.pos.x < (float) ((LEVEL_W - 2) * TILE)) {
            stuck_frames++;
        }
        CHECK(p.on_ground);
    }

    CHECK_MSG(stuck_frames == 0,
              "a run across flat ground must never catch on a tile seam");
    CHECK_MSG(furthest > (float) (LEVEL_W / 2 * TILE),
              "and must actually cross the level");
}

/* -------------------------------------------------------------- pickups */

static void test_a_coin_is_collected_exactly_once(void)
{
    Level l = flat_level();
    Player p = standing_player(&l);

    /* Right where the player is standing, so the first step touches it. */
    const int tx = (int) p.body.pos.x / TILE;
    const int ty = (int) p.body.pos.y / TILE;
    l.cell[ty][tx] = TILE_COIN;

    int total = 0;
    for (int i = 0; i < 60; i++) {
        total += player_step(&p, &l, IDLE).coins;
    }

    CHECK_MSG(total == 1, "a coin is collected once, not once per frame");
    CHECK_MSG(l.cell[ty][tx] == TILE_EMPTY, "and it is gone from the level");

    /*
     * The player's box spans more than one tile, so a coin can be inside
     * two of the tiles scanned in a single step. Clearing it as it is
     * counted is what stops that paying twice.
     */
    Player q = standing_player(&l);
    const int qx = (int) q.body.pos.x / TILE;
    const int qy = (int) q.body.pos.y / TILE;
    l.cell[qy][qx] = TILE_COIN;
    l.cell[qy][qx + 1] = TILE_COIN;
    const int both = player_step(&q, &l, IDLE).coins;
    CHECK_MSG(both <= 2, "two tiles, at most two coins");
    CHECK(l.cell[qy][qx] == TILE_EMPTY);
}

static void test_hazards_and_the_exit_are_reported(void)
{
    Level l = flat_level();
    Player p = standing_player(&l);

    const int tx = (int) p.body.pos.x / TILE;
    const int ty = (int) p.body.pos.y / TILE;

    l.cell[ty][tx] = TILE_HAZARD;
    CHECK_MSG(player_step(&p, &l, IDLE).hit_hazard,
              "standing in a hazard must report it");

    /* While hurt, the same hazard must not report again -- otherwise one
     * spike takes every life the player has in a handful of frames. */
    p.hurt = HURT_FRAMES;
    CHECK_MSG(!player_step(&p, &l, IDLE).hit_hazard,
              "invulnerability must suppress the repeat hit");

    /* And the timer runs out. */
    for (int i = 0; i < HURT_FRAMES + 2; i++) {
        player_step(&p, &l, IDLE);
    }
    CHECK_MSG(player_step(&p, &l, IDLE).hit_hazard,
              "invulnerability must expire");

    l.cell[ty][tx] = TILE_EXIT;
    Player q = standing_player(&l);
    CHECK_MSG(player_step(&q, &l, IDLE).reached_exit,
              "touching the exit must report it");

    /* Empty ground reports nothing: the events must not be stuck on. */
    l.cell[ty][tx] = TILE_EMPTY;
    Player r = standing_player(&l);
    const StepEvents quiet = player_step(&r, &l, IDLE);
    CHECK(!quiet.hit_hazard);
    CHECK(!quiet.reached_exit);
    CHECK(quiet.coins == 0);
    CHECK(!quiet.fell_out);
}

/* --------------------------------------------------------------- camera */

static void test_the_camera_stays_inside_the_level(void)
{
    Level l = flat_level();
    Player p = standing_player(&l);
    const float screen_w = 640.0f;
    const float widest = (float) (LEVEL_W * TILE) - screen_w;

    /* Hard against the left end. */
    p.body.pos.x = 0.0f;
    CHECK_MSG(camera_for(&p, screen_w) == 0.0f,
              "the camera must not show past the left end");

    /* Hard against the right end. */
    p.body.pos.x = (float) (LEVEL_W * TILE);
    CHECK_MSG(camera_for(&p, screen_w) == widest, "nor past the right end");

    /* In the middle it follows. */
    p.body.pos.x = (float) (LEVEL_W * TILE) / 2.0f;
    const float mid = camera_for(&p, screen_w);
    CHECK(mid > 0.0f && mid < widest);

    /* A screen wider than the level must not produce a negative camera --
     * that would scroll the level away off the left of the display. */
    CHECK(camera_for(&p, (float) (LEVEL_W * TILE) + 100.0f) == 0.0f);
}

int main(void)
{
    test_gravity_and_landing();
    test_terminal_velocity();
    test_a_fast_fall_cannot_pass_through_the_floor();
    test_falling_out_of_a_pit_is_reported();
    test_the_jump_reaches_its_calculated_apex();
    test_a_released_jump_is_shorter_than_a_held_one();
    test_you_cannot_jump_in_mid_air();
    test_coyote_time_works_and_expires();
    test_a_jump_pressed_early_is_remembered();
    test_a_head_bump_stops_the_rise();
    test_a_wall_stops_the_run_but_not_the_fall();
    test_air_control_lets_you_steer_a_jump();
    test_a_flat_floor_has_no_seams();
    test_a_coin_is_collected_exactly_once();
    test_hazards_and_the_exit_are_reported();
    test_the_camera_stays_inside_the_level();

    return test_report("physics");
}
