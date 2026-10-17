#include "ball.h"

static float clampf(float v, float lo, float hi)
{
    if (v < lo) {
        return lo;
    }
    return v > hi ? hi : v;
}

/*
 * A deterministic 0..1 from a counter. The same hash the placer uses, for the
 * same reason: a run plays out the same way twice.
 */
static float hash_unit(unsigned seed)
{
    unsigned h = seed * 2654435761u + 0x9E3779B9u;

    h ^= h >> 15;
    h *= 2246822519u;
    h ^= h >> 13;

    return (float) (h % 10000u) / 10000.0f;
}

void ball_serve(Ball *b, Rect pool, float pace, int toward, int seq)
{
    b->body = sprite_make(pool.x + pool.w * 0.5f - BALL_SIZE * 0.5f,
                          pool.y + pool.h * 0.5f - BALL_SIZE * 0.5f, BALL_SIZE,
                          BALL_SIZE);
    b->body.vel = (Vec2) {0.0f, 0.0f};

    b->live = false;
    b->serve_timer = SERVE_FRAMES;
    b->bite_cool = 0;
    b->bites = 0;

    /* A ball with no pace never reaches anybody, and the round would end on
     * the clock with nothing having happened. */
    b->pace = pace < 1.0f ? 1.0f : pace;

    b->launch_vx = (toward < 0 ? -1.0f : 1.0f) * b->pace;

    /* Served at a shallow angle rather than dead flat, so the first touch is
     * a movement and not a formality. */
    const float spread =
        hash_unit((unsigned) (seq < 0 ? -seq : seq)) * 2.0f - 1.0f;
    b->launch_vy = spread * BALL_VY_MAX * 0.6f;
}

void ball_step(Ball *b, Rect pool)
{
    if (b->bite_cool > 0) {
        b->bite_cool--;
    }

    if (!b->live) {
        if (--b->serve_timer <= 0) {
            b->body.vel = (Vec2) {b->launch_vx, b->launch_vy};
            b->live = true;
        }
        return;
    }

    sprite_integrate(&b->body);

    const float lowest = pool.y + pool.h - b->body.size.y;

    /* A pool shorter than the ball has no room to bounce in; pinning it is
     * better than letting the two clamps below fight over it every frame. */
    if (lowest <= pool.y) {
        b->body.pos.y = pool.y;
        return;
    }

    if (b->body.pos.y < pool.y) {
        b->body.pos.y = pool.y;
        b->body.vel.y = -b->body.vel.y;
    } else if (b->body.pos.y > lowest) {
        b->body.pos.y = lowest;
        b->body.vel.y = -b->body.vel.y;
    }
}

int ball_crossed(const Ball *b, Rect pool)
{
    if (!b->live) {
        return 0;
    }
    if (b->body.pos.x + b->body.size.x < pool.x) {
        return -1;
    }
    if (b->body.pos.x > pool.x + pool.w) {
        return 1;
    }
    return 0;
}

bool ball_bite(Ball *b, Rect jaws, int toward)
{
    if (!b->live || b->bite_cool > 0) {
        return false;
    }

    const float away = (toward < 0) ? -1.0f : 1.0f;

    /*
     * Only a ball coming AT the jaws can be bitten. Without this test a shark
     * the ball has just left -- and is still overlapping for a frame or two --
     * bites it straight back, and the two of them hold it in place.
     */
    if (b->body.vel.x * away >= 0.0f) {
        return false;
    }

    if (!rect_overlap(sprite_bounds(&b->body), jaws) || jaws.h <= 0.0f) {
        return false;
    }

    const float ball_cy = b->body.pos.y + b->body.size.y * 0.5f;
    const float jaws_cy = jaws.y + jaws.h * 0.5f;
    const float offset =
        clampf((ball_cy - jaws_cy) / (jaws.h * 0.5f), -1.0f, 1.0f);

    float vy = offset * BALL_VY_MAX;

    /* A dead-centre bite still leaves a little angle, carrying on the way the
     * ball was already drifting. Flat forever is a stalemate only the clock
     * can break, and that is not a rally. */
    if (vy < BALL_VY_MIN && vy > -BALL_VY_MIN) {
        const bool downward =
            (offset > 0.0f) || (offset == 0.0f && b->body.vel.y >= 0.0f);

        vy = downward ? BALL_VY_MIN : -BALL_VY_MIN;
    }
    b->body.vel.y = vy;

    b->pace += BALL_RALLY_GAIN;
    if (b->pace > BALL_SPEED_CAP) {
        b->pace = BALL_SPEED_CAP;
    }
    b->body.vel.x = away * b->pace;

    /* Moved clear of the jaws rather than left overlapping them: a ball
     * inside a shark is a ball that gets bitten again next frame. */
    b->body.pos.x = (away > 0.0f) ? (jaws.x + jaws.w) : (jaws.x - BALL_SIZE);

    b->bite_cool = BITE_COOLDOWN_FRAMES;
    b->bites++;
    return true;
}
