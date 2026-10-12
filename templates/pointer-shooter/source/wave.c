#include "wave.h"

#include "config.h"

#define D PATTERN_BIT(PATTERN_DRIFT)
#define W PATTERN_BIT(PATTERN_WEAVE)
#define V PATTERN_BIT(PATTERN_DIVE)
#define O PATTERN_BIT(PATTERN_ORBIT)
#define S PATTERN_BIT(PATTERN_STRAFE)

/*
 * Which patterns each wave is allowed to spawn, wave 1 first.
 *
 * Two rules shape this table, and test_wave.c enforces both: no two waves
 * share a set, and every wave introduces at least one pattern the wave
 * before it did not use. That is what "new movement patterns every wave"
 * means in practice -- escalating numbers alone would just be the same wave
 * played faster, which is exactly the toy the REAL-GAME BAR rules out.
 *
 * Boss waves (every BOSS_EVERY) list the patterns their escort trickle uses;
 * the boss itself always moves on PATTERN_BOSS.
 */
static const unsigned WAVE_PATTERNS[] = {
    /*  1 */ D,
    /*  2 */ D | W,
    /*  3 */ W | V,
    /*  4 */ D | W | V,
    /*  5 */ D | O, /* boss */
    /*  6 */ W | O,
    /*  7 */ V | O,
    /*  8 */ D | W | O,
    /*  9 */ V | S,
    /* 10 */ W | S, /* boss */
    /* 11 */ O | S,
    /* 12 */ D | V | S,
    /* 13 */ W | V | O,
    /* 14 */ D | O | S,
    /* 15 */ V | O | S, /* boss */
    /* 16 */ D | W | S,
    /* 17 */ D | W | V | S,
    /* 18 */ W | V | O | S,
    /* 19 */ D | V | O | S,
    /* 20 */ D | W | V | O | S, /* boss, and everything at once */
};

#undef D
#undef W
#undef V
#undef O
#undef S

#define SCHEDULE_LENGTH ((int) (sizeof(WAVE_PATTERNS) / sizeof(*WAVE_PATTERNS)))

static int clamp_wave(int wave)
{
    if (wave < 1) {
        return 1;
    }
    if (wave > WAVE_COUNT) {
        return WAVE_COUNT;
    }
    return wave;
}

static int clamp_int(int v, int lo, int hi)
{
    if (v < lo) {
        return lo;
    }
    return v > hi ? hi : v;
}

int wave_schedule_length(void)
{
    return SCHEDULE_LENGTH;
}

bool wave_is_boss(int wave)
{
    return (clamp_wave(wave) % BOSS_EVERY) == 0;
}

unsigned wave_patterns(int wave)
{
    const int w = clamp_wave(wave);

    /* The schedule is indexed by wave, so a WAVE_COUNT raised without
     * extending the table would read past the end. Fall back to the last
     * row rather than doing that; wave_schedule_length() plus the test
     * beside it is what stops the mismatch existing in the first place. */
    const int row = (w <= SCHEDULE_LENGTH) ? w : SCHEDULE_LENGTH;

    return WAVE_PATTERNS[row - 1] & ~PATTERN_BIT(PATTERN_BOSS);
}

PatternId wave_pick_pattern(int wave, int roll)
{
    const unsigned allowed = wave_patterns(wave);
    int count = 0;

    for (int p = 0; p < PATTERN_BOSS; p++) {
        if (allowed & PATTERN_BIT(p)) {
            count++;
        }
    }

    /* An empty row would be a typo in the table above, not a game state.
     * Drift is the one pattern every wave can cope with. */
    if (count == 0) {
        return PATTERN_DRIFT;
    }

    /* Walk the allowed patterns and take the (roll % count)-th. Stepping
     * through them in order means consecutive spawns cycle the available
     * patterns instead of landing on the same one twice by chance. */
    if (roll < 0) {
        roll = -roll;
    }
    int wanted = roll % count;

    for (int p = 0; p < PATTERN_BOSS; p++) {
        if ((allowed & PATTERN_BIT(p)) == 0) {
            continue;
        }
        if (wanted == 0) {
            return (PatternId) p;
        }
        wanted--;
    }

    return PATTERN_DRIFT; /* unreachable: count > 0 guarantees a hit above */
}

WaveSpec wave_spec(int wave)
{
    const int w = clamp_wave(wave);
    const int step = w - 1;
    WaveSpec s;

    s.wave = w;
    s.is_boss = (w % BOSS_EVERY) == 0;

    s.speed = TARGET_SPEED_BASE + TARGET_SPEED_PER_WAVE * (float) step;

    s.size = TARGET_SIZE_BASE - TARGET_SIZE_SHRINK * (float) step;
    if (s.size < TARGET_SIZE_MIN) {
        s.size = TARGET_SIZE_MIN;
    }

    s.spawn_frames = clamp_int(SPAWN_FRAMES_BASE - SPAWN_FRAMES_QUICKEN * step,
                               SPAWN_FRAMES_MIN, SPAWN_FRAMES_BASE);

    s.max_alive = clamp_int(MAX_ALIVE_BASE + step / MAX_ALIVE_EVERY,
                            MAX_ALIVE_BASE, MAX_ALIVE_CAP);

    s.round_frames = (ROUND_SECONDS_BASE + ROUND_SECONDS_PER_WAVE * step) *
                     FRAMES_PER_SECOND;

    if (s.is_boss) {
        /* One kill clears a boss wave: the boss. Escorts keep arriving and
         * still cost a life if they get past, but they are pressure, not a
         * quota -- being made to shoot down twenty escorts before the boss
         * would read as the wave not responding to you. */
        s.targets = 1;
        s.boss_hp = BOSS_HP_BASE + BOSS_HP_PER_BOSS * ((w / BOSS_EVERY) - 1);
        s.round_frames += BOSS_ROUND_BONUS_SECONDS * FRAMES_PER_SECOND;
    } else {
        s.targets = TARGETS_BASE + TARGETS_PER_WAVE * step;
        s.boss_hp = 0;
    }

    s.patterns = wave_patterns(w);
    return s;
}

int wave_total_round_seconds(void)
{
    int total = 0;

    for (int w = 1; w <= WAVE_COUNT; w++) {
        total += wave_spec(w).round_frames / FRAMES_PER_SECOND;
    }
    return total;
}
