/*
 * target.h -- the things you shoot, and how they move.
 *
 * Built on common/sprite.h, so position and size come from there and the
 * hitboxes come from common/collide.h. Everything in this file is float
 * arithmetic with no console dependency and no <math.h>; only target_draw()
 * needs GRRLIB and it sits behind #ifdef GEKKO, exactly as sprite.c does.
 * That is what lets `make test` check six movement patterns in a second
 * instead of through an emulator.
 *
 *     Target t = target_spawn(&spec, arena, spawn_number);
 *     target_update(&t, arena);
 *     if (target_escaped(&t, arena)) { lose_a_life(); }
 *
 *     const int hit = shot_resolve(targets, MAX_TARGETS, crosshair);
 *     if (hit >= 0 && target_hit(&targets[hit])) { it_died(); }
 */

#ifndef POINTER_SHOOTER_TARGET_H
#define POINTER_SHOOTER_TARGET_H

#include "collide.h"
#include "sprite.h"
#include "wave.h"

#ifdef GEKKO
#include <grrlib.h>
#endif

typedef struct {
    Sprite sprite;
    PatternId pattern;
    bool alive;
    bool is_boss;
    int hp;     /* hits remaining; 1 for an ordinary target */
    int max_hp; /* for drawing the boss's health bar */
    int age;    /* frames since it spawned -- the clock every pattern runs on */
    int flash;  /* frames of hit-flash left */
    float speed;    /* pixels per frame, from the wave spec */
    float phase;    /* 0..1 offset so two targets never move in lockstep */
    float lane;     /* the pattern's reference x: weave lane, orbit centre */
    float centre_y; /* orbit's sinking centre; unused by other patterns */
} Target;

/* The playfield: the screen inset by config.h's margins, below the HUD. */
Rect arena_make(float screen_w, float screen_h);

/*
 * Spawns an ordinary target on the given pattern. `seq` is the spawn number
 * and seeds the placement, so a run is reproducible and two targets in a row
 * never land in the same lane. Deliberately not rand(): a bug you cannot
 * reproduce is a bug you cannot fix.
 *
 * The pattern is a parameter rather than being picked in here because a
 * target's starting velocity depends on it -- a caller that set `pattern`
 * afterwards would get a weave's standing start driving a strafe, which is a
 * target that never moves. Use wave_pick_pattern() to choose one.
 * PATTERN_BOSS is not an ordinary target's to have and falls back to
 * PATTERN_DRIFT; target_spawn_boss() is how a boss is made.
 */
Target target_spawn(const WaveSpec *spec, Rect arena, PatternId pattern,
                    int seq);

/* Spawns the wave's boss, centred in the band it patrols. */
Target target_spawn_boss(const WaveSpec *spec, Rect arena);

/* One frame of movement for whichever pattern this target has. */
void target_update(Target *t, Rect arena);

/*
 * True once the target has fallen clear of the bottom of the arena. Only
 * the bottom edge counts: patterns keep targets within the arena sideways,
 * and a boss never descends at all.
 */
bool target_escaped(const Target *t, Rect arena);

/* Applies one hit. Returns true if that killed it. */
bool target_hit(Target *t);

/* 0xRRGGBBAA for this target, by pattern -- so the player learns what a
 * shape is going to do from its colour. */
unsigned target_colour(const Target *t);

/*
 * Which target the crosshair is on, or -1 for a miss. When boxes overlap the
 * one whose centre is nearest the crosshair wins; an exact tie goes to the
 * lower index, so the result never depends on array order changing.
 */
int shot_resolve(const Target *targets, int count, Vec2 point);

#ifdef GEKKO
void target_draw(const Target *t);
#endif

#endif /* POINTER_SHOOTER_TARGET_H */
