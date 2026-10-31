/*
 * config.h -- every feel constant in the game, for the Game Boy Advance.
 *
 * The GBA twin of templates/top-down/source/config.h. The shared game logic is
 * compiled from that tree and includes THIS header, which is what makes the
 * identical stage curve, the identical five behaviours and the identical
 * scoring play on a 240x160 screen.
 *
 * It is NOT done with -I order, which cannot work: a quoted #include resolves
 * against the including file's own directory before any -I is consulted, and
 * the shared sources sit beside the Wii config.h. The Makefile stages them
 * into a directory with no config.h instead; see the staging block there, and
 * source/config_check.c for the static assertions that prove it took.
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
 * distances.
 * ---------------------------------------------------------------------------
 */

#ifndef TOP_DOWN_CONFIG_H
#define TOP_DOWN_CONFIG_H

/* --------------------------------------------------------------- identity */

/*
 * The name on the title screen and the ending.
 *
 * Separately, gbafix writes a TWELVE-byte title into the ROM header, which it
 * takes from the Makefile's $(GAME_TITLE) and not from here -- that defaults
 * to the output name and is truncated, so a long forged slug shortens rather
 * than failing the build. The two are unrelated strings that happen to share
 * a name.
 */
#define GAME_TITLE "SCRAP RUNNER"

/* Names the save slot. Nothing on this target reads it yet: there is no
 * cartridge-SRAM code in this template, so the game says scores are not kept
 * rather than pretending. The shared hiscore.c formatting half is still
 * compiled, so the record format stays one format across consoles. */
#define SAVE_NAME "top-down"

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

/* ------------------------------------------------------------- run length */

/*
 * Stages in a full run. Every third one is a boss, and the last is a boss, so
 * this must stay a multiple of BOSS_EVERY.
 *
 * Unchanged from the Wii. Lowering it would shorten the run and the
 * fifteen-minute REAL-GAME BAR check lives in the host suite, so a shorter
 * GBA run is the kind of thing that passes quietly.
 */
#define STAGE_COUNT 12

/* A boss arrives on every Nth stage. */
#define BOSS_EVERY 3

/* Contacts you are allowed before the run ends. */
#define LIVES_START 3

/*
 * The frame is the clock, and seconds are converted with this rather than
 * with a timer.
 *
 * 60 even though the GBA's real refresh is 59.73 Hz, the same 60 the Wii uses
 * for its own 59.94. The error is half a percent -- four seconds over a
 * fifteen-minute run -- and the alternative is worse: every stage clock and
 * spawn interval in this file is an integer frame count, so a fractional rate
 * here would turn all of them into rounding decisions. The clock is honest
 * about being measured in frames.
 */
#define FRAMES_PER_SECOND 60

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

/* Frames of invulnerability after a contact. A frame count: unchanged. */
#define HURT_FRAMES 90

/* ---------------------------------------------------------- the stage curve */

/* Pickups needed to clear stage 1, and how many more each stage after it
 * wants. On a boss stage this doubles as the boss's HP. Counts: unchanged. */
#define PICKUPS_BASE 6
#define PICKUPS_PER_STAGE 2

/* Seconds on the clock for stage 1, and how many more each stage gets. */
#define STAGE_SECONDS_BASE 70
#define STAGE_SECONDS_PER_STAGE 4

/* Boss stages get extra time -- a boss is pressure that does not go away. */
#define BOSS_SECONDS_BONUS 25

/* Frames between enemy spawns on stage 1, how much quicker each stage, and
 * the floor. 60 is one enemy a second. */
#define ENEMY_SPAWN_FRAMES_BASE 150
#define ENEMY_SPAWN_FRAMES_QUICKEN 10
#define ENEMY_SPAWN_FRAMES_MIN 45

/* Enemies allowed in the arena at once: stage 1's figure, how many stages it
 * takes to earn one more, and the ceiling. */
#define MAX_ENEMIES_BASE 2
#define MAX_ENEMIES_EVERY 2
#define MAX_ENEMIES_CAP 6

/* Size of the enemy array. Must leave room for a full arena of enemies plus
 * the boss. */
#define MAX_ENEMY_SLOTS 16

