/*
 * config.h -- every feel constant in the game, for the Sega Mega Drive.
 *
 * The Mega Drive twin of templates/top-down/source/config.h. The shared game
 * logic is compiled from that tree and includes THIS header, which is what
 * makes the identical stage curve, the identical five behaviours and the
 * identical scoring play on a 320x224 screen.
 *
 * It is NOT done with -I order, which cannot work: a quoted #include resolves
 * against the including file's own directory before any -I is consulted, and
 * the shared sources sit beside the Wii config.h. The Makefile stages them
 * into a directory with no config.h instead; see the staging block there, and
 * source/config_check.c for the static assertions that prove it took.
 *
 * ---------------------------------------------------------------------------
 * ONE SCALE FACTOR, AND THEN EVERY DRAWN SIZE ROUNDED UP TO EIGHT.
 *
 * The scale factor is chosen the way templates-gba's is -- one factor for
 * every distance and every speed, taken from the SMALLER of the two screen
 * ratios, because scaling the axes by different amounts distorts the game
 * rather than shrinking it:
 *
 *     width   320 / 640 = 0.500
 *     height  224 / 480 = 0.467
 *
 * so 0.467, which is 1.4x the GBA's third and is how every number below was
 * derived from that file. Taking 0.5 would want an arena 202 pixels tall and
 * there are 196 to give once the HUD and the margins are out.
 *
 * THEN A SECOND RULE THAT NO OTHER TARGET HAS. This console has no
 * framebuffer: the moving things are hardware sprites and the scenery is
 * tilemap cells, and both are addressed in 8-pixel tiles (see gfx.h, which
 * shows the arithmetic that rules a software bitmap out). A sprite's SIZE is
 * a count of tiles even though its POSITION is a pixel, so every size this
 * file gives to something drawn is a multiple of 8:
 *
 *     PLAYER_SIZE   9  ->  12.6 scaled  ->  16
 *     ENEMY_SIZE    8  ->  11.2 scaled  ->  16
 *     BOSS_SIZE    17  ->  23.8 scaled  ->  32
 *     PICKUP_SIZE   6  ->   8.4 scaled  ->   8
 *
 * The player and the ordinary enemy land on the same 16, where the GBA has 9
 * against 8. That is the one place this console changes a number rather than
 * scaling it, and it is safe in the direction that matters: both boxes grow
 * together, so a contact is still symmetric, and the arena comes out
 * proportionally WIDER than the Wii's -- 304x184 against 0.467 of 612x404,
 * which is 286x189 -- and wider is the safe direction, as more room is more
 * spawn clearance and more time to collect, never less.
 *
 * Frame counts, scores, ratios and angles do NOT scale. They are not
 * distances.
 * ---------------------------------------------------------------------------
 */

#ifndef TOP_DOWN_CONFIG_H
#define TOP_DOWN_CONFIG_H

#include "theme.h"

/* ------------------------------------- what theme.h means on THIS console */

/*
 * NO DEFINES IN THIS SECTION, deliberately. These are facts about how a Mega
 * Drive treats constants that theme.h defines, and they have nowhere else to
 * live: theme.h is the portable file and must not acquire a paragraph about
 * palette banks.
 *
 * GAME_TITLE is not the ROM header's title. source/rom_head.c writes a
 * 48-byte title into the Mega Drive header, taken from the Makefile's
 * $(TARGET) by way of -DRF_ROM_TITLE -- so a forged slug ends up in the header
 * a flashcart menu reads, while GAME_TITLE is the string the game prints. Two
 * unrelated strings that happen to describe the same game.
 *
 * SAVE_NAME names a save slot nothing on this target reads. There is no
 * cartridge-SRAM code in this template, so the game says scores are not kept
 * rather than pretending. The shared hiscore.c formatting half is still
 * compiled, so the record format stays one format across consoles.
 *
 * MAX_ENEMY_SLOTS IS ALSO A SPRITE BUDGET HERE. draw.c spends at most two
 * hardware sprites per enemy and the VDP has 80, which leaves room for sixteen
 * enemies, the boss, the player, three pickups and the HUD's pips with a wide
 * margin. gfx.h carries the arithmetic.
 *
 * STICK_DEADZONE is referenced by the shared input.c, which is compiled here,
 * so it has to exist -- but nothing reaches it: a Mega Drive pad is a D-pad and
 * three buttons, so pad.c reports no stick and main.c never calls
 * input_from_stick(). Like the GBA, a fact about the hardware rather than a
 * decision about what is safe to ship untested.
 *
 * THE COL_* LITERALS GO THROUGH FOUR BANKS OF SIXTEEN nine-bit colours, and a
 * tile or a sprite can only reach the sixteen in the bank its tilemap cell
 * names. draw.c holds the table that assigns each literal a (bank, index) pair
 * and loads the banks from it at startup; see the note there on why eighteen
 * colours need two banks and what the other two are for. A colour drawn that
 * is not in that table comes out magenta rather than approximately right, the
 * same deliberate choice templates-gba makes.
 *
 * Nine bits means three bits a channel, so every literal is quantised to one
 * of eight levels per channel on the way in. That is the console, not a
 * shortcut: it is why these are the Wii's colours rather than colours chosen
 * for this screen.
 *
 * COL_VEIL IS READ AS NOTHING AT ALL. draw_veil() switches the VDP into SHADOW
 * mode, which halves the brightness of the entire display in hardware and
 * takes no colour and no pixels. The one place where this console does the job
 * BETTER than the GBA's stipple rather than worse; see draw.c. The literal
 * stays in theme.h so hud.c reads the same on every console.
 */

