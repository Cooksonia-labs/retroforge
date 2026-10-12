/*
 * wave.h -- what wave N asks of the player.
 *
 * The difficulty curve is arithmetic over the constants in config.h plus one
 * table: which movement patterns each wave is allowed to spawn. Keeping it
 * all in a pure function means the curve is checked by `make test` rather
 * than discovered by playing to wave 17 in an emulator.
 *
 *     const WaveSpec w = wave_spec(wave);
 *     if (w.is_boss) { spawn_boss(w.boss_hp); }
 *
 * No console dependency at all -- see collide.h for the same arrangement.
 */

#ifndef POINTER_SHOOTER_WAVE_H
#define POINTER_SHOOTER_WAVE_H

#include <stdbool.h>

/*
 * How a target moves. The first five are ordinary targets; PATTERN_BOSS
 * belongs to the one big target on a boss wave and is never handed out by
 * wave_pick_pattern().
 */
typedef enum {
    PATTERN_DRIFT = 0, /* straight line, bounces off the side walls */
    PATTERN_WEAVE,     /* weaves left and right while descending */
    PATTERN_DIVE,      /* accelerating straight descent */
    PATTERN_ORBIT,     /* circles a point that itself drifts downward */
    PATTERN_STRAFE,    /* fast horizontal run, wrapping at the sides */
    PATTERN_BOSS,      /* zigzags and teleports; boss only */
    PATTERN_COUNT
} PatternId;

#define PATTERN_BIT(p) (1u << (unsigned) (p))

typedef struct {
    int wave;          /* 1..WAVE_COUNT, clamped */
    int targets;       /* kills needed to clear; 1 on a boss wave (the boss) */
    int max_alive;     /* targets allowed on screen at once */
    int spawn_frames;  /* frames between spawns */
    int round_frames;  /* the wave clock */
    float speed;       /* pixels per frame along the pattern */
    float size;        /* target width and height, in pixels */
    bool is_boss;      /* a boss leads this wave */
    int boss_hp;       /* hits to kill it; 0 when !is_boss */
    unsigned patterns; /* bitmask of PatternId, built with PATTERN_BIT */
} WaveSpec;

/* Waves outside 1..WAVE_COUNT clamp into range rather than returning a
 * zeroed spec: a caller that slipped off the end should hand the player the
 * hardest wave, never an unclearable one with no targets in it. */
WaveSpec wave_spec(int wave);

bool wave_is_boss(int wave);

/* Which ordinary patterns wave N may spawn. PATTERN_BOSS is masked out. */
unsigned wave_patterns(int wave);

/*
 * Picks one allowed pattern for wave N. `roll` is any non-negative number --
 * a spawn counter does fine, which keeps the game deterministic and the
 * patterns evenly spread rather than clumping the way rand() does.
 */
PatternId wave_pick_pattern(int wave, int roll);

/* Length of the pattern schedule. Exists so a test can fail loudly when
 * WAVE_COUNT is changed and the schedule is not extended to match. */
int wave_schedule_length(void);

/* Total seconds on the clock across a full run -- the REAL-GAME BAR's
 * "fifteen minutes" expressed as a number a test can assert on. */
int wave_total_round_seconds(void);

#endif /* POINTER_SHOOTER_WAVE_H */
