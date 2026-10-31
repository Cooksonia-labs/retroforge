/*
 * config.h -- every feel constant in the game, for the PlayStation 1.
 *
 * The PS1 twin of templates/top-down/source/config.h. The shared game logic
 * is compiled from that tree but includes THIS header, which is the whole
 * mechanism by which the identical stage curve, the identical five behaviours
 * and the identical scoring play on a 320x240 screen.
 *
 * ---------------------------------------------------------------------------
 * AND IT IS NOT DONE WITH -I ORDER, WHICH CANNOT WORK.
 *
 * The obvious mechanism -- put this directory ahead of the shared one on the
 * include path -- does not do it. C resolves a quoted #include against the
 * directory of the INCLUDING FILE before it consults any -I at all, and the
 * shared sources sit beside the Wii config.h. Measured both ways round:
 *
 *     cc -I<here> -Itemplates/top-down/source ...   -> the WII config.h
 *     cc -Itemplates/top-down/source -I<here> ...   -> the WII config.h
 *
 * There is no warning for this in either direction. A build that relied on -I
 * order would draw a 612x404 arena on a 320x240 screen, and the only symptom
 * would be a game that looks wrong.
 *
 * So the build STAGES the shared sources into a directory holding no
 * config.h -- see the staging block in CMakeLists.txt, and the tdps1_ group in
 * the root Makefile, which does the same thing for the host tests. With no
 * sibling to find, the only config.h reachable is this one.
 *
 * source/config_check.c is the proof it worked: it static-asserts PS1 values
 * through the SHARED headers, so if the staging ever breaks, the build fails
 * loudly instead of the arena quietly doubling. Verified to bite -- compiled
 * against the unstaged tree it produces nine errors.
 * ---------------------------------------------------------------------------
 *
 * ---------------------------------------------------------------------------
 * EVERY SPATIAL NUMBER IS EXACTLY HALF THE WII'S, AND NOTHING ELSE CHANGED.
 *
 * The Wii draws at 640x480 and the PS1 at 320x240 -- exactly half in both
 * axes -- so sizes, distances and speeds are halved and the frame counts are
 * not. A uniform scale is not a cosmetic choice, it is what keeps the game
 * the same game: time-to-cross-the-arena is distance over speed, so halving
 * both leaves it identical, and every timer in this file is counted in
 * frames. Scale the two unevenly and the arena gets relatively bigger or
 * smaller to a player with a fixed number of frames to cross it.
 *
 * That also means the invariants templates/top-down's host tests prove
 * survive the port: "nothing can outrun the player" is a comparison between
 * two speeds, and both were halved. Those tests compile against the Wii
 * config.h, not this one, so the ratio being preserved is what carries them
 * over -- see the note on STAGE_COUNT below for the one that does not.
 * ---------------------------------------------------------------------------
 */

#ifndef TOP_DOWN_CONFIG_H
#define TOP_DOWN_CONFIG_H

/* --------------------------------------------------------------- identity */

/* The name on the title screen and the ending. Change this and the game is
 * reskinned as far as the player is concerned. */
#define GAME_TITLE "SCRAP RUNNER"

/* Names the save slot. Unused on the PS1 for now -- see hud.c and main.c:
 * there is no memory card code in this template, so the game reports that
 * scores are not kept rather than pretending otherwise. Kept because the
 * shared hiscore.c formatting half is compiled and takes a game name. */
#define SAVE_NAME "top-down"

/* ------------------------------------------------------------- run length */

/*
 * Stages in a full run. Every third one is a boss, and the last is a boss,
 * so this must stay a multiple of BOSS_EVERY.
 *
 * Unchanged from the Wii, and the one number where that matters: the host
 * suite's REAL-GAME BAR check (total clock > fifteen minutes) compiles
 * against the Wii config.h. Lowering it here would shorten the PS1 run with
 * nothing to catch it.
 */
#define STAGE_COUNT 12

/* A boss arrives on every Nth stage. */
#define BOSS_EVERY 3

/* Contacts you are allowed before the run ends. */
#define LIVES_START 3

/* NTSC, and the frame is the clock, so seconds are converted with this and
 * never with a timer -- the same rule as the Wii, and the same number. */
#define FRAMES_PER_SECOND 60

/* ------------------------------------------------------------- the screen */

