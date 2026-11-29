/*
 * config.h -- every feel constant in the game, for the Sega Dreamcast.
 *
 * The Dreamcast twin of templates/top-down/source/config.h. The shared game
 * logic is compiled from that tree and includes THIS header, which is what
 * makes the identical stage curve, the identical five behaviours and the
 * identical scoring play on this console.
 *
 * It is NOT done with -I order, which cannot work: a quoted #include resolves
 * against the including file's own directory before any -I is consulted, and
 * the shared sources sit beside the Wii config.h. The Makefile stages them
 * into a directory with no config.h instead; see the staging block there, and
 * source/config_check.c for the proof it took.
 *
 * ---------------------------------------------------------------------------
 * EVERY NUMBER BELOW IS THE WII'S, UNCHANGED, AND THAT BREAKS THE USUAL PROOF.
 *
 * This is the first port in the repo whose screen is the SAME SIZE as the
 * Wii's: 640x480 both. So there is nothing to scale, and this file is the
 * shared config.h's geometry copied across rather than multiplied by
 * anything.
 *
 * THAT HAS A CONSEQUENCE FOR source/config_check.c WORTH UNDERSTANDING BEFORE
 * EDITING EITHER FILE. Every other tree proves its staging worked by
 * asserting values that DIFFER from the Wii's -- if the shared logic had
 * picked up the wrong config.h, a 320-wide assertion against a 640-wide
 * header fails and the build stops. On this console those assertions would
 * pass either way, because both files say 640. The value-differencing trick
 * silently stops working here, and it stops working by being CORRECT, which
 * is the worst way for a guard to fail.
 *
 * So this tree proves it a different way: RF_CONFIG_IS_DREAMCAST below exists
 * in no other config.h, and config_check.c #errors without it. That is a
 * stronger mechanism than the value trick and would have been the right one
 * everywhere; the other trees keep theirs because a value assertion also
 * catches a careless retune, which a marker does not.
 * ---------------------------------------------------------------------------
 */

#ifndef TOP_DOWN_CONFIG_H
#define TOP_DOWN_CONFIG_H

#include "theme.h"

/* ------------------------------------- what theme.h means on THIS console */

/*
 * NO DEFINES IN THIS SECTION, deliberately. These are facts about how a
 * Dreamcast treats constants that theme.h defines, and they have nowhere else
 * to live: theme.h is the portable file and must not acquire a paragraph about
 * RGB565.
 *
 * SAVE_NAME names a save slot nothing on this target reads. A Dreamcast saves
 * to a VMU through the maple bus and this template ships no VMU code, so the
 * game says scores are not kept rather than pretending. The shared hiscore.c
 * formatting half is still compiled, so the record format stays one format
 * across consoles.
 *
 * MAX_ENEMY_SLOTS is not a sprite budget here. Every shape is a CPU loop into
 * a framebuffer, so the only ceiling is time.
 *
 * STICK_DEADZONE IS REACHED ON THIS CONSOLE, which is true of only three of
 * the nine: the Wii through its nunchuk, the Nintendo 64, and this one. A
 * Dreamcast pad has an analogue stick as standard -- not an accessory -- so
 * pad.c reports it and main.c prefers it when deflected. The PS1, GBA, PSP,
 * Mega Drive and DS all report stick_present = false and leave the shared
 * input_from_stick() compiled and dead.
 *
 * THE COL_* LITERALS LAND IN RGB565, not the 5-5-5 the DS uses, so draw.c
 * keeps SIX bits of green and five of red and blue. Green is the channel the
 * eye resolves best, so that is the right place for the extra bit, and it
 * means a colour here is closer to the literal than on any other 16-bit
 * target.
 *
 * COL_VEIL's ALPHA BYTE MEANS SOMETHING HERE. RGB565 has no alpha bit at all,
 * so there is no hardware blend to ask for -- but this template owns the
 * framebuffer outright, so draw_veil() reads each pixel back and mixes it in
 * software, exactly as the DS's does. The 0x96 arrives on screen as 0x96.
 */

