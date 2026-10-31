/*
 * config_check.c -- proof that the staged shared logic sees THIS config.h.
 *
 * ---------------------------------------------------------------------------
 * WHY THIS FILE EXISTS
 *
 * The shared game logic is compiled out of templates/top-down/source, and it
 * says `#include "config.h"`. The config.h it must get is the 240x160 one in
 * this directory; the config.h sitting next to it in its own directory is the
 * 640x480 Wii one.
 *
 * A quoted #include resolves against the including file's own directory
 * BEFORE any -I is consulted, so no include-path ordering can prefer this
 * file -- measured all three ways, and all three pick the Wii's. The
 * Makefile therefore copies those sources into build/shared, which holds no
 * config.h, so the only one reachable is this template's.
 *
 * That mechanism has no symptom when it breaks. The build would succeed, and
 * the game would lay out a 612x404 arena on a 240x160 screen: the player
 * would start off-screen, every spawn would be placed outside the visible
 * area, and the first thing anybody would see is a mostly empty frame.
 *
 * So the assertions below read the numbers back THROUGH the shared headers --
 * run.h, which reaches config.h via arena.h, exactly as the staged
 * arena.c does. Every value checked is one that DIFFERS between the two
 * configs, which is what makes the check able to fail: if staging regressed,
 * these are the Wii's numbers and this file stops compiling.
 *
 * Nothing here runs. It is all compile-time, and the object it produces is
 * empty but for one unused constant.
 * ---------------------------------------------------------------------------
 */

#include "run.h"

/*
 * `_Static_assert` rather than the negative-array-size idiom CLAUDE.md shows,
 * because these are FLOATS. An array size has to be an integer constant
 * expression and C99 forbids floating operands in one, so
 * `typedef char a[(PLAYER_SIZE == 9.0f) ? 1 : -1]` is not portable C even
 * though GCC accepts it. _Static_assert takes a scalar constant expression,
 * which a float comparison is.
 */
#define RF_SAME(what, value, wii)                                              \
    _Static_assert((what) == (value), #what                                    \
                   " is not " #value                                           \
                   " -- the shared logic is reading the Wii config.h (" #wii   \
                   "), which means the Makefile's staging regressed")

/* The screen itself. 640x480 on the Wii. */
RF_SAME(SCREEN_WIDTH, 240, 640);
RF_SAME(SCREEN_HEIGHT, 160, 480);

/* The geometry the arena is built from. */
RF_SAME(ARENA_MARGIN, 4.0f, 14.0f);
RF_SAME(HUD_HEIGHT, 20.0f, 48.0f);

/* The things that move, and how fast. Halving one without the other is what
 * would make something unoutrunnable, so both are pinned. */
RF_SAME(PLAYER_SIZE, 9.0f, 26.0f);
RF_SAME(RUN_SPEED, 1.15f, 3.4f);
RF_SAME(ENEMY_SIZE, 8.0f, 24.0f);
RF_SAME(BOSS_SIZE, 17.0f, 52.0f);
RF_SAME(ENEMY_SPEED_BASE, 0.383f, 1.15f);

/* The most load-bearing number in config.h: a spawn clearance scaled for the
 * wrong screen is an enemy appearing on top of the player. */
RF_SAME(SPAWN_CLEARANCE, 32.0f, 96.0f);
RF_SAME(PICKUP_SIZE, 6.0f, 18.0f);
RF_SAME(ORBITER_RADIUS, 40.0f, 120.0f);

/*
 * And the invariant the numbers above exist to serve: the arena has to FIT.
 *
 * Checking the constants one by one would still pass if a future edit scaled
 * them consistently but too generously -- twelve correct-looking numbers that
 * add up to a playfield taller than the screen. This is the same arithmetic
 * arena_make performs, asserted against the panel it has to fit inside.
 */
_Static_assert(2.0f * ARENA_MARGIN + PLAYER_SIZE < (float) SCREEN_WIDTH,
               "the arena margins and the player do not fit across the screen");
_Static_assert(
    HUD_HEIGHT + 2.0f * ARENA_MARGIN + PLAYER_SIZE < (float) SCREEN_HEIGHT,
    "the HUD, the margins and the player do not fit down the screen");

/*
 * A spawn clearance bigger than the arena would make arena_free_spot fail
 * every time, and the game would run with nothing in it -- which looks like a
 * spawning bug rather than a config one.
 */
_Static_assert(SPAWN_CLEARANCE <
                   (float) SCREEN_HEIGHT - HUD_HEIGHT - 2.0f * ARENA_MARGIN,
               "SPAWN_CLEARANCE is taller than the arena; nothing can spawn");

/*
 * THE LINK-TIME ANCHOR.
 *
 * Every assertion above is compile-time, so they all vanish if this file stops
 * being compiled -- dropped from the Makefile's source list, renamed, excluded
 * by a stray pattern rule -- and the build stays green while the guard is
 * gone. A symbol main.c references is what makes the absence detectable: the
 * link fails, and a `nm | grep` for this name is a cheap check that the guard
 * is still in the ROM. templates-ps1 and templates-psp carry the same thing
 * under their own names, and scripts/smoke.sh greps for all three.
 *
 * It was `rf_config_check_ok` and referenced by nothing, which made it the one
 * of the three ports whose staging proof really could be dropped silently.
 */
const int rf_gba_config_checked = 1;
