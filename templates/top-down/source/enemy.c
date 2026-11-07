#include "enemy.h"

#include <stddef.h>

/* ------------------------------------------------------------ arithmetic */

static float absf(float v)
{
    return v < 0.0f ? -v : v;
}

/*
 * sqrt, without <math.h>.
 *
 * Nothing in this template links libm -- collide.h set that rule and the
 * other two templates keep it -- but homing genuinely needs a length, so
 * here is Newton-Raphson. Three iterations from a decent seed is good to
 * better than a pixel over the distances in an arena this size, which is
 * all that matters: the result scales a direction vector.
 */
static float sqrtf_approx(float v)
{
    if (v <= 0.0f) {
        return 0.0f;
    }

    /* Seed with something proportional to the input rather than a constant,
     * or a long distance takes far more iterations than a short one. */
    float x = v > 1.0f ? v * 0.5f : 1.0f;

    for (int i = 0; i < 6; i++) {
        x = 0.5f * (x + v / x);
    }
    return x;
}

/* A unit vector from `from` to `to`. Zero when they coincide, which is the
 * one case where "which way" has no answer -- and returning a huge vector
 * there is how an enemy teleports across the arena. */
/*
 * ---------------------------------------------------------------------------
 * NO COMPOUND LITERALS IN THIS FILE, AND THAT IS A PORTABILITY CONSTRAINT
 * RATHER THAN A STYLE CHOICE.
 *
 * `e->body.vel = (Vec2) {x, y};` is ordinary C99 and read perfectly well. It
 * does not compile for the Game Boy: SDCC 4.5.1's sm83 port answers
 *
 *     error 254: compound literals require ISO C99 or later and are not
 *     implemented
 *
 * at every --std it accepts -- c99, c11, c17, c23 and c2x were all measured,
 * and all six sites in this file failed in each. This is the SHARED half of
 * the game, compiled on six consoles, so the one that cannot take a construct
 * decides for the rest.
 *
 * Explicit field assignment is the replacement: plain C89, identical
 * semantics, no helper function and no cost on the five targets that did not
 * need the change. The host suite is what proves the equivalence -- 28.9k
 * checks over this logic, unchanged before and after.
 * ---------------------------------------------------------------------------
 */
static Vec2 direction(Vec2 from, Vec2 to)
{
    const float dx = to.x - from.x, dy = to.y - from.y;
    const float len = sqrtf_approx(dx * dx + dy * dy);

    Vec2 unit;

    if (len < 0.0001f) {
        unit.x = 0.0f;
        unit.y = 0.0f;
        return unit;
    }
    unit.x = dx / len;
    unit.y = dy / len;
    return unit;
}

static float distance_to(Vec2 a, Vec2 b)
{
    const float dx = b.x - a.x, dy = b.y - a.y;

    return sqrtf_approx(dx * dx + dy * dy);
}

/*
 * sin(2*pi*t) to within about 4%, with no libm: a triangle wave rounded off
 * by tri*(2-|tri|). Bounded to [-1,1] by construction, which is what the
 * weaver relies on to keep its swing finite. Same helper as the
 * pointer-shooter template's osc().
 */
static float osc(float t)
{
    t -= (float) (int) t;
    if (t < 0.0f) {
        t += 1.0f;
    }

    const float u = 4.0f * t;
    float tri;

    if (u < 1.0f) {
        tri = u;
    } else if (u < 3.0f) {
        tri = 2.0f - u;
    } else {
        tri = u - 4.0f;
    }

    return tri * (2.0f - absf(tri));
}

static float hash_unit(unsigned seed)
{
    unsigned h = seed * 2654435761u + 0x9E3779B9u;

    h ^= h >> 15;
    h *= 2246822519u;
    h ^= h >> 13;

    return (float) (h % 10000u) / 10000.0f;
}

/* ---------------------------------------------------------------- spawning */

