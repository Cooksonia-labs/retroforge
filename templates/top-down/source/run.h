/*
 * run.h -- everything that is true about the run in progress.
 *
 * One struct, owned by main.c, passed const to anything that only looks at
 * it (hud.c). The functions are the arithmetic the rules and the HUD both
 * need, so they live with the data -- and being plain C, they land in
 * `make test` too.
 *
 * Same shape as the other two templates on purpose: Prompt 15 writes one
 * catalog over all three.
 */

#ifndef TOP_DOWN_RUN_H
#define TOP_DOWN_RUN_H

#include "arena.h"
#include "config.h"
#include "enemy.h"
#include "hiscore.h"
#include "sprite.h"
#include "stages.h"

typedef struct {
    float screen_w, screen_h;
    Rect arena;

    Sprite player;
    int hurt; /* frames of invulnerability left */

    StageSpec spec;
    Enemy enemies[MAX_ENEMY_SLOTS];
    Pickup pickups[PICKUPS_ON_SCREEN];

    int lives;
    int score;
    int taken;        /* pickups collected this stage */
    int streak;       /* consecutive pickups without a hit */
    int timer;        /* frames left on the stage clock */
    int banner;       /* frames the "STAGE n" caption stays up */
    int enemy_timer;  /* frames until the next enemy */
    int pickup_timer; /* frames until the next pickup */
    int spawn_seq;    /* every spawn of the run, so placement varies */

    int best_score;
    int best_stage;
    bool save_available;
    bool new_record;
    bool won;
    bool stick_present; /* a nunchuk was found at startup */

    int fps;
} Run;

/*
 * Adds points, clamped to HISCORE_SCORE_MAX.
 *
 * Compares against the headroom rather than widening to `long`: on
 * powerpc-eabi long is 32 bits, the same as int, so widening does not help
 * and a big enough award overflows to a NEGATIVE number, sails past a
 * `> max` test, and the score goes backwards. See CLAUDE.md.
 */
void run_add_score(Run *r, int points);

/* 1 + one per STREAK_STEP consecutive pickups, capped at STREAK_MAX. */
int run_multiplier(const Run *r);

/* Whole seconds left on the clock; never negative. */
int run_seconds_left(const Run *r);

/* Pickups still needed to clear the stage; never negative. */
int run_remaining(const Run *r);

/* How many enemies are alive. The spawn gate reads this. */
int run_live_enemies(const Run *r);

/* The stage's boss while it lives, or NULL. */
const Enemy *run_find_boss(const Run *r);

#endif /* TOP_DOWN_RUN_H */
