/*
 * spawn.h -- putting enemies and pickups into the arena.
 *
 * Split out of main.c because it is the part of the loop with a rule that
 * must never be broken: nothing may appear on top of the player. Keeping it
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

/* Empties the arena -- every enemy and pickup gone. */
void spawn_clear_arena(Run *r);

/*
 * Collects everything currently in the arena as boxes a new spawn must keep
 * away from. The player is first and always present.
 */
int spawn_gather_occupied(const Run *r, Rect *out, int capacity);

/*
 * Tries to add one enemy. Does nothing when the stage's limit is reached,
 * when no slot is free, or when the arena has nowhere fair left -- that
 * last case is a real one, and waiting a frame is correct where dropping an
 * enemy on the player is not. Returns true if one appeared.
 */
bool spawn_enemy(Run *r);

/* The same for a pickup. Pickups avoid the player too: one appearing under
 * their feet would be a free point rather than something to go and get. */
bool spawn_pickup(Run *r);

/* The boss, at the start of a boss stage. Its HP is the stage's pickup
 * quota, so the quota and the fight are the same thing. */
bool spawn_boss(Run *r);

#endif /* TOP_DOWN_SPAWN_H */
