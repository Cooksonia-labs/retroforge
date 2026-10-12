/*
 * physics.h -- gravity, the jump, and running into things.
 *
 * The whole simulation, as plain float arithmetic over the constants in
 * config.h. No console dependency and no <math.h>, so `make test` checks it
 * in a second instead of through an emulator -- which matters more here
 * than anywhere else in the template, because tile collision is where a
 * platformer's real bugs live and an emulator is a miserable debugger for
 * "I fell through the floor once".
 *
 *     Player p;
 *     player_spawn(&p, level.start);
 *     const StepEvents ev = player_step(&p, &level, input);
 *     if (ev.hit_hazard) { lose_a_life(); }
 *
 * player_step() returns what HAPPENED rather than acting on it, so the
 * rules live in main.c and this file stays a function of its inputs.
 */

#ifndef PLATFORMER_PHYSICS_H
#define PLATFORMER_PHYSICS_H

#include "collide.h"
#include "levels.h"
#include "sprite.h"

typedef struct {
    bool left;         /* held this frame */
    bool right;        /* held this frame */
    bool jump_pressed; /* went down THIS frame -- not held */
    bool jump_held;    /* still down, for the variable-height cut */
} PlayerInput;

typedef struct {
    Sprite body;
    bool on_ground;
    bool facing_left;
    int coyote;      /* frames of jump grace left after leaving an edge */
    int jump_buffer; /* frames a jump pressed early stays valid */
    int hurt;        /* frames of invulnerability left */
} Player;

/*
 * What one step did. Everything here is an event, not a state: the caller
 * reacts to it and the next step reports afresh.
 */
typedef struct {
    int coins;         /* coins collected during this step */
    bool hit_hazard;   /* touched an 'X' (or was told it was hurt) */
    bool reached_exit; /* touched the 'E' */
    bool landed;       /* became grounded this step, for a sound */
    bool jumped;       /* left the ground this step, for a sound */
    bool fell_out;     /* fell below the level -- a pit kill */
} StepEvents;

/* Places the player at `at` (the top-left of a tile), standing still. */
void player_spawn(Player *p, Vec2 at);

/*
 * One frame. Applies input, gravity and collision, then reports what
 * happened. Collision is resolved ONE AXIS AT A TIME -- see physics.c for
 * why doing both at once is what makes a player snag on flat floors.
 */
StepEvents player_step(Player *p, Level *l, PlayerInput in);

/* Where the camera should sit for this player, clamped so it never shows
 * past the ends of the level. */
float camera_for(const Player *p, float screen_w);

#endif /* PLATFORMER_PHYSICS_H */
