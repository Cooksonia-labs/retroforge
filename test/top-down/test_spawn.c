/*
 * test_spawn.c -- spawning, end to end, on the host.
 *
 *     make test
 *
 * test_arena.c proves arena_free_spot() CAN keep its distance. This proves
 * the game actually asks it to, with the real occupied list, over whole
 * simulated stages.
 *
 * That gap is where the bug would live. The placer could be perfect and
 * the spawn code could still hand it an avoid list with the player
 * missing -- and the symptom would be an enemy appearing on top of the
 * player once every few stages, which reads as the game cheating and is
 * almost impossible to reproduce on purpose.
 */

#include "arena.h"
#include "config.h"
#include "enemy.h"
#include "run.h"
#include "spawn.h"
#include "stages.h"
#include "test_util.h"

#include <stddef.h>
#include <string.h>

static Run run_at_stage(int stage)
{
    Run r;

    memset(&r, 0, sizeof(r));
    /* From config.h rather than literals: this file is compiled against both
     * the 640x480 Wii config and the 320x240 PS1 one, and hard-coded figures
     * made the PS1 run of it a test of the Wii's arena. See the note on
     * SCREEN_W in test_arena.c. */
    r.screen_w = (float) SCREEN_WIDTH;
    r.screen_h = (float) SCREEN_HEIGHT;
    r.arena = arena_make(r.screen_w, r.screen_h);
    r.spec = stage_spec(stage);
    r.lives = LIVES_START;
    r.timer = r.spec.stage_frames;
    r.player = sprite_make(r.arena.x + r.arena.w * 0.5f - PLAYER_SIZE * 0.5f,
                           r.arena.y + r.arena.h * 0.5f - PLAYER_SIZE * 0.5f,
                           PLAYER_SIZE, PLAYER_SIZE);
    return r;
}

static float centre_gap_sq(Rect a, Rect b)
{
    const float dx = (a.x + a.w * 0.5f) - (b.x + b.w * 0.5f);
    const float dy = (a.y + a.h * 0.5f) - (b.y + b.h * 0.5f);

    return dx * dx + dy * dy;
}

/*
 * The clearance rule applies AT SPAWN TIME, and only then.
 *
 * The first version of this file checked every live enemy on every frame
 * and failed 5181 times -- correctly, because enemies homing in and
 * reaching the player is the entire game. An enemy two pixels away is a
 * life about to be lost fairly; an enemy that APPEARED two pixels away is
 * a life lost unfairly. Only the second is a bug, so only the newly
 * spawned entity is checked.
 */
static void check_new_enemy_is_clear(const Run *r, const bool *was_alive,
                                     const char *when)
{
    const Rect player = sprite_bounds(&r->player);
    const float clearance_sq = SPAWN_CLEARANCE * SPAWN_CLEARANCE;

    for (int i = 0; i < MAX_ENEMY_SLOTS; i++) {
        if (was_alive[i] || !r->enemies[i].alive) {
            continue;
        }
        CHECK_MSG(centre_gap_sq(sprite_bounds(&r->enemies[i].body), player) >=
                      clearance_sq - 0.5f,
                  when);
    }
}

static void check_new_pickup_is_clear(const Run *r, const bool *was_active,
                                      const char *when)
{
    const Rect player = sprite_bounds(&r->player);
    const float clearance_sq = SPAWN_CLEARANCE * SPAWN_CLEARANCE;

    for (int i = 0; i < PICKUPS_ON_SCREEN; i++) {
        if (was_active[i] || !r->pickups[i].active) {
            continue;
        }
        CHECK_MSG(centre_gap_sq(sprite_bounds(&r->pickups[i].body), player) >=
                      clearance_sq - 0.5f,
                  when);
    }
}

/* Spawns, then checks whatever actually appeared. */
static void spawn_enemy_and_check(Run *r, const char *when)
{
    bool was[MAX_ENEMY_SLOTS];

    for (int i = 0; i < MAX_ENEMY_SLOTS; i++) {
        was[i] = r->enemies[i].alive;
    }
    spawn_enemy(r);
    check_new_enemy_is_clear(r, was, when);
}

static void spawn_pickup_and_check(Run *r, const char *when)
{
    bool was[PICKUPS_ON_SCREEN];

    for (int i = 0; i < PICKUPS_ON_SCREEN; i++) {
        was[i] = r->pickups[i].active;
    }
    spawn_pickup(r);
    check_new_pickup_is_clear(r, was, when);
}