/* ----------------------------------------------------------- the screen */

/*
 * 320x224 is H40 mode on an NTSC Mega Drive, which gfx.c selects explicitly.
 *
 * Unlike the GBA's, these two names collide with nothing in the SDK: SGDK
 * reports the live values through VDP_getScreenWidth() and
 * VDP_getScreenHeight() as functions rather than macros, so there is no
 * redefinition to guard against -- and config_check.c asserts the two agree
 * on the device anyway, which is the half that matters.
 *
 * They exist here at all for the HOST tests, which compile the shared test
 * sources against this config with no SGDK in sight, and which read the
 * screen size from config.h precisely so an inherited test is about the
 * console it was compiled for.
 *
 * 224 and not 240: 240 exists on this hardware but only on PAL, where the
 * refresh is 50 Hz. Every stage clock and spawn interval below is a frame
 * count, so choosing the taller screen would also choose a game that runs
 * five sixths as fast. H40/224/NTSC is the mode the numbers are written for.
 */
#define SCREEN_WIDTH 320
#define SCREEN_HEIGHT 224

/* ----------------------------------------------------------- the geometry */

/*
 * The arena is the screen inset by this much on every side, below the HUD.
 *
 * 8.0, which is the Wii's 14.0 scaled (6.5) rounded up to the tile grid --
 * the arena's edge is drawn as tilemap cells, so an inset that is not a
 * multiple of 8 would put its one-pixel outline inside a cell that also has
 * to hold floor. A Mega Drive is a television console, so unlike the GBA this
 * really is about overscan again: a CRT crops the edges, and 8 pixels is the
 * margin that keeps the outline visible on a set that does.
 */
#define ARENA_MARGIN 8.0f

/*
 * The HUD band across the top; the arena starts below it.
 *
 * 24, not the Wii's 48 scaled to 22. The HUD is the one thing here that is
 * not geometry: it is two rows of 8-pixel text, and text does not scale with
 * the playfield -- an 8-pixel glyph is 8 pixels on every console, because it
 * has to stay legible rather than stay proportional. 24 is three tile rows,
 * which is two rows of text plus the padding between them, and it keeps the
 * top of the arena on a cell boundary.
 */
#define HUD_HEIGHT 24.0f

/* The player's box, and how fast they move. RUN_SPEED is pixels per frame,
 * so 1.0 is 60 pixels a second. 16.0 is the GBA's 9 scaled to 12.6 and
 * rounded up to the tile grid; see the note at the top of this file. */
#define PLAYER_SIZE 16.0f
#define RUN_SPEED 1.61f

/* ------------------------------------------------- speeds and enemy boxes */

/* Enemy speed on stage 1 and the increase per stage, in pixels per frame.
 * Scaled by the same 0.467 as RUN_SPEED, which is what keeps the late-game
 * figure below it and so keeps everything outrunnable in a straight line. */
#define ENEMY_SPEED_BASE 0.536f
#define ENEMY_SPEED_PER_STAGE 0.052f

/* Enemy box, and the boss's. Both rounded up to the tile grid. */
#define ENEMY_SIZE 16.0f
#define BOSS_SIZE 32.0f

/* ------------------------------------------------------- enemy behaviours */

/* DRIFTER: the accel is pixels per frame per frame and scales; the max is a
 * factor and does not. */
#define DRIFTER_ACCEL 0.042f

/* ORBITER: the radius and the close rate are distances; the angular speed is
 * turns per frame and is not. */
#define ORBITER_RADIUS 56.0f
#define ORBITER_CLOSE_RATE 0.080f

/* ------------------------------------------------------------- the pickups */

/* Pickups in the arena at once, and the frames between one appearing. */
#define PICKUP_SIZE 8.0f

/*
 * How far from the player, and from anything already in the arena, a new
 * thing must appear. Still the most load-bearing number in the file: an enemy
 * that spawns on top of the player is an unavoidable life loss with nothing
 * on screen to explain it.
 */
#define SPAWN_CLEARANCE 45.0f

/* --------------------------------------------------------------- CONTROLS */

/*
 * No #ifdef guard, like templates-gba's and unlike the Wii config.h's
 * #ifdef GEKKO. That guard exists because the Wii's config.h is also compiled
 * on the host, where <wiiuse/wpad.h> would not resolve. pad.h here includes
 * no SDK header at all -- it writes the Mega Drive's own pad bits out and
 * pad.c asserts every one of them against SGDK's BUTTON_* -- so it is
 * host-safe rather than guarded away. See the note at the top of pad.h.
 */
#include "pad.h"

/*
 * A Mega Drive pad has a D-pad, A, B, C and START, and no system button.
 *
 *   START   pauses, which is the only button on this pad that is named for it
 *   A       starts and confirms
 *   C       ends the run, which is where the Wii's "+" has to go
 *
 * END_RUN is C and not B because B sits between A and C: a thumb reaching for
 * "confirm" passes over B, and a mispress there would end the run instead of
 * starting one. C is the far button.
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
#define END_RUN_BUTTON RF_BTN_2

#endif /* TOP_DOWN_CONFIG_H */
