#include "physics.h"

#include "config.h"

/*
 * Which tile column or row a pixel coordinate falls in.
 *
 * A plain (int) cast truncates towards zero, which is the wrong direction
 * on the left of the origin: -1.0 / 32 truncates to 0, but -1 belongs to
 * tile -1. The level is a closed box so negative coordinates should never
 * arise, and that is exactly why this has to be right -- an off-by-one here
 * would turn the left wall into a hole only reachable by a bug elsewhere.
 */
static int tile_of(float px)
{
    const int i = (int) (px / (float) TILE);

    if (px < 0.0f && (float) (i * TILE) != px) {
        return i - 1;
    }
    return i;
}

/*
 * The span of tiles a box covers on one axis.
 *
 * The high end uses `hi - EDGE` rather than `hi`, because a box occupying
 * [x, x + w) does NOT occupy the tile that starts exactly at x + w. Without
 * that, a player standing flush against a wall is reported as overlapping
 * it and gets pushed away from a tile they are merely touching -- the same
 * half-open rule collide.h commits to, applied to the grid.
 */
#define EDGE 0.001f

static void tile_span(float lo, float size, int *first, int *last)
{
    *first = tile_of(lo);
    *last = tile_of(lo + size - EDGE);
}

void player_spawn(Player *p, Vec2 at)
{
    p->body = sprite_make(at.x, at.y, PLAYER_W, PLAYER_H);
    p->on_ground = false;
    p->facing_left = false;
    p->coyote = 0;
    p->jump_buffer = 0;
    p->hurt = 0;
}

/* --------------------------------------------------------------- movement */

static void apply_input(Player *p, PlayerInput in)
{
    const float control = p->on_ground ? 1.0f : AIR_CONTROL;
    float vx = 0.0f;

    if (in.left) {
        vx -= RUN_SPEED;
        p->facing_left = true;
    }
    if (in.right) {
        vx += RUN_SPEED;
        p->facing_left = false;
    }

    /* Both directions at once cancels, which is what a player holding the
     * remote sideways and fumbling the D-pad expects. */
    p->body.vel.x = vx * control;
}

static bool try_jump(Player *p)
{
    if (p->jump_buffer <= 0) {
        return false;
    }
    if (!p->on_ground && p->coyote <= 0) {
        return false;
    }

    p->body.vel.y = -JUMP_VELOCITY;
    p->on_ground = false;
    p->coyote = 0;
    p->jump_buffer = 0;
    return true;
}

static void apply_gravity(Player *p, PlayerInput in)
{
    /* Releasing the button mid-rise cuts the jump short: this is the whole
     * of variable-height jumping, and without it every jump is the same
     * height and the levels have to be built for exactly one arc. */
    if (!in.jump_held && p->body.vel.y < 0.0f) {
        p->body.vel.y *= JUMP_CUT;
    }

    p->body.vel.y += GRAVITY;
    if (p->body.vel.y > MAX_FALL_SPEED) {
        p->body.vel.y = MAX_FALL_SPEED;
    }
}

/*
 * ONE AXIS AT A TIME.
 *
 * Moving both axes and then resolving is the classic way to get a player
 * who catches on the seams of a flat floor: the diagonal move puts the box
 * inside a tile, and nothing in the overlap says whether it arrived from
 * the side or from above, so the resolver guesses. Moving x, resolving x,
 * then moving y and resolving y removes the ambiguity -- each resolution
 * knows exactly which way the box was travelling.
 */
static void move_and_resolve_x(Player *p, const Level *l)
{
    if (p->body.vel.x == 0.0f) {
        return;
    }

    p->body.pos.x += p->body.vel.x;

    int top, bottom;
    tile_span(p->body.pos.y, p->body.size.y, &top, &bottom);

    if (p->body.vel.x > 0.0f) {
        const int col = tile_of(p->body.pos.x + p->body.size.x - EDGE);

        for (int ty = top; ty <= bottom; ty++) {
            if (level_tile_is_solid(l, col, ty)) {
                p->body.pos.x = (float) (col * TILE) - p->body.size.x;
                p->body.vel.x = 0.0f;
                return;
            }
        }
    } else {
        const int col = tile_of(p->body.pos.x);

        for (int ty = top; ty <= bottom; ty++) {
            if (level_tile_is_solid(l, col, ty)) {
                p->body.pos.x = (float) ((col + 1) * TILE);
                p->body.vel.x = 0.0f;
                return;
            }
        }
    }
}