static void test_the_occupied_list_always_has_the_player(void)
{
    Run r = run_at_stage(1);
    Rect occupied[MAX_ENEMY_SLOTS + PICKUPS_ON_SCREEN + 1];

    /*
     * The entry that must never be missing. Everything else in the arena is
     * a nicety -- two enemies overlapping is untidy -- but an enemy on the
     * player costs a life that could not be avoided.
     */
    int n = spawn_gather_occupied(&r, occupied,
                                  (int) (sizeof(occupied) / sizeof(*occupied)));
    CHECK_MSG(n >= 1, "the list is never empty: the player is always in it");

    const Rect player = sprite_bounds(&r.player);
    CHECK_MSG(occupied[0].x == player.x && occupied[0].y == player.y,
              "the player must be the FIRST entry, so a truncated list "
              "still contains them");

    /* It grows with the arena's contents. */
    enemy_spawn(&r.enemies[0], ENEMY_CHASER, (Vec2) {100.0f, 100.0f}, 2.0f, 1,
                1);
    r.pickups[0].body = sprite_make(200.0f, 200.0f, PICKUP_SIZE, PICKUP_SIZE);
    r.pickups[0].active = true;

    n = spawn_gather_occupied(&r, occupied,
                              (int) (sizeof(occupied) / sizeof(*occupied)));
    CHECK(n == 3);

    /* A capacity too small must not write past the end, and must still
     * include the player. */
    Rect one[1];
    CHECK(spawn_gather_occupied(&r, one, 1) == 1);
    CHECK(one[0].x == player.x);

    /* Nonsense arguments are refused rather than crashing. */
    CHECK(spawn_gather_occupied(&r, NULL, 4) == 0);
    CHECK(spawn_gather_occupied(&r, occupied, 0) == 0);
}

static void test_a_whole_stage_never_spawns_on_the_player(void)
{
    /*
     * Simulate every stage: spawn on the real timers, step the enemies, and
     * check the clearance after every spawn. This is the end-to-end version
     * of test_arena.c's unit check.
     */
    for (int stage = 1; stage <= STAGE_COUNT; stage++) {
        Run r = run_at_stage(stage);

        if (r.spec.is_boss) {
            bool none[MAX_ENEMY_SLOTS] = {false};
            CHECK_MSG(spawn_boss(&r), "a boss stage must get its boss");
            check_new_enemy_is_clear(&r, none,
                                     "the boss spawned on the player");
        }

        for (int frame = 0; frame < 4000; frame++) {
            if (frame % r.spec.spawn_frames == 0) {
                spawn_enemy_and_check(
                    &r, "an enemy spawned within a clearance of the player");
            }
            if (frame % PICKUP_SPAWN_FRAMES == 0) {
                spawn_pickup_and_check(
                    &r, "a pickup spawned within a clearance of the player");
            }

            /* The enemies close in, which is what makes later spawns hard
             * to place -- a static player and static enemies would never
             * exercise a crowded arena. */
            const Vec2 centre = sprite_centre(&r.player);
            for (int i = 0; i < MAX_ENEMY_SLOTS; i++) {
                enemy_step(&r.enemies[i], centre, r.arena);
            }
        }
    }
}

static void test_the_stage_limits_are_respected(void)
{
    for (int stage = 1; stage <= STAGE_COUNT; stage++) {
        Run r = run_at_stage(stage);

        /* Hammer the spawner far harder than the timers ever would. */
        for (int i = 0; i < 200; i++) {
            spawn_enemy(&r);
            spawn_pickup(&r);
        }

        const int enemies = run_live_enemies(&r);
        int pickups = 0;
        for (int i = 0; i < PICKUPS_ON_SCREEN; i++) {
            if (r.pickups[i].active) {
                pickups++;
            }
        }

        /* On a boss stage the boss occupies a slot, so the ordinary-enemy
         * count is still bounded by the stage's figure. */
        CHECK_MSG(enemies <= r.spec.max_enemies,
                  "the arena must never hold more enemies than the stage "
                  "allows");
        CHECK_MSG(pickups <= PICKUPS_ON_SCREEN,
                  "nor more pickups than PICKUPS_ON_SCREEN");
        CHECK(enemies <= MAX_ENEMY_SLOTS);

        /* And it fills up rather than starving: a spawner that mostly
         * failed would leave a stage with no pressure and no pickups. */
        CHECK_MSG(enemies == r.spec.max_enemies,
                  "the spawner must actually reach the stage's limit");
        CHECK_MSG(pickups == PICKUPS_ON_SCREEN, "and fill the arena's pickups");
    }
}

