/*
 * theme.h -- every feel constant that is the same on every console.
 *
 * THIS IS THE FILE A RESKIN EDITS, and the split from config.h is by one
 * question: does the number change when the screen does?
 *
 *   theme.h    the title, the run length, frame counts, ratios, scores and
 *              every colour. A frame is a frame and a colour is a colour on
 *              all nine machines, so these are written ONCE and every
 *              console's build reads them.
 *
 *   config.h   the screen size and everything measured in pixels from it --
 *              distances, speeds, and the console's own button names. Those
 *              differ per machine and stay beside the machine.
 *
 * templates-gba/top-down/source/config.h already stated the rule from the
 * other side: "Every distance and every speed is scaled by ONE factor...
 * Frame counts, scores, ratios and angles do NOT scale. They are not
 * distances." This file is that sentence turned into a file.
 *
 * WHY IT EXISTS AT ALL, which is Prompt 46. A game is for the consoles its
 * creator picked, and the agent's reskin -- a title and a palette -- must
 * reach every one of them. Before this, a non-Wii build STAGED its gameplay
 * sources out of templates/ and read its config.h from its own tree, so a
 * wii+gba game would have shipped the real game for the Wii and the
 * untouched template for the GBA. forge/run.js refuses exactly that: "the
 * game is the template with a new title, it compiles, it packages, and
 * nothing downstream can tell the difference." One portable file the trees
 * share is what makes a multi-target reskin possible rather than a lie.
 *
 * HOW IT IS FOUND, because the include rule here is load-bearing and subtle.
 * A quoted #include resolves against the INCLUDING file's own directory
 * before any -I. So:
 *
 *   templates/top-down/source/config.h       finds its sibling, right here
 *   templates-<console>/top-down/source/     has no theme.h; the Makefile
 *                                            stages this one and -I finds it
 *   games/<slug>/source/config.h             finds the GAME's own theme.h,
 *                                            which is the point
 *
 * That last line is why a game's reskin wins over the template's without any
 * build flag: the game owns a file with this name and its own directory is
 * searched first.
 *
 * It must NOT include config.h. The dependency runs one way -- config.h
 * includes this -- and a cycle here would be found by every compiler in a
 * different and confusing way.
 *
 * No console dependency anywhere in this file, which is what lets `make
 * test` check the arena, the stage curve, the enemies and the input maths on
 * a laptop. Colours are plain 0xRRGGBBAA literals for the same reason.
 */

#ifndef TOP_DOWN_THEME_H
#define TOP_DOWN_THEME_H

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

/* Every console here runs at 60 frames a second and the frame is the clock,
 * so seconds are converted with this and never with a timer. */
#define FRAMES_PER_SECOND 60

/* Frames of invulnerability after a contact, so one enemy cannot take every
 * life while you are still inside it. Also how long the player flashes.
 * A frame count, so it does not scale with the screen. */
#define HURT_FRAMES 90

/* ------------------------------------------------------- the stage curve */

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

/* How much slower the boss is than the stage's ordinary enemies. Below 1.0
 * it can always be outrun in a straight line, which is what makes a boss
 * stage about routing rather than reflexes. A ratio, so it does not scale. */
#define BOSS_SPEED_FACTOR 0.72f

/* ------------------------------------------------------- enemy behaviours */

/* DRIFTER: the ceiling on the speed its momentum builds, as a multiple of
 * the stage speed. The acceleration that gets it there is a distance per
 * frame and lives in config.h. */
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
 *
 * A turn fraction and a frame count: neither is a distance.
 */
#define WEAVER_SWING_TURNS 0.16f
#define WEAVER_PERIOD_FRAMES 46.0f

/* SPRINTER: frames spent waiting, frames spent dashing, and how much faster
 * the dash is. It is harmless while waiting, which is the tell. Two frame
 * counts and a ratio. */
#define SPRINTER_WAIT_FRAMES 48
#define SPRINTER_DASH_FRAMES 26
#define SPRINTER_DASH_FACTOR 2.6f

/* ORBITER: how fast it circles, in turns per frame. The radius it holds and
 * the rate it closes are distances and live in config.h. */
#define ORBITER_ANGULAR_SPEED 0.022f

/* ------------------------------------------------------------- the pickups */

/* Pickups in the arena at once, and the frames between one appearing. Fewer
 * on screen means more running about per pickup. */
#define PICKUPS_ON_SCREEN 3
#define PICKUP_SPAWN_FRAMES 70

/* How many placements to try before giving up on a spot. A crowded arena can
 * genuinely have nowhere legal left; giving up is correct, spawning on the
 * player is not. A count, not a distance -- the distance it tries to respect
 * is SPAWN_CLEARANCE, in config.h. */
#define SPAWN_ATTEMPTS 48

/* ------------------------------------------------------------------ input */

/*
 * Stick magnitude below which the stick reads as untouched.
 *
 * Not optional. A worn stick rests slightly off-centre, and without a
 * deadzone the player drifts into an enemy while nobody is touching the
 * controller -- which reads as the game cheating.
 *
 * A FRACTION, 0..1, which is why it is portable: wiiuse's js.mag is already
 * normalised and every other console's pad layer normalises to match. The
 * GameCube stick reports raw bytes and gets the same treatment one layer
 * down, as RF_GC_STICK_DEADZONE in templates/common/controls_math.h -- two
 * numbers rather than one because they are not in the same units, not
 * because the two consoles should feel different.
 */
#define STICK_DEADZONE 0.25f

/* ------------------------------------------------------------------ score */

/* A pickup, clearing a stage, and killing a boss. The stage-clear bonus also
 * pays per whole second left on the clock, which is the reason to move.
 * Points, not pixels. */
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
 * 0xRRGGBBAA literals, and every console's draw layer converts them to
 * whatever its hardware wants -- which is why a palette is a reskin that
 * works on all nine rather than per-machine artwork.
 *
 * ONE CAVEAT WORTH KNOWING BEFORE ADDING ONE. The GBA and the Mega Drive
 * draw from an indexed palette, so each tree's draw.c maps these literals to
 * a palette slot; a colour that is not in that table draws as magenta. See
 * templates-gba/CUSTOMIZING.md. Changing a VALUE here is free on every
 * console; adding a NEW colour needs the palette table too.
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
#define COL_VEIL 0x00000096u

/* One colour per enemy type, so a player learns what a shape does by its
 * colour. Indexed by EnemyType; see enemy.h. */
#define COL_ENEMY_CHASER 0xE8707CFFu
#define COL_ENEMY_DRIFTER 0xC890F0FFu
#define COL_ENEMY_WEAVER 0x70B0F0FFu
#define COL_ENEMY_SPRINTER 0xF0A050FFu
#define COL_ENEMY_ORBITER 0x70F088FFu
#define COL_ENEMY_BOSS 0xE04890FFu

#endif /* TOP_DOWN_THEME_H */
