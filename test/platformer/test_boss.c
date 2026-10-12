/*
 * test_boss.c -- the fight at the end, on the host.
 *
 *     make test
 *
 * The climax has one rule that has to be exactly right: a stomp counts and
 * a side hit hurts, and nothing is ambiguous about which happened. Get it
 * wrong in the generous direction and the boss dies to a player running at
 * it; wrong in the mean direction and a legitimate stomp costs a life.
 *
 * Also checked: the fight can actually be WON and can actually be LOST.
 * A climax that is unwinnable, or that cannot kill you, is a cutscene.
 */

#include "boss.h"
#include "config.h"
#include "levels.h"
#include "physics.h"
#include "test_util.h"

#include <string.h>

static const PlayerInput IDLE = {false, false, false, false};

/* The boss arena's shape, without depending on levels.h's art. */
static Level arena(void)
{
    Level l;

    memset(&l, 0, sizeof(l));
    for (int ty = 0; ty < LEVEL_H; ty++) {
        for (int tx = 0; tx < LEVEL_W; tx++) {
            l.cell[ty][tx] =
                (ty == 0 || ty == LEVEL_H - 1) ? TILE_SOLID : TILE_EMPTY;
        }
    }
    l.start = (Vec2) {(float) (2 * TILE), (float) ((LEVEL_H - 3) * TILE)};
    l.boss_start = (Vec2) {(float) (18 * TILE), (float) ((LEVEL_H - 3) * TILE)};
    l.has_boss = true;
    return l;
}

/* Puts the player directly above the boss, falling -- a stomp in progress. */
static void place_for_stomp(Player *p, const Boss *b)
{
    const Rect bb = sprite_bounds(&b->body);

    player_spawn(p, (Vec2) {bb.x + bb.w * 0.5f - PLAYER_W * 0.5f,
                            bb.y - PLAYER_H + 2.0f});
    p->body.vel.y = 4.0f; /* falling */
    p->on_ground = false;
    p->hurt = 0;
}

/* Puts the player hard against the boss's side, level with it. */
static void place_for_side_hit(Player *p, const Boss *b)
{
    const Rect bb = sprite_bounds(&b->body);

    player_spawn(p, (Vec2) {bb.x - PLAYER_W + 4.0f, bb.y + bb.h - PLAYER_H});
    p->body.vel.y = 0.0f;
    p->on_ground = true;
    p->hurt = 0;
}

static void test_spawn(void)
{
    Level l = arena();
    Boss b;

    boss_spawn(&b, l.boss_start);

    CHECK(b.alive);
    CHECK(b.hp == BOSS_STOMPS);
    CHECK(b.max_hp == BOSS_STOMPS);
    CHECK_MSG(b.hp > 1, "a one-hit boss is not a climax");
    CHECK(b.stun == 0);

    /* The patrol must stay inside the arena: a boss that walked off the
     * edge would be unreachable and the fight unwinnable, with nothing on
     * screen to say why. */
    CHECK_MSG(b.left_bound >= 0.0f, "the patrol must not leave the level");
    CHECK_MSG(b.right_bound <= (float) (LEVEL_W * TILE) - BOSS_W,
              "nor run off the right-hand end");
    CHECK(b.right_bound > b.left_bound);

    /* A boss spawned in the corner must still get a legal patrol. */
    Boss corner;
    boss_spawn(&corner, (Vec2) {0.0f, (float) ((LEVEL_H - 3) * TILE)});
    CHECK(corner.left_bound >= 0.0f);
    CHECK(corner.right_bound >= corner.left_bound);

    Boss far;
    boss_spawn(&far, (Vec2) {(float) (LEVEL_W * TILE), 0.0f});
    CHECK(far.right_bound <= (float) (LEVEL_W * TILE) - BOSS_W);
}

static void test_it_patrols_and_turns_round(void)
{
    Level l = arena();
    Boss b;
    Player p;

    boss_spawn(&b, l.boss_start);
    /* Parked far away so contact never interferes. */
    player_spawn(&p, l.start);

    float lowest = b.body.pos.x, highest = b.body.pos.x;
    int moved_frames = 0;

    for (int i = 0; i < 600; i++) {
        const float before = b.body.pos.x;
        boss_step(&b, &p, &l);

        if (b.body.pos.x != before) {
            moved_frames++;
        }
        if (b.body.pos.x < lowest) {
            lowest = b.body.pos.x;
        }
        if (b.body.pos.x > highest) {
            highest = b.body.pos.x;
        }
        CHECK(b.body.pos.x >= b.left_bound - 0.01f);
        CHECK(b.body.pos.x <= b.right_bound + 0.01f);
    }

    CHECK_MSG(highest - lowest > (float) TILE,
              "the boss must cover ground, not jitter in place");
    CHECK_MSG(moved_frames > 500,
              "and move nearly every frame -- a boss that only moves "
              "occasionally reads as a stutter");
}