/*
 * The mode this game runs in, stated once because three things have to agree
 * on it: gpu.c, which sets it; arena_make(), which insets it; and hud.c's
 * layout, which is drawn against it.
 *
 * A real constant here, unlike the Wii build, which asks libogc for whatever
 * mode the console is in and passes rmode->fbWidth / rmode->xfbHeight to
 * arena_make(). A PS1 has no mode negotiation: the program picks one and sets
 * it, so the figure is known at compile time and the arena can be
 * static-asserted (see config_check.c).
 *
 * It is also what makes the inherited host tests mean something. test_arena.c
 * and test_spawn.c used to carry their own `#define SCREEN_W 640.0f`, so the
 * PS1 run of those files was asserting that a 640x480 arena could hold spawns
 * at 320x240's clearance -- which it can, with four times the room spare.
 * Every check passed and not one of them was about this console; mutating
 * SPAWN_CLEARANCE from 48 to the Wii's 96 failed nothing at all. Both tests
 * now take the screen from config.h, so the two compilations of them really
 * do test two consoles.
 */
#define SCREEN_WIDTH 320
#define SCREEN_HEIGHT 240

/* ----------------------------------------------------------- the geometry */

/*
 * The arena is the screen inset by this much on every side, below the HUD.
 *
 * 7.0 rather than the Wii's 14.0, and still doing the same job: a PS1 on a
 * CRT overscans just as a Wii does, so the inset is not spare screen.
 */
#define ARENA_MARGIN 7.0f

/* The HUD band across the top; the arena starts below it. */
#define HUD_HEIGHT 24.0f

/* The player's box, and how fast they move. RUN_SPEED is pixels per frame,
 * so 1.0 is 60 pixels a second. */
#define PLAYER_SIZE 13.0f
#define RUN_SPEED 1.7f

/* Frames of invulnerability after a contact, so one enemy cannot take every
 * life while you are still inside it. A frame count: unchanged. */
#define HURT_FRAMES 90

/* ---------------------------------------------------------- the stage curve */

/* Pickups needed to clear stage 1, and how many more each stage after it
 * wants. On a boss stage this doubles as the boss's HP. Counts, not
 * distances: unchanged. */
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
 * Halved with RUN_SPEED, which is what keeps the late-game figure below it
 * and so keeps everything outrunnable in a straight line. */
#define ENEMY_SPEED_BASE 0.575f
#define ENEMY_SPEED_PER_STAGE 0.055f

/* Enemy box, and the boss's. */
#define ENEMY_SIZE 12.0f
#define BOSS_SIZE 26.0f

/* How much slower the boss is than the stage's ordinary enemies. A ratio,
 * so it does not scale. */
#define BOSS_SPEED_FACTOR 0.72f

/* ------------------------------------------------------- enemy behaviours */

/* DRIFTER: how hard it accelerates toward the player, and the ceiling on the
 * speed it builds. The accel is pixels per frame per frame, so it halves;
 * the max is a factor, so it does not. */
#define DRIFTER_ACCEL 0.045f
#define DRIFTER_MAX_FACTOR 1.9f

/*
 * WEAVER: how far off its approach it swings, as a fraction of a full turn,
 * and how many frames one full swing takes. Both are angles and frames, not
 * distances, so both are unchanged -- and rotating the heading rather than
 * adding a sideways velocity is still what keeps its speed exact.
 */
#define WEAVER_SWING_TURNS 0.16f
#define WEAVER_PERIOD_FRAMES 46.0f

/* SPRINTER: frames spent waiting, frames spent dashing, and how much faster
 * the dash is. Frames and a factor: unchanged. */
#define SPRINTER_WAIT_FRAMES 48
#define SPRINTER_DASH_FRAMES 26
#define SPRINTER_DASH_FACTOR 2.6f

/* ORBITER: the radius it tries to hold, how fast it circles, and how quickly
 * that radius shrinks. The radius and the close rate are distances; the
 * angular speed is turns per frame and is not. */
#define ORBITER_RADIUS 60.0f
#define ORBITER_ANGULAR_SPEED 0.022f
#define ORBITER_CLOSE_RATE 0.085f

/* ------------------------------------------------------------- the pickups */

/* Pickups in the arena at once, and the frames between one appearing. */
#define PICKUPS_ON_SCREEN 3
#define PICKUP_SPAWN_FRAMES 70
#define PICKUP_SIZE 9.0f

