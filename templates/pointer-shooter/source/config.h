/*
 * config.h -- every feel constant in the game, in one place.
 *
 * This is the file you edit to change how pointer-shooter plays. Nothing
 * below is referenced from only one place by accident: if a number decides
 * how the game feels, it lives here and the comment next to it says what
 * moving it does.
 *
 * Deliberately free of any console dependency -- no grrlib.h, no libogc --
 * so the wave curve and the movement patterns can be checked by `make test`
 * on a laptop. That is also why colours are written as plain 0xRRGGBBAA
 * literals rather than through GRRLIB's RGBA() macro; the packing is
 * identical (grrlib.h: r<<24 | g<<16 | b<<8 | a).
 */

#ifndef POINTER_SHOOTER_CONFIG_H
#define POINTER_SHOOTER_CONFIG_H

/* --------------------------------------------------------------- identity */

/* The name on the title screen and the ending screen. Change this and the
 * whole game is reskinned as far as the player is concerned. */
#define GAME_TITLE "STAR SWEEPER"

/* ------------------------------------------------------------- run length */

/*
 * Waves in a full run. The last one is a boss and beating it is the win.
 *
 * Set this to 5 and rebuild to reach the victory screen in about a minute
 * instead of twenty -- the honest way to test the ending, with no debug
 * shortcut to delete afterwards. `make test` will then fail one check, the
 * REAL-GAME BAR's fifteen minutes of play, because a five-wave game really
 * does not meet it: that is the gate working, not something to silence.
 * Put it back to 20 before committing.
 */
#define WAVE_COUNT 20

/* A boss arrives on every Nth wave. WAVE_COUNT must stay a multiple of this
 * or the run would not end on a boss; test_wave.c holds that. */
#define BOSS_EVERY 5

/* Misses you are allowed before the run ends. */
#define LIVES_START 3

/* The Wii runs at 60 frames a second and the frame is the clock, so seconds
 * are converted with this and never with a timer. */
#define FRAMES_PER_SECOND 60

/* ---------------------------------------------------------- the wave curve */

/* Kills needed to clear wave 1, and how many more each wave after it wants.
 * The single biggest lever on how long a run takes. */
#define TARGETS_BASE 6
#define TARGETS_PER_WAVE 3

/* Seconds on the clock for wave 1, and how many more each wave gets. Later
 * waves are longer because they ask for more kills; shrinking this is the
 * quickest way to make the game frantic. */
#define ROUND_SECONDS_BASE 45
#define ROUND_SECONDS_PER_WAVE 2

/* Boss waves get extra time -- a boss takes sustained fire, not just aim. */
#define BOSS_ROUND_BONUS_SECONDS 20

/* Target size in pixels on wave 1, how much smaller each wave, and the floor.
 * Shrinking targets is what turns the late game into an accuracy test. The
 * floor is reached before the last wave on purpose: a limit that the game
 * never actually reaches is a limit nothing has tested. */
#define TARGET_SIZE_BASE 64.0f
#define TARGET_SIZE_SHRINK 2.5f
#define TARGET_SIZE_MIN 26.0f

/* Drift speed in pixels per frame on wave 1 and the increase per wave. At
 * 60 fps, 1.0 here is 60 pixels a second. */
#define TARGET_SPEED_BASE 1.1f
#define TARGET_SPEED_PER_WAVE 0.18f

/* Frames between spawns on wave 1, how much quicker each wave, and the floor.
 * 60 is one target a second. */
#define SPAWN_FRAMES_BASE 75
#define SPAWN_FRAMES_QUICKEN 3
#define SPAWN_FRAMES_MIN 22

/* Targets allowed on screen at once: wave 1's figure, how many waves it
 * takes to earn one more, and the ceiling. */
#define MAX_ALIVE_BASE 3
#define MAX_ALIVE_EVERY 3
#define MAX_ALIVE_CAP 8

/* Hits to kill the first boss, and how many more each later boss takes. */
#define BOSS_HP_BASE 24
#define BOSS_HP_PER_BOSS 12

/* Size of the target array. Must leave room for a full screen of targets
 * plus the boss; test_wave.c checks that it does. */
#define MAX_TARGETS 16

/* ------------------------------------------------------- movement patterns */

/* All five patterns are driven by the wave's `speed`, so raising
 * TARGET_SPEED_* speeds up everything at once. The numbers here are the
 * *shape* of each movement -- what makes a weave a weave. */

/* DRIFT: how much of its speed goes downward while it slides sideways. 0 is
 * a target that never falls and so can never escape. */
#define DRIFT_DESCENT 0.45f

/* WEAVE: how far it swings either side of its lane, in pixels, and how many
 * frames one full swing takes. */
#define WEAVE_AMPLITUDE 56.0f
#define WEAVE_PERIOD_FRAMES 110.0f

/* DIVE: pixels per frame added to its fall every frame, and the terminal
 * speed. Raise the acceleration and the late waves get genuinely alarming. */
