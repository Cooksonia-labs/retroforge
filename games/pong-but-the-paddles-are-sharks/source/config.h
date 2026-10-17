/*
 * config.h -- every feel constant in the game, in one place.
 *
 * This is the file you edit to change how the game plays. Each constant says
 * what moving it does.
 *
 * Deliberately free of any console dependency down to the CONTROLS section
 * at the bottom, which needs wiiuse/wpad.h and so sits behind #ifdef GEKKO.
 * That split is what lets the pool, the round curve, the rival sharks, the
 * ball and the input maths be plain testable C. Colours are plain
 * 0xRRGGBBAA literals for the same reason.
 */

#ifndef SHARK_PONG_CONFIG_H
#define SHARK_PONG_CONFIG_H

/* --------------------------------------------------------------- identity */

/* The name on the title screen and the ending. */
#define GAME_TITLE "PONG PADDLES SHARKS"

/* Names the save file, so several games on one SD card keep separate high
 * scores. Must match the directory the game is packaged under. */
#define SAVE_NAME "pong-but-the-paddles-are-sharks"

/* ------------------------------------------------------------- run length */

/*
 * Rounds in a full run. Every third one has an apex shark in goal, and the
 * last one does, so this must stay a multiple of BOSS_EVERY.
 *
 * Set this to 3 and rebuild to reach the ending in a couple of minutes
 * instead of twenty -- the honest way to test the ending, with no debug
 * shortcut to delete afterwards. Put it back to 12 before committing.
 */
#define STAGE_COUNT 12

/* An apex shark guards the far goal on every Nth round. */
#define BOSS_EVERY 3

/* Rounds you may lose before the run ends. */
#define LIVES_START 3

/* The Wii runs at 60 frames a second and the frame is the clock, so seconds
 * are converted with this and never with a timer. */
#define FRAMES_PER_SECOND 60

/* ----------------------------------------------------------- the geometry */

/* The pool is the screen inset by this much on every side, below the HUD.
 * Keeps the goal lines clear of a TV that overscans. */
#define ARENA_MARGIN 14.0f

/* The HUD band across the top; the pool starts below it. */
#define HUD_HEIGHT 48.0f

/*
 * How far out from your own goal line your shark may swim. It is a lane, not
 * a rail: the extra width is what lets you meet the ball early and bite it
 * away at a sharper angle, which is the whole skill of the game. Widen it and
 * you can intercept halfway up the pool; narrow it to PADDLE_W and you are a
 * paddle on a rail.
 */
#define PLAYER_LANE_W 104.0f

/* Your shark's box: a long body patrolling up and down the goal line. */
#define PADDLE_W 22.0f
#define PADDLE_H 76.0f

/* How fast your shark swims, in pixels per frame, so 1.0 is 60 a second.
 * Must stay above BALL_VY_MAX or a steep ball cannot be chased down. */
#define RUN_SPEED 5.0f

/* Frames your shark flashes after the pod scores. Cosmetic -- conceding
 * costs a goal, never a life directly. */
#define HURT_FRAMES 60

/* The right-hand share of the pool the rival pod patrols. They never cross
 * into the middle water, so this is also how much room you have to aim
 * through. Raise it and the pod meets the ball sooner. */
#define RIVAL_WATER_FRACTION 0.52f

/* --------------------------------------------------------- the round curve */

/*
 * Goals needed to win round 1, and how many rounds it takes to need one
 * more. The pod plays to the same number, so a round is first to N -- and on
 * an apex round this doubles as the apex shark's HP, because every goal you
 * put past it lands a hit.
 */
#define GOALS_BASE 3
#define GOALS_EVERY 2

/* Seconds on the clock for round 1, and how many more each round gets. The
 * clock is a safety net rather than the challenge; running it out loses the
 * round. */
#define STAGE_SECONDS_BASE 70
#define STAGE_SECONDS_PER_STAGE 4

/* An apex round gets extra time -- a shark that big is pressure that does
 * not go away. */
#define BOSS_SECONDS_BONUS 25

/* ---------------------------------------------------------------- the ball */

/* The float everyone is biting. Small enough to slip past a shark's nose. */
#define BALL_SIZE 16.0f

/* Its horizontal pace on round 1, and the increase per round. This is the
 * number that makes late rounds frantic. */
#define BALL_SPEED_BASE 3.2f
#define BALL_SPEED_PER_STAGE 0.2f

/* How much pace every bite adds, and the ceiling. A long rally gets faster
 * until somebody misses, which is the oldest good idea in the genre. */
