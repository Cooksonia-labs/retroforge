/*
 * game_state.h -- the four states every game here moves through.
 *
 * A game supplies a table of callbacks, one row per state, and its loop
 * collapses to a tick and a draw:
 *
 *     static const GameStateDef STATES[GS_COUNT] = {
 *         [GS_TITLE] = { NULL, title_update, title_draw, "TITLE" },
 *         ... one row per state ...
 *     };
 *
 *     gs_init(STATES, GS_TITLE);
 *     while (1) {
 *         gs_tick();
 *         gs_draw();
 *         GRRLIB_Render();
 *     }
 *
 * Any callback may be NULL when a state has nothing to do for that phase.
 */

#ifndef RETROFORGE_GAME_STATE_H
#define RETROFORGE_GAME_STATE_H

/*
 * <stdbool.h>, not <grrlib.h>, and that one line is the difference between a
 * state machine two consoles can share and one three can.
 *
 * This header needed GRRLIB for exactly one thing: `bool`, on
 * gs_just_entered() below. game_state.c includes only this header and
 * <stddef.h> and calls nothing from any SDK -- so the module was already
 * console-free in substance, and the include was the only thing making it
 * look otherwise. It is why the root Makefile lists game_state.c as "needs
 * libogc or GRRLIB" and leaves it out of the host suite.
 *
 * Swapping it costs nothing on the consoles that have GRRLIB -- a freestanding
 * GCC supplies <stdbool.h> everywhere -- and it is what lets the PS1 port reuse
 * the state machine rather than reimplement it. Prompt 30.
 */
#include <stdbool.h>

typedef enum {
    GS_TITLE = 0,
    GS_PLAYING,
    GS_PAUSED,
    GS_GAME_OVER,
    GS_COUNT
} GameStateId;

typedef struct {
    void (*enter)(void);  /* once, on arrival -- reset score, place things */
    void (*update)(void); /* once per frame */
    void (*draw)(void);   /* once per frame, between clear and render */
    const char *name;     /* for debugging and on-screen labels */
} GameStateDef;

/* Installs the table and enters `initial`, running its enter() callback. */
void gs_init(const GameStateDef *table, GameStateId initial);

/*
 * Ask to change state. The switch happens at the end of the current tick,
 * not here -- a state that changed itself mid-update would carry on running
 * code belonging to a state it had already left, and the new state's draw()
 * would run in the same frame its enter() did. Deferring makes the
 * transition point exactly one place.
 *
 * Calling this twice in one tick keeps the last request.
 */
void gs_request(GameStateId next);

/* Runs the current state's update(), then applies any pending request. */
void gs_tick(void);

/* Runs the current state's draw(). */
void gs_draw(void);

GameStateId gs_current(void);
const char *gs_name(GameStateId state);

/* True during the first tick after entering a state, which is handy for
 * one-shot effects without needing an enter() callback. */
bool gs_just_entered(void);

#endif /* RETROFORGE_GAME_STATE_H */