static void test_a_stomp_counts_and_a_side_hit_hurts(void)
{
    Level l = arena();
    Boss b;
    Player p;

    boss_spawn(&b, l.boss_start);
    place_for_stomp(&p, &b);

    const BossEvents stomp = boss_step(&b, &p, &l);
    CHECK_MSG(stomp.stomped, "falling onto the boss must register");
    CHECK_MSG(!stomp.hurt_player, "and must not also hurt the player");
    CHECK(b.hp == BOSS_STOMPS - 1);
    CHECK_MSG(b.stun > 0, "a hit stuns it");
    CHECK_MSG(p.body.vel.y < 0.0f, "and bounces the player clear");

    /* Now the side. A fresh boss, because a stunned one is harmless. */
    Boss c;
    boss_spawn(&c, l.boss_start);
    place_for_side_hit(&p, &c);

    const BossEvents side = boss_step(&c, &p, &l);
    CHECK_MSG(side.hurt_player, "walking into the side must cost a life");
    CHECK_MSG(!side.stomped, "and must NOT count as a hit");
    CHECK(c.hp == BOSS_STOMPS);
    CHECK_MSG(p.hurt > 0, "the player is made invulnerable briefly");
}

static void test_a_rising_player_does_not_stomp(void)
{
    Level l = arena();
    Boss b;
    Player p;

    boss_spawn(&b, l.boss_start);
    place_for_stomp(&p, &b);
    p.body.vel.y = -5.0f; /* jumping UP into it */

    const BossEvents ev = boss_step(&b, &p, &l);

    /* Rising into the boss from below is not a stomp, however high the
     * player's feet happen to be: "falling" is half the rule and dropping
     * it lets the fight be won from underneath. */
    CHECK_MSG(!ev.stomped, "a rising player must not register a stomp");
    CHECK(b.hp == BOSS_STOMPS);
}

static void test_one_fall_cannot_land_five_stomps(void)
{
    Level l = arena();
    Boss b;
    Player p;

    boss_spawn(&b, l.boss_start);
    place_for_stomp(&p, &b);

    /*
     * The bug this exists for: the player overlaps the boss for several
     * consecutive frames during one descent, and without the stun check
     * every one of those frames takes a hit -- so the whole fight is over
     * in a fifth of a second and the climax never happens.
     */
    int hits = 0;
    for (int i = 0; i < BOSS_STUN_FRAMES; i++) {
        if (boss_step(&b, &p, &l).stomped) {
            hits++;
        }
        /* Hold the player on top of it, still falling. */
        p.body.vel.y = 4.0f;
        p.hurt = 0;
    }

    CHECK_MSG(hits == 1, "one descent is one hit, however many frames it "
                         "overlaps for");
    CHECK(b.hp == BOSS_STOMPS - 1);
}

static void test_a_stunned_boss_is_harmless(void)
{
    Level l = arena();
    Boss b;
    Player p;

    boss_spawn(&b, l.boss_start);
    place_for_stomp(&p, &b);
    boss_step(&b, &p, &l); /* stomp -> stunned */
    CHECK(b.stun > 0);

    /* Standing in it while it is stunned must not hurt, or a successful
     * stomp would immediately cost a life for being too close. */
    place_for_side_hit(&p, &b);
    CHECK_MSG(!boss_step(&b, &p, &l).hurt_player,
              "a stunned boss cannot hurt the player");

    /* And the stun expires -- a permanently stunned boss is a statue. */
    for (int i = 0; i < BOSS_STUN_FRAMES + 2; i++) {
        boss_step(&b, &p, &l);
        p.hurt = 0;
    }
    CHECK(b.stun == 0);
    place_for_side_hit(&p, &b);
    CHECK_MSG(boss_step(&b, &p, &l).hurt_player,
              "once the stun is over it is dangerous again");
}

