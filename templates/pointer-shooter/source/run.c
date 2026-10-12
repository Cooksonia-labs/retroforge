#include "run.h"

#include <stddef.h>

int run_combo_multiplier(const Run *r)
{
    const int extra = r->combo / COMBO_STEP;

    return 1 + (extra > COMBO_MAX ? COMBO_MAX : extra);
}

void run_add_score(Run *r, int points)
{
    /* Negative points are not a thing this game has, and letting one
     * through would be a silent way to lose a high score. */
    if (points <= 0) {
        return;
    }

    /*
     * Compare against the headroom instead of adding and then clamping. The
     * obvious version -- add into a `long` and clamp the total -- is wrong
     * on this target: powerpc-eabi's long is 32 bits, the same as int, so
     * it is not a wider type at all and a big enough award still overflows.
     * It overflows to a NEGATIVE number, sails past a `> HISCORE_SCORE_MAX`
     * test, and the player's score goes backwards.
     *
     * This form cannot overflow for any score already within the range and
     * any positive award, whatever the width of int.
     */
    if (points > HISCORE_SCORE_MAX - r->score) {
        r->score = HISCORE_SCORE_MAX;
        return;
    }
    r->score += points;
}

int run_alive_targets(const Run *r)
{
    int n = 0;

    for (int i = 0; i < MAX_TARGETS; i++) {
        if (r->targets[i].alive) {
            n++;
        }
    }
    return n;
}

const Target *run_find_boss(const Run *r)
{
    for (int i = 0; i < MAX_TARGETS; i++) {
        if (r->targets[i].alive && r->targets[i].is_boss) {
            return &r->targets[i];
        }
    }
    return NULL;
}

int run_targets_left(const Run *r)
{
    const int left = r->spec.targets - r->destroyed;

    return left < 0 ? 0 : left;
}

int run_seconds_left(const Run *r)
{
    return r->round_timer > 0 ? r->round_timer / FRAMES_PER_SECOND : 0;
}
