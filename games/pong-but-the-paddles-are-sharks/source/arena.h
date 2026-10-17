/*
 * arena.h -- the pool, its two halves, and finding somewhere fair to put a
 * shark.
 *
 * All plain arithmetic with no console dependency:
 *
 *   - the pool rectangle, which is the screen inset by config.h's margins
 *     and below the HUD. Its left edge is your goal line and its right edge
 *     is the pod's; sprite_clamp_to() from common/ does the bounding.
 *   - the two waters. Your shark may only swim in a lane along your own goal
 *     line, and the pod may only swim in theirs, so neither side can simply
 *     park on top of the other's goal. The water between them is nobody's,
 *     and is where a rally is won or lost.
 *   - arena_free_spot(), which is the most load-bearing function here. A
 *     shark that appears on the ball takes a rally the player was winning
 *     with nothing on screen to explain it, so a new one has to appear
 *     SPAWN_CLEARANCE away from the ball and from every shark already in.
 */

#ifndef SHARK_PONG_ARENA_H
#define SHARK_PONG_ARENA_H

#include <stdbool.h>

#include "collide.h"
#include "config.h"
#include "sprite.h"

/* The pool: the screen inset by ARENA_MARGIN, below the HUD. */
Rect arena_make(float screen_w, float screen_h);

/* The lane along your goal line that your shark may swim in. */
Rect arena_player_lane(Rect pool);

/* The pod's water, along theirs. */
Rect arena_rival_water(Rect pool);

/*
 * Finds a spot of `size` wholly inside `water` and at least SPAWN_CLEARANCE
 * from the centre of every rect in `avoid`.
 *
 * `seq` seeds the search, so a run is reproducible -- deliberately not
 * rand(), because a spawn you cannot reproduce is a spawn you cannot debug.
 *
 * Returns false when SPAWN_ATTEMPTS placements all failed, which crowded
 * water can genuinely cause. The caller must then NOT spawn: giving up is
 * correct, dropping the shark onto the ball is not. On false, *out is left
 * untouched.
 */
bool arena_free_spot(Rect water, const Rect *avoid, int avoid_count, float size,
                     int seq, Vec2 *out);

/* True when two boxes are touching. Thin wrapper over collide.h so callers
 * read as intent rather than as geometry. */
bool arena_touching(Rect a, Rect b);

#endif /* SHARK_PONG_ARENA_H */
