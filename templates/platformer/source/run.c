#include "run.h"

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

int run_seconds_left(const Run *r)
{
    return r->timer > 0 ? r->timer / FRAMES_PER_SECOND : 0;
}

bool run_all_coins_taken(const Run *r)
{
    /* A level with no coins must not read as "all collected" the instant it
     * starts -- it would pay the bonus for doing nothing. levels.h is held
     * to having at least one coin per level, and this is the guard on that
     * holding true. */
    return r->level.coins_total > 0 && r->coins_taken >= r->level.coins_total;
}

int run_level_number(const Run *r)
{
    return r->level.index + 1;
}
