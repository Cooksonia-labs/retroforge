/*
 * config.h -- every feel constant in the game, for the Nintendo 64.
 *
 * The N64 twin of templates/top-down/source/config.h. The shared game logic
 * is compiled from that tree and includes THIS header, which is what makes
 * the identical stage curve, the identical five behaviours and the identical
 * scoring play on a 320x240 screen.
 *
 * It is NOT done with -I order, which cannot work: a quoted #include resolves
 * against the including file's own directory before any -I is consulted, and
 * the shared sources sit beside the Wii config.h. The Makefile stages them
 * into a directory with no config.h instead; see the staging block there, and
 * source/config_check.c for the static assertions that prove it took.
 *
 * ---------------------------------------------------------------------------
 * THE GEOMETRY IS THE PLAYSTATION'S, TO THE DECIMAL, AND THAT IS THE POINT.
 *
 * 320x240 is exactly half of 640x480 in both axes, so every distance and
 * every speed here is the Wii's halved -- which is also precisely what
 * templates-ps1/top-down/source/config.h says, for the same reason. Two
 * consoles that share a resolution should not disagree about how big the
 * player is, and a reader comparing the two files should find them identical
 * below this comment.
 *
 * So this file was not re-derived. Where it differs from the PS1's, the
 * difference is a bug in one of them.
 *
 * What the N64 does NOT share with the PlayStation is the console layer: a
 * framebuffer it draws into directly through libdragon rather than a display
 * list, true alpha blending, and the first analogue stick since the Wii.
 * ---------------------------------------------------------------------------
 */

#ifndef TOP_DOWN_CONFIG_H
#define TOP_DOWN_CONFIG_H

/* --------------------------------------------------------------- identity */

#define GAME_TITLE "SCRAP RUNNER"

/* Names the save slot. Nothing on this target reads it yet: this template
 * ships no Controller Pak code, so the game says scores are not kept rather
 * than pretending. The shared hiscore.c formatting half is still compiled, so
 * the record format stays one format across consoles. */
#define SAVE_NAME "top-down"

/* ----------------------------------------------------------- the screen */

/*
 * 320x240, which libdragon calls RESOLUTION_320x240 and which gfx.c asks for
 * explicitly.
 *
 * The N64 can do 640x480, and this template deliberately does not: at 16 bits
 * a pixel that is a 600 KB framebuffer pair out of 4 MB of RDRAM, and every
 * primitive in draw.c is a CPU loop over pixels rather than an RDP command.
 * 320x240 is the resolution the machine is comfortable filling in software,
 * and it is the one the numbers below are written for.
 */
#define SCREEN_WIDTH 320
#define SCREEN_HEIGHT 240

/* ------------------------------------------------------------- run length */

#define STAGE_COUNT 12
#define BOSS_EVERY 3
#define LIVES_START 3

/*
 * The frame is the clock, and seconds are converted with this rather than
 * with a timer. 60 even though NTSC's real refresh is 59.94 Hz, the same 60
 * every other port uses: every stage clock and spawn interval in this file is
 * an integer frame count, so a fractional rate here would turn all of them
 * into rounding decisions.
 */
#define FRAMES_PER_SECOND 60

/* ----------------------------------------------------------- the geometry */

/* The arena is the screen inset by this much on every side, below the HUD.
 * 7.0 is the Wii's 14.0 halved. A television crops the edges, so this is
 * overscan margin rather than decoration. */
#define ARENA_MARGIN 7.0f

/*
 * The HUD band across the top; the arena starts below it.
 *
 * 24, not the Wii's 48 halved to 24 by accident -- it is 24 because that is
 * what two rows of 8-pixel text plus gutters need, and the halving happens to
 * agree. Text does not scale with the playfield: an 8-pixel glyph is 8 pixels
 * on every console because it has to stay legible.
 */
#define HUD_HEIGHT 24.0f

/* The player's box, and how fast they move. RUN_SPEED is pixels per frame,
 * so 1.0 is 60 pixels a second. */
#define PLAYER_SIZE 13.0f
#define RUN_SPEED 1.7f

/* Frames of invulnerability after a contact. A frame count: unchanged. */
#define HURT_FRAMES 90

/* ---------------------------------------------------------- the stage curve */

#define PICKUPS_BASE 6
#define PICKUPS_PER_STAGE 2

#define STAGE_SECONDS_BASE 70
#define STAGE_SECONDS_PER_STAGE 4
#define BOSS_SECONDS_BONUS 25

#define ENEMY_SPAWN_FRAMES_BASE 150
#define ENEMY_SPAWN_FRAMES_QUICKEN 10
#define ENEMY_SPAWN_FRAMES_MIN 45

#define MAX_ENEMIES_BASE 2
#define MAX_ENEMIES_EVERY 2
#define MAX_ENEMIES_CAP 6

/* Size of the enemy array. Must leave room for a full arena of enemies plus
 * the boss. Unlike the Mega Drive's, this is not also a sprite budget: every
 * shape on this console is drawn by a CPU loop into a framebuffer, so the
 * only ceiling is time. */
#define MAX_ENEMY_SLOTS 16

#define ENEMY_SPEED_BASE 0.575f
#define ENEMY_SPEED_PER_STAGE 0.055f

#define ENEMY_SIZE 12.0f
#define BOSS_SIZE 26.0f

#define BOSS_SPEED_FACTOR 0.72f

/* ------------------------------------------------------- enemy behaviours */

