/*
 * test_levels.c -- the level data, checked on the host.
 *
 *     make test
 *
 * An unclearable level is the platformer's version of an unclearable wave:
 * nothing crashes, the build is green, and you find out by playing to level
 * five and losing three lives to a wall. So the geometry is checked here
 * against the jump arc config.h actually produces, rather than by eye.
 *
 * The strongest check is the last one -- a flood fill from 'P' that has to
 * reach the exit. Read its comment before trusting it: it is deliberately
 * GENEROUS, so a pass means "not obviously broken", never "fun".
 */

#include "config.h"
#include "levels.h"
#include "test_util.h"

#include <string.h>

/* The bar, in seconds. */
#define BAR_MINIMUM_SECONDS (15 * 60)

/*
 * What the jump can actually do, derived from config.h rather than guessed:
 *
 *     apex    = v^2 / 2g          -- how far up a jump reaches
 *     airtime = 2v / g            -- how long it lasts
 *     reach   = airtime * speed   -- how far across it carries
 *
 * Converted to whole tiles, rounded DOWN, because a level is only legal if
 * the jump clears its geometry with something to spare.
 */
#define JUMP_APEX_PX (JUMP_VELOCITY * JUMP_VELOCITY / (2.0f * GRAVITY))
#define JUMP_AIRTIME_FRAMES (2.0f * JUMP_VELOCITY / GRAVITY)
#define JUMP_REACH_PX (JUMP_AIRTIME_FRAMES * RUN_SPEED)

#define MAX_CLIMB_TILES ((int) (JUMP_APEX_PX / (float) TILE))
#define MAX_GAP_TILES ((int) (JUMP_REACH_PX / (float) TILE))

static int count_glyph(int level, char glyph)
{
    int n = 0;

    for (int ty = 0; ty < LEVEL_H; ty++) {
        for (int tx = 0; tx < LEVEL_W; tx++) {
            if (LEVELS[level][ty][tx] == glyph) {
                n++;
            }
        }
    }
    return n;
}

/* ------------------------------------------------------------- the shape */

static void test_the_jump_arc_is_worth_building_levels_on(void)
{
    /* If the arc cannot clear a single tile, every check below is vacuous
     * and every level is impossible -- so this is the guard on the guards. */
    CHECK_MSG(MAX_CLIMB_TILES >= 1, "the jump must clear at least one tile");
    CHECK_MSG(MAX_GAP_TILES >= 1, "a jump must cross at least one tile");

    /*
     * The contract with levels.h, in the only units that matter: the art
     * was hand-authored for a two-tile climb and three-tile gaps, so these
     * two numbers are what may not drift. Retune GRAVITY, JUMP_VELOCITY or
     * RUN_SPEED however you like -- if the derived limits still come out
     * 2 and 3, every level is still clearable.
     *
     * An earlier version also pinned the apex and reach to the literal
     * pixel values in config.h's comment (82 and 112). That was a mistake:
     * it made the three constants un-tunable, because ANY change to them
     * fails a check about a comment rather than about the game. A config
     * sweep found it -- every non-default value of all three broke, and
     * none of them broke anything that mattered.
     */
    CHECK_MSG(MAX_CLIMB_TILES == 2,
              "levels.h is authored for a two-tile climb");
    CHECK_MSG(MAX_GAP_TILES == 3, "and three-tile gaps");
}

static void test_every_row_is_exactly_level_w(void)
{
    for (int lv = 0; lv < LEVEL_COUNT; lv++) {
        for (int ty = 0; ty < LEVEL_H; ty++) {
            const char *row = LEVELS[lv][ty];

            CHECK_MSG(row != NULL, "a level row must not be NULL");
            if (row == NULL) {
                continue;
            }
            /* A short row would read past its NUL when loaded; a long one
             * would silently truncate and the level would not be the level
             * that was drawn. */
            CHECK_MSG(strlen(row) == (size_t) LEVEL_W,
                      "every row must be exactly LEVEL_W characters");
        }
    }
}

static void test_only_known_glyphs(void)
{
    static const char known[] = {TILE_EMPTY, TILE_SOLID, TILE_COIN, TILE_HAZARD,
                                 TILE_EXIT,  TILE_START, TILE_BOSS};

    for (int lv = 0; lv < LEVEL_COUNT; lv++) {
        for (int ty = 0; ty < LEVEL_H; ty++) {
            for (int tx = 0; tx < LEVEL_W; tx++) {
                const char c = LEVELS[lv][ty][tx];
                bool ok = false;

                for (unsigned k = 0; k < sizeof(known); k++) {
                    if (c == known[k]) {
                        ok = true;
                    }
                }
                /* A stray glyph is not a decoration: level_load copies it
                 * through and the physics then treats it as empty air, so a
                 * typo'd wall silently becomes a hole. */
                CHECK_MSG(ok, "levels may only use the documented glyphs");
            }
        }
    }
}

