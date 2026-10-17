/*
 * spawn.h -- putting rival sharks into their water.
 *
 * Split out of main.c because it is the part of the loop with a rule that
 * must never be broken: nothing may appear on top of the ball. Keeping it
 * here, operating on a Run *, makes that rule testable end to end rather
 * than only at the arena_free_spot() level -- the unit test proves the
 * placer CAN keep its distance, and test_spawn.c proves the game actually
 * asks it to, with the real occupied list.
 *
 * Plain C, no console dependency, so all of it is in `make test`.
 */

#ifndef TOP_DOWN_SPAWN_H
#define TOP_DOWN_SPAWN_H

#include "run.h"

/* Empties the pool -- every rival shark gone. */
void spawn_clear_arena(Run *r);

/*
 * Collects everything currently in the pool as boxes a new spawn must keep
 * away from. The ball is first and always present.
 */
int spawn_gather_occupied(const Run *r, Rect *out, int capacity);

/*
 * Tries to send in one rival shark. Does nothing when the round's limit is
 * reached, when no slot is free, or when their water has nowhere fair left
 * -- that last case is a real one, and waiting a frame is correct where
 * dropping a shark onto the ball is not. Returns true if one appeared.
 */
bool spawn_enemy(Run *r);

/* The apex shark, at the start of an apex round. Its HP is the round's goal
 * target, so the target and the fight are the same thing. */
bool spawn_boss(Run *r);

#endif /* TOP_DOWN_SPAWN_H */
