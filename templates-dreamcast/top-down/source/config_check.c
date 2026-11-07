/*
 * config_check.c -- proof that the staged shared logic sees THIS config.h.
 *
 * The shared game logic is compiled out of templates/top-down/source, and it
 * says `#include "config.h"`. The config.h it must get is the one in this
 * directory; the config.h sitting next to it in its own directory is the Wii
 * one.
 *
 * A quoted #include resolves against the including file's own directory
 * BEFORE any -I is consulted, so no include-path ordering can prefer this
 * file. The Makefile copies those sources into build/shared, which holds no
 * config.h, so the only one reachable is this template's.
 *
 * ---------------------------------------------------------------------------
 * THIS CONSOLE CANNOT USE THE PROOF EVERY OTHER TREE USES, AND THAT IS THE
 * MOST IMPORTANT THING IN THIS FILE.
 *
 * templates-ps1, -gba, -psp, -genesis, -n64 and -nds all prove their staging
 * by asserting values that DIFFER from the Wii's: a 320-wide assertion
 * against a 640-wide header fails, so a broken staging stops the build.
 *
 * A Dreamcast screen is 640x480. SO IS A WII'S. Every number in this
 * console's config.h is the Wii's unchanged, which means an assertion like
 * `SCREEN_WIDTH == 640` would PASS whichever config.h the shared logic
 * picked up. The usual guard does not weaken here -- it stops existing, and
 * it does so while still reporting success, which is the worst way for a
 * check to fail.
 *
 * So the proof is a MARKER instead. RF_CONFIG_IS_DREAMCAST is defined in this
 * tree's config.h and in no other, and it is read below THROUGH run.h -- the
 * same path the staged arena.c takes to reach config.h. If the Wii's header
 * were the one found, the #error fires and names the file.
 *
 * That mechanism would have been the better one everywhere. The other trees
 * keep their value assertions because those catch a second, different thing:
 * a careless retune of a constant the rest of the game depends on. This file
 * keeps value assertions too, for exactly that reason -- they just cannot
 * carry the staging proof here.
 * ---------------------------------------------------------------------------
 */

#include "run.h"

#if !defined(RF_CONFIG_IS_DREAMCAST)
#error                                                                         \
    "the shared logic is NOT reading templates-dreamcast/top-down/source/config.h. \
The Makefile's staging block has regressed and the game is compiling against \
another console's constants. On this console no value assertion can detect \
that, because a Dreamcast screen is the same size as a Wii's -- see the long \
note at the top of this file."
#endif

/*
 * And the values, which are NOT a staging proof here and are still worth
 * pinning: they are the Wii's on purpose, so an edit that "fixed" one of them
 * to a scaled figure would be undoing a deliberate decision. The comparison
 * value and the Wii value are the same number in every line below, which is
 * the point.
 */
#define RF_WII_SAME(what, value)                                               \
    _Static_assert((what) == (value), #what                                    \
                   " is not " #value                                           \
                   " -- this console shares the Wii's geometry on purpose; "   \
                   "see the header note in config.h")

RF_WII_SAME(SCREEN_WIDTH, 640);
RF_WII_SAME(SCREEN_HEIGHT, 480);
RF_WII_SAME(ARENA_MARGIN, 14.0f);
RF_WII_SAME(HUD_HEIGHT, 48.0f);
RF_WII_SAME(PLAYER_SIZE, 26.0f);
RF_WII_SAME(RUN_SPEED, 3.4f);
RF_WII_SAME(ENEMY_SIZE, 24.0f);
RF_WII_SAME(BOSS_SIZE, 52.0f);
RF_WII_SAME(ENEMY_SPEED_BASE, 1.15f);
RF_WII_SAME(SPAWN_CLEARANCE, 96.0f);
RF_WII_SAME(PICKUP_SIZE, 18.0f);
RF_WII_SAME(ORBITER_RADIUS, 120.0f);

/*
 * The invariant the numbers above exist to serve: the arena has to FIT. The
 * same arithmetic arena_make performs, asserted against the screen.
 *
 * Comfortable on this console -- it has the joint-largest screen of the eight
 * -- and kept anyway, because it is the assertion that catches a scale factor
 * which is internally consistent and too generous, and because a game forged
 * from this template is free to change the screen.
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
 * A Dreamcast pad has an analogue stick as STANDARD -- not an accessory, as
 * the Wii's nunchuk is -- so this is the third of eight targets where
 * STICK_DEADZONE is read at run time rather than compiled and ignored. A
 * deadzone of zero would make a stick at rest read as a full deflection in
 * whatever direction its noise happened to point; one at or above 1 would
 * make the stick dead and silently fall through to the D-pad, which is the
 * version that looks like a broken controller.
 */
_Static_assert(STICK_DEADZONE > 0.0f && STICK_DEADZONE < 1.0f,
               "STICK_DEADZONE must be inside (0,1); this is one of the three "
               "consoles where it is actually read");

/*
 * THE LINK-TIME ANCHOR.
 *
 * Every assertion above is compile-time, so they all vanish if this file
 * stops being compiled -- dropped from the Makefile's source list, renamed,
 * excluded by a stray pattern rule -- and the build stays green while the
 * guard is gone. A symbol main.c references is what makes the absence
 * detectable: the link fails, and an `sh-elf-nm | grep` for this name is a
 * cheap check that the proof is still in the binary.
 *
 * `used` and not `externally_visible`, for the reason templates-n64's copy
 * gives: this file is ALSO compiled by the host test group, where the
 * compiler is clang, and clang rejects the latter with `unknown attribute`
 * under -Werror.
 */
__attribute__((used)) const int rf_dreamcast_config_checked = 1;