static void test_row_zero_is_a_ceiling(void)
{
    for (int lv = 0; lv < LEVEL_COUNT; lv++) {
        for (int tx = 0; tx < LEVEL_W; tx++) {
            /* The HUD is drawn over row 0, so anything placed there is
             * invisible. Making it solid means nothing can hide behind the
             * score and a jump cannot leave the level through the top. */
            CHECK_MSG(LEVELS[lv][0][tx] == TILE_SOLID,
                      "row 0 is always solid -- the HUD covers it");
        }
    }
}

/* ------------------------------------------------------------- the loader */

static void test_load_finds_the_markers(void)
{
    for (int lv = 0; lv < LEVEL_COUNT; lv++) {
        Level l;

        CHECK_MSG(level_load(&l, lv), "every level must load");
        CHECK(l.index == lv);
        CHECK(l.time_frames > 0);

        /* Exactly one start, and it is not inside a wall. */
        CHECK(count_glyph(lv, TILE_START) == 1);
        const int sx = (int) l.start.x / TILE, sy = (int) l.start.y / TILE;
        CHECK_MSG(!level_tile_is_solid(&l, sx, sy),
                  "the player must not start inside a solid tile");

        /* The markers are consumed: leaving a 'P' or 'B' in the grid would
         * make an undocumented glyph of it the moment the physics looked. */
        CHECK(l.cell[sy][sx] == TILE_EMPTY);

        /* Coins counted, and the count matches the art. */
        CHECK(l.coins_total == count_glyph(lv, TILE_COIN));
        CHECK_MSG(l.coins_total > 0, "a level with no coins has no optional "
                                     "goal and no reason to explore");
    }
}

static void test_boss_level_and_ordinary_levels_do_not_drift(void)
{
    for (int lv = 0; lv < LEVEL_COUNT; lv++) {
        Level l;
        CHECK(level_load(&l, lv));

        if (level_is_boss(lv)) {
            /* The boss arena is cleared by killing the boss, so it has a
             * 'B' and NO exit. An exit here would let the player walk past
             * the climax. */
            CHECK_MSG(l.has_boss, "the boss level needs a boss");
            CHECK_MSG(!l.has_exit, "the boss level must have no exit");

            const int bx = (int) l.boss_start.x / TILE;
            const int by = (int) l.boss_start.y / TILE;
            CHECK_MSG(!level_tile_is_solid(&l, bx, by),
                      "the boss must not start inside a solid tile");
        } else {
            /* And an ordinary level is cleared by reaching its exit, so it
             * has one and no boss. */
            CHECK_MSG(l.has_exit, "an ordinary level needs an exit");
            CHECK_MSG(!l.has_boss, "only the last level has the boss");
            CHECK(count_glyph(lv, TILE_EXIT) >= 1);
        }
    }

    CHECK_MSG(level_is_boss(LEVEL_COUNT - 1), "the climax is the last level");
    CHECK(!level_is_boss(0));
}

static void test_out_of_range_loads_are_refused(void)
{
    Level l;

    CHECK(!level_load(&l, -1));
    CHECK(!level_load(&l, LEVEL_COUNT));
    CHECK(!level_load(&l, 9999));
    CHECK(!level_load(NULL, 0));

    /* Clamping, not refusing, for the clock -- a HUD asking for the time of
     * a level that does not exist should show a number, not crash. */
    CHECK(level_seconds(-5) == level_seconds(0));
    CHECK(level_seconds(LEVEL_COUNT + 5) == level_seconds(LEVEL_COUNT - 1));
}

static void test_tile_lookup_at_the_edges(void)
{
    Level l;
    CHECK(level_load(&l, 0));

    /* A closed box on three sides... */
    CHECK_MSG(level_tile_is_solid(&l, -1, 5), "off the left edge is solid");
    CHECK_MSG(level_tile_is_solid(&l, LEVEL_W, 5), "off the right is solid");
    CHECK_MSG(level_tile_is_solid(&l, 5, -1), "off the top is solid");

    /* ...and open at the bottom, because that is what makes a pit lethal
     * rather than a dip. */
    CHECK_MSG(level_tile(&l, 5, LEVEL_H) == TILE_EMPTY,
              "off the bottom is empty, so a pit can kill");
    CHECK(!level_tile_is_solid(&l, 5, LEVEL_H + 10));

    /* Clearing is how a coin is consumed, and it is idempotent. */
    int cx = -1, cy = -1;
    for (int ty = 0; ty < LEVEL_H && cy < 0; ty++) {
        for (int tx = 0; tx < LEVEL_W; tx++) {
            if (l.cell[ty][tx] == TILE_COIN) {
                cx = tx;
                cy = ty;
                break;
            }
        }
    }
    CHECK(cx >= 0);
    level_clear_tile(&l, cx, cy);
    CHECK(level_tile(&l, cx, cy) == TILE_EMPTY);
    level_clear_tile(&l, cx, cy); /* must not misbehave twice */
    CHECK(level_tile(&l, cx, cy) == TILE_EMPTY);

    /* Out of range is a no-op, not a write past the array. */
    level_clear_tile(&l, -1, -1);
    level_clear_tile(&l, LEVEL_W, LEVEL_H);
}

