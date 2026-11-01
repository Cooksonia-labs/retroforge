/*
 * config_check.c -- proof that the staged shared logic sees THIS config.h.
 *
 * ---------------------------------------------------------------------------
 * WHY THIS FILE EXISTS
 *
 * The shared game logic is compiled out of templates/top-down/source, and it
 * says `#include "config.h"`. The config.h it must get is the 480x272 one in
 * this directory; the config.h sitting next to it in its own directory is the
 * 640x480 Wii one.
 *
 * A quoted #include resolves against the including file's own directory BEFORE
 * any -I is consulted, so no include-path ordering can prefer this file. The
 * Makefile therefore copies those sources into a staging directory holding no
 * config.h, so the only one reachable is this template's. The PS1 and GBA
 * templates do the identical thing for the identical reason.
 *
 * That mechanism has no symptom when it breaks. The build would succeed, and
 * the game would lay out a 612x404 arena on a 480x272 screen: the player would
 * start off-centre, spawns would be placed outside the visible area, and the
 * first thing anybody would see is a mostly empty frame.
 *
 * So the assertions below read the numbers back THROUGH the shared headers --
 * run.h, which reaches config.h via arena.h, exactly as the staged arena.c
 * does. Every value checked is one that DIFFERS between the two configs, which
 * is what makes the check able to fail: if staging regressed, these are the
 * Wii's numbers and this file stops compiling.
 *
 * Nothing here runs. It is all compile-time, plus one symbol at the bottom
 * that exists so a build which dropped this translation unit can be caught.
 * ---------------------------------------------------------------------------
 */

#include "run.h"

/*
 * `_Static_assert` rather than the negative-array-size idiom CLAUDE.md shows,
 * because most of these are FLOATS. An array size has to be an integer
 * constant expression and C99 forbids floating operands in one, so
 * `typedef char a[(PLAYER_SIZE == 15.0f) ? 1 : -1]` is not portable C even
 * though GCC accepts it.
 */
#define RF_SAME(what, value, wii)                                              \
    _Static_assert((what) == (value), #what                                    \
                   " is not " #value                                           \
                   " -- the shared logic is reading the Wii config.h (" #wii   \
                   "), which means the Makefile's staging regressed")

/* The screen itself. 640x480 on the Wii. */
RF_SAME(SCREEN_WIDTH, 480, 640);
RF_SAME(SCREEN_HEIGHT, 272, 480);

/* The geometry the arena is built from. */
RF_SAME(ARENA_MARGIN, 8.0f, 14.0f);
RF_SAME(HUD_HEIGHT, 28.0f, 48.0f);

/* The things that move, and how fast. Scaling one without the other is what
 * would make something unoutrunnable, so both are pinned. */
RF_SAME(PLAYER_SIZE, 15.0f, 26.0f);
RF_SAME(RUN_SPEED, 1.93f, 3.4f);
RF_SAME(ENEMY_SIZE, 14.0f, 24.0f);
RF_SAME(BOSS_SIZE, 29.0f, 52.0f);
RF_SAME(ENEMY_SPEED_BASE, 0.652f, 1.15f);

/* The most load-bearing number in config.h: a spawn clearance scaled for the
 * wrong screen is an enemy appearing on top of the player. */
RF_SAME(SPAWN_CLEARANCE, 54.0f, 96.0f);
RF_SAME(PICKUP_SIZE, 10.0f, 18.0f);
RF_SAME(ORBITER_RADIUS, 68.0f, 120.0f);

/*
 * And the invariant those numbers exist to serve: the arena has to FIT.
 *
 * Checking the constants one by one would still pass if a future edit scaled
 * them consistently but too generously -- a dozen correct-looking numbers that
 * add up to a playfield taller than the panel. This is the same arithmetic
 * arena_make performs, asserted against the screen it has to fit inside.
 */
_Static_assert(2.0f * ARENA_MARGIN + PLAYER_SIZE < (float) SCREEN_WIDTH,
               "the arena margins and the player do not fit across the screen");
_Static_assert(
    HUD_HEIGHT + 2.0f * ARENA_MARGIN + PLAYER_SIZE < (float) SCREEN_HEIGHT,
    "the HUD, the margins and the player do not fit down the screen");

/* A spawn clearance bigger than the arena would make arena_free_spot fail
 * every time and the game would run with nothing in it -- which looks like a
 * spawning bug rather than a config one. */
_Static_assert(SPAWN_CLEARANCE <
                   (float) SCREEN_HEIGHT - HUD_HEIGHT - 2.0f * ARENA_MARGIN,
               "SPAWN_CLEARANCE is taller than the arena; nothing can spawn");

/*
 * THE LINK-TIME ANCHOR.
 *
 * Every assertion above is compile-time, so they all vanish if this file
 * stops being compiled -- dropped from OBJS, renamed, excluded by a stray
 * pattern rule -- and the build stays green while the guard is gone. A symbol
 * main.c references is what makes the absence detectable: the link fails, and
 * a `nm | grep` for this name is a cheap check that the guard is still in the
 * binary. templates-ps1 carries rf_ps1_config_checked for the same purpose.
 */
const int rf_psp_config_checked = 1;