/* Enemy speed on stage 1 and the increase per stage, in pixels per frame.
 * Scaled by the same third as RUN_SPEED, which is what keeps the late-game
 * figure below it and so keeps everything outrunnable in a straight line. */
#define ENEMY_SPEED_BASE 0.383f
#define ENEMY_SPEED_PER_STAGE 0.037f

/* Enemy box, and the boss's. */
#define ENEMY_SIZE 8.0f
#define BOSS_SIZE 17.0f

/* How much slower the boss is than the stage's ordinary enemies. A ratio, so
 * it does not scale. */
#define BOSS_SPEED_FACTOR 0.72f

/* ------------------------------------------------------- enemy behaviours */

/* DRIFTER: the accel is pixels per frame per frame and scales; the max is a
 * factor and does not. */
#define DRIFTER_ACCEL 0.03f
#define DRIFTER_MAX_FACTOR 1.9f

/* WEAVER: a fraction of a turn and a frame count. Neither is a distance, so
 * neither scales -- and rotating the heading rather than adding a sideways
 * velocity is still what keeps its speed exact. */
#define WEAVER_SWING_TURNS 0.16f
#define WEAVER_PERIOD_FRAMES 46.0f

/* SPRINTER: frames and a factor. Unchanged. */
#define SPRINTER_WAIT_FRAMES 48
#define SPRINTER_DASH_FRAMES 26
#define SPRINTER_DASH_FACTOR 2.6f

/* ORBITER: the radius and the close rate are distances; the angular speed is
 * turns per frame and is not. */
#define ORBITER_RADIUS 40.0f
#define ORBITER_ANGULAR_SPEED 0.022f
#define ORBITER_CLOSE_RATE 0.057f

/* ------------------------------------------------------------- the pickups */

/* Pickups in the arena at once, and the frames between one appearing. */
#define PICKUPS_ON_SCREEN 3
#define PICKUP_SPAWN_FRAMES 70
#define PICKUP_SIZE 6.0f

/*
 * How far from the player, and from anything already in the arena, a new
 * thing must appear. Still the most load-bearing number in the file: an enemy
 * that spawns on top of the player is an unavoidable life loss with nothing
 * on screen to explain it.
 */
#define SPAWN_CLEARANCE 32.0f

/* How many placements to try before giving up on a spot. A count. */
#define SPAWN_ATTEMPTS 48

/* ------------------------------------------------------------------ input */

/*
 * Stick magnitude below which a stick reads as untouched.
 *
 * Referenced by the shared input.c, which is compiled here, so it has to
 * exist -- but nothing reaches it: the GBA has no analogue stick at all, so
 * pad.c reports none and main.c never calls input_from_stick(). This is the
 * one console where "no stick" is a fact about the hardware rather than a
 * decision about what is safe to ship untested.
 */
#define STICK_DEADZONE 0.25f

/* ------------------------------------------------------------------ score */

/* A pickup, clearing a stage, and killing a boss. Points, not pixels. */
#define PICKUP_SCORE 150
#define STAGE_CLEAR_SCORE 600
#define SCORE_PER_SECOND_LEFT 15
#define BOSS_SCORE 2500

/* Consecutive pickups without taking a hit, per extra point of multiplier,
 * and the cap. */
#define STREAK_STEP 4
#define STREAK_MAX 4

/* ---------------------------------------------------------------- colours */

/*
 * The same twelve UI colours and six enemy colours as the Wii, as plain
 * 0xRRGGBBAA literals -- which is what keeps this file free of any SDK
 * dependency, exactly as the Wii's and the PS1's are.
 *
 * The GBA framebuffer in mode 4 is PALETTED, so these are not written to
 * pixels directly: draw.c holds a table mapping each one to a palette index
 * and loads the palette from it at startup. A colour drawn that is not in
 * that table comes out magenta rather than approximately right, which is a
 * deliberate choice -- see draw.c.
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
 * The pause veil. Its alpha byte is read as an alpha on the Wii; here it
 * cannot be -- mode 4 writes go straight into a paletted framebuffer with no
 * blending hardware in the path at all. draw_veil() dims the frozen frame
 * with a stipple instead, which is the honest approximation on this console.
 * See draw.c.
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
