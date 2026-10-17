/*
 * enemy.h -- the things that come after you.
 *
 * Five homing behaviours plus the boss, as plain float arithmetic over
 * config.h with no console dependency and no <math.h> -- so `make test`
 * checks every one of them in a millisecond instead of through an emulator.
 *
 *     Enemy e;
 *     enemy_spawn(&e, SHARK_WEAVER, at, spec.shark_speed, seq, 1);
 *     enemy_step(&e, player_centre, arena);
 *     if (enemy_touches(&e, player_box)) { lose_a_life(); }
 *
 * Only enemy_colour() knows anything about looks, and even that returns a
 * plain 0xRRGGBBAA so this file stays host-buildable.
 */

#ifndef TOP_DOWN_ENEMY_H
#define TOP_DOWN_ENEMY_H

#include <stdbool.h>

#include "arena.h"
#include "collide.h"
#include "config.h"
#include "sprite.h"
#include "stages.h"

typedef struct {
    Sprite body;
    SharkType type;
    bool alive;
    float speed;  /* pixels per frame, from the stage spec */
    int age;      /* frames since it spawned -- the clock behaviours run on */
    float phase;  /* 0..1 offset so two of a kind never move in lockstep */
    float orbit;  /* ORBITER's angle, in turns; unused by the others */
    float radius; /* ORBITER's current distance; unused by the others */
    int hp;       /* the boss's; 1 for everything else */
    int max_hp;
} Enemy;

/* `seq` seeds the phase, so two enemies of a kind spawned together do not
 * move as one. Deliberately not rand(): a run plays out the same twice. */
void enemy_spawn(Enemy *e, SharkType type, Vec2 at, float speed, int seq,
                 int hp);

/*
 * One frame of movement toward `target` (the player's centre), kept inside
 * `arena`. Every behaviour closes the distance over time -- an enemy that
 * cannot reach the player is scenery -- but each one gets there differently
 * enough to be read at a glance.
 */
void enemy_step(Enemy *e, Vec2 target, Rect water);

/* True when the enemy is touching the box. */
bool enemy_touches(const Enemy *e, Rect box);

/* Applies one hit. Returns true if that killed it. Only the boss has more
 * than one hit in it. */
bool enemy_hit(Enemy *e);

/* 0xRRGGBBAA by type, so a player learns what a shape does from its
 * colour. */
unsigned enemy_colour(const Enemy *e);

#endif /* TOP_DOWN_ENEMY_H */
