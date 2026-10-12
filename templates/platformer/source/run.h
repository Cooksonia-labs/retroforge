/*
 * run.h -- everything that is true about the run in progress.
 *
 * One struct, owned by main.c, passed const to anything that only wants to
 * look at it (hud.c). The handful of functions here are the arithmetic the
 * rules and the HUD both need, so they live with the data rather than in
 * either caller -- and being plain C, they land in `make test` too.
 *
 * Same shape as pointer-shooter's run.h on purpose: Prompt 15 writes one
 * catalog over both templates, and two templates built the same way are far
 * cheaper to document than two snowflakes.
 */

#ifndef PLATFORMER_RUN_H
#define PLATFORMER_RUN_H

#include "boss.h"
#include "config.h"
#include "hiscore.h"
#include "levels.h"
#include "physics.h"

typedef struct {
    float screen_w, screen_h;
    float camera_x;

    Level level;
    Player player;
    Boss boss;

    int lives;
    int score;
    int coins_taken; /* in the level being played */
    int timer;       /* frames left on this level's clock */
    int banner;      /* frames the "LEVEL n" caption stays up */

    int best_score;
    int best_level;
    bool save_available; /* false when nothing will take a write */
    bool new_record;
    bool won;

    int fps;
} Run;

/*
 * Adds points, clamped to HISCORE_SCORE_MAX.
 *
 * Compares against the headroom rather than adding and clamping: on
 * powerpc-eabi `long` is 32 bits, the same as int, so widening does not
 * help and a big enough award overflows to a NEGATIVE number, sails past a
 * `> max` test, and the score goes backwards. This form cannot overflow at
 * either width. See the same note in pointer-shooter's run.c.
 */
void run_add_score(Run *r, int points);

/* Whole seconds left on the clock; never negative. */
int run_seconds_left(const Run *r);

/* True once every coin in the level has been collected -- the optional
 * goal, worth ALL_COINS_BONUS. */
bool run_all_coins_taken(const Run *r);

/* 1-based, for the HUD: "LEVEL 3 / 7". */
int run_level_number(const Run *r);

#endif /* PLATFORMER_RUN_H */
