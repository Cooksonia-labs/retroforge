/*
 * arena.h -- the playfield, and finding somewhere safe to put things.
 *
 * Two jobs, both plain arithmetic with no console dependency:
 *
 *   - the arena rectangle, which is the screen inset by config.h's margins
 *     and below the HUD. sprite_clamp_to() from common/ does the bounding.
 *   - arena_free_spot(), which is the most load-bearing function in this
 *     template. An enemy that appears on top of the player is an
 *     unavoidable life loss with nothing on screen to explain it, so a new
 *     thing has to appear SPAWN_CLEARANCE away from the player and from
 *     everything already in the arena.
 *
 * Pickups live here too, because a pickup is a spot in the arena and
 * nothing else.
 */

#ifndef TOP_DOWN_ARENA_H
#define TOP_DOWN_ARENA_H

#include <stdbool.h>

#include "collide.h"
#include "config.h"
#include "sprite.h"

typedef struct {
    Sprite body;
    bool active;
} Pickup;

/* The playfield: the screen inset by ARENA_MARGIN, below the HUD. */
Rect arena_make(float screen_w, float screen_h);

/*
 * Finds a spot of `size` wholly inside the arena and at least
 * SPAWN_CLEARANCE from the centre of every rect in `avoid`.
 *
 * `seq` seeds the search, so a run is reproducible -- deliberately not
 * rand(), because a spawn you cannot reproduce is a spawn you cannot debug.
 *
 * Returns false when SPAWN_ATTEMPTS placements all failed, which a crowded
 * arena can genuinely cause. The caller must then NOT spawn: giving up is
 * correct, dropping the thing on the player is not. On false, *out is left
 * untouched.
 */
bool arena_free_spot(Rect arena, const Rect *avoid, int avoid_count, float size,
                     int seq, Vec2 *out);

/* True when two boxes are touching. Thin wrapper over collide.h so callers
 * read as intent rather than as geometry. */
bool arena_touching(Rect a, Rect b);

#endif /* TOP_DOWN_ARENA_H */
