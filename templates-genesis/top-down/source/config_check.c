/*
 * config_check.c -- proof that the staged shared logic sees THIS config.h.
 *
 * ---------------------------------------------------------------------------
 * WHY THIS FILE EXISTS
 *
 * The shared game logic is compiled out of templates/top-down/source, and it
 * says `#include "config.h"`. The config.h it must get is the 320x224 one in
 * this directory; the config.h sitting next to it in its own directory is the
 * 640x480 Wii one.
 *
 * A quoted #include resolves against the including file's own directory
 * BEFORE any -I is consulted, so no include-path ordering can prefer this
 * file. The Makefile therefore copies those sources into build/src, which
 * holds no config.h, so the only one reachable is this template's.
 *
 * THERE IS A SECOND CONFIG.H ON THIS TARGET AND ONLY ON THIS TARGET. SGDK
 * ships one of its own at $GDK/inc/config.h -- MODULE_MEGAWIFI,
 * ENABLE_BANK_SWITCH and the rest -- and SGDK's own headers include it by
 * that name. Both files are therefore reachable from the same compile, and
 * nothing collides only because each is found by the own-directory rule from
 * inside its own tree: genesis.h sits beside SGDK's, the staged sources reach
 * ours through -Isource. The assertions below are what prove which one won
 * for the game's half, and they would be worth having on this console even if
 * the Wii config.h did not exist.
 *
 * That mechanism has no symptom when it breaks. The build would succeed, and
 * the game would lay out a 612x404 arena on a 320x224 screen: the player
 * would start off-screen, every spawn would be placed outside the visible
 * area, and the first thing anybody would see is a mostly empty frame.
 *
 * So the assertions below read the numbers back THROUGH the shared headers --
 * run.h, which reaches config.h via arena.h, exactly as the staged arena.c
 * does. Every value checked is one that DIFFERS between the two configs,
 * which is what makes the check able to fail: if staging regressed, these are
 * the Wii's numbers and this file stops compiling.
 *
 * Nothing here runs. It is all compile-time, and the object it produces is
 * empty but for one unused constant.
 * ---------------------------------------------------------------------------
 */

#include "run.h"

#include "gfx.h"

/*
 * `_Static_assert` rather than the negative-array-size idiom CLAUDE.md shows,
 * because these are FLOATS. An array size has to be an integer constant
 * expression and C99 forbids floating operands in one, so
 * `typedef char a[(PLAYER_SIZE == 16.0f) ? 1 : -1]` is not portable C even
 * though GCC accepts it. _Static_assert takes a scalar constant expression,
 * which a float comparison is.
 */
#define RF_SAME(what, value, wii)                                              \
    _Static_assert((what) == (value), #what                                    \
                   " is not " #value                                           \
                   " -- the shared logic is reading the Wii config.h (" #wii   \
                   "), which means the Makefile's staging regressed")

/* The screen itself. 640x480 on the Wii. */
RF_SAME(SCREEN_WIDTH, 320, 640);
RF_SAME(SCREEN_HEIGHT, 224, 480);

/* The geometry the arena is built from. */
RF_SAME(ARENA_MARGIN, 8.0f, 14.0f);
RF_SAME(HUD_HEIGHT, 24.0f, 48.0f);

/* The things that move, and how fast. Scaling one without the other is what
 * would make something unoutrunnable, so both are pinned. */
RF_SAME(PLAYER_SIZE, 16.0f, 26.0f);
RF_SAME(RUN_SPEED, 1.61f, 3.4f);
RF_SAME(ENEMY_SIZE, 16.0f, 24.0f);
RF_SAME(BOSS_SIZE, 32.0f, 52.0f);
RF_SAME(ENEMY_SPEED_BASE, 0.536f, 1.15f);

/* The most load-bearing number in config.h: a spawn clearance scaled for the
 * wrong screen is an enemy appearing on top of the player. */
RF_SAME(SPAWN_CLEARANCE, 45.0f, 96.0f);
RF_SAME(PICKUP_SIZE, 8.0f, 18.0f);
RF_SAME(ORBITER_RADIUS, 56.0f, 120.0f);

/*
 * And the invariant the numbers above exist to serve: the arena has to FIT.
 *
 * Checking the constants one by one would still pass if a future edit scaled
 * them consistently but too generously -- twelve correct-looking numbers that
 * add up to a playfield taller than the screen. This is the same arithmetic
 * arena_make performs, asserted against the screen it has to fit inside.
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
 * ---------------------------------------------------------------------------
 * AND THE ASSERTIONS NO OTHER PORT NEEDS: THE TILE GRID.
 *
 * draw.c routes a rectangle to tilemap cells only when it is aligned to the
 * 8-pixel grid in both position and size, and to hardware sprites otherwise.
 * That rule is invisible at the call site -- a misaligned arena would still
 * draw, as sprites, and would eat the per-scanline sprite budget for 184
 * lines and drop most of the game's enemies to make room.
 *
 * So the numbers the arena and the HUD are built from are asserted to be
 * multiples of 8 here, where the cost of being wrong is a compile error
 * rather than a frame that is missing its enemies for reasons nobody can see.
 *
 * Integer casts because the operands are floats and the % operator is not
 * defined on them; every one of these is a whole number by construction, and
 * the equality assertion above each pins the value anyway.
 */
