/*
 * stealth.h -- how lit you are, and how long you can stand it.
 *
 * TWO SEPARATE THINGS, AND CONFLATING THEM IS THE MISTAKE THIS FILE AVOIDS.
 *
 *   EXPOSURE is instantaneous: how visible the courier is right now, from the
 *   lamps near it and whether it is crouched. It is a property of a position.
 *
 *   The METER is a memory: it rises while the watchman can see an exposed
 *   courier and falls while it cannot. It is a property of a run.
 *
 * A game with only the first has no tension -- you are caught or you are not,
 * with no window to get out of the light. A game with only the second cannot
 * explain itself to the player, because the HUD has nothing to show except a
 * bar that moves for reasons nobody can see. The starter needs both, and the
 * HUD draws both.
 *
 * THE RISE AND FALL ARE ASYMMETRIC, and that pair of constants is the single
 * most important thing about how this plays. Rising faster than it falls means
 * a glance across a lamplit floor is survivable and standing in one is not.
 * The other way round reads as a game that forgives nothing and then forgets
 * instantly, which is worse than either extreme.
 *
 * EXPOSURE IS A SUM OVER LAMPS, not a maximum. Standing between two lamps is
 * worse than standing beside one, which is what makes the level's lamp
 * placement the level design rather than decoration -- and what makes the dark
 * lane between the first two lamps a route instead of an accident.
 *
 * No console dependency, so a whole run can be simulated frame by frame by
 * `make test`. On this machine that is the only place the curve gets checked.
 */

#ifndef STEALTH_3D_STEALTH_H
#define STEALTH_3D_STEALTH_H

#include "collide3.h"
#include "level.h"

/* The meter, in [0, 1]. At 1 the courier has been caught. */
typedef struct {
    float meter;

    /* What the last update computed, kept for the HUD so it does not have to
     * recompute the same sum to draw it. */
    float exposure;
    bool seen;
} Stealth;

void stealth_reset(Stealth *s);

/*
 * How lit a point is, in [0, 1].
 *
 * `ambient` is what total darkness still contributes -- not zero, because a
 * courier who is perfectly invisible outside a lamp's circle makes the whole
 * game a map of circles, and a watchman looking straight at you from two
 * metres should see you regardless of the lighting.
 *
 * `crouch_scale` multiplies the result when crouched.
 */
float stealth_exposure_at(Vec3 at, const Lamp *lamps, int count, float radius,
                          float brightness, float ambient, bool crouched,
                          float crouch_scale);

/*
 * One frame of the meter.
 *
 * `seen` is the watchman's answer, `exposure` is this position's. The meter
 * rises only when BOTH are true: a courier in full light that nobody is
 * looking at is safe, and a courier in a watchman's cone standing in the dark
 * is too. That conjunction is the game.
 *
 * `rise_frames` and `fall_frames` are how many frames a full traverse takes in
 * each direction, from config.h -- expressed as frame counts rather than as
 * per-frame deltas because "caught in eight tenths of a second" is a sentence
 * somebody can reason about and "0.0208 per frame" is not.
 */
void stealth_step(Stealth *s, bool seen, float exposure, float seen_threshold,
                  int rise_frames, int fall_frames);

/* True once the meter is full. Separate from the meter so the fail state has
 * one definition and the HUD and the game loop cannot disagree about it. */
bool stealth_caught(const Stealth *s);

#endif /* STEALTH_3D_STEALTH_H */
