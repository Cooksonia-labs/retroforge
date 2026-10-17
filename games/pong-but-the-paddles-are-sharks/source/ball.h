/*
 * ball.h -- the float both sides are biting, and the only thing that scores.
 *
 * Plain float arithmetic over config.h: no console headers, no <math.h>, so
 * the bounce and the bite angle are ordinary C that reads the same on a
 * laptop as on the console.
 *
 *     ball_serve(&ball, pool, spec.ball_speed, SERVE_AT_PLAYER, seq);
 *     ball_step(&ball, pool);
 *     if (ball_bite(&ball, sprite_bounds(&player), +1)) { thud(); }
 *     const int goal = ball_crossed(&ball, pool);
 *
 * Top and bottom of the pool are walls, so only the vertical component ever
 * bounces. Left and right are goals: the ball is MEANT to leave through
 * them, which is why nothing here clamps it horizontally.
 */

#ifndef SHARK_PONG_BALL_H
#define SHARK_PONG_BALL_H

#include <stdbool.h>

#include "collide.h"
#include "config.h"
#include "sprite.h"

/* Which way a serve is aimed. Serving at whoever was just scored on gives
 * them the first touch, which is the fair way round. */
#define SERVE_AT_PLAYER (-1)
#define SERVE_AT_POD (1)

typedef struct {
    Sprite body;
    bool live;       /* false while it hangs at the middle before a serve */
    int serve_timer; /* frames until it launches */
    int bite_cool;   /* frames before another bite can register */
    float pace;      /* horizontal speed; every bite adds a little */
    float launch_vx; /* the velocity the serve will start with */
    float launch_vy;
    int bites; /* bites this rally -- the HUD counts them */
} Ball;

/*
 * Parks the ball at the middle of the pool and sets it to launch SERVE_FRAMES
 * later, toward SERVE_AT_PLAYER or SERVE_AT_POD at `pace` pixels a frame.
 *
 * `seq` seeds the serve angle, so a run plays out the same way twice --
 * deliberately not rand(), because a serve you cannot reproduce is a serve
 * you cannot argue with.
 */
void ball_serve(Ball *b, Rect pool, float pace, int toward, int seq);

/* One frame: the serve countdown, the movement, and the wall bounce. */
void ball_step(Ball *b, Rect pool);

/* -1 when it has left through your goal line, +1 through the pod's, 0 while
 * it is still in play. Fully past the line, not merely touching it, so a goal
 * is something the player watches happen. */
int ball_crossed(const Ball *b, Rect pool);

/*
 * A bite from `jaws`, sending the ball `toward` (-1 left, +1 right). Returns
 * false -- changing nothing -- unless the ball is live, out of its bite
 * cooldown, actually overlapping the jaws, and travelling TOWARD them.
 *
 * The angle comes from where along the jaws it struck, capped at BALL_VY_MAX:
 * nose-tip bites are steep, mid-body bites are flat, and nothing can leave
 * steeper than a shark can swim.
 */
bool ball_bite(Ball *b, Rect jaws, int toward);

#endif /* SHARK_PONG_BALL_H */
