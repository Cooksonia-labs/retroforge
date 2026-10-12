#include "boss.h"

#include "config.h"

void boss_spawn(Boss *b, Vec2 at)
{
    b->body = sprite_make(at.x, at.y, BOSS_W, BOSS_H);
    b->body.vel.x = BOSS_SPEED;
    b->body.vel.y = 0.0f;
    b->hp = BOSS_STOMPS;
    b->max_hp = BOSS_STOMPS;
    b->stun = 0;
    b->alive = true;

    const float span = (float) (BOSS_PATROL_TILES * TILE);
    b->left_bound = at.x - span * 0.5f;
    b->right_bound = at.x + span * 0.5f;

    /* Never patrol out of the level: the arena is LEVEL_W wide and a boss
     * that walked off the edge would be unreachable and the fight
     * unwinnable, with nothing on screen to explain why. */
    if (b->left_bound < 0.0f) {
        b->left_bound = 0.0f;
    }
    const float widest = (float) (LEVEL_W * TILE) - BOSS_W;
    if (b->right_bound > widest) {
        b->right_bound = widest;
    }
}

static void patrol(Boss *b)
{
    /* Stunned, it stops -- which is the window the player uses to get clear
     * before the next pass. */
    if (b->stun > 0) {
        return;
    }

    b->body.pos.x += b->body.vel.x;

    if (b->body.pos.x < b->left_bound) {
        b->body.pos.x = b->left_bound;
        b->body.vel.x = -b->body.vel.x;
    } else if (b->body.pos.x > b->right_bound) {
        b->body.pos.x = b->right_bound;
        b->body.vel.x = -b->body.vel.x;
    }
}

BossEvents boss_step(Boss *b, Player *p, const Level *l)
{
    BossEvents ev = {false, false, false};

    (void) l; /* the boss patrols a fixed line; the arena floor is flat */

    if (!b->alive) {
        return ev;
    }
    /*
     * Patrol FIRST, then tick the stun down.
     *
     * The other order loses a frame: with the decrement first, a boss on
     * its last stunned frame drops to stun == 0 and patrol() then moves it,
     * so the stun is one frame shorter than BOSS_STUN_FRAMES claims. The
     * breathing space after a stomp is the whole point of the stun, so it
     * should last exactly as long as the constant says.
     */
    patrol(b);

    if (b->stun > 0) {
        b->stun--;
    }

    if (!rect_overlap(sprite_bounds(&p->body), sprite_bounds(&b->body))) {
        return ev;
    }

    /*
     * A stomp needs BOTH conditions. Falling alone would let a player who
     * jumps into the side on the way down win by walking; being above alone
     * would let a player standing on top of it chip away for free while it
     * carried them around.
     */
    const Rect pb = sprite_bounds(&p->body);
    const Vec2 bc = sprite_centre(&b->body);
    const bool falling = p->body.vel.y > 0.0f;
    const bool above = (pb.y + pb.h) <= bc.y;

    if (falling && above) {
        /* Already stunned means this hit has been counted; bouncing again
         * without taking HP is what stops one long fall registering five
         * stomps in five consecutive frames. */
        if (b->stun > 0) {
            p->body.vel.y = -BOSS_BOUNCE;
            return ev;
        }

        b->hp--;
        b->stun = BOSS_STUN_FRAMES;
        p->body.vel.y = -BOSS_BOUNCE;
        p->on_ground = false;
        ev.stomped = true;

        if (b->hp <= 0) {
            b->hp = 0;
            b->alive = false;
            ev.killed = true;
        }
        return ev;
    }

    /* Side or underneath. A stunned boss is harmless, so a stomp and a
     * side hit cannot land in the same instant. */
    if (b->stun <= 0 && p->hurt <= 0) {
        p->hurt = HURT_FRAMES;
        ev.hurt_player = true;
    }

    return ev;
}
