#include "target.h"

#include "config.h"

/* ------------------------------------------------------------- arithmetic */

static float absf(float v)
{
    return v < 0.0f ? -v : v;
}

static float clampf(float v, float lo, float hi)
{
    if (v < lo) {
        return lo;
    }
    return v > hi ? hi : v;
}

/*
 * sin(2*pi*t), to within about 4%, with no <math.h>.
 *
 * A triangle wave rounded off by the parabola tri*(2-|tri|): exact at the
 * peaks and the zero crossings, and bounded to [-1, 1] by construction,
 * which is the property the patterns below rely on to stay inside the
 * arena. collide.h deliberately links no libm and this file keeps that --
 * `make test` needs nothing but a C compiler.
 */
static float osc(float t)
{
    t -= (float) (int) t; /* fold into (-1, 1) */
    if (t < 0.0f) {
        t += 1.0f;
    }

    const float u = 4.0f * t;
    float tri;

    if (u < 1.0f) {
        tri = u; /* 0 -> 1 */
    } else if (u < 3.0f) {
        tri = 2.0f - u; /* 1 -> -1 */
    } else {
        tri = u - 4.0f; /* -1 -> 0 */
    }

    return tri * (2.0f - absf(tri));
}

/*
 * A deterministic 0..1 from a spawn number. Not rand(): the same run plays
 * out the same way twice, so a wave that misbehaves can be watched again.
 */
static float hash_unit(unsigned seed)
{
    unsigned h = seed * 2654435761u + 0x9E3779B9u;

    h ^= h >> 15;
    h *= 2246822519u;
    h ^= h >> 13;

    return (float) (h % 10000u) / 10000.0f;
}

/* ------------------------------------------------------------------ arena */

Rect arena_make(float screen_w, float screen_h)
{
    Rect r;

    r.x = ARENA_MARGIN_X;
    r.y = HUD_HEIGHT;
    r.w = screen_w - 2.0f * ARENA_MARGIN_X;
    r.h = screen_h - HUD_HEIGHT;

    /* A screen smaller than the HUD is not a real video mode, but a negative
     * arena would make every overlap test below silently false. */
    if (r.w < 1.0f) {
        r.w = 1.0f;
    }
    if (r.h < 1.0f) {
        r.h = 1.0f;
    }
    return r;
}

/* Leftmost and rightmost x at which a target of this size is wholly inside. */
static float x_min(Rect arena)
{
    return arena.x;
}

static float x_max(Rect arena, float size)
{
    const float m = arena.x + arena.w - size;
    return m < arena.x ? arena.x : m;
}

/* ---------------------------------------------------------------- spawning */

Target target_spawn(const WaveSpec *spec, Rect arena, PatternId pattern,
                    int seq)
{
    const float size = spec->size;
    const unsigned seed = (unsigned) (seq < 0 ? -seq : seq);
    Target t;

    /* An ordinary target on the boss's pattern would patrol a band and never
     * descend, so the wave could never punish the player for ignoring it. */
    t.pattern =
        (pattern >= 0 && pattern < PATTERN_BOSS) ? pattern : PATTERN_DRIFT;
    t.alive = true;
    t.is_boss = false;
    t.hp = 1;
    t.max_hp = 1;
    t.age = 0;
    t.flash = 0;
    t.speed = spec->speed;
    t.phase = hash_unit(seed);

    /* Keep a weaving or orbiting target's whole swing on screen by insetting
     * its lane by the swing radius, rather than letting it swing off the edge
     * and get clamped into a flat slide. */
    float inset = 0.0f;
    if (t.pattern == PATTERN_WEAVE) {
        inset = WEAVE_AMPLITUDE;
    } else if (t.pattern == PATTERN_ORBIT) {
        inset = ORBIT_RADIUS;
    }

    const float lo = x_min(arena) + inset;
    const float hi = x_max(arena, size) - inset;
    const float spread = hash_unit(seed * 7919u + 13u);

    t.lane = (hi > lo) ? (lo + spread * (hi - lo))
                       : ((x_min(arena) + x_max(arena, size)) * 0.5f);

    t.sprite = sprite_make(t.lane, arena.y, size, size);
    t.centre_y = arena.y;

    switch (t.pattern) {
    case PATTERN_DRIFT:
        /* Half go left, half go right, decided by the spawn number so it
         * alternates rather than clumping. */
        t.sprite.vel.x = (seed % 2u == 0u) ? t.speed : -t.speed;
        t.sprite.vel.y = t.speed * DRIFT_DESCENT;
        break;

    case PATTERN_DIVE:
        t.sprite.vel.x = 0.0f;
        t.sprite.vel.y = t.speed;
        break;

    case PATTERN_STRAFE:
        /* Enters from whichever side it is heading away from, so the run
         * crosses the whole arena. */
        if (seed % 2u == 0u) {
            t.sprite.pos.x = x_min(arena);
            t.sprite.vel.x = t.speed * STRAFE_SPEED_MULT;
        } else {
            t.sprite.pos.x = x_max(arena, size);
            t.sprite.vel.x = -t.speed * STRAFE_SPEED_MULT;
        }
        t.sprite.vel.y = t.speed * STRAFE_DESCENT;
        break;

    case PATTERN_WEAVE:
    case PATTERN_ORBIT:
    case PATTERN_BOSS:
    case PATTERN_COUNT:
    default:
        /* Position is recomputed from the pattern every frame, so these
         * carry no velocity of their own. */
        t.sprite.vel.x = 0.0f;
        t.sprite.vel.y = 0.0f;
        break;
    }

    return t;
}

