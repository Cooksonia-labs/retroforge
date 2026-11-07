/*
 * config_check.c -- proof that the staged shared logic sees THIS config.h.
 *
 * The shared game logic is compiled out of templates/top-down/source, and it
 * says `#include "config.h"`. The config.h it must get is the 320x240 one in
 * this directory; the config.h sitting next to it in its own directory is the
 * 640x480 Wii one.
 *
 * A quoted #include resolves against the including file's own directory
 * BEFORE any -I is consulted, so no include-path ordering can prefer this
 * file. The Makefile copies those sources into build/shared, which holds no
 * config.h, so the only one reachable is this template's.
 *
 * That mechanism has no symptom when it breaks. The build would succeed, and
 * the game would lay out a 612x404 arena on a 320x240 screen: the player
 * would start off-screen and every spawn would be placed outside the visible
 * area.
 *
 * So the assertions below read the numbers back THROUGH the shared headers --
 * run.h, which reaches config.h via arena.h, exactly as the staged arena.c
 * does. Every value checked is one that DIFFERS between the two configs.
 *
 * Nothing here runs. It is all compile-time, and the object it produces is
 * empty but for one unused constant.
 */

#include "run.h"

#define RF_SAME(what, value, wii)                                              \
    _Static_assert((what) == (value), #what                                    \
                   " is not " #value                                           \
                   " -- the shared logic is reading the Wii config.h (" #wii   \
                   "), which means the Makefile's staging regressed")

/* The screen itself. 640x480 on the Wii; exactly twice this. */
RF_SAME(SCREEN_WIDTH, 320, 640);
RF_SAME(SCREEN_HEIGHT, 240, 480);

/* The geometry the arena is built from. */
RF_SAME(ARENA_MARGIN, 7.0f, 14.0f);
RF_SAME(HUD_HEIGHT, 24.0f, 48.0f);

/* The things that move, and how fast. Scaling one without the other is what
 * would make something unoutrunnable, so both are pinned. */
RF_SAME(PLAYER_SIZE, 13.0f, 26.0f);
RF_SAME(RUN_SPEED, 1.7f, 3.4f);
RF_SAME(ENEMY_SIZE, 12.0f, 24.0f);
RF_SAME(BOSS_SIZE, 26.0f, 52.0f);
RF_SAME(ENEMY_SPEED_BASE, 0.575f, 1.15f);

/* The most load-bearing number in config.h: a spawn clearance scaled for the
 * wrong screen is an enemy appearing on top of the player. */
RF_SAME(SPAWN_CLEARANCE, 48.0f, 96.0f);
RF_SAME(PICKUP_SIZE, 9.0f, 18.0f);
RF_SAME(ORBITER_RADIUS, 60.0f, 120.0f);

/*
 * And the invariant the numbers above exist to serve: the arena has to FIT.
 *
 * Checking the constants one by one would still pass if a future edit scaled
 * them consistently but too generously. This is the same arithmetic
 * arena_make performs, asserted against the screen it has to fit inside.
 */
_Static_assert(2.0f * ARENA_MARGIN + PLAYER_SIZE < (float) SCREEN_WIDTH,
               "the arena margins and the player do not fit across the screen");
_Static_assert(
    HUD_HEIGHT + 2.0f * ARENA_MARGIN + PLAYER_SIZE < (float) SCREEN_HEIGHT,
    "the HUD, the margins and the player do not fit down the screen");

_Static_assert(SPAWN_CLEARANCE <
                   (float) SCREEN_HEIGHT - HUD_HEIGHT - 2.0f * ARENA_MARGIN,
               "SPAWN_CLEARANCE is taller than the arena; nothing can spawn");

/*
 * THE ASSERTION THIS CONSOLE ADDS, AND IT IS ABOUT THE STICK.
 *
 * The N64 is the only target here besides the Wii whose pad.c reports
 * stick_present, so it is the only one where STICK_DEADZONE is reached at
 * run time rather than compiled and ignored. A deadzone of zero would make a
 * stick at rest read as a full deflection in whatever direction its noise
 * happened to point; a deadzone at or above one would make the stick dead and
 * silently fall through to the D-pad, which is the version that looks like a
 * broken controller.
 */
_Static_assert(STICK_DEADZONE > 0.0f && STICK_DEADZONE < 1.0f,
               "STICK_DEADZONE must be inside (0,1); this is the one console "
               "where it is actually read");

/*
 * THE LINK-TIME ANCHOR.
 *
 * Every assertion above is compile-time, so they all vanish if this file
 * stops being compiled -- dropped from the Makefile's source list, renamed,
 * excluded by a stray pattern rule -- and the build stays green while the
 * guard is gone. A symbol main.c references is what makes the absence
 * detectable: the link fails, and an `mips64-elf-nm | grep` for this name is
 * a cheap check that the guard is still in the ROM.
 *
 * `used` and not `externally_visible`: this file is ALSO compiled by the host
 * test group, where the compiler is clang, and clang rejects the latter with
 * `unknown attribute` under -Werror. templates-genesis hit exactly that and
 * had to guard its attribute on an SDK-only macro; `used` is understood by
 * both compilers, so this one needs no guard.
 */
__attribute__((used)) const int rf_n64_config_checked = 1;
