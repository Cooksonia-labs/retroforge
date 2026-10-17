/*
 * stages.h -- what round N asks of the player.
 *
 * The difficulty curve is arithmetic over config.h plus one table: which
 * rival behaviours each round may send in. A pure function, so the curve can
 * be read in a minute rather than discovered by playing to round 9.
 *
 *     const StageSpec s = stage_spec(round);
 *     if (s.is_boss) { spawn_apex(s.apex_hp); }
 *
 * No console dependency at all -- the same arrangement as collide.h.
 */

#ifndef SHARK_PONG_STAGES_H
#define SHARK_PONG_STAGES_H

#include <stdbool.h>

/*
 * How a rival shark swims at the ball. The first five are the ordinary pod;
 * SHARK_APEX belongs to the one huge shark on an apex round and is never
 * handed out by stage_pick_shark().
 */
typedef enum {
    SHARK_TRACKER = 0, /* noses straight at the ball */
    SHARK_GLIDER,      /* builds speed toward it and overshoots */
    SHARK_WEAVER,      /* closes with its heading swaying off the line */
    SHARK_LUNGER,      /* tracks, then lunges where the ball was */
    SHARK_CIRCLER,     /* circles the ball at a shrinking radius */
    SHARK_APEX,        /* huge, slow, relentless; apex rounds only */
    SHARK_TYPE_COUNT
} SharkType;

#define SHARK_BIT(t) (1u << (unsigned) (t))

typedef struct {
    int stage;        /* 1..STAGE_COUNT, clamped */
    int goals;        /* to win the round -- and the apex's HP on an apex one */
    int max_sharks;   /* rivals allowed in their water at once */
    int spawn_frames; /* frames between rivals arriving */
    int stage_frames; /* the round clock */
    float shark_speed; /* pixels per frame for an ordinary rival */
    float ball_speed;  /* the pace a serve starts at */
    bool is_boss;
    int apex_hp;    /* 0 when !is_boss */
    unsigned types; /* bitmask of SharkType, built with SHARK_BIT */
} StageSpec;

/* Rounds outside 1..STAGE_COUNT clamp into range rather than returning a
 * zeroed spec: a caller that slipped off the end should get the hardest
 * round, never an unwinnable one with no goals in it. */
StageSpec stage_spec(int stage);

bool stage_is_boss(int stage);

/* Which ordinary behaviours round N may send in. SHARK_APEX is masked out. */
unsigned stage_types(int stage);

/*
 * Picks one allowed behaviour for round N. `roll` is any non-negative number
 * -- a spawn counter does fine, which keeps the game deterministic and the
 * pod varied rather than clumping the way rand() does.
 */
SharkType stage_pick_shark(int stage, int roll);

/* Length of the behaviour schedule. Exists so a mismatch with STAGE_COUNT is
 * something a reader can check rather than something the game reads past. */
int stage_schedule_length(void);

/* Total seconds on the clock across a full run -- the "more than fifteen
 * minutes before it repeats" bar as a number. */
int stage_total_seconds(void);

#endif /* SHARK_PONG_STAGES_H */
