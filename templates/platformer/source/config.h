/*
 * config.h -- every feel constant in the game, in one place.
 *
 * This is the file you edit to change how the platformer plays. Each
 * constant says what moving it does; nothing below is referenced from only
 * one place by accident.
 *
 * Deliberately free of any console dependency down to the CONTROLS section at
 * the bottom, which needs templates/common/controls.h and so sits behind
 * #ifdef GEKKO. That split is what lets the physics, the levels and the boss
 * be checked by `make test` on a laptop. Colours are plain 0xRRGGBBAA
 * literals for the same reason; the packing is identical to GRRLIB's RGBA().
 */

#ifndef PLATFORMER_CONFIG_H
#define PLATFORMER_CONFIG_H

/* --------------------------------------------------------------- identity */

/* The name on the title screen and the ending. Change this and the game is
 * reskinned as far as the player is concerned. */
#define GAME_TITLE "CAVERN RUN"

/* Named in the save file, so two templates on one SD card keep separate
 * high scores. Must match the directory the game is packaged under. */
#define SAVE_NAME "platformer"

/* ------------------------------------------------------------- run length */

/*
 * Levels in a full run. The last one is the boss and clearing it is the win;
 * LEVEL_COUNT - 1 of them are ordinary levels on a rising curve.
 *
 * Set this to 2 and rebuild to reach the ending in a minute instead of
 * fifteen -- the honest way to test the ending, with no debug shortcut to
 * delete afterwards. `make test` will then fail the REAL-GAME BAR's
 * fifteen-minutes check, because a two-level game really does not meet it:
 * that is the gate working. Put it back to 7 before committing.
 */
#define LEVEL_COUNT 7

/* Falls you are allowed before the run ends. */
#define LIVES_START 3

/* The Wii runs at 60 frames a second and the frame is the clock, so seconds
 * are converted with this and never with a timer. */
#define FRAMES_PER_SECOND 60

/* ----------------------------------------------------------- the geometry */

/* One tile, in pixels. 32 divides a 640x480 framebuffer exactly, which is
 * why the level grid below comes out whole. */
#define TILE 32

/* Level grid. 40 wide is two screens, so the camera scrolls horizontally;
 * 15 high is exactly one screen, so it never scrolls vertically. Changing
 * LEVEL_W means re-authoring every row in levels.h to match. */
#define LEVEL_W 40
#define LEVEL_H 15

/* The player's box, a little smaller than a tile so a one-tile gap is
 * passable and a landing does not catch on the corner beside it. */
#define PLAYER_W 24.0f
#define PLAYER_H 28.0f

/* ------------------------------------------------------------- the feel */

/*
 * Gravity and the jump, in pixels per frame. These two decide the whole
 * shape of the game, because they decide what the levels in levels.h can
 * ask of the player:
 *
 *     apex   = JUMP_VELOCITY^2 / (2 * GRAVITY)  = 82 px = 2.5 tiles
 *     airtime = 2 * JUMP_VELOCITY / GRAVITY     = 34 frames
 *     reach  = airtime * RUN_SPEED              = 112 px = 3.5 tiles
 *
 * So a platform 2 tiles up is reachable and 3 is not; a gap of 3 tiles is
 * clearable and 5 is not. test_levels.c derives those limits from these
 * numbers and holds every level to them, so raising gravity without
 * re-authoring the levels fails the suite rather than the player.
 */
#define GRAVITY 0.55f
#define JUMP_VELOCITY 9.5f
#define MAX_FALL_SPEED 11.0f

/* Horizontal speed on the ground, and how much of it you keep in the air.
 * 1.0 is full air control, which feels floaty; 0 is none, which feels
 * punishing. */
#define RUN_SPEED 3.2f
#define AIR_CONTROL 0.85f

/*
 * Two forgiveness windows, in frames. Without them a platformer feels
 * broken in a way players blame on themselves rather than on the game:
 *
 *   COYOTE_FRAMES  -- you can still jump this long after walking off an
 *                     edge, so a jump pressed a frame late still works.
 *   JUMP_BUFFER_FRAMES -- a jump pressed this long before landing fires on
 *                     touchdown, so a jump pressed a frame early is not
 *                     swallowed.
 *
 * Raise either and the game feels generous; zero them and it feels precise
 * and slightly unfair.
 */
#define COYOTE_FRAMES 6
#define JUMP_BUFFER_FRAMES 6

/* Hold the jump button to keep rising, release to cut it short: the velocity
 * is multiplied by this on release. 1.0 removes variable-height jumps. */
#define JUMP_CUT 0.45f