static void test_a_crowded_arena_refuses_rather_than_cheating(void)
{
    /*
     * The control, and it took two attempts to make REACHABLE.
     *
     * First attempt packed the arena with enemies. That cannot work: the
     * occupied list is bounded by MAX_ENEMY_SLOTS, and blocking a 612x404
     * arena at one clearance of spacing needs about 35 boxes. So through
     * real game state arena_free_spot() essentially never fails for an
     * enemy -- the refusal path is DEFENSIVE, and a mutation that replaced
     * it with "drop the enemy on the player" survived untouched, because
     * nothing ever took that branch.
     *
     * Shrinking the arena reaches it. An arena barely larger than one
     * enemy, with the player in it, has nowhere a clearance away.
     */
    Run r = run_at_stage(1);

    r.arena = (Rect) {0.0f, 0.0f, ENEMY_SIZE + 4.0f, ENEMY_SIZE + 4.0f};
    r.player = sprite_make(0.0f, 0.0f, PLAYER_SIZE, PLAYER_SIZE);
    r.spec.max_enemies = MAX_ENEMY_SLOTS;

    const int before = run_live_enemies(&r);
    CHECK_MSG(!spawn_enemy(&r),
              "with nowhere a clearance from the player, the spawner must "
              "refuse");
    CHECK_MSG(run_live_enemies(&r) == before,
              "and must not have placed anything");

    CHECK_MSG(!spawn_pickup(&r), "the same for a pickup");
    for (int i = 0; i < PICKUPS_ON_SCREEN; i++) {
        CHECK(!r.pickups[i].active);
    }

    /*
     * And the OTHER refusal: every slot taken. The stage limit is lifted
     * first, because otherwise run_live_enemies() >= max_enemies returns
     * false before the slot check is ever consulted -- which is how a
     * mutation of that check survived the first round too.
     */
    Run full = run_at_stage(STAGE_COUNT);

    /*
     * ABOVE the slot count, not equal to it. At exactly MAX_ENEMY_SLOTS the
     * first gate -- run_live_enemies() >= max_enemies -- is already true
     * with every slot filled, so it returns before the slot check is
     * consulted and a mutation of that check survives. Shadowed guards are
     * untested guards.
     */
    full.spec.max_enemies = MAX_ENEMY_SLOTS + 5;

    for (int i = 0; i < MAX_ENEMY_SLOTS; i++) {
        enemy_spawn(&full.enemies[i], ENEMY_CHASER,
                    (Vec2) {full.arena.x + (float) (i * 5), full.arena.y}, 2.0f,
                    i, 1);
    }
    CHECK(run_live_enemies(&full) == MAX_ENEMY_SLOTS);
    CHECK_MSG(!spawn_enemy(&full),
              "with every slot taken the spawner must report failure");
    CHECK(run_live_enemies(&full) == MAX_ENEMY_SLOTS);

    CHECK_MSG(!spawn_boss(&full),
              "and a boss cannot be placed with no slot either");
}

static void test_clearing_the_arena_empties_it(void)
{
    Run r = run_at_stage(6);

    CHECK(spawn_boss(&r));
    for (int i = 0; i < 20; i++) {
        spawn_enemy(&r);
        spawn_pickup(&r);
    }
    CHECK(run_live_enemies(&r) > 0);

    spawn_clear_arena(&r);

    CHECK_MSG(run_live_enemies(&r) == 0, "clearing removes every enemy");
    CHECK_MSG(run_find_boss(&r) == NULL, "including the boss");
    for (int i = 0; i < PICKUPS_ON_SCREEN; i++) {
        CHECK_MSG(!r.pickups[i].active, "and every pickup");
    }
}

static void test_the_boss_gets_the_stages_quota_as_hp(void)
{
    for (int stage = BOSS_EVERY; stage <= STAGE_COUNT; stage += BOSS_EVERY) {
        Run r = run_at_stage(stage);

        CHECK(r.spec.is_boss);
        CHECK(spawn_boss(&r));

        const Enemy *boss = run_find_boss(&r);
        CHECK(boss != NULL);
        if (boss != NULL) {
            /* The quota and the fight are the same thing, so the player can
             * read their progress off the pickup counter. */
            CHECK_MSG(boss->hp == r.spec.pickups,
                      "the boss's HP is the stage's pickup quota");
            CHECK(boss->max_hp == r.spec.pickups);
            CHECK_NEAR(boss->body.size.x, BOSS_SIZE, 0.001);
        }
    }

    /* An ordinary stage has no boss to spawn. */
    Run plain = run_at_stage(1);
    CHECK(!plain.spec.is_boss);
    CHECK_MSG(!spawn_boss(&plain),
              "an ordinary stage must not get a boss -- spec.boss_hp is 0");
    CHECK(run_find_boss(&plain) == NULL);
}

int main(void)
{
    test_the_occupied_list_always_has_the_player();
    test_a_whole_stage_never_spawns_on_the_player();
    test_the_stage_limits_are_respected();
    test_a_crowded_arena_refuses_rather_than_cheating();
    test_clearing_the_arena_empties_it();
    test_the_boss_gets_the_stages_quota_as_hp();

    return test_report("top-down/spawn");
}
