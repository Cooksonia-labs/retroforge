/*
 * run.h -- everything that is true about the run in progress.
 *
 * One struct, owned by main.c, passed const to anything that only wants to
 * look at it (hud.c). Without it the HUD would need a getter per field, or
 * the drawing would have to live in main.c next to the rules -- and that is
 * how a 640-line main.c happens.
 *
 * The handful of functions here are the arithmetic the rules and the HUD
 * both need, so they live with the data rather than in either caller. They
 * are plain C with no console dependency, which also puts them in
 * `make test`.
 */

#ifndef POINTER_SHOOTER_RUN_H
#define POINTER_SHOOTER_RUN_H

#include "config.h"
#include "hiscore.h"
#include "target.h"
#include "wave.h"

typedef struct {
    /* The screen, and the playfield inside it. */
    float screen_w, screen_h;
    Rect arena;

    /* Where the player is pointing. Plain floats rather than libogc's ir_t,
     * so this header stays readable on a laptop. */
    bool pointer_valid;
    float pointer_x, pointer_y;

    WaveSpec spec;
    Target targets[MAX_TARGETS];

    int lives;
    int score;
    int combo;       /* consecutive hits; one miss resets it */
    int destroyed;   /* kills counting towards clearing this wave */
    int spawn_seq;   /* every spawn of the run, so lanes and patterns vary */
    int spawn_timer; /* frames until the next arrival */
    int round_timer; /* frames left on the wave clock */

    int banner_timer; /* frames the "WAVE n" caption stays up */
    int shot_cooldown;
    int muzzle_flash;

    int best_score;
    int best_wave;
    bool save_available; /* false when nothing will take a write */
    bool new_record;
    bool won;

    int fps;
} Run;

/* 1 + one per COMBO_STEP consecutive hits, capped at COMBO_MAX. */
int run_combo_multiplier(const Run *r);

/*
 * Adds points, clamped to HISCORE_SCORE_MAX. The clamp is not cosmetic: a score
 * the save format refuses would fail to save at the exact moment it was
 * worth saving.
 */
void run_add_score(Run *r, int points);

int run_alive_targets(const Run *r);

/* The wave's boss while it lives, or NULL -- on a boss wave before it dies,
 * and on every ordinary wave. */
const Target *run_find_boss(const Run *r);

/* Kills still needed to clear the wave; never negative. */
int run_targets_left(const Run *r);

/* Whole seconds left on the wave clock. */
int run_seconds_left(const Run *r);

#endif /* POINTER_SHOOTER_RUN_H */