_Static_assert((int) ARENA_MARGIN % 8 == 0,
               "ARENA_MARGIN is not a multiple of 8, so the arena would draw "
               "as hundreds of hardware sprites instead of tilemap cells");
_Static_assert((int) HUD_HEIGHT % 8 == 0,
               "HUD_HEIGHT is not a multiple of 8, so the arena would start "
               "mid-cell and draw as sprites");
_Static_assert(SCREEN_WIDTH % 8 == 0 && SCREEN_HEIGHT % 8 == 0,
               "the screen does not divide into whole 8-pixel cells");
_Static_assert(SCREEN_WIDTH / 8 == GFX_CELLS_X &&
                   SCREEN_HEIGHT / 8 == GFX_CELLS_Y,
               "gfx.h's cell counts disagree with config.h's screen size");

/* The drawn sizes, for the same reason: a sprite's size is a count of tiles
 * even though its position is a pixel, so a size that is not a multiple of 8
 * rounds up and covers more than it was asked to. */
_Static_assert((int) PLAYER_SIZE % 8 == 0 && (int) ENEMY_SIZE % 8 == 0 &&
                   (int) BOSS_SIZE % 8 == 0 && (int) PICKUP_SIZE % 8 == 0,
               "a drawn size is not a multiple of 8; see the note at the top "
               "of config.h on why this console rounds them up");

/*
 * A pickup is drawn by draw_disc, which has one baked 8x8 disc tile and falls
 * back to a square for anything bigger. A pickup that silently became a
 * square is a pickup that no longer reads as a pickup.
 */
_Static_assert(PICKUP_SIZE <= 8.0f,
               "PICKUP_SIZE is wider than the baked disc tile, so pickups "
               "would draw as squares; see draw_disc in draw.c");

/*
 * THE SPRITE BUDGET, which is the one hardware limit this game can actually
 * reach.
 *
 * draw.c spends two sprites on the player, two on each live enemy, one on
 * each pickup, one on each life pip and at most five on the boss bar's fill.
 * The VDP shows 80. This is that sum, asserted rather than trusted, because
 * raising MAX_ENEMY_SLOTS is an obvious thing for a forged game to do and the
 * failure is silent: the hardware simply stops drawing the sprites that do
 * not fit.
 */
_Static_assert(2 + (2 * MAX_ENEMY_SLOTS) + PICKUPS_ON_SCREEN + LIVES_START +
                       5 <=
                   GFX_SPRITE_MAX,
               "the worst-case sprite count exceeds what the VDP can show; "
               "see the budget in gfx.h");

/*
 * THE LINK-TIME ANCHOR.
 *
 * Every assertion above is compile-time, so they all vanish if this file stops
 * being compiled -- dropped from the Makefile's source list, renamed, excluded
 * by a stray pattern rule -- and the build stays green while the guard is
 * gone. A symbol main.c references is what makes the absence detectable: the
 * link fails, and an `m68k-elf-nm | grep` for this name is a cheap check that
 * the guard is still in the ROM. templates-ps1, templates-gba and
 * templates-psp carry the same thing under their own names, and
 * scripts/smoke.sh greps for all four.
 */
/*
 * `externally_visible` BECAUSE SGDK BUILDS WITH LTO, and without it this
 * anchor is invisible to the thing that checks for it.
 *
 * makefile.gen's release goal passes `-flto -flto=auto -ffat-lto-objects` and
 * links with `-Wl,--gc-sections`, so a const int whose only reader compares
 * it against zero is constant-folded at link time and the symbol never
 * reaches the ELF. Measured: `m68k-elf-nm out/rom.out | grep -c
 * rf_genesis_config_checked` returned 0 before this attribute and 1 after,
 * which is why scripts/smoke.sh's guard would have reported the proof missing
 * on a build where it was present.
 *
 * The LINK dependency is real either way -- dropping this file from the
 * source list fails the link with an undefined reference, which smoke.sh also
 * proves -- but a guard nobody can observe is a guard that gets deleted. SGDK
 * marks its own rom_header the same way, for the same reason: a definition
 * whose only consumer is further down the toolchain needs telling.
 */
/*
 * GUARDED ON SGDK_GCC BECAUSE TWO COMPILERS BUILD THIS FILE, and only one of
 * them has ever heard of the attribute.
 *
 * makefile.gen defines SGDK_GCC and the root Makefile's tdgen_ host group does
 * not, which makes it the exact discriminator: `externally_visible` is a GCC
 * attribute, the host compiler here is Apple clang, and clang's response is
 * `unknown attribute 'externally_visible' ignored` -- a warning, which the
 * host build's -Werror turns into a failed compile.
 *
 * Caught by smoke.sh stage 2 after the device build had been green for an
 * hour. The device build is the one that NEEDS the attribute and the host
 * build is the one that rejects it, so no single build could have found this;
 * only the gate that runs both.
 */
#ifdef SGDK_GCC
#define RF_LINK_ANCHOR __attribute__((externally_visible))
#else
#define RF_LINK_ANCHOR
#endif

RF_LINK_ANCHOR const int rf_genesis_config_checked = 1;
