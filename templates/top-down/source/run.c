#include "run.h"

#include <stddef.h>

void run_add_score(Run *r, int points)
{
    /* Negative points are not a thing this game has, and letting one
     * through would be a silent way to lose a high score. */
    if (points <= 0) {
        return;
    }

    if (points > HISCORE_SCORE_MAX - r->score) {
        r->score = HISCORE_SCORE_MAX;
        return;
    }
    r->score += points;
}

int run_multiplier(const Run *r)
{
    const int extra = r->streak / STREAK_STEP;

    return 1 + (extra > STREAK_MAX ? STREAK_MAX : extra);
}

int run_seconds_left(const Run *r)
{
    return r->timer > 0 ? r->timer / FRAMES_PER_SECOND : 0;
}

int run_remaining(const Run *r)
{
    const int left = r->spec.pickups - r->taken;

    return left < 0 ? 0 : left;
}

int run_live_enemies(const Run *r)
{
    int n = 0;

    for (int i = 0; i < MAX_ENEMY_SLOTS; i++) {
        if (r->enemies[i].alive) {
            n++;
        }
    }
    return n;
}

const Enemy *run_find_boss(const Run *r)
{
    for (int i = 0; i < MAX_ENEMY_SLOTS; i++) {
        if (r->enemies[i].alive && r->enemies[i].type == ENEMY_BOSS) {
            return &r->enemies[i];
        }
    }
    return NULL;
}