/*
 * How far from the player, and from anything already in the arena, a new
 * thing must appear. Still the most load-bearing number in the file: an
 * enemy that spawns on top of the player is an unavoidable life loss with
 * nothing on screen to explain it.
 */
#define SPAWN_CLEARANCE 48.0f

/* How many placements to try before giving up on a spot. A count. */
#define SPAWN_ATTEMPTS 48

/* ------------------------------------------------------------------ input */

/*
 * Stick magnitude below which a stick reads as untouched.
 *
 * Referenced by the shared input.c, which is compiled for this target, so it
 * has to exist -- but nothing on the PS1 path reaches it: pad.c reports no
 * stick and main.c therefore never calls input_from_stick(). See the note in
 * pad.c about why the digital pad is the whole input story here.
 */
#define STICK_DEADZONE 0.25f

/* ------------------------------------------------------------------ score */

/* A pickup, clearing a stage, and killing a boss. Points, not pixels. */
#define PICKUP_SCORE 150
#define STAGE_CLEAR_SCORE 600
#define SCORE_PER_SECOND_LEFT 15
#define BOSS_SCORE 2500

/* Consecutive pickups without taking a hit, per extra point of multiplier,
 * and the cap. A contact resets the streak. */
#define STREAK_STEP 4
#define STREAK_MAX 4

/* ---------------------------------------------------------------- colours */

/*
 * The same twelve UI colours and six enemy colours as the Wii, as plain
 * 0xRRGGBBAA literals -- which is what keeps this file free of any SDK
 * dependency, exactly as the Wii's is.
 *
 * The PS1 framebuffer is 15-bit, so draw.c takes the top five bits of each
 * channel. That is a quantisation, not a different palette: these are the
 * same colours, rounded to what the hardware can show.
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
 * The pause veil. The alpha byte is READ as an alpha on the Wii; on the PS1
 * it cannot be -- the hardware's semi-transparency is four fixed blend
 * modes, not an arbitrary alpha. draw_veil() uses the 50/50 mode, which is
 * the closest of the four to this 0x96 (59%). See draw.c.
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
 * GUARDED, exactly as the Wii config.h guards its own controls block with
 * #ifdef GEKKO, and for exactly the same reason: THIS FILE IS HOST-COMPILED.
 *
 * It was not when it was written. The root Makefile's tdps1_ group compiles
 * the shared top-down sources and the whole top-down test suite a second time
 * against this config, which is what gives the PS1 geometry a real oracle on
 * a laptop -- and <psxpad.h> does not resolve there, so an unguarded include
 * fails the host build outright:
 *
 *     fatal error: 'psxpad.h' file not found
 *
 * __mips__ rather than a flag this build passes, because the compiler that
 * can reach <psxpad.h> is the only one that defines it, and a guard that
 * depends on a flag is a guard somebody can forget to pass.
 *
 * The button names below are inside the guard too, not just the include. They
 * expand to pad.h's RF_* macros, so leaving them outside would define
 * MOVE_UP_BUTTON as an identifier that does not exist on the host -- which
 * costs nothing until the first host test that touches one, and then reads as
 * a mystery rather than as a missing header.
 */
#ifdef __mips__
#include "pad.h"

/*
 * A digital pad has no orientation and no system button, so both halves of
 * the Wii's grip question collapse and PAUSE has to go somewhere real.
 *
 *   START  pauses, which is what START does on this console
 *   SELECT ends the run, the Wii's "+" with the only other spare button
 *   CROSS  starts and confirms, the universal PS1 affirmative
 *
 * There is no QUIT_BUTTON. A Wii game returns to the Homebrew Channel and a
 * PS1 game returns to nothing -- the console is off or it is running this.
 * main.c has no quit path for the same reason.
 */
#define MOVE_UP_BUTTON RF_UPRIGHT_UP
#define MOVE_DOWN_BUTTON RF_UPRIGHT_DOWN
#define MOVE_LEFT_BUTTON RF_UPRIGHT_LEFT
#define MOVE_RIGHT_BUTTON RF_UPRIGHT_RIGHT
#define START_BUTTON RF_BTN_A
#define PAUSE_BUTTON RF_BTN_PLUS
#define END_RUN_BUTTON RF_BTN_MINUS

#endif /* __mips__ */

#endif /* TOP_DOWN_CONFIG_H */
