/*
 * config.h -- every feel constant in the game, in one place.
 *
 * This is the file you edit to change how top-down plays. Each constant says
 * what moving it does.
 *
 * Deliberately free of any console dependency down to the CONTROLS section at
 * the bottom, which needs templates/common/controls.h and so sits behind
 * #ifdef GEKKO. That split is what lets the arena, the stage curve, the
 * enemies and the input maths be checked by `make test` on a laptop. Colours
 * are plain 0xRRGGBBAA literals for the same reason.
 */

#ifndef TOP_DOWN_CONFIG_H
#define TOP_DOWN_CONFIG_H

/* --------------------------------------------------------------- identity */

/* The name on the title screen and the ending. Change this and the game is
 * reskinned as far as the player is concerned. */
#define GAME_TITLE "SCRAP RUNNER"

/* Names the save file, so three templates on one SD card keep separate high
 * scores. Must match the directory the game is packaged under. */
#define SAVE_NAME "top-down"

/* ------------------------------------------------------------- run length */

/*
 * Stages in a full run. Every third one is a boss, and the last is a boss,
 * so this must stay a multiple of BOSS_EVERY -- test_stages.c holds that.
 *
 * Set this to 3 and rebuild to reach the ending in a couple of minutes
 * instead of fifteen -- the honest way to test the ending, with no debug
 * shortcut to delete afterwards. `make test` will then fail the REAL-GAME
 * BAR's fifteen-minutes check, because a three-stage game really does not
 * meet it: that is the gate working. Put it back to 12 before committing.
 */
#define STAGE_COUNT 12

/* A boss arrives on every Nth stage. */
#define BOSS_EVERY 3

/* Contacts you are allowed before the run ends. */
#define LIVES_START 3

/* The Wii runs at 60 frames a second and the frame is the clock, so seconds
 * are converted with this and never with a timer. */
#define FRAMES_PER_SECOND 60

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

/* Frames of invulnerability after a contact, so one enemy cannot take every
 * life while you are still inside it. Also how long the player flashes. */
#define HURT_FRAMES 90

/* ---------------------------------------------------------- the stage curve */

/* Pickups needed to clear stage 1, and how many more each stage after it
 * wants. On a boss stage this doubles as the boss's HP -- each pickup
 * collected lands a hit -- so raising it makes bosses longer too. */
#define PICKUPS_BASE 6
#define PICKUPS_PER_STAGE 2

/* Seconds on the clock for stage 1, and how many more each stage gets. The
 * clock is a safety net rather than the challenge; running it out costs a
 * life and restarts the stage. */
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
 * the boss; test_stages.c checks that it does. */
#define MAX_ENEMY_SLOTS 16

/* Enemy speed on stage 1 and the increase per stage, in pixels per frame.
 * Keep the late-game figure below RUN_SPEED or nothing can be outrun. */
#define ENEMY_SPEED_BASE 1.15f
#define ENEMY_SPEED_PER_STAGE 0.11f

/* Enemy box, and the boss's. */
#define ENEMY_SIZE 24.0f
#define BOSS_SIZE 52.0f

/* How much slower the boss is than the stage's ordinary enemies. Below 1.0
 * it can always be outrun in a straight line, which is what makes a boss
 * stage about routing rather than reflexes. */
#define BOSS_SPEED_FACTOR 0.72f

/* ------------------------------------------------------- enemy behaviours */

/* DRIFTER: how hard it accelerates toward the player, and the ceiling on the
 * speed it builds. Momentum makes it overshoot, which is the whole point. */
#define DRIFTER_ACCEL 0.09f
#define DRIFTER_MAX_FACTOR 1.9f

/*
 * WEAVER: how far off its approach it swings, as a fraction of a full turn,
 * and how many frames one full swing takes. 0.16 is about 58 degrees.
 *
 * An ANGLE rather than an added sideways velocity, deliberately. Adding a
 * perpendicular component makes the weaver's total speed exceed the
 * ENEMY_SPEED the stage curve handed it -- at the amplitude needed to be
 * visible it came out faster than RUN_SPEED, so the player could not
 * outrun it and the whole "nothing beats you in a straight line"
 * invariant quietly died. Rotating the heading keeps the speed exact.
 */
#define WEAVER_SWING_TURNS 0.16f
#define WEAVER_PERIOD_FRAMES 46.0f

/* SPRINTER: frames spent waiting, frames spent dashing, and how much faster
 * the dash is. It is harmless while waiting, which is the tell. */
#define SPRINTER_WAIT_FRAMES 48
#define SPRINTER_DASH_FRAMES 26
#define SPRINTER_DASH_FACTOR 2.6f

/* ORBITER: the radius it tries to hold, how fast it circles, and how quickly
 * that radius shrinks. It never charges -- it closes. */
#define ORBITER_RADIUS 120.0f
#define ORBITER_ANGULAR_SPEED 0.022f
#define ORBITER_CLOSE_RATE 0.17f

/* ------------------------------------------------------------- the pickups */

/* Pickups in the arena at once, and the frames between one appearing. Fewer
 * on screen means more running about per pickup. */
#define PICKUPS_ON_SCREEN 3
#define PICKUP_SPAWN_FRAMES 70
#define PICKUP_SIZE 18.0f

/*
 * How far from the player, and from anything already in the arena, a new
 * thing must appear. An enemy that spawns on top of the player is an
 * unavoidable life loss with nothing on screen to explain it, so this is the
 * most load-bearing number in the file.
 */
#define SPAWN_CLEARANCE 96.0f

/* How many placements to try before giving up on a spot. A crowded arena can
 * genuinely have nowhere legal left; giving up is correct, spawning on the
 * player is not. */
#define SPAWN_ATTEMPTS 48

/* ------------------------------------------------------------------ input */

/*
 * Nunchuk stick magnitude below which the stick reads as untouched.
 *
 * Not optional. A worn stick rests slightly off-centre, and without a
 * deadzone the player drifts into an enemy while nobody is touching the
 * controller -- which reads as the game cheating.
 *
 * WII ONLY, because it is in wiiuse's units: js.mag runs 0..1, so this is a
 * fraction. The GameCube stick reports raw bytes instead and gets the same
 * treatment one layer down, as RF_GC_STICK_DEADZONE in
 * templates/common/controls_math.h. Two numbers rather than one because they
 * are not in the same units -- not because the two consoles should feel
 * different.
 */
#define STICK_DEADZONE 0.25f

/* ------------------------------------------------------------------ score */

/* A pickup, clearing a stage, and killing a boss. The stage-clear bonus also
 * pays per whole second left on the clock, which is the reason to move. */
#define PICKUP_SCORE 150
#define STAGE_CLEAR_SCORE 600
#define SCORE_PER_SECOND_LEFT 15
#define BOSS_SCORE 2500

/* Consecutive pickups without taking a hit, per extra point of multiplier,
 * and the cap. A contact resets the streak. */
#define STREAK_STEP 4
#define STREAK_MAX 4

/* ---------------------------------------------------------------- colours */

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
