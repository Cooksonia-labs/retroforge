/*
 * config_check.c -- proves the PS1 config.h is the one the SHARED code sees.
 *
 * This file draws nothing and is called by nobody. It exists because the
 * failure it guards against is silent.
 *
 * The shared game logic lives in templates/top-down/source/, beside the WII
 * config.h, and C resolves #include "config.h" against the including file's
 * own directory before it consults any -I. So a naive PS1 build compiles
 * arena.c, enemy.c and run.c against 640x480 constants, emits no warning, and
 * produces a game whose arena is twice the size of the screen. The build
 * works around that by staging the shared sources into a directory with no
 * config.h in it (see CMakeLists.txt) -- and a workaround that is not
 * asserted is a workaround that stops working quietly.
 *
 * WHY IT ASSERTS THROUGH arena.h RATHER THAN config.h DIRECTLY. Including
 * config.h here would prove nothing: this file sits next to the PS1 config,
 * so its own sibling lookup finds the right one no matter how the include
 * path is set up. The headers below are the SHARED ones, reached through -I,
 * and each of them pulls config.h in by the same route the staged .c files
 * do. That is the path under test.
 *
 * Every value checked is one where the two consoles DIFFER, because a
 * constant with the same value on both would pass whichever file was found
 * and the check would be vacuous. The casts to int are there so the
 * comparison is an integer one -- these are float macros, and a float
 * equality test would be a warning under -Werror for no benefit.
 */

/* The shared headers, in the order a staged source reaches them. */
#include "arena.h"
#include "enemy.h"
#include "run.h"
#include "stages.h"

/* --- the four lengths this console halves ------------------------------- */

_Static_assert((int) ARENA_MARGIN == 7,
               "ARENA_MARGIN is not the PS1 value: the shared headers are "
               "seeing the Wii config.h. See config.h's header comment -- the "
               "shared sources must be staged into a directory that holds no "
               "config.h, or the sibling-include rule wins.");

_Static_assert((int) HUD_HEIGHT == 24,
               "HUD_HEIGHT is not the PS1 value; see the note above.");

_Static_assert((int) PLAYER_SIZE == 13,
               "PLAYER_SIZE is not the PS1 value; see the note above.");

_Static_assert((int) SPAWN_CLEARANCE == 48,
               "SPAWN_CLEARANCE is not the PS1 value; see the note above. This "
               "is the one that matters most: at the Wii's 96 the placer "
               "cannot fit a full arena of enemies into 306x202 and enemies "
               "silently stop spawning.");

/* --- and the derived arena, which is the thing players would actually see */

/*
 * Not a restatement of the four above: this is arena_make()'s own arithmetic,
 * so it catches a config that is individually right but adds up wrong, and it
 * pins the number the HUD layout in hud.c is drawn against.
 */
_Static_assert((int) (SCREEN_WIDTH - 2.0f * ARENA_MARGIN) == 306,
               "the arena is not 306 wide; hud.c's layout assumes it is");

_Static_assert((int) (SCREEN_HEIGHT - (HUD_HEIGHT + ARENA_MARGIN)
                      - ARENA_MARGIN)
                   == 202,
               "the arena is not 202 tall; hud.c's layout assumes it is");

/* --- and that the screen is the one the renderer sets up ---------------- */

_Static_assert(SCREEN_WIDTH == 320 && SCREEN_HEIGHT == 240,
               "gpu.c sets a 320x240 mode; config.h must agree with it");

/*
 * A translation unit with no external declarations is undefined behaviour in
 * C99 and a warning under -Wpedantic, so there is one. It is deliberately
 * something a linker will not drop silently if the file were ever removed
 * from the build by accident -- main.c references it.
 */
const int rf_ps1_config_checked = 1;