#define DIVE_ACCEL 0.035f
#define DIVE_SPEED_MAX 9.0f

/* ORBIT: radius of the circle it walks, frames per lap, and how fast the
 * centre of that circle sinks. */
#define ORBIT_RADIUS 44.0f
#define ORBIT_PERIOD_FRAMES 95.0f
#define ORBIT_DESCENT 0.30f

/* STRAFE: how much faster than the wave speed it crosses the screen, and how
 * slowly it sinks while doing it. */
#define STRAFE_SPEED_MULT 2.4f
#define STRAFE_DESCENT 0.18f

/* BOSS: size relative to an ordinary target, how much faster it tracks
 * across, the height of the band it patrols, how far it bobs within that
 * band and how long a bob takes, and how often it jumps to a new position.
 * The boss never descends -- the clock is the pressure, not an escape. */
#define BOSS_SIZE_MULT 2.6f
#define BOSS_SPEED_MULT 1.35f
#define BOSS_BAND_HEIGHT 150.0f
#define BOSS_BOB_AMPLITUDE 26.0f
#define BOSS_BOB_PERIOD_FRAMES 140.0f
#define BOSS_TELEPORT_FRAMES 220

/* ------------------------------------------------------------------ player */

/* Frames between shots. Raising it makes every shot count; lowering it turns
 * the game into a hose. */
#define SHOT_COOLDOWN_FRAMES 8

/* The crosshair drawn at the IR position: ring radius and arm half-length. */
#define CROSSHAIR_RADIUS 12.0f
#define CROSSHAIR_ARM 16.0f

/* How long the muzzle flash and a target's death flash stay on screen. */
#define FLASH_FRAMES 6

/* How long "WAVE 7" stays up at the start of a wave. The wave is already
 * running underneath it, so this is a caption, not a pause. */
#define WAVE_BANNER_FRAMES 90

/* ------------------------------------------------------------------ scoring */

/* Points for a kill, multiplied by the wave number and the combo multiplier. */
#define SCORE_PER_TARGET 100

/* Points for landing one hit on a boss, and the bonus for finishing it off
 * (also multiplied by the wave number). */
#define SCORE_PER_BOSS_HIT 25
#define SCORE_BOSS_BONUS 2000

/* Clearing a wave, plus a bonus for each whole second left on the clock --
 * the reason to play fast rather than wait the clock out. */
#define SCORE_WAVE_CLEAR 500
#define SCORE_PER_SECOND_LEFT 25

/* Consecutive hits needed for each extra point of multiplier, and the cap.
 * One miss resets the combo to zero. */
#define COMBO_STEP 5
#define COMBO_MAX 5

/* Largest score the save file will accept, which also bounds the HUD width. */
#define HISCORE_MAX 9999999

/* -------------------------------------------------------------- the arena */

/* The HUD band across the top; targets never spawn inside it. */
#define HUD_HEIGHT 56.0f

/* Left and right inset of the playfield, so a target is never half off the
 * side of a TV that overscans. */
#define ARENA_MARGIN_X 8.0f

/* ------------------------------------------------------------------- saving */

/*
 * Where the high score goes. The first root that accepts a write wins, and
 * the game remembers it: "sd:/retroforge" is the front SD slot, and the bare
 * relative path works when libfat has already put us in the launching
 * device's app directory (so a game started from USB, or sent over wiiload,
 * still saves). If neither accepts a write the HUD says so -- a high score
 * that silently never persists is the feature failing invisibly.
 */
#define SAVE_ROOTS {"sd:/retroforge", "retroforge"}
#define SAVE_FILE "pointer-shooter.hi"

/* ------------------------------------------------------------------ colours */

#define COL_BACKGROUND 0x0C1430FFu
#define COL_ARENA_EDGE 0x24386CFFu
#define COL_HUD_PANEL 0x08102AFFu
#define COL_TEXT 0xEBF0FFFFu
#define COL_DIM 0x8CA0C8FFu
#define COL_ACCENT 0x8CDCA0FFu
#define COL_WARN 0xF0B040FFu
#define COL_DANGER 0xE8604CFFu
#define COL_CROSSHAIR 0xFFFFFFFFu
#define COL_FLASH 0xFFF0C0FFu
#define COL_VEIL 0x00000096u

/* One colour per movement pattern, so the player learns what a shape does
 * by its colour. Indexed by PatternId; see target.h. */
#define COL_PATTERN_DRIFT 0x60C8F0FFu
#define COL_PATTERN_WEAVE 0xC08CF0FFu
#define COL_PATTERN_DIVE 0xF08C60FFu
#define COL_PATTERN_ORBIT 0x60F0C0FFu
#define COL_PATTERN_STRAFE 0xF0E060FFu
#define COL_PATTERN_BOSS 0xE8485CFFu

#endif /* POINTER_SHOOTER_CONFIG_H */
