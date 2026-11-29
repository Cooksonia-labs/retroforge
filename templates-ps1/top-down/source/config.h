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

#include "theme.h"

/* ------------------------------------- what theme.h means on THIS console */

/*
 * NO DEFINES IN THIS SECTION, deliberately. These are facts about how a
 * PlayStation treats constants that theme.h defines, and they have nowhere
 * else to live: theme.h is the portable file and must not acquire a paragraph
 * about blend modes.
 *
 * SAVE_NAME is unused on the PS1 for now -- see hud.c and main.c: there is no
 * memory card code in this template, so the game reports that scores are not
 * kept rather than pretending otherwise. Kept because the shared hiscore.c
 * formatting half is compiled and takes a game name.
 *
 * FRAMES_PER_SECOND is NTSC's 60, and the frame is the clock, so seconds are
 * converted with it and never with a timer.
 *
 * STICK_DEADZONE is referenced by the shared input.c, which is compiled for
 * this target, so it has to exist -- but nothing on the PS1 path reaches it:
 * pad.c reports no stick and main.c therefore never calls input_from_stick().
 * See the note in pad.c about why the digital pad is the whole input story
 * here.
 *
 * THE COL_* LITERALS ARE QUANTISED, NOT REMAPPED. The PS1 framebuffer is
 * 15-bit, so draw.c takes the top five bits of each channel. These are the
 * same colours, rounded to what the hardware can show -- unlike the GBA's and
 * the Mega Drive's palettes, there is no table to fall off, so a nineteenth
 * colour would simply work.
 *
 * COL_VEIL's ALPHA BYTE CANNOT BE READ AS AN ALPHA. The hardware's
 * semi-transparency is four fixed blend modes, not an arbitrary alpha.
 * draw_veil() uses the 50/50 mode, the closest of the four to this 0x96
 * (59%). See draw.c.
 */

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

/* ------------------------------------------------- speeds and enemy boxes */

/* Enemy speed on stage 1 and the increase per stage, in pixels per frame.
 * Halved with RUN_SPEED, which is what keeps the late-game figure below it
 * and so keeps everything outrunnable in a straight line. */
#define ENEMY_SPEED_BASE 0.575f
#define ENEMY_SPEED_PER_STAGE 0.055f

/* Enemy box, and the boss's. */
#define ENEMY_SIZE 12.0f
#define BOSS_SIZE 26.0f

/* ------------------------------------------------------- enemy behaviours */

/* DRIFTER: how hard it accelerates toward the player, and the ceiling on the
 * speed it builds. The accel is pixels per frame per frame, so it halves;
 * the max is a factor, so it does not. */
#define DRIFTER_ACCEL 0.045f

/* ORBITER: the radius it tries to hold, how fast it circles, and how quickly
 * that radius shrinks. The radius and the close rate are distances; the
 * angular speed is turns per frame and is not. */
#define ORBITER_RADIUS 60.0f
#define ORBITER_CLOSE_RATE 0.085f

/* ------------------------------------------------------------- the pickups */

/* Pickups in the arena at once, and the frames between one appearing. */
#define PICKUP_SIZE 9.0f

/*
 * How far from the player, and from anything already in the arena, a new
 * thing must appear. Still the most load-bearing number in the file: an
 * enemy that spawns on top of the player is an unavoidable life loss with
 * nothing on screen to explain it.
 */
#define SPAWN_CLEARANCE 48.0f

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
