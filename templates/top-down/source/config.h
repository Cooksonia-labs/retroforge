/*
 * config.h -- the feel constants that change when the screen does.
 *
 * SPLIT FROM theme.h BY ONE QUESTION: does this number change when the
 * screen changes? If yes it is here; if no it is in theme.h, written once
 * and read by every console.
 *
 *   here       the screen size, and everything measured in pixels from it --
 *              distances, speeds, and this console's button names
 *   theme.h    the title, the run length, frame counts, ratios, scores and
 *              every colour
 *
 * The shared game logic includes THIS file, as it always has, and this file
 * includes theme.h -- so nothing in arena.c, enemy.c, run.c, spawn.c,
 * stages.c or input.c changed when the split happened.
 *
 * Deliberately free of any console dependency down to the CONTROLS section
 * at the bottom, which needs templates/common/controls.h and so sits behind
 * #ifdef GEKKO. That split is what lets the arena, the stage curve, the
 * enemies and the input maths be checked by `make test` on a laptop.
 *
 * THE BUTTON NAMES STAY HERE EVEN THOUGH FOUR OF THEM ARE SPELLED THE SAME
 * IN EVERY TREE. MOVE_UP_BUTTON is `RF_UPRIGHT_UP` on all nine consoles --
 * textually portable -- but it expands to a symbol that only exists behind
 * that console's own controls or pad header, and each tree includes a
 * different one. A portable file defining them would collide with the
 * tree that already does.
 */

#ifndef TOP_DOWN_CONFIG_H
#define TOP_DOWN_CONFIG_H

#include "theme.h"

/* ------------------------------------------------------------- the screen */

/*
 * The mode this game is checked at. Added in Prompt 30, and it exists for the
 * HOST TESTS rather than for the game: main.c asks libogc for whatever mode
 * the console is in and passes rmode->fbWidth / rmode->xfbHeight to
 * arena_make(), so nothing in the Wii or GameCube build reads these two.
 *
 * Before this, test_arena.c and test_spawn.c carried their own `#define
 * SCREEN_W 640.0f` literals -- which meant the PS1 template, whose tests are
 * the same files compiled against its own config.h, was asserting that a
 * 640x480 arena could hold things at 320x240's clearance. It could, easily,
 * so the suite was green and proved nothing about the console it was for. A
 * deliberate mutation of the PS1 clearance to the Wii's 96 did not fail a
 * single check. Taking the figures from config.h is what makes those two
 * tests mean something on both consoles.
 *
 * 480 IS THE CONSERVATIVE HEIGHT, not the only one. An NTSC Wii gives 640x480
 * and a PAL one 640x528; a taller arena holds strictly MORE clearance-apart
 * spawn slots, so a suite that passes at 480 passes at 528. Testing the
 * shorter mode is the right way round.
 */
#define SCREEN_WIDTH 640
#define SCREEN_HEIGHT 480

/* ----------------------------------------------------------- the geometry */

/* The arena is the screen inset by this much on every side, below the HUD.
 * Keeps the player clear of a TV that overscans. */
#define ARENA_MARGIN 14.0f

/* The HUD band across the top; the arena starts below it. */
#define HUD_HEIGHT 48.0f

/* The player's box, and how fast they move. RUN_SPEED is pixels per frame,
 * so 1.0 is 60 pixels a second. */
#define PLAYER_SIZE 26.0f
#define RUN_SPEED 3.4f

/* ------------------------------------------------- speeds and enemy boxes */

/* Enemy speed on stage 1 and the increase per stage, in pixels per frame.
 * Keep the late-game figure below RUN_SPEED or nothing can be outrun. */
#define ENEMY_SPEED_BASE 1.15f
#define ENEMY_SPEED_PER_STAGE 0.11f

/* Enemy box, and the boss's. */
#define ENEMY_SIZE 24.0f
#define BOSS_SIZE 52.0f

/* DRIFTER: how hard it accelerates toward the player, in pixels per frame
 * per frame. Momentum makes it overshoot, which is the whole point; the
 * ceiling on the speed it builds is a ratio and lives in theme.h. */
#define DRIFTER_ACCEL 0.09f

/* ORBITER: the radius it tries to hold, and how quickly that radius shrinks.
 * It never charges -- it closes. How fast it circles is an angle per frame
 * and lives in theme.h. */
#define ORBITER_RADIUS 120.0f
#define ORBITER_CLOSE_RATE 0.17f

/* ------------------------------------------------------------- the pickups */

/* The pickup's box. How many are on screen and how often one appears are
 * counts and frames, so they live in theme.h. */
#define PICKUP_SIZE 18.0f

/*
 * How far from the player, and from anything already in the arena, a new
 * thing must appear. An enemy that spawns on top of the player is an
 * unavoidable life loss with nothing on screen to explain it, so this is the
 * most load-bearing number in the file.
 */
#define SPAWN_CLEARANCE 96.0f

/* --------------------------------------------------------------- CONTROLS */

#ifdef GEKKO
#include "controls.h"

/*
 * On a Wii the remote is held UPRIGHT, D-pad under the thumb, so the D-pad
 * needs no rotating and RF_UPRIGHT_* is the identity mapping. (The platformer
 * is the one held sideways; it uses RF_SIDEWAYS_* for the same four
 * directions.) A GameCube pad has no orientation, so both sets are its plain
 * D-pad.
 *
 * A stick moves the player instead when there is one -- a nunchuk on a Wii,
 * the pad's own stick on a GameCube. See input.c and main.c's read_move(),
 * and read the note in input.c about the one thing on this machine that
 * cannot be verified.
 */
#define MOVE_UP_BUTTON RF_UPRIGHT_UP
#define MOVE_DOWN_BUTTON RF_UPRIGHT_DOWN
#define MOVE_LEFT_BUTTON RF_UPRIGHT_LEFT
#define MOVE_RIGHT_BUTTON RF_UPRIGHT_RIGHT
#define START_BUTTON RF_BTN_A
#define PAUSE_BUTTON RF_BTN_HOME
#define END_RUN_BUTTON RF_BTN_PLUS
#define QUIT_BUTTON RF_BTN_HOME

#endif /* GEKKO */

#endif /* TOP_DOWN_CONFIG_H */