/*
 * THE STAGING MARKER. Not a feel constant, and not optional.
 *
 * source/config_check.c requires this through the shared headers, so if the
 * staging block in the Makefile ever regresses and the shared logic reads
 * templates/top-down/source/config.h instead, the build stops with a message
 * naming this file. No other config.h defines it.
 *
 * Do not "tidy" this into a comment. It is the only thing standing between a
 * broken staging and a build that succeeds silently -- see the header note
 * for why the usual value assertions cannot do it on this console.
 */
#define RF_CONFIG_IS_DREAMCAST 1

/* ----------------------------------------------------------- the screen */

/*
 * 640x480, which gfx.c asks KallistiOS for as DM_640x480 with PM_RGB565.
 *
 * The same screen as the Wii, which is why every number below it is the
 * Wii's. A Dreamcast will also do 320x240, and that is not used: this machine
 * has 8 MB of video memory and a 200 MHz SH-4, so a 640x480 16-bit
 * framebuffer pair costs 1.2 MB of it and the CPU fills it without
 * difficulty.
 */
#define SCREEN_WIDTH 640
#define SCREEN_HEIGHT 480

/* ----------------------------------------------------------- the geometry */

/* The Wii's numbers, unchanged -- see the header note. A television crops the
 * edges, so ARENA_MARGIN is overscan margin rather than decoration, and this
 * console is more likely to be on a real television than any handheld here. */
#define ARENA_MARGIN 14.0f
#define HUD_HEIGHT 48.0f

#define PLAYER_SIZE 26.0f
#define RUN_SPEED 3.4f

/* ------------------------------------------------- speeds and enemy boxes */

#define ENEMY_SPEED_BASE 1.15f
#define ENEMY_SPEED_PER_STAGE 0.11f

#define ENEMY_SIZE 24.0f
#define BOSS_SIZE 52.0f

/* ------------------------------------------------------- enemy behaviours */

#define DRIFTER_ACCEL 0.09f

#define ORBITER_RADIUS 120.0f
#define ORBITER_CLOSE_RATE 0.17f

/* ------------------------------------------------------------- the pickups */

#define PICKUP_SIZE 18.0f

#define SPAWN_CLEARANCE 96.0f

/* --------------------------------------------------------------- CONTROLS */

/*
 * No #ifdef guard. pad.h here includes no SDK header -- it writes the
 * Dreamcast pad's own bits out and pad.c asserts every one of them against
 * KallistiOS's CONT_* values -- so it is host-safe rather than guarded away.
 */
#include "pad.h"

/*
 * A Dreamcast pad has A, B, X, Y, START, a D-pad, two analogue triggers and
 * an analogue stick.
 *
 *   STICK or D-PAD moves, and the stick is preferred when deflected
 *   A       starts and confirms
 *   START   pauses
 *   Y       ends the run
 *
 * Y and not B: B sits beside A under the same thumb, and a mispress there
 * would end a run instead of starting one. Y is the top of the diamond,
 * furthest from A.
 *
 * NOTE WHAT IS ABSENT: there is no SELECT on this console, so the shared
 * RF_BTN_MINUS is mapped to X rather than left undefined -- the shared
 * input.c never reads it, but a game built from this template might.
 */
#define MOVE_UP_BUTTON RF_UPRIGHT_UP
#define MOVE_DOWN_BUTTON RF_UPRIGHT_DOWN
#define MOVE_LEFT_BUTTON RF_UPRIGHT_LEFT
#define MOVE_RIGHT_BUTTON RF_UPRIGHT_RIGHT
#define START_BUTTON RF_BTN_A
#define PAUSE_BUTTON RF_BTN_PLUS
#define END_RUN_BUTTON RF_BTN_2

#endif /* TOP_DOWN_CONFIG_H */