#define DRIFTER_ACCEL 0.045f
#define DRIFTER_MAX_FACTOR 1.9f

#define WEAVER_SWING_TURNS 0.16f
#define WEAVER_PERIOD_FRAMES 46.0f

#define SPRINTER_WAIT_FRAMES 48
#define SPRINTER_DASH_FRAMES 26
#define SPRINTER_DASH_FACTOR 2.6f

#define ORBITER_RADIUS 60.0f
#define ORBITER_ANGULAR_SPEED 0.022f
#define ORBITER_CLOSE_RATE 0.085f

/* ------------------------------------------------------------- the pickups */

#define PICKUPS_ON_SCREEN 3
#define PICKUP_SPAWN_FRAMES 70
#define PICKUP_SIZE 9.0f

/* How far from the player, and from anything already in the arena, a new
 * thing must appear. Still the most load-bearing number in the file. */
#define SPAWN_CLEARANCE 48.0f

#define SPAWN_ATTEMPTS 48

/* ------------------------------------------------------------------ input */

/*
 * Stick magnitude below which a stick reads as untouched.
 *
 * AND ON THIS CONSOLE IT IS ACTUALLY REACHED, which is true of no other
 * target here. The Wii has a nunchuk and uses input_from_stick(); the PS1,
 * GBA, PSP and Mega Drive all report stick_present = false and leave that
 * function compiled and dead. The N64's stick is the machine's defining
 * feature, so pad.c reports it and main.c prefers it -- see the note there.
 */
#define STICK_DEADZONE 0.25f

/* ------------------------------------------------------------------ score */

#define PICKUP_SCORE 150
#define STAGE_CLEAR_SCORE 600
#define SCORE_PER_SECOND_LEFT 15
#define BOSS_SCORE 2500

#define STREAK_STEP 4
#define STREAK_MAX 4

/* ---------------------------------------------------------------- colours */

/*
 * The same twelve UI colours and six enemy colours as the Wii, as plain
 * 0xRRGGBBAA literals -- which is what keeps this file free of any SDK
 * dependency, exactly as every other tree's is.
 *
 * This console reads them most directly of all: draw.c hands the three
 * high bytes to libdragon's graphics_make_color and gets a 16-bit pixel
 * back. There is no palette to run out of, so unlike the Mega Drive there is
 * no bank assignment here and unlike the GBA there is no index table -- a
 * nineteenth colour would simply work.
 */
#define COL_BACKGROUND 0x121A24FFu
#define COL_ARENA_FLOOR 0x1C2836FFu
#define COL_ARENA_EDGE 0x3A4F6AFFu
#define COL_PLAYER 0x70E0C0FFu
#define COL_PLAYER_HURT 0xF06868FFu
#define COL_PICKUP 0xF0C850FFu
#define COL_HUD_PANEL 0x0A1018FFu
#define COL_TEXT 0xEBF0FFFFu
#define COL_DIM 0x8CA0C8FFu
#define COL_ACCENT 0x8CDCA0FFu
#define COL_WARN 0xF0B040FFu
#define COL_DANGER 0xE8604CFFu

/*
 * The pause veil, and its alpha byte MEANS something here.
 *
 * The Wii blends it; the GBA stipples because it cannot blend; the Mega Drive
 * uses a hardware shadow bit. libdragon has graphics_draw_box_trans, which is
 * a real per-pixel blend, so this console is the first since the Wii to honour
 * the 0x96 exactly rather than approximate it.
 */
#define COL_VEIL 0x00000096u

/* One colour per enemy type, so a player learns what a shape does by its
 * colour. Indexed by EnemyType; see enemy.h. */
#define COL_ENEMY_CHASER 0xE8707CFFu
#define COL_ENEMY_DRIFTER 0xC890F0FFu
#define COL_ENEMY_WEAVER 0x70B0F0FFu
#define COL_ENEMY_SPRINTER 0xF0A050FFu
#define COL_ENEMY_ORBITER 0x70F088FFu
#define COL_ENEMY_BOSS 0xE04890FFu

/* --------------------------------------------------------------- CONTROLS */

/*
 * No #ifdef guard, like templates-gba's and unlike the Wii config.h's
 * #ifdef GEKKO. pad.h here includes no SDK header -- it writes the N64 pad's
 * own bits out and pad.c asserts every one of them against libdragon's
 * joypad_buttons_t -- so it is host-safe rather than guarded away.
 */
#include "pad.h"

/*
 * An N64 pad has A, B, Z, START, four C buttons, two shoulders and a stick.
 *
 *   STICK or D-PAD moves, and the stick is preferred when it is deflected
 *   A       starts and confirms
 *   START   pauses
 *   Z       ends the run
 *
 * Z and not B: B sits beside A under the same thumb, and a mispress there
 * would end a run instead of starting one. Z is underneath the controller,
 * which is the furthest a finger can be from the confirm button.
 */
#define MOVE_UP_BUTTON RF_UPRIGHT_UP
#define MOVE_DOWN_BUTTON RF_UPRIGHT_DOWN
#define MOVE_LEFT_BUTTON RF_UPRIGHT_LEFT
#define MOVE_RIGHT_BUTTON RF_UPRIGHT_RIGHT
#define START_BUTTON RF_BTN_A
#define PAUSE_BUTTON RF_BTN_PLUS
#define END_RUN_BUTTON RF_BTN_2

#endif /* TOP_DOWN_CONFIG_H */
