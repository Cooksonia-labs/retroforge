#include "spawn.h"

#include <stddef.h>

#include "arena.h"
#include "enemy.h"
#include "stages.h"

/* Big enough for everything that can be in the arena at once, plus the
 * player. test_stages.c holds MAX_ENEMY_SLOTS above the stage curve's cap. */
#define OCCUPIED_MAX (MAX_ENEMY_SLOTS + PICKUPS_ON_SCREEN + 1)

void spawn_clear_arena(Run *r)
{
    for (int i = 0; i < MAX_ENEMY_SLOTS; i++) {
        r->enemies[i].alive = false;
    }
    for (int i = 0; i < PICKUPS_ON_SCREEN; i++) {
        r->pickups[i].active = false;
    }
}

int spawn_gather_occupied(const Run *r, Rect *out, int capacity)
{
    int n = 0;

    if (out == NULL || capacity <= 0) {
        return 0;
    }

    /*
     * The player first, and unconditionally. A spawn on top of them is an
     * unavoidable life loss with nothing on screen to explain it, so if the
     * list were ever truncated this is the entry that must survive.
     */
    out[n++] = sprite_bounds(&r->player);

    for (int i = 0; i < MAX_ENEMY_SLOTS && n < capacity; i++) {
        if (r->enemies[i].alive) {
            out[n++] = sprite_bounds(&r->enemies[i].body);
        }
    }
    for (int i = 0; i < PICKUPS_ON_SCREEN && n < capacity; i++) {
        if (r->pickups[i].active) {
            out[n++] = sprite_bounds(&r->pickups[i].body);
        }
    }
    return n;
}

static int free_enemy_slot(const Run *r)
{
    for (int i = 0; i < MAX_ENEMY_SLOTS; i++) {
        if (!r->enemies[i].alive) {
            return i;
        }
    }
    return -1;
}

bool spawn_enemy(Run *r)
{
    if (run_live_enemies(r) >= r->spec.max_enemies) {
        return false;
    }

    const int slot = free_enemy_slot(r);
    if (slot < 0) {
        return false;
    }

    Rect occupied[OCCUPIED_MAX];
    const int n = spawn_gather_occupied(r, occupied, OCCUPIED_MAX);
    Vec2 at;

    if (!arena_free_spot(r->arena, occupied, n, ENEMY_SIZE, r->spawn_seq,
                         &at)) {
        return false;
    }

    enemy_spawn(&r->enemies[slot],
                stage_pick_enemy(r->spec.stage, r->spawn_seq), at,
                r->spec.enemy_speed, r->spawn_seq, 1);
    r->spawn_seq++;
    return true;
}

bool spawn_pickup(Run *r)
{
    int slot = -1;

    for (int i = 0; i < PICKUPS_ON_SCREEN; i++) {
        if (!r->pickups[i].active) {
            slot = i;
            break;
        }
    }
    if (slot < 0) {
        return false;
    }

    Rect occupied[OCCUPIED_MAX];
    const int n = spawn_gather_occupied(r, occupied, OCCUPIED_MAX);
    Vec2 at;

    if (!arena_free_spot(r->arena, occupied, n, PICKUP_SIZE, r->spawn_seq,
                         &at)) {
        return false;
    }

    r->pickups[slot].body = sprite_make(at.x, at.y, PICKUP_SIZE, PICKUP_SIZE);
    r->pickups[slot].active = true;
    r->spawn_seq++;
    return true;
}

bool spawn_boss(Run *r)
{
    const int slot = free_enemy_slot(r);

    if (slot < 0 || r->spec.boss_hp <= 0) {
        return false;
    }

    Rect occupied[OCCUPIED_MAX];
    const int n = spawn_gather_occupied(r, occupied, OCCUPIED_MAX);
    Vec2 at;

    if (!arena_free_spot(r->arena, occupied, n, BOSS_SIZE, r->spec.stage,
                         &at)) {
        return false;
    }

    enemy_spawn(&r->enemies[slot], ENEMY_BOSS, at, r->spec.enemy_speed,
                r->spec.stage, r->spec.boss_hp);
    return true;
}
