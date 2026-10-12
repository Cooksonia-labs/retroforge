#include "game_state.h"

#include <stddef.h>

/* No state can legally be requested with this value, so it doubles as
 * "nothing pending". */
#define NO_REQUEST GS_COUNT

static const GameStateDef *states = NULL;
static GameStateId current = GS_TITLE;
static GameStateId requested = NO_REQUEST;
static bool just_entered = false;

static void enter(GameStateId id)
{
    current = id;
    just_entered = true;

    if (states != NULL && states[id].enter != NULL) {
        states[id].enter();
    }
}

void gs_init(const GameStateDef *table, GameStateId initial)
{
    states = table;
    requested = NO_REQUEST;

    if (table == NULL || initial >= GS_COUNT) {
        return;
    }
    enter(initial);
}

void gs_request(GameStateId next)
{
    /* Reject nonsense here rather than indexing the table with it later. */
    if (next >= GS_COUNT) {
        return;
    }
    requested = next;
}

void gs_tick(void)
{
    if (states == NULL) {
        return;
    }

    if (states[current].update != NULL) {
        states[current].update();
    }

    /* Clear the flag after update() has had its one chance to see it. */
    just_entered = false;

    if (requested != NO_REQUEST) {
        const GameStateId next = requested;
        requested = NO_REQUEST;
        enter(next);
    }
}

void gs_draw(void)
{
    if (states == NULL) {
        return;
    }
    if (states[current].draw != NULL) {
        states[current].draw();
    }
}

GameStateId gs_current(void)
{
    return current;
}

const char *gs_name(GameStateId state)
{
    if (states == NULL || state >= GS_COUNT || states[state].name == NULL) {
        return "?";
    }
    return states[state].name;
}

bool gs_just_entered(void)
{
    return just_entered;
}