Target target_spawn_boss(const WaveSpec *spec, Rect arena)
{
    const float size = spec->size * BOSS_SIZE_MULT;
    Target t;

    t.pattern = PATTERN_BOSS;
    t.alive = true;
    t.is_boss = true;
    t.hp = spec->boss_hp > 0 ? spec->boss_hp : 1;
    t.max_hp = t.hp;
    t.age = 0;
    t.flash = 0;
    t.speed = spec->speed * BOSS_SPEED_MULT;
    t.phase = 0.0f;

    const float centre = (x_min(arena) + x_max(arena, size)) * 0.5f;

    t.lane = centre;
    t.centre_y = arena.y + BOSS_BAND_HEIGHT * 0.5f;
    t.sprite = sprite_make(centre, t.centre_y, size, size);
    t.sprite.vel.x = t.speed;
    t.sprite.vel.y = 0.0f;

    return t;
}

/* ---------------------------------------------------------------- movement */

/* Slides along its velocity, turning round at the sides. */
static void update_drift(Target *t, Rect arena)
{
    sprite_integrate(&t->sprite);

    const float lo = x_min(arena);
    const float hi = x_max(arena, t->sprite.size.x);

    if (t->sprite.pos.x < lo) {
        t->sprite.pos.x = lo;
        t->sprite.vel.x = -t->sprite.vel.x;
    } else if (t->sprite.pos.x > hi) {
        t->sprite.pos.x = hi;
        t->sprite.vel.x = -t->sprite.vel.x;
    }
}

/* Descends in a lane, swinging either side of it. */
static void update_weave(Target *t, Rect arena)
{
    t->sprite.pos.y += t->speed;

    const float swing =
        WEAVE_AMPLITUDE * osc((float) t->age / WEAVE_PERIOD_FRAMES + t->phase);

    t->sprite.pos.x =
        clampf(t->lane + swing, x_min(arena), x_max(arena, t->sprite.size.x));
}

/* Falls straight down, faster every frame, up to a terminal speed. */
static void update_dive(Target *t, Rect arena)
{
    t->sprite.vel.y += DIVE_ACCEL;
    if (t->sprite.vel.y > DIVE_SPEED_MAX) {
        t->sprite.vel.y = DIVE_SPEED_MAX;
    }

    sprite_integrate(&t->sprite);
    t->sprite.pos.x =
        clampf(t->sprite.pos.x, x_min(arena), x_max(arena, t->sprite.size.x));
}

/* Walks a circle whose centre sinks. */
static void update_orbit(Target *t, Rect arena)
{
    t->centre_y += t->speed * ORBIT_DESCENT;

    const float p = (float) t->age / ORBIT_PERIOD_FRAMES + t->phase;

    t->sprite.pos.x = clampf(t->lane + ORBIT_RADIUS * osc(p), x_min(arena),
                             x_max(arena, t->sprite.size.x));
    t->sprite.pos.y = t->centre_y + ORBIT_RADIUS * osc(p + 0.25f);
}

/* Crosses the arena fast and reappears on the far side, sinking a little
 * with each pass.
 *
 * sprite_wrap_in() would be the obvious call here and is the wrong one: it
 * wraps both axes, so a strafing target would reappear at the top the moment
 * it sank past the bottom and could never escape -- the wave would lose its
 * only way to punish you for ignoring it. Only x wraps.
 */
static void update_strafe(Target *t, Rect arena)
{
    sprite_integrate(&t->sprite);

    const float w = t->sprite.size.x;

    if (t->sprite.pos.x + w < arena.x) {
        t->sprite.pos.x = arena.x + arena.w;
    } else if (t->sprite.pos.x > arena.x + arena.w) {
        t->sprite.pos.x = arena.x - w;
    }
}