static void test_a_stunned_boss_stops_moving(void)
{
    Level l = arena();
    Boss b;
    Player p;

    boss_spawn(&b, l.boss_start);

    /*
     * The stun is the window the player uses to get clear before the next
     * pass, so a boss that keeps walking through it removes the only
     * breathing space the fight has. Nothing tested that until the
     * mutation "a stunned boss keeps walking" survived -- the patrol test
     * never stuns it, and the dead-boss check is masked by the !alive
     * guard returning first.
     */
    place_for_stomp(&p, &b);
    CHECK(boss_step(&b, &p, &l).stomped);
    CHECK(b.stun > 0);

    const float frozen = b.body.pos.x;
    int stunned_frames = 0;
    while (b.stun > 0 && stunned_frames < BOSS_STUN_FRAMES + 5) {
        p.hurt = HURT_FRAMES; /* keep contact from interfering */
        boss_step(&b, &p, &l);
        CHECK_MSG(b.body.pos.x == frozen,
                  "a stunned boss must not move at all");
        stunned_frames++;
    }

    CHECK_MSG(stunned_frames >= BOSS_STUN_FRAMES - 1,
              "and must stay stunned for BOSS_STUN_FRAMES");

    /* Then it starts moving again, or the stun has become permanent. */
    bool moved = false;
    for (int i = 0; i < 30; i++) {
        const float before = b.body.pos.x;
        p.hurt = HURT_FRAMES;
        boss_step(&b, &p, &l);
        if (b.body.pos.x != before) {
            moved = true;
        }
    }
    CHECK_MSG(moved, "once the stun ends it patrols again");
}

static void test_the_fight_can_be_won(void)
{
    Level l = arena();
    Boss b;
    Player p;

    boss_spawn(&b, l.boss_start);

    int stomps = 0;
    bool killed = false;

    for (int attempt = 0; attempt < BOSS_STOMPS * 4 && !killed; attempt++) {
        /* Wait out the stun, then stomp again. */
        for (int i = 0; i < BOSS_STUN_FRAMES + 1; i++) {
            place_for_side_hit(&p, &b);
            p.hurt = HURT_FRAMES; /* ignore side damage while waiting */
            boss_step(&b, &p, &l);
        }
        place_for_stomp(&p, &b);
        const BossEvents ev = boss_step(&b, &p, &l);
        if (ev.stomped) {
            stomps++;
        }
        if (ev.killed) {
            killed = true;
        }
    }

    CHECK_MSG(killed, "the fight must be winnable");
    CHECK_MSG(stomps == BOSS_STOMPS,
              "and take exactly BOSS_STOMPS hits -- no more, no fewer");
    CHECK(!b.alive);
    CHECK(b.hp == 0);

    /*
     * A dead boss is inert: no further hits, no damage, and no patrolling,
     * so the ending is not drawn over a boss still walking about.
     *
     * Checked PAST the stun, which is what makes the check real. The kill
     * leaves it stunned, and while stunned it would not move or score a hit
     * anyway -- so asserting immediately after death passes whether the
     * dead check exists or not. Deleting `if (!b->alive) return` survived
     * exactly that way.
     */
    const float resting = b.body.pos.x;
    for (int i = 0; i < BOSS_STUN_FRAMES + 10; i++) {
        place_for_stomp(&p, &b);
        const BossEvents after = boss_step(&b, &p, &l);

        CHECK(!after.stomped);
        CHECK(!after.killed);
        CHECK(!after.hurt_player);
        CHECK_MSG(b.body.pos.x == resting, "a dead boss does not patrol");
        CHECK(b.hp == 0);
    }
}

static void test_the_fight_can_be_lost(void)
{
    Level l = arena();
    Boss b;
    Player p;

    boss_spawn(&b, l.boss_start);

    /* Repeated side contact, waiting out invulnerability each time, has to
     * keep costing lives. A climax that cannot kill you is a cutscene. */
    int hits = 0;
    for (int round = 0; round < 4; round++) {
        place_for_side_hit(&p, &b);
        if (boss_step(&b, &p, &l).hurt_player) {
            hits++;
        }
        for (int i = 0; i < HURT_FRAMES + 2; i++) {
            player_step(&p, &l, IDLE);
        }
    }

    CHECK_MSG(hits >= 3, "the boss must be able to take the player's lives");
    CHECK_MSG(b.hp == BOSS_STOMPS, "without ever taking damage from it");
}

int main(void)
{
    test_spawn();
    test_it_patrols_and_turns_round();
    test_a_stomp_counts_and_a_side_hit_hurts();
    test_a_rising_player_does_not_stomp();
    test_one_fall_cannot_land_five_stomps();
    test_a_stunned_boss_is_harmless();
    test_a_stunned_boss_stops_moving();
    test_the_fight_can_be_won();
    test_the_fight_can_be_lost();

    return test_report("boss");
}