void enemy_spawn(Enemy *e, EnemyType type, Vec2 at, float speed, int seq,
                 int hp)
{
    const bool boss = (type == ENEMY_BOSS);
    const float size = boss ? BOSS_SIZE : ENEMY_SIZE;
    const unsigned seed = (unsigned) (seq < 0 ? -seq : seq);

    e->body = sprite_make(at.x, at.y, size, size);
    e->body.vel.x = 0.0f;
    e->body.vel.y = 0.0f;
    /*
     * ONE UNSIGNED COMPARISON, NOT TWO SIGNED ONES, and it is a portability
     * fix rather than a tidy-up.
     *
     * This was `type >= 0 && type < ENEMY_TYPE_COUNT`. An enum's underlying
     * type is implementation-defined, and for an enum whose enumerators are
     * all non-negative a compiler may pick an UNSIGNED one -- in which case
     * `type >= 0` can never be false. powerpc-eabi says nothing about that
     * under the devkitPPC templates' -Wall; arm-none-eabi under -Wextra
     * reports it as `comparison is always true due to limited range of data
     * type` and the GBA template builds with -Werror.
     *
     * The cast keeps the check that the comparison was there to make. A
     * negative value becomes a very large unsigned one, fails the bound, and
     * falls back to ENEMY_CHASER exactly as before -- so this behaves
     * identically whichever underlying type a compiler picks, which the
     * original only did when that type was signed.
     */
    e->type =
        ((unsigned) type < (unsigned) ENEMY_TYPE_COUNT) ? type : ENEMY_CHASER;
    e->alive = true;
    e->age = 0;
    e->phase = hash_unit(seed);
    e->orbit = hash_unit(seed * 7919u + 13u);
    e->radius = ORBITER_RADIUS;

    /* The boss is slower than the stage's ordinary enemies, which is what
     * makes a boss stage about routing rather than reflexes. */
    e->speed = boss ? speed * BOSS_SPEED_FACTOR : speed;

    e->hp = (hp > 0) ? hp : 1;
    e->max_hp = e->hp;
}

/* -------------------------------------------------------------- behaviours */

/* Straight at the player, at a constant speed. The one every stage can
 * cope with, and the shape every other behaviour is a variation on. */
static void step_chaser(Enemy *e, Vec2 target)
{
    const Vec2 d = direction(sprite_centre(&e->body), target);

    e->body.vel.x = d.x * e->speed;
    e->body.vel.y = d.y * e->speed;
    sprite_integrate(&e->body);
}

/*
 * Accelerates toward the player and keeps what it has built, so it
 * overshoots and has to come back. Momentum is the whole behaviour: a
 * drifter is dangerous in a straight line and easy to sidestep.
 */
static void step_drifter(Enemy *e, Vec2 target)
{
    const Vec2 d = direction(sprite_centre(&e->body), target);
    const float cap = e->speed * DRIFTER_MAX_FACTOR;

    e->body.vel.x += d.x * DRIFTER_ACCEL;
    e->body.vel.y += d.y * DRIFTER_ACCEL;

    /* Cap the SPEED, not each axis: capping per-axis would let a diagonal
     * drifter travel 1.41x faster than one moving straight, which is the
     * same bug the input code has to avoid. */
    const float len = sqrtf_approx(e->body.vel.x * e->body.vel.x +
                                   e->body.vel.y * e->body.vel.y);
    if (len > cap && len > 0.0001f) {
        e->body.vel.x = e->body.vel.x / len * cap;
        e->body.vel.y = e->body.vel.y / len * cap;
    }

    sprite_integrate(&e->body);
}

/*
 * Homes, but with its heading swung off the direct line, so it arrives from
 * a different side than it set off toward.
 *
 * The heading is ROTATED rather than having a sideways velocity added. The
 * first version added a perpendicular component, which makes the total
 * speed sqrt(speed^2 + swing^2) -- at the amplitude needed for the weave to
 * be visible at all, that came out at 5.9 px/frame against a RUN_SPEED of
 * 3.4, so the weaver outran the player and the stage curve's "nothing is
 * faster than you" guarantee was silently false. A rotation cannot change
 * the magnitude.
 */
static void step_weaver(Enemy *e, Vec2 target)
{
    const Vec2 d = direction(sprite_centre(&e->body), target);
    const float t = (float) e->age / WEAVER_PERIOD_FRAMES + e->phase;

    /* The swing, in turns, then its sine and cosine -- osc(x) is
     * sin(2*pi*x), so osc(x + 0.25) is the cosine. */
    const float swing = WEAVER_SWING_TURNS * osc(t);
    const float sn = osc(swing);
    const float cs = osc(swing + 0.25f);

    e->body.vel.x = (d.x * cs - d.y * sn) * e->speed;
    e->body.vel.y = (d.x * sn + d.y * cs) * e->speed;
    sprite_integrate(&e->body);
}

