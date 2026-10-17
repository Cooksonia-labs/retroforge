#include "spawn.h"

#include <stddef.h>

#include "arena.h"
#include "enemy.h"
#include "stages.h"

/* Big enough for a full pod plus the apex, the ball and your shark.
 * test_stages.c holds MAX_SHARK_SLOTS above the round curve's cap. */
#define OCCUPIED_MAX (MAX_SHARK_SLOTS + 2)

void spawn_clear_arena(Run *r)
{
    for (int i = 0; i < MAX_SHARK_SLOTS; i++) {
        r->enemies[i].alive = false;
    }
}

int spawn_gather_occupied(const Run *r, Rect *out, int capacity)
{
    int n = 0;

    if (out == NULL || capacity <= 0) {
        return 0;
    }

    /*
     * The ball first, and unconditionally. A shark that materialises on the
     * ball takes a rally the player was winning with nothing on screen to
     * explain it, so if the list were ever truncated this is the entry that
     * must survive.
     */
    out[n++] = sprite_bounds(&r->ball.body);

    if (n < capacity) {
        out[n++] = sprite_bounds(&r->player);
    }

    for (int i = 0; i < MAX_SHARK_SLOTS && n < capacity; i++) {
        if (r->enemies[i].alive) {
            out[n++] = sprite_bounds(&r->enemies[i].body);
        }
    }
    return n;
}

static int free_enemy_slot(const Run *r)
{
    for (int i = 0; i < MAX_SHARK_SLOTS; i++) {
        if (!r->enemies[i].alive) {
            return i;
        }
    }
    return -1;
}

bool spawn_enemy(Run *r)
{
    if (run_live_enemies(r) >= r->spec.max_sharks) {
        return false;
    }

    const int slot = free_enemy_slot(r);
    if (slot < 0) {
        return false;
    }

    Rect occupied[OCCUPIED_MAX];
    const int n = spawn_gather_occupied(r, occupied, OCCUPIED_MAX);
    Vec2 at;

    /* Placed by its longest side, so a shark that fits the spot sideways
     * fits it every way round. */
    if (!arena_free_spot(r->water, occupied, n, SHARK_LEN, r->spawn_seq, &at)) {
        return false;
    }

    enemy_spawn(&r->enemies[slot], stage_pick_shark(r->spec.stage, r->spawn_seq),
                at, r->spec.shark_speed, r->spawn_seq, 1);
    r->spawn_seq++;
    return true;
}

bool spawn_boss(Run *r)
{
    const int slot = free_enemy_slot(r);

    if (slot < 0 || r->spec.apex_hp <= 0) {
        return false;
    }

    Rect occupied[OCCUPIED_MAX];
    const int n = spawn_gather_occupied(r, occupied, OCCUPIED_MAX);
    Vec2 at;

    if (!arena_free_spot(r->water, occupied, n, APEX_LEN, r->spec.stage, &at)) {
        return false;
    }

    enemy_spawn(&r->enemies[slot], SHARK_APEX, at, r->spec.shark_speed,
                r->spec.stage, r->spec.apex_hp);
    return true;
}
