/*
 * stages.h -- what stage N asks of the player.
 *
 * The difficulty curve is arithmetic over config.h plus one table: which
 * enemy types each stage may spawn. A pure function, so the curve is checked
 * by `make test` rather than discovered by playing to stage 9.
 *
 *     const StageSpec s = stage_spec(stage);
 *     if (s.is_boss) { spawn_boss(s.boss_hp); }
 *
 * No console dependency at all -- the same arrangement as collide.h.
 */

#ifndef TOP_DOWN_STAGES_H
#define TOP_DOWN_STAGES_H

#include <stdbool.h>

/*
 * How an enemy moves. The first five are ordinary enemies; ENEMY_BOSS
 * belongs to the one big enemy on a boss stage and is never handed out by
 * stage_pick_enemy().
 */
typedef enum {
    ENEMY_CHASER = 0, /* straight at the player */
    ENEMY_DRIFTER,    /* accelerates toward them and overshoots */
    ENEMY_WEAVER,     /* homes with a lateral swing */
    ENEMY_SPRINTER,   /* waits, then dashes in a straight line */
    ENEMY_ORBITER,    /* circles at a radius, closing slowly */
    ENEMY_BOSS,       /* large, slow, relentless; boss stages only */
    ENEMY_TYPE_COUNT
} EnemyType;

#define ENEMY_BIT(t) (1u << (unsigned) (t))

typedef struct {
    int stage;         /* 1..STAGE_COUNT, clamped */
    int pickups;       /* needed to clear; also the boss's HP on a boss stage */
    int max_enemies;   /* allowed in the arena at once */
    int spawn_frames;  /* frames between enemy spawns */
    int stage_frames;  /* the stage clock */
    float enemy_speed; /* pixels per frame for ordinary enemies */
    bool is_boss;
    int boss_hp;    /* 0 when !is_boss */
    unsigned types; /* bitmask of EnemyType, built with ENEMY_BIT */
} StageSpec;

/* Stages outside 1..STAGE_COUNT clamp into range rather than returning a
 * zeroed spec: a caller that slipped off the end should get the hardest
 * stage, never an unclearable one with no pickups in it. */
StageSpec stage_spec(int stage);

bool stage_is_boss(int stage);

/* Which ordinary types stage N may spawn. ENEMY_BOSS is masked out. */
unsigned stage_types(int stage);

/*
 * Picks one allowed type for stage N. `roll` is any non-negative number --
 * a spawn counter does fine, which keeps the game deterministic and the
 * types evenly spread rather than clumping the way rand() does.
 */
EnemyType stage_pick_enemy(int stage, int roll);

/* Length of the type schedule. Exists so a test can fail loudly when
 * STAGE_COUNT changes and the schedule is not extended to match. */
int stage_schedule_length(void);

/* Total seconds on the clock across a full run -- the REAL-GAME BAR's
 * "fifteen minutes" as a number a test can assert on. */
int stage_total_seconds(void);

#endif /* TOP_DOWN_STAGES_H */
