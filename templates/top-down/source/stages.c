#include "stages.h"

#include "config.h"

#define C ENEMY_BIT(ENEMY_CHASER)
#define D ENEMY_BIT(ENEMY_DRIFTER)
#define W ENEMY_BIT(ENEMY_WEAVER)
#define S ENEMY_BIT(ENEMY_SPRINTER)
#define O ENEMY_BIT(ENEMY_ORBITER)

/*
 * Which enemy types each stage may spawn, stage 1 first.
 *
 * Two rules shape this table and test_stages.c enforces both: no two stages
 * share a set, and every stage introduces at least one type the stage before
 * it did not use. That is what "stages advance with new enemy types" means
 * in practice -- escalating numbers alone would be the same stage played
 * faster, which is exactly the toy the REAL-GAME BAR rules out.
 *
 * Boss stages (every BOSS_EVERY) list what their escorts use; the boss
 * itself always moves on ENEMY_BOSS.
 */
static const unsigned STAGE_TYPES[] = {
    /*  1 */ C,
    /*  2 */ C | D,
    /*  3 */ D | W, /* boss */
    /*  4 */ C | W,
    /*  5 */ W | S,
    /*  6 */ C | S, /* boss */
    /*  7 */ S | O,
    /*  8 */ C | D | O,
    /*  9 */ W | S | O, /* boss */
    /* 10 */ C | D | W,
    /* 11 */ C | D | S | O,
    /* 12 */ C | D | W | S | O, /* boss, and everything at once */
};

#undef C
#undef D
#undef W
#undef S
#undef O

#define SCHEDULE_LENGTH ((int) (sizeof(STAGE_TYPES) / sizeof(*STAGE_TYPES)))

static int clamp_stage(int stage)
{
    if (stage < 1) {
        return 1;
    }
    return stage > STAGE_COUNT ? STAGE_COUNT : stage;
}

static int clamp_int(int v, int lo, int hi)
{
    if (v < lo) {
        return lo;
    }
    return v > hi ? hi : v;
}

int stage_schedule_length(void)
{
    return SCHEDULE_LENGTH;
}

bool stage_is_boss(int stage)
{
    return (clamp_stage(stage) % BOSS_EVERY) == 0;
}

unsigned stage_types(int stage)
{
    const int s = clamp_stage(stage);

    /* The schedule is indexed by stage, so a STAGE_COUNT raised without
     * extending the table would read past the end. Fall back to the last row
     * rather than doing that; stage_schedule_length() plus the test beside it
     * is what stops the mismatch existing at all. */
    const int row = (s <= SCHEDULE_LENGTH) ? s : SCHEDULE_LENGTH;

    return STAGE_TYPES[row - 1] & ~ENEMY_BIT(ENEMY_BOSS);
}

EnemyType stage_pick_enemy(int stage, int roll)
{
    const unsigned allowed = stage_types(stage);
    int count = 0;

    for (int t = 0; t < ENEMY_BOSS; t++) {
        if (allowed & ENEMY_BIT(t)) {
            count++;
        }
    }

    /* An empty row would be a typo in the table above, not a game state.
     * A chaser is the one type every stage can cope with. */
    if (count == 0) {
        return ENEMY_CHASER;
    }

    if (roll < 0) {
        roll = -roll;
    }
    int wanted = roll % count;

    /* Walk the allowed types and take the (roll % count)-th, so consecutive
     * spawns cycle what is available instead of landing on the same type
     * twice by chance. */
    for (int t = 0; t < ENEMY_BOSS; t++) {
        if ((allowed & ENEMY_BIT(t)) == 0) {
            continue;
        }
        if (wanted == 0) {
            return (EnemyType) t;
        }
        wanted--;
    }

    return ENEMY_CHASER; /* unreachable: count > 0 guarantees a hit above */
}

StageSpec stage_spec(int stage)
{
    const int s = clamp_stage(stage);
    const int step = s - 1;
    StageSpec spec;

    spec.stage = s;
    spec.is_boss = (s % BOSS_EVERY) == 0;

    spec.pickups = PICKUPS_BASE + PICKUPS_PER_STAGE * step;

    spec.enemy_speed = ENEMY_SPEED_BASE + ENEMY_SPEED_PER_STAGE * (float) step;

    spec.spawn_frames =
        clamp_int(ENEMY_SPAWN_FRAMES_BASE - ENEMY_SPAWN_FRAMES_QUICKEN * step,
                  ENEMY_SPAWN_FRAMES_MIN, ENEMY_SPAWN_FRAMES_BASE);

    spec.max_enemies = clamp_int(MAX_ENEMIES_BASE + step / MAX_ENEMIES_EVERY,
                                 MAX_ENEMIES_BASE, MAX_ENEMIES_CAP);

    spec.stage_frames = (STAGE_SECONDS_BASE + STAGE_SECONDS_PER_STAGE * step) *
                        FRAMES_PER_SECOND;

    if (spec.is_boss) {
        /* The pickup quota IS the boss's HP: each pickup collected lands a
         * hit. One verb for the whole game, and the climax shows progress
         * rather than asking the player to learn something new. */
        spec.boss_hp = spec.pickups;
        spec.stage_frames += BOSS_SECONDS_BONUS * FRAMES_PER_SECOND;
    } else {
        spec.boss_hp = 0;
    }

    spec.types = stage_types(s);
    return spec;
}

int stage_total_seconds(void)
{
    int total = 0;

    for (int s = 1; s <= STAGE_COUNT; s++) {
        total += stage_spec(s).stage_frames / FRAMES_PER_SECOND;
    }
    return total;
}