/* Frames of invulnerability after taking a hit, so one hazard cannot take
 * two lives while you are still standing in it. */
#define HURT_FRAMES 70

/* ---------------------------------------------------------- level timing */

/* Seconds on the clock for level 1, and how many more each level gets. The
 * clock is a safety net rather than the challenge, so these are generous;
 * running it out costs a life and restarts the level. */
#define LEVEL_SECONDS_BASE 110
#define LEVEL_SECONDS_PER_LEVEL 8

/* ------------------------------------------------------------------ boss */

/* Stomps to kill the boss, how fast it patrols, and how far it travels
 * before turning. More stomps makes the climax longer, not harder. */
#define BOSS_STOMPS 5
#define BOSS_SPEED 2.1f
#define BOSS_PATROL_TILES 8

/* The boss's box, and how high a stomp bounces you -- enough to get clear
 * before it comes back. */
#define BOSS_W 56.0f
#define BOSS_H 56.0f
#define BOSS_BOUNCE 7.5f

/* Frames the boss is stunned after a stomp, during which it cannot hurt
 * you. Without it a stomp and a side hit land in the same instant. */
#define BOSS_STUN_FRAMES 45

/* ------------------------------------------------------------------ score */

/* A coin, clearing a level, and the boss. The level-clear bonus also gets
 * one point per whole second left on the clock, which is the reason to move
 * rather than to explore at leisure. */
#define COIN_SCORE 100
#define LEVEL_CLEAR_SCORE 500
#define SCORE_PER_SECOND_LEFT 10
#define BOSS_SCORE 3000

/* Taking every coin in a level is worth this on top -- the optional goal
 * that gives a cleared level a reason to be replayed. */
#define ALL_COINS_BONUS 1000

/* ----------------------------------------------------------------- layout */

/* The HUD band across the top. Levels are 15 tiles tall and the screen is
 * 15 tiles tall, so the HUD is drawn OVER the top row; keep that row clear
 * of anything the player must see in levels.h. */
#define HUD_HEIGHT 40.0f

/* ---------------------------------------------------------------- colours */

#define COL_BACKGROUND 0x101828FFu
#define COL_SOLID 0x4C5A7CFFu
#define COL_SOLID_TOP 0x6E7FA6FFu
#define COL_PLAYER 0x78D0F0FFu
#define COL_PLAYER_HURT 0xF06060FFu
#define COL_COIN 0xF0C850FFu
#define COL_HAZARD 0xE8485CFFu
#define COL_EXIT 0x78E8A0FFu
#define COL_BOSS 0xC060E0FFu
#define COL_BOSS_STUNNED 0xF0E0A0FFu
#define COL_HUD_PANEL 0x080E1CFFu
#define COL_TEXT 0xEBF0FFFFu
#define COL_DIM 0x8CA0C8FFu
#define COL_ACCENT 0x8CDCA0FFu
#define COL_WARN 0xF0B040FFu
#define COL_DANGER 0xE8604CFFu
#define COL_VEIL 0x00000096u

/* --------------------------------------------------------------- CONTROLS */

#ifdef GEKKO
#include "controls.h"

/*
 * On a Wii this game is played with the remote held SIDEWAYS, NES-style:
 * D-pad under the left thumb, the 1 and 2 buttons under the right. That
 * rotates the remote 90 degrees anticlockwise and rotates the D-pad with it,
 * so the button libogc calls UP now points LEFT.
 *
 * RF_SIDEWAYS_* is that rotation, applied once in templates/common/controls.h
 * rather than spelled out here. It used to read `RUN_LEFT_BUTTON
 * WPAD_BUTTON_UP`, which looked so much like a typo that CUSTOMIZING.md
 * carried a note insisting it was not; naming the grip says the same thing
 * out loud. It is also what makes the GameCube build work, because a
 * GameCube pad has no orientation to correct for and RF_SIDEWAYS_LEFT is
 * simply its D-pad's left.
 *
 * Everything below is a direction on the SCREEN. Hold a remote upright and
 * the controls are a quarter turn out -- that is the grip being wrong, not
 * this mapping.
 */
#define RUN_LEFT_BUTTON RF_SIDEWAYS_LEFT
#define RUN_RIGHT_BUTTON RF_SIDEWAYS_RIGHT
#define JUMP_BUTTON RF_BTN_2
#define PAUSE_BUTTON RF_BTN_1
#define START_BUTTON RF_BTN_2
#define QUIT_BUTTON RF_BTN_HOME

#endif /* GEKKO */

#endif /* PLATFORMER_CONFIG_H */
