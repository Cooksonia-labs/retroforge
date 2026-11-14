/*
 * config.h -- every feel constant in the game, for the PSP.
 *
 * The PSP twin of templates/top-down/source/config.h. The shared game logic is
 * compiled from that tree and includes THIS header, which is what makes the
 * identical stage curve, the identical five behaviours and the identical
 * scoring play on a 480x272 screen.
 *
 * It is NOT done with -I order, which cannot work: a quoted #include resolves
 * against the including file's own directory before any -I is consulted, and
 * the shared sources sit beside the Wii config.h. The Makefile stages them
 * into a directory holding no config.h instead; see the staging block there,
 * and source/config_check.c for the assertions that prove it took.
 *
 * ---------------------------------------------------------------------------
 * ONE SCALE FACTOR, AND IT IS 0.567 -- SET BY THE HEIGHT.
 *
 * 480x272 is not a uniform fraction of 640x480:
 *
 *     width   480 / 640 = 0.750
 *     height  272 / 480 = 0.567
 *
 * Scaling the axes by different amounts would distort the game rather than
 * shrink it: time-to-cross is distance over speed, so a playfield squeezed
 * harder vertically than horizontally takes relatively longer to cross
 * downward than the Wii's does, and "nothing can outrun you" stops meaning the
 * same thing in both directions.
 *
 * So every distance and every speed is scaled by ONE factor, taken from the
 * SMALLER ratio -- the same rule the GBA port follows. Taking the larger would
 * need an arena 303 pixels tall on a 272-pixel screen. The consequence is an
 * arena proportionally WIDER than the Wii's (464x228 against a 0.567 scaling
 * of the Wii's 612x404, which is 347x229), and wider is the safe direction:
 * more room is more spawn clearance and more time to collect, never less.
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
 * NO DEFINES IN THIS SECTION, deliberately. These are facts about how a PSP
 * treats constants that theme.h defines, and they have nowhere else to live:
 * theme.h is the portable file and must not acquire a paragraph about the GU.
 *
 * GAME_TITLE is not the name the firmware shows. The Makefile's
 * $(PSP_EBOOT_TITLE) is what mksfoex writes into PARAM.SFO, and that is what
 * the PSP's own menu prints under the icon. Two different strings that happen
 * to mean the same thing: this one is drawn by the game, that one is read by
 * the firmware.
 *
 * SAVE_NAME names a save slot nothing on this target reads. There is no
 * memory-stick save code in this template, so the game says scores are not
 * kept rather than pretending. The shared hiscore.c formatting half is still
 * compiled, so the record format stays one format across consoles.
 *
 * STICK_DEADZONE is referenced by the shared input.c, which is compiled here,
 * so it has to exist -- but nothing reaches it. The PSP HAS an analogue nub,
 * unlike the GBA and the PS1's digital pad, and pad.c still reports none: see
 * the note there about why a stick nobody here can hold is not a stick to
 * ship.
 *
 * THE COL_* LITERALS ARRIVE EXACTLY AS WRITTEN. The PSP framebuffer is 32-bit,
 * so unlike the GBA's palette and the PS1's 15-bit quantisation nothing is
 * lost; draw.c only has to swap the byte order, because the GU wants ABGR.
 *
 * COL_VEIL's ALPHA IS HONOURED PRECISELY. 0x96 is read as a 59% alpha on the
 * Wii, where GRRLIB blends. The PS1 approximates it with a fixed 50/50
 * hardware mode and the GBA cannot blend a bitmap write at all, so it dims
 * alternate scanlines instead. The PSP has real per-pixel blending in the GU,
 * so draw_veil() asks for exactly this alpha and gets it -- as, since they
 * were written, do the N64, the DS and the Dreamcast.
 */

/* ----------------------------------------------------------- the screen */

/*
 * 480x272, the PSP's panel.
 *
 * These exist for the HOST tests, which compile the shared test sources
 * against this config with no PSPSDK in sight and read the screen size from
 * here precisely so an inherited test is about the console it was compiled
 * for. gfx.c has its own BUF_WIDTH of 512 beside these -- the framebuffer
 * stride is a power of two and is not the visible width; see the note there.
 */