/* --------------------------------------------------------- the curve */

static void test_difficulty_rises(void)
{
    /* Across the ordinary levels only: the boss arena is a different kind
     * of level and comparing its hazard count to level 6's would be
     * comparing a fight to a platforming challenge. */
    const int ordinary = LEVEL_COUNT - 1;
    int hazard_increases = 0;
    int previous_hazards = -1, previous_coins = -1;

    for (int lv = 0; lv < ordinary; lv++) {
        const int hazards = count_glyph(lv, TILE_HAZARD);
        const int coins = count_glyph(lv, TILE_COIN);

        CHECK_MSG(hazards >= previous_hazards,
                  "hazards must never drop as levels go on");
        CHECK_MSG(coins >= previous_coins,
                  "coins must never drop as levels go on");
        if (hazards > previous_hazards && previous_hazards >= 0) {
            hazard_increases++;
        }
        previous_hazards = hazards;
        previous_coins = coins;
    }

    /* Non-decreasing alone would be satisfied by six identical levels. */
    CHECK_MSG(hazard_increases >= 4,
              "the hazard count must actually climb, not merely not fall");
    CHECK_MSG(count_glyph(0, TILE_HAZARD) == 0,
              "level 1 teaches the controls, so it has no hazards");
    CHECK_MSG(count_glyph(ordinary - 1, TILE_HAZARD) > 10,
              "the last ordinary level should be genuinely dangerous");

    /* Every level is distinct -- "fifteen minutes before anything repeats"
     * is a claim about content, and two identical levels would break it
     * while every count above still passed. */
    for (int a = 0; a < LEVEL_COUNT; a++) {
        for (int b = a + 1; b < LEVEL_COUNT; b++) {
            bool identical = true;
            for (int ty = 0; ty < LEVEL_H && identical; ty++) {
                if (strcmp(LEVELS[a][ty], LEVELS[b][ty]) != 0) {
                    identical = false;
                }
            }
            CHECK_MSG(!identical, "no two levels may be the same level");
        }
    }
}

static void test_the_run_is_long_enough(void)
{
    int total = 0;

    for (int lv = 0; lv < LEVEL_COUNT; lv++) {
        total += level_seconds(lv);
        if (lv > 0) {
            CHECK_MSG(level_seconds(lv) > level_seconds(lv - 1),
                      "later levels get more time, because they are longer");
        }
    }

    CHECK_MSG(total >= BAR_MINIMUM_SECONDS,
              "the REAL-GAME BAR asks for fifteen minutes of play");

    /* Guard the guard: one level would make this sum meaningless. */
    CHECK(LEVEL_COUNT >= 3);
}

/* ------------------------------------------------------- can it be DONE? */

/*
 * Flood out from the start and see whether the goal can be reached.
 *
 * READ THIS BEFORE TRUSTING A PASS. The model is generous: from any open
 * cell the player may step one tile sideways, fall any distance, or rise up
 * to MAX_CLIMB_TILES, and horizontal travel in mid-air does not have to be
 * supported by a floor. That over-approximates what the physics allows, so:
 *
 *   - "unreachable" is a HARD failure. No amount of skill gets there.
 *   - "reachable" means only "not walled off". It does not mean the level is
 *     fair, fun, or clearable without losing a life.
 *
 * A necessary condition, not a sufficient one -- the honest version of what
 * a test can know about a platformer without playing it.
 *
 * What it does NOT do is pass through walls. The first version of this
 * function checked only whether the DESTINATION cell was open, which let it
 * hop straight through a solid and would have called an exit sealed behind
 * a wall perfectly reachable. Every intermediate cell is checked now, and
 * the control below seals a real exit to prove it.
 */
