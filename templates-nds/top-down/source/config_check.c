/*
 * config_check.c -- proof that the staged shared logic sees THIS config.h.
 *
 * The shared game logic is compiled out of templates/top-down/source, and it
 * says `#include "config.h"`. The config.h it must get is the 256x192 one in
 * this directory; the config.h sitting next to it in its own directory is the
 * 640x480 Wii one.
 *
 * A quoted #include resolves against the including file's own directory
 * BEFORE any -I is consulted, so no include-path ordering can prefer this
 * file. The Makefile copies those sources into build/shared, which holds no
 * config.h, so the only one reachable is this template's.
 *
 * That mechanism has no symptom when it breaks. The build would succeed, and
 * the game would lay out a 612x404 arena on a 256x192 screen: the player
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

/* The screen itself. 640x480 on the Wii; exactly 0.4 of it here, which is the
 * factor every distance below is scaled by. */
RF_SAME(SCREEN_WIDTH, 256, 640);
RF_SAME(SCREEN_HEIGHT, 192, 480);

/* The geometry the arena is built from. ARENA_MARGIN is 14.0 x 0.4;
 * HUD_HEIGHT is the deliberate exception config.h's header describes, because
 * an 8-pixel glyph is 8 pixels on every console. */
RF_SAME(ARENA_MARGIN, 5.6f, 14.0f);
RF_SAME(HUD_HEIGHT, 24.0f, 48.0f);

/* The things that move, and how fast. Scaling one without the other is what
 * would make something unoutrunnable, so both are pinned. */
RF_SAME(PLAYER_SIZE, 10.4f, 26.0f);
RF_SAME(RUN_SPEED, 1.36f, 3.4f);
RF_SAME(ENEMY_SIZE, 9.6f, 24.0f);
RF_SAME(BOSS_SIZE, 20.8f, 52.0f);
RF_SAME(ENEMY_SPEED_BASE, 0.46f, 1.15f);

/* The most load-bearing number in config.h: a spawn clearance scaled for the
 * wrong screen is an enemy appearing on top of the player. */
RF_SAME(SPAWN_CLEARANCE, 38.4f, 96.0f);
RF_SAME(PICKUP_SIZE, 7.2f, 18.0f);
RF_SAME(ORBITER_RADIUS, 48.0f, 120.0f);

/*
 * And the invariant the numbers above exist to serve: the arena has to FIT.
 *
 * Checking the constants one by one would still pass if a future edit scaled
 * them consistently but too generously. This is the same arithmetic
 * arena_make performs, asserted against the screen it has to fit inside --
 * and on this console that screen is the smallest of the seven, so it is the
 * one where a careless scale factor runs out of room first.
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
 * THE ASSERTION THIS CONSOLE ADDS, AND IT IS ABOUT THE POINTER.
 *
 * The DS is the only target here besides the Wii whose pad.c reports
 * pointer_valid, and the reason it can is that gfx.c puts the game's
 * framebuffer on the TOUCH screen -- so the digitiser's coordinates and the
 * arena's coordinates are the same numbers, with no mapping anywhere.
 *
 * That equivalence is an assumption about the hardware, and it is checkable:
 * the DS's two panels are both 256x192, so a config.h that asked for anything
 * else would silently break the correspondence pad.c relies on. There is no
 * run-time check for this and no symptom either -- a pointer would simply
 * report the wrong place.
 */
_Static_assert(SCREEN_WIDTH == 256 && SCREEN_HEIGHT == 192,
               "pad.c reports the touch position as a game coordinate with no "
               "scaling, which is only true while the framebuffer is the "
               "panel's own 256x192");

/*
 * And the stick, asserted the other way round from the N64's.
 *
 * templates-n64 requires STICK_DEADZONE to be inside (0,1) because that is
 * the one console where it is read. Here it is NOT read -- pad.c reports
 * stick_present = false -- so the useful assertion is about the constant
 * still EXISTING, because the shared input.c references it unconditionally
 * and a config.h that dropped it would fail to compile in a way that pointed
 * at the shared tree rather than at this file.
 */
_Static_assert(STICK_DEADZONE >= 0.0f,
               "STICK_DEADZONE must exist even on a console with no stick: "
               "the shared input.c reads it unconditionally");

/*
 * THE LINK-TIME ANCHOR.
 *
 * Every assertion above is compile-time, so they all vanish if this file
 * stops being compiled -- dropped from the Makefile's source list, renamed,
 * excluded by a stray pattern rule -- and the build stays green while the
 * guard is gone. A symbol main.c references is what makes the absence
 * detectable: the link fails, and an `arm-none-eabi-nm | grep` for this name
 * is a cheap check that the guard is still in the ROM.
 *
 * `used` and not `externally_visible`, for the reason templates-n64's copy
 * gives: this file is ALSO compiled by the host test group, where the
 * compiler is clang, and clang rejects the latter with `unknown attribute`
 * under -Werror.
 */
__attribute__((used)) const int rf_nds_config_checked = 1;