#define SCREEN_WIDTH 480
#define SCREEN_HEIGHT 272

/* ----------------------------------------------------------- the geometry */

/*
 * The arena is the screen inset by this much on every side, below the HUD.
 *
 * 8.0 is the Wii's 14.0 scaled and rounded. A PSP has an LCD rather than a
 * CRT, so this is no longer about a television cropping the edges -- it is
 * what keeps the player's box off the bezel, where it is hard to read.
 */
#define ARENA_MARGIN 8.0f

/*
 * The HUD band across the top; the arena starts below it.
 *
 * 28, where a strict 0.567 scaling of the Wii's 48 would be 27. Rounded up
 * rather than down because the band holds two rows of 8-pixel text and text
 * does not scale with the playfield: a glyph is 8 pixels on every console
 * because it has to stay legible, not stay proportional. Unlike the GBA --
 * where that same fact forced the band WIDER than the scale factor wanted and
 * cost a column of the HUD -- 28 pixels is comfortable here.
 */
#define HUD_HEIGHT 28.0f

/* The player's box, and how fast they move. RUN_SPEED is pixels per frame, so
 * 1.0 is 60 pixels a second. */
#define PLAYER_SIZE 15.0f
#define RUN_SPEED 1.93f

/* ------------------------------------------------- speeds and enemy boxes */

/* Enemy speed on stage 1 and the increase per stage, in pixels per frame.
 * Scaled by the same 0.567 as RUN_SPEED, which is what keeps the late-game
 * figure below it and so keeps everything outrunnable in a straight line. */
#define ENEMY_SPEED_BASE 0.652f
#define ENEMY_SPEED_PER_STAGE 0.062f

/* Enemy box, and the boss's. */
#define ENEMY_SIZE 14.0f
#define BOSS_SIZE 29.0f

/* ------------------------------------------------------- enemy behaviours */

/* DRIFTER: the accel is pixels per frame per frame and scales; the max is a
 * factor and does not. */
#define DRIFTER_ACCEL 0.051f

/* ORBITER: the radius and the close rate are distances; the angular speed is
 * turns per frame and is not. */
#define ORBITER_RADIUS 68.0f
#define ORBITER_CLOSE_RATE 0.096f

/* ------------------------------------------------------------- the pickups */

/* Pickups in the arena at once, and the frames between one appearing. */
#define PICKUP_SIZE 10.0f

/*
 * How far from the player, and from anything already in the arena, a new thing
 * must appear. Still the most load-bearing number in the file: an enemy that
 * spawns on top of the player is an unavoidable life loss with nothing on
 * screen to explain it.
 */
#define SPAWN_CLEARANCE 54.0f

/* --------------------------------------------------------------- CONTROLS */

/*
 * No #ifdef guard, unlike the Wii config.h's #ifdef GEKKO. That guard exists
 * because the Wii's config.h is also compiled on the host, where
 * <wiiuse/wpad.h> would not resolve. pad.h here includes no SDK header at all
 * -- it writes the button bits out and config_check.c proves them against
 * <pspctrl.h> -- so there is nothing to guard against.
 */
#include "pad.h"

/*
 * START pauses and SELECT ends the run, the same choice the PS1 and GBA ports
 * made and for the same reason: there is no spare system button.
 *
 * There IS a HOME button, and PSP_CTRL_HOME exists -- but it belongs to the
 * firmware, not to the game. Installing an exit callback is what makes it
 * work, and that is main.c's job rather than a button this config can name.
 * So no QUIT_BUTTON here, and a quit path all the same: the only one of the
 * three new consoles that has somewhere to quit TO.
 */
#define MOVE_UP_BUTTON RF_UPRIGHT_UP
#define MOVE_DOWN_BUTTON RF_UPRIGHT_DOWN
#define MOVE_LEFT_BUTTON RF_UPRIGHT_LEFT
#define MOVE_RIGHT_BUTTON RF_UPRIGHT_RIGHT
#define START_BUTTON RF_BTN_A
#define PAUSE_BUTTON RF_BTN_PLUS
#define END_RUN_BUTTON RF_BTN_MINUS

#endif /* TOP_DOWN_CONFIG_H */