static bool reachable_in(Level *l, char goal, Vec2 goal_pos, bool use_pos)
{
    bool seen[LEVEL_H][LEVEL_W];
    memset(seen, 0, sizeof(seen));

    int qx[LEVEL_H * LEVEL_W], qy[LEVEL_H * LEVEL_W];
    int head = 0, tail = 0;

    const int sx = (int) l->start.x / TILE, sy = (int) l->start.y / TILE;
    const int gx = use_pos ? (int) goal_pos.x / TILE : -1;
    const int gy = use_pos ? (int) goal_pos.y / TILE : -1;

    seen[sy][sx] = true;
    qx[tail] = sx;
    qy[tail] = sy;
    tail++;

    while (head < tail) {
        const int x = qx[head], y = qy[head];
        head++;

        if (!use_pos && l->cell[y][x] == goal) {
            return true;
        }
        if (use_pos && x == gx && y == gy) {
            return true;
        }

        /* Candidate moves, each with the PATH it has to travel through. */
        for (int dx = -1; dx <= 1; dx++) {
            for (int dy = -MAX_CLIMB_TILES; dy <= LEVEL_H; dy++) {
                if (dx == 0 && dy == 0) {
                    continue;
                }
                const int nx = x + dx, ny = y + dy;

                if (nx < 0 || nx >= LEVEL_W || ny < 0 || ny >= LEVEL_H) {
                    continue;
                }
                if (level_tile_is_solid(l, nx, ny)) {
                    continue;
                }

                /* Walk the vertical run between the two rows in the
                 * DESTINATION column, and the one sideways step, refusing
                 * the move if anything on the way is solid. */
                bool blocked = false;
                if (dx != 0 && level_tile_is_solid(l, nx, y)) {
                    blocked = true;
                }
                const int step = (dy > 0) ? 1 : -1;
                for (int yy = y + step; !blocked && yy != ny + step;
                     yy += step) {
                    if (yy < 0 || yy >= LEVEL_H) {
                        blocked = true;
                        break;
                    }
                    if (level_tile_is_solid(l, nx, yy)) {
                        blocked = true;
                    }
                }
                if (blocked || seen[ny][nx]) {
                    continue;
                }

                seen[ny][nx] = true;
                qx[tail] = nx;
                qy[tail] = ny;
                tail++;
            }
        }
    }

    return false;
}

static bool goal_is_reachable(int level)
{
    Level l;

    if (!level_load(&l, level)) {
        return false;
    }
    /* The boss arena has no exit glyph: reaching the boss IS the goal. */
    if (level_is_boss(level)) {
        return reachable_in(&l, TILE_BOSS, l.boss_start, true);
    }
    return reachable_in(&l, TILE_EXIT, (Vec2) {0, 0}, false);
}

static void test_every_level_can_be_finished(void)
{
    for (int lv = 0; lv < LEVEL_COUNT; lv++) {
        CHECK_MSG(goal_is_reachable(lv),
                  "every level's goal must be reachable from its start");
    }
}

static void test_the_reachability_check_can_fail(void)
{
    /*
     * A gate that cannot report failure is not a gate, and the two obvious
     * controls are both too easy: a goal glyph that appears nowhere, and
     * the boss arena's absent exit, are each found unreachable simply
     * because there is nothing to find. Neither exercises a WALL.
     *
     * So this seals a real exit behind real solids and demands the checker
     * notice. This is the case that caught the first version of
     * reachable_in(), which only tested the destination cell and happily
     * walked through the wall.
     */
    Level l;
    CHECK(level_load(&l, 0));
    CHECK_MSG(reachable_in(&l, TILE_EXIT, (Vec2) {0, 0}, false),
              "level 1's exit is reachable before anything is sealed -- the "
              "baseline this control depends on");

    /* Brick in every cell around every exit. */
    for (int ty = 0; ty < LEVEL_H; ty++) {
        for (int tx = 0; tx < LEVEL_W; tx++) {
            if (l.cell[ty][tx] != TILE_EXIT) {
                continue;
            }
            for (int oy = -1; oy <= 1; oy++) {
                for (int ox = -1; ox <= 1; ox++) {
                    const int wx = tx + ox, wy = ty + oy;
                    if (ox == 0 && oy == 0) {
                        continue;
                    }
                    if (wx >= 0 && wx < LEVEL_W && wy >= 0 && wy < LEVEL_H) {
                        l.cell[wy][wx] = TILE_SOLID;
                    }
                }
            }
        }
    }

    CHECK_MSG(!reachable_in(&l, TILE_EXIT, (Vec2) {0, 0}, false),
              "an exit bricked in on all sides must read as UNREACHABLE");

    /* And the trivial cases, which are still worth keeping as the cheap
     * half of the control. */
    Level fresh;
    CHECK(level_load(&fresh, 0));
    CHECK(!reachable_in(&fresh, '@', (Vec2) {0, 0}, false));
}

int main(void)
{
    test_the_jump_arc_is_worth_building_levels_on();
    test_every_row_is_exactly_level_w();
    test_only_known_glyphs();
    test_row_zero_is_a_ceiling();
    test_load_finds_the_markers();
    test_boss_level_and_ordinary_levels_do_not_drift();
    test_out_of_range_loads_are_refused();
    test_tile_lookup_at_the_edges();
    test_difficulty_rises();
    test_the_run_is_long_enough();
    test_every_level_can_be_finished();
    test_the_reachability_check_can_fail();

    return test_report("levels");
}