/* Tracks across the band it patrols, bobbing, and jumps somewhere new every
 * BOSS_TELEPORT_FRAMES so it cannot be beaten by parking the crosshair. */
static void update_boss(Target *t, Rect arena)
{
    const float lo = x_min(arena);
    const float hi = x_max(arena, t->sprite.size.x);

    if (t->age > 0 && t->age % BOSS_TELEPORT_FRAMES == 0) {
        const float where = hash_unit((unsigned) t->age);

        t->sprite.pos.x = lo + where * (hi - lo);
        t->sprite.vel.x = (where < 0.5f) ? t->speed : -t->speed;
    } else {
        t->sprite.pos.x += t->sprite.vel.x;

        if (t->sprite.pos.x < lo) {
            t->sprite.pos.x = lo;
            t->sprite.vel.x = -t->sprite.vel.x;
        } else if (t->sprite.pos.x > hi) {
            t->sprite.pos.x = hi;
            t->sprite.vel.x = -t->sprite.vel.x;
        }
    }

    const float bob =
        BOSS_BOB_AMPLITUDE * osc((float) t->age / BOSS_BOB_PERIOD_FRAMES);

    t->sprite.pos.y = t->centre_y + bob;
}

void target_update(Target *t, Rect arena)
{
    if (!t->alive) {
        return;
    }

    switch (t->pattern) {
    case PATTERN_DRIFT:
        update_drift(t, arena);
        break;
    case PATTERN_WEAVE:
        update_weave(t, arena);
        break;
    case PATTERN_DIVE:
        update_dive(t, arena);
        break;
    case PATTERN_ORBIT:
        update_orbit(t, arena);
        break;
    case PATTERN_STRAFE:
        update_strafe(t, arena);
        break;
    case PATTERN_BOSS:
        update_boss(t, arena);
        break;
    case PATTERN_COUNT:
    default:
        break;
    }

    t->age++;
    if (t->flash > 0) {
        t->flash--;
    }
}

bool target_escaped(const Target *t, Rect arena)
{
    /* A boss patrols a band and never falls, so it has nothing to escape
     * through; the wave clock is what punishes a slow player there. */
    if (t->is_boss) {
        return false;
    }

    return t->sprite.pos.y >= arena.y + arena.h;
}

/* -------------------------------------------------------------- being shot */

bool target_hit(Target *t)
{
    if (!t->alive) {
        return false;
    }

    t->flash = FLASH_FRAMES;
    t->hp--;

    if (t->hp <= 0) {
        t->hp = 0;
        t->alive = false;
        return true;
    }
    return false;
}

unsigned target_colour(const Target *t)
{
    switch (t->pattern) {
    case PATTERN_DRIFT:
        return COL_PATTERN_DRIFT;
    case PATTERN_WEAVE:
        return COL_PATTERN_WEAVE;
    case PATTERN_DIVE:
        return COL_PATTERN_DIVE;
    case PATTERN_ORBIT:
        return COL_PATTERN_ORBIT;
    case PATTERN_STRAFE:
        return COL_PATTERN_STRAFE;
    case PATTERN_BOSS:
        return COL_PATTERN_BOSS;
    case PATTERN_COUNT:
    default:
        return COL_TEXT;
    }
}

int shot_resolve(const Target *targets, int count, Vec2 point)
{
    int best = -1;
    float best_distance = 0.0f;

    for (int i = 0; i < count; i++) {
        if (!targets[i].alive) {
            continue;
        }
        if (!point_in_rect(point, sprite_bounds(&targets[i].sprite))) {
            continue;
        }

        const Vec2 c = sprite_centre(&targets[i].sprite);
        const float dx = c.x - point.x, dy = c.y - point.y;
        const float distance = dx * dx + dy * dy; /* squared: no sqrt needed */

        /* Strictly nearer, so an exact tie keeps the lower index and the
         * result does not depend on which target happens to be scanned
         * second. */
        if (best < 0 || distance < best_distance) {
            best = i;
            best_distance = distance;
        }
    }

    return best;
}

/* -------------------------------------------------------------- drawing */

#ifdef GEKKO
void target_draw(const Target *t)
{
    if (!t->alive) {
        return;
    }

    const u32 body = (t->flash > 0) ? COL_FLASH : target_colour(t);
    const Rect b = sprite_bounds(&t->sprite);

    GRRLIB_Rectangle(b.x, b.y, b.w, b.h, body, true);

    /* A ring inside the box, so a target reads as something to aim at
     * rather than as a brick. */
    GRRLIB_Circle(b.x + b.w * 0.5f, b.y + b.h * 0.5f, b.w * 0.30f,
                  COL_BACKGROUND, false);
}
#endif
