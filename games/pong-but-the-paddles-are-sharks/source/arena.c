#include "arena.h"

#include <stddef.h>

Rect arena_make(float screen_w, float screen_h)
{
    Rect r;

    r.x = ARENA_MARGIN;
    r.y = HUD_HEIGHT + ARENA_MARGIN;
    r.w = screen_w - 2.0f * ARENA_MARGIN;
    r.h = screen_h - r.y - ARENA_MARGIN;

    /* A video mode smaller than the HUD is not a real one, but a negative
     * arena would make every overlap test in collide.h report false -- which
     * reads as "nothing is ever touching" rather than as an error. */
    if (r.w < 1.0f) {
        r.w = 1.0f;
    }
    if (r.h < 1.0f) {
        r.h = 1.0f;
    }
    return r;
}

Rect arena_player_lane(Rect pool)
{
    Rect lane = pool;

    /* Never wider than the pool: a lane that reached the far goal line would
     * let you sit on it and the pod could never score at all. */
    lane.w = (PLAYER_LANE_W < pool.w) ? PLAYER_LANE_W : pool.w;
    return lane;
}

Rect arena_rival_water(Rect pool)
{
    Rect water = pool;

    water.w = pool.w * RIVAL_WATER_FRACTION;
    if (water.w > pool.w) {
        water.w = pool.w;
    }
    water.x = pool.x + pool.w - water.w;
    return water;
}

bool arena_touching(Rect a, Rect b)
{
    return rect_overlap(a, b);
}

/*
 * A deterministic 0..1 from a counter. Not rand(): the same run plays out
 * the same way twice, so a spawn that lands somewhere unfair can be watched
 * again instead of described.
 */
static float hash_unit(unsigned seed)
{
    unsigned h = seed * 2654435761u + 0x9E3779B9u;

    h ^= h >> 15;
    h *= 2246822519u;
    h ^= h >> 13;

    return (float) (h % 10000u) / 10000.0f;
}

static float centre_distance_sq(Vec2 a, Vec2 b)
{
    const float dx = a.x - b.x, dy = a.y - b.y;

    return dx * dx + dy * dy;
}

bool arena_free_spot(Rect arena, const Rect *avoid, int avoid_count, float size,
                     int seq, Vec2 *out)
{
    if (out == NULL || size <= 0.0f) {
        return false;
    }

    /* The band the box's top-left may occupy and still sit wholly inside. */
    const float span_x = arena.w - size;
    const float span_y = arena.h - size;

    if (span_x < 0.0f || span_y < 0.0f) {
        return false; /* the thing is bigger than the arena */
    }

    const float clearance_sq = SPAWN_CLEARANCE * SPAWN_CLEARANCE;

    for (int attempt = 0; attempt < SPAWN_ATTEMPTS; attempt++) {
        /* Two different hashes per attempt, or x and y would march together
         * down the arena's diagonal and most of it would never be tried. */
        const unsigned seed =
            (unsigned) (seq < 0 ? -seq : seq) * 977u + (unsigned) attempt * 31u;
        const Vec2 pos = {arena.x + hash_unit(seed) * span_x,
                          arena.y + hash_unit(seed * 7919u + 13u) * span_y};
        const Vec2 centre = {pos.x + size * 0.5f, pos.y + size * 0.5f};

        bool too_close = false;
        for (int i = 0; i < avoid_count && !too_close; i++) {
            const Vec2 other = {avoid[i].x + avoid[i].w * 0.5f,
                                avoid[i].y + avoid[i].h * 0.5f};

            /* Centre distance, not box overlap. Overlap would allow a spawn
             * one pixel clear of the player, which is a life lost before the
             * player has seen the thing arrive. */
            if (centre_distance_sq(centre, other) < clearance_sq) {
                too_close = true;
            }
        }

        if (!too_close) {
            *out = pos;
            return true;
        }
    }

    return false;
}
