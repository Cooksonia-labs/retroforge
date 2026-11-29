/*
 * config.h -- the feel constants that change when the screen does, for the
 * Game Boy Advance.
 *
 * The GBA twin of templates/top-down/source/config.h. The shared game logic is
 * compiled from that tree and includes THIS header, which is what makes the
 * identical stage curve, the identical five behaviours and the identical
 * scoring play on a 240x160 screen.
 *
 * SPLIT FROM theme.h BY ONE QUESTION: does this number change when the screen
 * changes? If yes it is here; if no it is in theme.h, written once and read by
 * every console. This file includes theme.h, so the shared sources see both
 * halves through the one include they already had.
 *
 * TWO INCLUDES, BOTH RESOLVED BY -I, AND FOR OPPOSITE REASONS. A quoted
 * #include resolves against the including file's own directory before any -I is
 * consulted.
 *
 *   config.h  cannot be picked by -I order while the shared sources sit beside
 *             the WII config.h -- the own-directory rule would hand them that
 *             one, silently. So the Makefile stages those sources into a
 *             directory holding no config.h, and -I then finds this file. See
 *             the staging block there, and source/config_check.c for the static
 *             assertions that prove it took.
 *
 *   theme.h   is not in this directory either, so the include below falls
 *             through to -I in the same way and finds the staged copy. Which is
 *             also what lets a forged GAME's own theme.h win: a game owns a
 *             file by that name in its own source directory, and its own
 *             directory is searched first.
 *
 * ---------------------------------------------------------------------------
 * ONE SCALE FACTOR, AND IT IS A THIRD -- SET BY THE HEIGHT, NOT THE WIDTH.
 *
 * The PS1 port could halve everything because 320x240 is exactly half of
 * 640x480 in both axes. 240x160 is not a uniform fraction of 640x480:
 *
 *     width   240 / 640 = 0.375
 *     height  160 / 480 = 0.333
 *
 * Scaling the axes by different amounts would distort the game rather than
 * shrink it -- time-to-cross is distance over speed, so a playfield squeezed
 * harder vertically than horizontally takes relatively longer to cross
 * downward than the Wii's does, and "nothing can outrun you" stops meaning
 * the same thing in both directions.
 *
 * So every distance and every speed is scaled by ONE factor, a third, chosen
 * from the SMALLER ratio. Taking the larger one would need an arena 180
 * pixels tall on a 160-pixel screen. The consequence is that the arena comes
 * out slightly WIDER in proportion than the Wii's -- 232x132 against a third
 * of the Wii's 612x404, which is 204x135 -- and wider is the safe direction:
 * more room is more spawn clearance and more time to collect, never less.
 *
 * Frame counts, scores, ratios and angles do NOT scale. They are not
 * distances -- which is the same sentence as the split above, from the other
 * side, and is why theme.h holds exactly those.
 * ---------------------------------------------------------------------------
 */

#ifndef TOP_DOWN_CONFIG_H
#define TOP_DOWN_CONFIG_H

#include "theme.h"

/* ------------------------------------- what theme.h means on THIS console */

/*
 * NO DEFINES IN THIS SECTION, deliberately. These are facts about how the GBA
 * treats constants that theme.h defines, and they have nowhere else to live:
 * theme.h is the portable file and must not acquire a paragraph about mode 4.
 * Each one was learned building this tree.
 *
 * GAME_TITLE is not the ROM header's title. gbafix writes a TWELVE-byte title
 * into the header, taken from the Makefile's $(GAME_TITLE) -- which defaults to
 * the output name and is truncated, so a long forged slug shortens rather than
 * failing the build. Two unrelated strings that happen to share a name.
 *
 * SAVE_NAME names a save slot nothing on this target reads. There is no
 * cartridge-SRAM code in this template, so the game says scores are not kept
 * rather than pretending. The shared hiscore.c formatting half is still
 * compiled, so the record format stays one format across consoles.
 *
 * FRAMES_PER_SECOND is 60 even though the GBA's real refresh is 59.73 Hz --
 * the same 60 the Wii uses for its own 59.94. The error is half a percent, four
 * seconds over a fifteen-minute run, and the alternative is worse: every stage
 * clock and spawn interval is an integer frame count, so a fractional rate
 * would turn all of them into rounding decisions. The clock is honest about
 * being measured in frames.
 *
 * STICK_DEADZONE is referenced by the shared input.c, which is compiled here,
 * so it has to exist -- but nothing reaches it: the GBA has no analogue stick
 * at all, so pad.c reports none and main.c never calls input_from_stick(). The
 * one console where "no stick" is a fact about the hardware rather than a
 * decision about what is safe to ship untested.
 *
 * THE COL_* LITERALS ARE NOT WRITTEN TO PIXELS. The GBA framebuffer in mode 4
 * is PALETTED, so draw.c holds a table mapping each colour to a palette index
 * and loads the palette from it at startup. A colour drawn that is not in that
 * table comes out magenta rather than approximately right, which is a
 * deliberate choice -- see draw.c. Changing a VALUE in theme.h is free here;
 * adding a NEW colour needs the table too.
 *
 * COL_VEIL's alpha byte is read as an alpha on the Wii; here it cannot be --
 * mode 4 writes go straight into a paletted framebuffer with no blending
 * hardware in the path at all. draw_veil() dims the frozen frame with a stipple
 * instead, which is the honest approximation on this console. See draw.c.
 */