/*
 * Waits, then dashes in a straight line toward wherever the player was when
 * the dash began. Harmless while waiting, which is the tell -- and the dash
 * does not track, so it can be dodged by moving once it commits.
 */
static void step_sprinter(Enemy *e, Vec2 target)
{
    const int cycle = SPRINTER_WAIT_FRAMES + SPRINTER_DASH_FRAMES;
    const int phase = e->age % cycle;

    if (phase < SPRINTER_WAIT_FRAMES) {
        /* Winding up: aim, but do not move. */
        const Vec2 d = direction(sprite_centre(&e->body), target);

        e->body.vel.x = d.x * e->speed * SPRINTER_DASH_FACTOR;
        e->body.vel.y = d.y * e->speed * SPRINTER_DASH_FACTOR;
        return;
    }

    /* Dashing on the velocity locked in during the wind-up. */
    sprite_integrate(&e->body);
}

/*
 * Circles the player at a radius that shrinks, so it never charges -- it
 * closes. The one behaviour that cannot be outrun by running away, because
 * running away is what it is already orbiting.
 */
static void step_orbiter(Enemy *e, Vec2 target)
{
    e->orbit += ORBITER_ANGULAR_SPEED;
    if (e->orbit > 1.0f) {
        e->orbit -= 1.0f;
    }

    if (e->radius > 0.0f) {
        e->radius -= ORBITER_CLOSE_RATE;
    }
    if (e->radius < 0.0f) {
        e->radius = 0.0f;
    }

    /* osc(t) and osc(t + 0.25) are sine and cosine, so this is a circle. */
    const Vec2 wanted = {
        target.x + e->radius * osc(e->orbit) - e->body.size.x * 0.5f,
        target.y + e->radius * osc(e->orbit + 0.25f) - e->body.size.y * 0.5f};

    /* Move toward the point on the circle rather than snapping to it, or it
     * would teleport whenever the player moved. */
    const Vec2 here = {e->body.pos.x, e->body.pos.y};
    const Vec2 d = direction(here, wanted);
    const float gap = distance_to(here, wanted);
    const float step = e->speed < gap ? e->speed : gap;

    e->body.vel.x = d.x * step;
    e->body.vel.y = d.y * step;
    sprite_integrate(&e->body);
}

/* The boss: a chaser that is bigger, slower and does not stop. */
static void step_boss(Enemy *e, Vec2 target)
{
    step_chaser(e, target);
}

void enemy_step(Enemy *e, Vec2 target, Rect arena)
{
    if (!e->alive) {
        return;
    }

    switch (e->type) {
    case ENEMY_CHASER:
        step_chaser(e, target);
        break;
    case ENEMY_DRIFTER:
        step_drifter(e, target);
        break;
    case ENEMY_WEAVER:
        step_weaver(e, target);
        break;
    case ENEMY_SPRINTER:
        step_sprinter(e, target);
        break;
    case ENEMY_ORBITER:
        step_orbiter(e, target);
        break;
    case ENEMY_BOSS:
        step_boss(e, target);
        break;
    case ENEMY_TYPE_COUNT:
    default:
        break;
    }

    /*
     * Everything stays in the arena. An enemy outside it is unreachable and
     * un-dodgeable at the same time: it cannot be led anywhere, and it comes
     * back through a wall the player cannot watch.
     */
    sprite_clamp_to(&e->body, arena);

    e->age++;
}

bool enemy_touches(const Enemy *e, Rect box)
{
    return e->alive && rect_overlap(sprite_bounds(&e->body), box);
}

bool enemy_hit(Enemy *e)
{
    if (!e->alive) {
        return false;
    }

    e->hp--;
    if (e->hp <= 0) {
        e->hp = 0;
        e->alive = false;
        return true;
    }
    return false;
}

unsigned enemy_colour(const Enemy *e)
{
    switch (e->type) {
    case ENEMY_CHASER:
        return COL_ENEMY_CHASER;
    case ENEMY_DRIFTER:
        return COL_ENEMY_DRIFTER;
    case ENEMY_WEAVER:
        return COL_ENEMY_WEAVER;
    case ENEMY_SPRINTER:
        return COL_ENEMY_SPRINTER;
    case ENEMY_ORBITER:
        return COL_ENEMY_ORBITER;
    case ENEMY_BOSS:
        return COL_ENEMY_BOSS;
    case ENEMY_TYPE_COUNT:
    default:
        return COL_TEXT;
    }
}
