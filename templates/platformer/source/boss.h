/*
 * boss.h -- the fight at the end.
 *
 * Stomp it from above five times. Touch it from the side and it costs a
 * life. Classic, and classic for a reason: it needs no new verb, so the
 * climax tests the jump the player has been learning for six levels
 * instead of teaching something new in the last two minutes.
 *
 *     boss_spawn(&boss, level.boss_start);
 *     const BossEvents ev = boss_step(&boss, &player, &level);
 *
 * Pure float arithmetic like physics.c, so the whole fight is host-tested.
 * Only boss_draw() needs GRRLIB and it lives in hud.c, not here.
 */

#ifndef PLATFORMER_BOSS_H
#define PLATFORMER_BOSS_H

#include "physics.h"

typedef struct {
    Sprite body;
    int hp;
    int max_hp;
    int stun;         /* frames of stun left; harmless while stunned */
    float left_bound; /* patrol limits, in pixels */
    float right_bound;
    bool alive;
} Boss;

typedef struct {
    bool stomped;     /* took a hit this step */
    bool killed;      /* that hit was the last one */
    bool hurt_player; /* caught the player from the side */
} BossEvents;

void boss_spawn(Boss *b, Vec2 at);

/*
 * One frame of the fight: patrol, then resolve contact with the player.
 *
 * A stomp needs the player to be FALLING and to be above the boss's middle.
 * Without both, a player walking into the side at the same height registers
 * as a stomp and the fight is won by running at it.
 */
BossEvents boss_step(Boss *b, Player *p, const Level *l);

#endif /* PLATFORMER_BOSS_H */