static bool move_and_resolve_y(Player *p, const Level *l)
{
    bool landed = false;

    p->body.pos.y += p->body.vel.y;

    int left, right;
    tile_span(p->body.pos.x, p->body.size.x, &left, &right);

    if (p->body.vel.y > 0.0f) {
        const int row = tile_of(p->body.pos.y + p->body.size.y - EDGE);

        for (int tx = left; tx <= right; tx++) {
            if (level_tile_is_solid(l, tx, row)) {
                /* Land ON the surface, not one pixel into it: the next
                 * frame's span would otherwise read the floor tile as
                 * overlapping and the player would sink a pixel per frame. */
                p->body.pos.y = (float) (row * TILE) - p->body.size.y;
                p->body.vel.y = 0.0f;
                landed = !p->on_ground;
                p->on_ground = true;
                return landed;
            }
        }
        p->on_ground = false;
    } else if (p->body.vel.y < 0.0f) {
        const int row = tile_of(p->body.pos.y);

        for (int tx = left; tx <= right; tx++) {
            if (level_tile_is_solid(l, tx, row)) {
                p->body.pos.y = (float) ((row + 1) * TILE);
                /* A head-bump kills upward speed rather than reversing it:
                 * bouncing off a ceiling reads as the game shoving you. */
                p->body.vel.y = 0.0f;
                return false;
            }
        }
        p->on_ground = false;
    }

    return landed;
}

/* ------------------------------------------------------- touching things */

static void touch_tiles(Player *p, Level *l, StepEvents *ev)
{
    int left, right, top, bottom;

    tile_span(p->body.pos.x, p->body.size.x, &left, &right);
    tile_span(p->body.pos.y, p->body.size.y, &top, &bottom);

    for (int ty = top; ty <= bottom; ty++) {
        for (int tx = left; tx <= right; tx++) {
            switch (level_tile(l, tx, ty)) {
            case TILE_COIN:
                /* Cleared as it is counted, so one coin can never be
                 * collected twice -- by this frame's second overlapping
                 * tile or by the next frame. */
                level_clear_tile(l, tx, ty);
                ev->coins++;
                break;

            case TILE_HAZARD:
                if (p->hurt <= 0) {
                    ev->hit_hazard = true;
                }
                break;

            case TILE_EXIT:
                ev->reached_exit = true;
                break;

            default:
                break;
            }
        }
    }
}

StepEvents player_step(Player *p, Level *l, PlayerInput in)
{
    StepEvents ev = {0, false, false, false, false, false};

    if (p->hurt > 0) {
        p->hurt--;
    }

    /* A jump pressed just before landing is remembered rather than
     * swallowed; the buffer ticks down whether or not it gets used. */
    if (in.jump_pressed) {
        p->jump_buffer = JUMP_BUFFER_FRAMES;
    } else if (p->jump_buffer > 0) {
        p->jump_buffer--;
    }

    apply_input(p, in);
    ev.jumped = try_jump(p);
    apply_gravity(p, in);

    move_and_resolve_x(p, l);
    ev.landed = move_and_resolve_y(p, l);

    /* Coyote time is granted while grounded and spent while not, so a jump
     * pressed a few frames after walking off an edge still fires. */
    if (p->on_ground) {
        p->coyote = COYOTE_FRAMES;
    } else if (p->coyote > 0) {
        p->coyote--;
    }

    touch_tiles(p, l, &ev);

    /* Falling out of the bottom is how a pit kills. Checked against the
     * level's height rather than the screen's, because they are the same
     * today and would not be if the level ever grew taller. */
    if (p->body.pos.y > (float) (LEVEL_H * TILE)) {
        ev.fell_out = true;
    }

    return ev;
}

float camera_for(const Player *p, float screen_w)
{
    const Vec2 centre = sprite_centre(&p->body);
    float x = centre.x - screen_w * 0.5f;
    const float widest = (float) (LEVEL_W * TILE) - screen_w;

    /* Never show past either end of the level: a camera that drifts off the
     * edge shows background where the player expects wall, and they will
     * walk into it. */
    if (x < 0.0f) {
        x = 0.0f;
    }
    if (x > widest) {
        x = widest < 0.0f ? 0.0f : widest;
    }
    return x;
}