#define BALL_RALLY_GAIN 0.12f
#define BALL_SPEED_CAP 7.4f

/*
 * The steepest the ball may ever travel, in pixels per frame.
 *
 * MUST stay below RUN_SPEED. The angle comes from where on a shark's body
 * the ball was struck, so without a ceiling a nose-tip bite would send it
 * steeper than you can swim and the save would be arithmetically impossible
 * rather than merely hard.
 */
#define BALL_VY_MAX 4.2f

/* The least angle a bite leaves on the ball. Zero would let two sharks
 * rally it dead flat forever, with nothing but the clock to break the
 * deadlock. */
#define BALL_VY_MIN 0.55f

/* Frames after a bite in which no other bite registers. Stops a shark that
 * is still overlapping the ball from biting it back and forth in place. */
#define BITE_COOLDOWN_FRAMES 8

/* Frames the ball hangs at the middle of the pool between rallies, so a
 * serve is something you can see coming. */
#define SERVE_FRAMES 48

/* ------------------------------------------------------------ the rival pod */

/* Frames between the pod sending in another shark on round 1, how much
 * quicker each round, and the floor. */
#define SHARK_SPAWN_FRAMES_BASE 120
#define SHARK_SPAWN_FRAMES_QUICKEN 8
#define SHARK_SPAWN_FRAMES_MIN 45

/* Rival sharks in their water at once: round 1's figure, how many rounds it
 * takes to earn one more, and the ceiling. Round 1 is one shark against one
 * shark, which is the game at its plainest. */
#define MAX_SHARKS_BASE 1
#define MAX_SHARKS_EVERY 3
#define MAX_SHARKS_CAP 4

/* Size of the rival array. Must leave room for a full pod plus the apex. */
#define MAX_SHARK_SLOTS 12

/*
 * Rival swimming speed on round 1 and the increase per round.
 *
 * Keep the late-round figure well below BALL_SPEED_BASE + 11 rounds of
 * BALL_SPEED_PER_STAGE. A shark that swims faster than the ball travels can
 * cover the whole goal from anywhere, and the round stops being winnable
 * rather than merely getting harder. The two behaviours that multiply this
 * one -- the glider's momentum and the lunger's dash -- are what actually
 * come closest to the ball's pace, so check those factors too.
 */
#define SHARK_SPEED_BASE 1.3f
#define SHARK_SPEED_PER_STAGE 0.13f

/* A rival's box, and the apex shark's. Longer than tall: they patrol
 * across their water rather than up and down it. */
#define SHARK_LEN 44.0f
#define SHARK_TALL 26.0f
#define APEX_LEN 86.0f
#define APEX_TALL 40.0f

/* How much slower the apex is than the round's ordinary sharks. Below 1.0 it
 * can always be beaten to a corner, which is what makes an apex round about
 * angles rather than reflexes. */
#define APEX_SPEED_FACTOR 0.72f

/* ------------------------------------------------- rival shark behaviours */

/* GLIDER: how hard it accelerates toward the ball, and the ceiling on the
 * speed it builds. Momentum makes it overshoot, which is the whole point --
 * and is why it can be baited to one end of its water. */
#define GLIDER_ACCEL 0.09f
#define GLIDER_MAX_FACTOR 1.7f

/*
 * WEAVER: how far off its approach it sways, as a fraction of a full turn,
 * and how many frames one full sway takes. 0.16 is about 58 degrees.
 *
 * An ANGLE rather than an added sideways velocity, deliberately. Adding a
 * perpendicular component makes a weaver's total speed exceed the speed the
 * round curve handed it, which is how a shark quietly ends up faster than
 * the ball. Rotating the heading keeps the speed exact.
 */
#define WEAVER_SWING_TURNS 0.16f
#define WEAVER_PERIOD_FRAMES 46.0f

/* LUNGER: frames spent tracking, frames spent lunging, and how much faster
 * the lunge is. It is only aiming while it tracks, which is the tell -- and
 * the lunge does not steer, so a ball that changes line escapes it. */
#define LUNGER_WAIT_FRAMES 40
#define LUNGER_DASH_FRAMES 24
#define LUNGER_DASH_FACTOR 1.8f

/* CIRCLER: the radius it tries to hold around the ball, how fast it circles,
 * and how quickly that radius shrinks. It never charges -- it closes. */
