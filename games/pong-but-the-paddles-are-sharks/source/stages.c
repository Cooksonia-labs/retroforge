#include "stages.h"

#include "config.h"

#define T SHARK_BIT(SHARK_TRACKER)
#define G SHARK_BIT(SHARK_GLIDER)
#define W SHARK_BIT(SHARK_WEAVER)
#define L SHARK_BIT(SHARK_LUNGER)
#define R SHARK_BIT(SHARK_CIRCLER)

/*
 * Which rival behaviours each round may send in, round 1 first.
 *
 * Two rules shape this table: no two rounds share a set, and every round
 * introduces at least one behaviour the round before it did not use. That is
 * what "the pod learns" means in practice -- a faster ball alone would be the
 * same round played quicker, which is exactly the toy this is not meant to
 * be.
 *
 * Apex rounds (every BOSS_EVERY) list what their escorts use; the apex shark
 * itself always swims on SHARK_APEX.
 */
static const unsigned STAGE_TYPES[] = {
    /*  1 */ T,
    /*  2 */ T | G,
    /*  3 */ G | W, /* apex */
    /*  4 */ T | W,
    /*  5 */ W | L,
    /*  6 */ T | L, /* apex */
    /*  7 */ L | R,
    /*  8 */ T | G | R,
    /*  9 */ W | L | R, /* apex */
    /* 10 */ T | G | W,
    /* 11 */ T | G | L | R,
    /* 12 */ T | G | W | L | R, /* apex, and the whole pod at once */
};

#undef T
#undef G
#undef W
#undef L
#undef R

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

    /* The schedule is indexed by round, so a STAGE_COUNT raised without
     * extending the table would read past the end. Fall back to the last row
     * rather than doing that; stage_schedule_length() is how a reader checks
     * the two agree. */
    const int row = (s <= SCHEDULE_LENGTH) ? s : SCHEDULE_LENGTH;

    return STAGE_TYPES[row - 1] & ~SHARK_BIT(SHARK_APEX);
}

SharkType stage_pick_shark(int stage, int roll)
{
    const unsigned allowed = stage_types(stage);
    int count = 0;

    for (int t = 0; t < SHARK_APEX; t++) {
        if (allowed & SHARK_BIT(t)) {
            count++;
        }
    }

    /* An empty row would be a typo in the table above, not a game state. A
     * tracker is the one behaviour every round can cope with. */
    if (count == 0) {
        return SHARK_TRACKER;
    }

    if (roll < 0) {
        roll = -roll;
    }
    int wanted = roll % count;

    /* Walk the allowed behaviours and take the (roll % count)-th, so
     * consecutive arrivals cycle what is available instead of landing on the
     * same one twice by chance. */
    for (int t = 0; t < SHARK_APEX; t++) {
        if ((allowed & SHARK_BIT(t)) == 0) {
            continue;
        }
        if (wanted == 0) {
            return (SharkType) t;
        }
        wanted--;
    }

    return SHARK_TRACKER; /* unreachable: count > 0 guarantees a hit above */
}

StageSpec stage_spec(int stage)
{
    const int s = clamp_stage(stage);
    const int step = s - 1;
    StageSpec spec;

    spec.stage = s;
    spec.is_boss = (s % BOSS_EVERY) == 0;

    /* One more goal every GOALS_EVERY rounds rather than one per round: a
     * round is a race to this number from both ends, so it is twice as long
     * as it looks and grows twice as fast as it reads. */
    spec.goals = GOALS_BASE + step / GOALS_EVERY;

    spec.shark_speed = SHARK_SPEED_BASE + SHARK_SPEED_PER_STAGE * (float) step;
    spec.ball_speed = BALL_SPEED_BASE + BALL_SPEED_PER_STAGE * (float) step;

    spec.spawn_frames =
        clamp_int(SHARK_SPAWN_FRAMES_BASE - SHARK_SPAWN_FRAMES_QUICKEN * step,
                  SHARK_SPAWN_FRAMES_MIN, SHARK_SPAWN_FRAMES_BASE);

    spec.max_sharks = clamp_int(MAX_SHARKS_BASE + step / MAX_SHARKS_EVERY,
                                MAX_SHARKS_BASE, MAX_SHARKS_CAP);

    spec.stage_frames = (STAGE_SECONDS_BASE + STAGE_SECONDS_PER_STAGE * step) *
                        FRAMES_PER_SECOND;

    if (spec.is_boss) {
        /* The goal target IS the apex shark's HP: every goal you put past it
         * lands a hit. One verb for the whole game, and the climax shows
         * progress rather than asking the player to learn something new. */
        spec.apex_hp = spec.goals;
        spec.stage_frames += BOSS_SECONDS_BONUS * FRAMES_PER_SECOND;
    } else {
        spec.apex_hp = 0;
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
