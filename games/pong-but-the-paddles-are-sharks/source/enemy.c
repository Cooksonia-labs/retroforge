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
static Vec2 direction(Vec2 from, Vec2 to)
{
    const float dx = to.x - from.x, dy = to.y - from.y;
    const float len = sqrtf_approx(dx * dx + dy * dy);

    if (len < 0.0001f) {
        return (Vec2) {0.0f, 0.0f};
    }
    return (Vec2) {dx / len, dy / len};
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

void enemy_spawn(Enemy *e, SharkType type, Vec2 at, float speed, int seq,
                 int hp)
{
    const bool apex = (type == SHARK_APEX);
    const unsigned seed = (unsigned) (seq < 0 ? -seq : seq);

    /* Longer than tall: a shark patrols across its water, and this box is the
     * body every bite is measured against. */
    e->body = sprite_make(at.x, at.y, apex ? APEX_LEN : SHARK_LEN,
                          apex ? APEX_TALL : SHARK_TALL);
    e->body.vel = (Vec2) {0.0f, 0.0f};
    e->type = (type >= 0 && type < SHARK_TYPE_COUNT) ? type : SHARK_TRACKER;
    e->alive = true;
    e->age = 0;
    e->phase = hash_unit(seed);
    e->orbit = hash_unit(seed * 7919u + 13u);
    e->radius = CIRCLER_RADIUS;

    /* The apex is slower than the round's ordinary sharks, which is what
     * makes an apex round about angles rather than reflexes. */
    e->speed = apex ? speed * APEX_SPEED_FACTOR : speed;

    e->hp = (hp > 0) ? hp : 1;
    e->max_hp = e->hp;
}

/* -------------------------------------------------------------- behaviours */

/* Noses straight at the ball, at a constant speed. The one every round can
 * cope with, and the shape every other behaviour is a variation on. */
static void step_tracker(Enemy *e, Vec2 target)
{
    const Vec2 d = direction(sprite_centre(&e->body), target);

    e->body.vel = (Vec2) {d.x * e->speed, d.y * e->speed};
    sprite_integrate(&e->body);
}

/*
 * Builds speed toward the ball and keeps what it has built, so it overshoots
 * and has to come back. Momentum is the whole behaviour: a glider covers a
 * straight line and can be baited to one end of its water.
 */
static void step_glider(Enemy *e, Vec2 target)
{
    const Vec2 d = direction(sprite_centre(&e->body), target);
    const float cap = e->speed * GLIDER_MAX_FACTOR;

    e->body.vel.x += d.x * GLIDER_ACCEL;
    e->body.vel.y += d.y * GLIDER_ACCEL;

    /* Cap the SPEED, not each axis: capping per-axis would let a diagonal
     * glider travel 1.41x faster than one moving straight, which is the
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
 * Tracks, then lunges in a straight line at wherever the ball was when the
 * lunge began. It only aims while it tracks, which is the tell -- and the
 * lunge does not steer, so a ball that changes line escapes it.
 */
static void step_lunger(Enemy *e, Vec2 target)
{
    const int cycle = LUNGER_WAIT_FRAMES + LUNGER_DASH_FRAMES;
    const int phase = e->age % cycle;

    if (phase < LUNGER_WAIT_FRAMES) {
        /* Winding up: aim, but do not move. */
        const Vec2 d = direction(sprite_centre(&e->body), target);

        e->body.vel = (Vec2) {d.x * e->speed * LUNGER_DASH_FACTOR,
                              d.y * e->speed * LUNGER_DASH_FACTOR};
        return;
    }

    /* Lunging on the velocity locked in during the wind-up. */
    sprite_integrate(&e->body);
}

/*
 * Circles the ball at a radius that shrinks, so it never charges -- it
 * closes. The one behaviour a flat rally does not beat, because the line the
 * ball is holding is the line it is already circling.
 */
static void step_circler(Enemy *e, Vec2 target)
{
    e->orbit += CIRCLER_ANGULAR_SPEED;
    if (e->orbit > 1.0f) {
        e->orbit -= 1.0f;
    }

    if (e->radius > 0.0f) {
        e->radius -= CIRCLER_CLOSE_RATE;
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

    e->body.vel = (Vec2) {d.x * step, d.y * step};
    sprite_integrate(&e->body);
}

/* The apex shark: a tracker that is bigger, slower and does not stop. Its
 * size is the threat -- it covers a third of the goal on its own. */
static void step_apex(Enemy *e, Vec2 target)
{
    step_tracker(e, target);
}

void enemy_step(Enemy *e, Vec2 target, Rect water)
{
    if (!e->alive) {
        return;
    }

    switch (e->type) {
    case SHARK_TRACKER:
        step_tracker(e, target);
        break;
    case SHARK_GLIDER:
        step_glider(e, target);
        break;
    case SHARK_WEAVER:
        step_weaver(e, target);
        break;
    case SHARK_LUNGER:
        step_lunger(e, target);
        break;
    case SHARK_CIRCLER:
        step_circler(e, target);
        break;
    case SHARK_APEX:
        step_apex(e, target);
        break;
    case SHARK_TYPE_COUNT:
    default:
        break;
    }

    /*
     * Every rival stays in `water` -- their own half. That bound is what
     * makes the game a rally instead of a scrum: they cannot park on your
     * goal line, you cannot park on theirs, and the ball has to cross the
     * middle for anything to happen.
     */
    sprite_clamp_to(&e->body, water);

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
    case SHARK_TRACKER:
        return COL_SHARK_TRACKER;
    case SHARK_GLIDER:
        return COL_SHARK_GLIDER;
    case SHARK_WEAVER:
        return COL_SHARK_WEAVER;
    case SHARK_LUNGER:
        return COL_SHARK_LUNGER;
    case SHARK_CIRCLER:
        return COL_SHARK_CIRCLER;
    case SHARK_APEX:
        return COL_SHARK_APEX;
    case SHARK_TYPE_COUNT:
    default:
        return COL_TEXT;
    }
}