/* ----------------------------------------------------------- the screen */

/*
 * LIBTONC ALREADY DEFINES THESE TWO, to exactly these values.
 *
 * tonc_video.h has `#define SCREEN_WIDTH 240` and `#define SCREEN_HEIGHT 160`,
 * so on the device this header is usually the second one to say so. C permits
 * a redefinition only when the replacement token list is identical, which 240
 * and 240 are -- but relying on that silently would mean a future edit to
 * either number produced a hard error with no explanation of which two files
 * disagreed. The guard makes libtonc the authority when it is present.
 *
 * They exist here at all for the HOST tests, which compile the shared
 * test sources against this config with no libtonc in sight, and which read
 * the screen size from config.h precisely so an inherited test is about the
 * console it was compiled for. config_check.c asserts the two agree.
 */
#ifndef SCREEN_WIDTH
#define SCREEN_WIDTH 240
#endif
#ifndef SCREEN_HEIGHT
#define SCREEN_HEIGHT 160
#endif

/* ----------------------------------------------------------- the geometry */

/*
 * The arena is the screen inset by this much on every side, below the HUD.
 *
 * 4.0 is the Wii's 14.0 scaled by a third and rounded up. An LCD does not
 * overscan the way a CRT does, so this is no longer about a television
 * cropping the edges -- it is what keeps the player's box off the very edge
 * of the panel, where it is hard to read against the bezel.
 */
#define ARENA_MARGIN 4.0f

/*
 * The HUD band across the top; the arena starts below it.
 *
 * 20, not the Wii's 48 scaled to 16. The HUD is the one thing here that is
 * not geometry: it is two rows of 8-pixel text, and two rows do not fit in
 * 16 pixels. Text does not scale with the playfield -- an 8-pixel glyph is
 * 8 pixels on every console, because it has to stay legible rather than stay
 * proportional.
 */
#define HUD_HEIGHT 20.0f

/* The player's box, and how fast they move. RUN_SPEED is pixels per frame,
 * so 1.0 is 60 pixels a second. */
#define PLAYER_SIZE 9.0f
#define RUN_SPEED 1.15f

/* ------------------------------------------------- speeds and enemy boxes */

/* Enemy speed on stage 1 and the increase per stage, in pixels per frame.
 * Scaled by the same third as RUN_SPEED, which is what keeps the late-game
 * figure below it and so keeps everything outrunnable in a straight line. */
#define ENEMY_SPEED_BASE 0.383f
#define ENEMY_SPEED_PER_STAGE 0.037f

/* Enemy box, and the boss's. */
#define ENEMY_SIZE 8.0f
#define BOSS_SIZE 17.0f

/* ------------------------------------------------------- enemy behaviours */

/* DRIFTER: the accel is pixels per frame per frame and scales. The ceiling on
 * the speed it builds is a factor and lives in theme.h. */
#define DRIFTER_ACCEL 0.03f

/* ORBITER: the radius it holds and the rate it closes are distances. How fast
 * it circles is turns per frame and lives in theme.h. */
#define ORBITER_RADIUS 40.0f
#define ORBITER_CLOSE_RATE 0.057f

/* ------------------------------------------------------------- the pickups */

/* The pickup's box. How many are on screen and how often one appears are
 * counts and frames, so they live in theme.h. */
#define PICKUP_SIZE 6.0f

/*
 * How far from the player, and from anything already in the arena, a new
 * thing must appear. Still the most load-bearing number in the file: an enemy
 * that spawns on top of the player is an unavoidable life loss with nothing
 * on screen to explain it.
 */
#define SPAWN_CLEARANCE 32.0f

/* --------------------------------------------------------------- CONTROLS */

/*
 * No #ifdef guard, unlike the Wii config.h's #ifdef GEKKO. That guard exists
 * because the Wii's config.h is also compiled on the host, where
 * <wiiuse/wpad.h> would not resolve. pad.h here pulls in nothing but
 * <tonc_input.h>'s key constants, and the GBA host-test group compiles this
 * file too -- so pad.h is written to be host-safe rather than guarded away.
 * See the note at the top of pad.h.
 */
#include "pad.h"

/*
 * A GBA has no orientation and no system button, so both halves of the Wii's
 * grip question collapse and PAUSE has to go somewhere real.
 *
 *   START   pauses, which is what START does on a handheld
 *   SELECT  ends the run, the Wii's "+" with the only other spare button
 *   A       starts and confirms
 *
 * There is no QUIT_BUTTON. A Wii game returns to the Homebrew Channel; a
 * cartridge returns to nothing. main.c has no quit path for the same reason.
 */
#define MOVE_UP_BUTTON RF_UPRIGHT_UP
#define MOVE_DOWN_BUTTON RF_UPRIGHT_DOWN
#define MOVE_LEFT_BUTTON RF_UPRIGHT_LEFT
#define MOVE_RIGHT_BUTTON RF_UPRIGHT_RIGHT
#define START_BUTTON RF_BTN_A
#define PAUSE_BUTTON RF_BTN_PLUS
#define END_RUN_BUTTON RF_BTN_MINUS

#endif /* TOP_DOWN_CONFIG_H */