#define CIRCLER_RADIUS 110.0f
#define CIRCLER_ANGULAR_SPEED 0.022f
#define CIRCLER_CLOSE_RATE 0.17f

/* --------------------------------------------------------------- spawning */

/*
 * How far from the ball, and from anything already in their water, a shark
 * must appear. A shark that materialises on the ball takes a rally the
 * player was winning with nothing on screen to explain it, so this is the
 * most load-bearing number in the file.
 */
#define SPAWN_CLEARANCE 96.0f

/* How many placements to try before giving up on a spot. Crowded water can
 * genuinely have nowhere legal left; waiting a frame is correct, dropping a
 * shark onto the ball is not. */
#define SPAWN_ATTEMPTS 48

/* ------------------------------------------------------------------ input */

/*
 * Nunchuk stick magnitude below which the stick reads as untouched.
 *
 * Not optional. A worn stick rests slightly off-centre, and without a
 * deadzone your shark drifts off the ball's line while nobody is touching
 * the controller -- which reads as the game cheating.
 */
#define STICK_DEADZONE 0.25f

/* ------------------------------------------------------------------ score */

/* A goal, a bite, winning a round, and killing an apex shark. The round
 * bonus also pays per whole second left on the clock, which is the reason to
 * finish a round rather than rally for fun. */
#define GOAL_SCORE 150
#define BITE_SCORE 20
#define STAGE_CLEAR_SCORE 600
#define SCORE_PER_SECOND_LEFT 15
#define APEX_SCORE 2500

/* Consecutive goals without conceding, per extra point of multiplier, and
 * the cap. Letting one past resets the streak. */
#define STREAK_STEP 3
#define STREAK_MAX 4

/* ---------------------------------------------------------------- colours */

#define COL_BACKGROUND 0x071420FFu
#define COL_POOL 0x0E2B3EFFu
#define COL_POOL_EDGE 0x2B6B86FFu
#define COL_MY_WATER 0x123447FFu
#define COL_RIVAL_WATER 0x15293CFFu
#define COL_MIDLINE 0x24536BFFu

/* The two goal lines: yours to defend, theirs to aim at. */
#define COL_GOAL_MINE 0x44A8CCFFu
#define COL_GOAL_THEIRS 0xF0C850FFu

#define COL_PLAYER 0x6FE3CFFFu
#define COL_PLAYER_HURT 0xF06868FFu

/* The pale underside every shark here is drawn with, and its teeth. */
#define COL_SHARK_BELLY 0xDCEAF4FFu

#define COL_BALL 0xF4D45CFFu
#define COL_BALL_WAKE 0x7FB8D0FFu

#define COL_HUD_PANEL 0x040C14FFu
#define COL_TEXT 0xEBF0FFFFu
#define COL_DIM 0x8CA0C8FFu
#define COL_ACCENT 0x8CDCA0FFu
#define COL_WARN 0xF0B040FFu
#define COL_DANGER 0xE8604CFFu
#define COL_VEIL 0x00000096u

/* One colour per rival behaviour, so a player learns what a shark does by
 * its markings. Indexed by SharkType; see enemy.h. */
#define COL_SHARK_TRACKER 0xE8707CFFu
#define COL_SHARK_GLIDER 0xC890F0FFu
#define COL_SHARK_WEAVER 0x70B0F0FFu
#define COL_SHARK_LUNGER 0xF0A050FFu
#define COL_SHARK_CIRCLER 0x70F088FFu
#define COL_SHARK_APEX 0xE04890FFu

/* --------------------------------------------------------------- CONTROLS */

#ifdef GEKKO
#include <wiiuse/wpad.h>

/*
 * The remote is held upright, D-pad under the thumb. A nunchuk, if one is
 * plugged in, swims your shark with its stick instead -- see input.c, and
 * read the note there about the one thing on this machine that could not be
 * verified.
 */
#define MOVE_UP_BUTTON WPAD_BUTTON_UP
#define MOVE_DOWN_BUTTON WPAD_BUTTON_DOWN
#define MOVE_LEFT_BUTTON WPAD_BUTTON_LEFT
#define MOVE_RIGHT_BUTTON WPAD_BUTTON_RIGHT
#define START_BUTTON WPAD_BUTTON_A
#define PAUSE_BUTTON WPAD_BUTTON_HOME
#define END_RUN_BUTTON WPAD_BUTTON_PLUS
#define QUIT_BUTTON WPAD_BUTTON_HOME

#endif /* GEKKO */

#endif /* SHARK_PONG_CONFIG_H */
