/*
 * config.h -- every feel constant in the stealth starter, in one place.
 *
 * This is the file you edit to change how Lamplight plays. Each constant says
 * what moving it does.
 *
 * Deliberately free of any console dependency down to the CONTROLS section at
 * the bottom, which needs templates/common/controls.h and so sits behind
 * #ifdef GEKKO. That split is what lets the camera, the patrol, the vision
 * cone and the exposure meter be checked by `make test` on a laptop -- which
 * on this machine is the only place they can be checked at all, because
 * Dolphin's emulated machine never starts here.
 *
 * NO RANGE TABLE IN templates/README.md FOR THIS ONE, and that is deliberate
 * rather than an omission. The three forge templates each carry a "five that
 * matter" table whose bounds were found by RUNNING scripts/config-sweep.py.
 * Nothing in this file has been swept, and nothing in it has been played on
 * hardware, so a table here would be a set of numbers presented as
 * measurements that are guesses. The starter's PLAN.md has sweeping them as a
 * milestone.
 *
 * UNITS. One unit is roughly a metre; +y is up; a rotation of 0 faces +z.
 * Speeds are per frame at 60 Hz, which is the only rate this game is written
 * for -- the frame loop counts frames and does not read a clock.
 */

#ifndef STEALTH_3D_CONFIG_H
#define STEALTH_3D_CONFIG_H

/* --------------------------------------------------------------- identity */

/* The name on the title screen. Change this and the starter is reskinned as
 * far as a player is concerned. */
#define GAME_TITLE "LAMPLIGHT"

/* Names the capture file on the card, so two starters on one SD card do not
 * overwrite each other's frame measurements. Must match the directory the
 * game is packaged under. */
#define SAVE_NAME "stealth-3d"

/* ------------------------------------------------------------- the camera */

/*
 * How far behind and above the courier the camera sits, in units.
 *
 * DISTANCE AND HEIGHT TOGETHER SET THE PITCH, which is what makes a stealth
 * game readable or not: too low and the crates hide the watchman, too high and
 * the cone on the floor stops reading as a cone. 4.5 back and 3.0 up is about
 * 34 degrees down, which keeps both the courier and the floor in frame.
 */
#define CAMERA_DISTANCE 4.5f
#define CAMERA_HEIGHT 3.0f

/* Where the camera looks, relative to the courier's feet. Chest height rather
 * than the floor, so the horizon sits above the middle of the screen. */
#define CAMERA_LOOK_HEIGHT 1.0f

/*
 * How quickly the camera catches up, per frame, as a fraction of the distance
 * remaining. 0.18 reaches 95% of a move in about fifteen frames.
 *
 * At 1.0 the camera is welded to the courier and every step jitters; below
 * about 0.05 it lags far enough that turning a corner shows you a wall. The
 * bounds are a judgement rather than a measurement -- see the note at the top
 * about what has not been swept.
 */
#define CAMERA_LAG 0.18f

/*
 * How close the camera is allowed to get when a wall is between it and the
 * courier, in units.
 *
 * The chase camera pulls IN rather than clipping through: a ray from the
 * courier's head to where the camera wants to be is tested against the level,
 * and a hit moves the camera to just short of it. Below this the near plane
 * would start cutting the courier in half, so the pull-in stops here and
 * accepts the wall.
 */
#define CAMERA_MIN_DISTANCE 1.2f

/* Field of view, in degrees, and the depth range. A 60-degree vertical FOV is
 * conventional for a third-person camera; the far plane is set to the level's
 * diagonal plus a margin, because a far plane much larger than the scene
 * wastes depth-buffer precision on nothing. */
#define CAMERA_FOV_DEGREES 60.0f
#define CAMERA_NEAR 0.1f
#define CAMERA_FAR 80.0f

/* ------------------------------------------------------------ the courier */

/* Units per frame. 0.08 is 4.8 units a second, a brisk walk. */
#define COURIER_SPEED 0.08f

/* Crouched: slower, and harder to see -- see EXPOSURE_CROUCH_SCALE. */
#define COURIER_CROUCH_SPEED 0.035f

/* How fast the courier turns to face the direction of travel, per frame, as a
 * fraction of the angle remaining. Separate from CAMERA_LAG because a body
 * that turns as slowly as the camera follows reads as ice. */
#define COURIER_TURN_LAG 0.25f

/*
 * How far the nunchuk stick must be pushed before it counts as pushed, as a
 * fraction of its full range.
 *
 * NOT OPTIONAL. A worn stick rests slightly off centre, and without a deadzone
 * the courier drifts out of cover while nobody is touching the controller --
 * which in a stealth game reads as the game cheating rather than as hardware.
 * top-down's config.h carries the same constant for the same reason, and its
 * range was swept: 0.1 to 0.55, with 0.0 letting a worn stick walk the player
 * into an enemy.
 *
 * The GameCube's deadzone is NOT this number: its stick arrives as raw bytes
 * and templates/common/controls_math.h applies RF_GC_STICK_DEADZONE to them
 * before this template ever sees a direction. One console's deadzone in raw
 * units and the other's as a fraction is a difference in what the hardware
 * reports, not a choice made here.
 */
#define STICK_DEADZONE 0.25f

/* The courier's radius for wall collision, in units. Measured off the
 * generated mesh: the coat is 0.62 wide, so 0.31 is its half-width, and 0.34
 * leaves the shoulders a little clearance. */
#define COURIER_RADIUS 0.34f

/* Eye height, for the line-of-sight test. The watchman looks at this point
 * rather than at the floor -- a cone test against the feet would let a guard
 * miss somebody standing in the open behind a knee-high crate. */
#define COURIER_EYE_HEIGHT 1.45f

/* Crouched eye height. Low enough to be hidden by a crate, which is the whole
 * point of crouching and is what makes CRATE_SIZE load-bearing. */
#define COURIER_CROUCH_EYE_HEIGHT 0.70f

/* ----------------------------------------------------------- the watchman */

/* Units per frame along its patrol path. Deliberately slower than the
 * courier: a guard that can outrun you is a countdown, not a stealth game --
 * the same reasoning top-down's config.h gives for ENEMY_SPEED_PER_STAGE. */
#define WATCHMAN_SPEED 0.045f

/* How many frames it pauses at each waypoint. 90 is a second and a half,
 * which is long enough to be worth waiting out and short enough that waiting
 * is not the whole game. */
#define WATCHMAN_DWELL_FRAMES 90

/* How fast it turns toward its next waypoint, per frame, as a fraction of the
 * angle remaining. Slower than the courier's, so a patrol turn is something
 * you can see coming and move behind. */
#define WATCHMAN_TURN_LAG 0.09f

/* How close to a waypoint counts as arrived, in units. Squared at the point
 * of use, so there is no square root in the frame loop. */
#define WATCHMAN_WAYPOINT_REACHED 0.25f

/* Eye height, for the apex of the vision cone. */
#define WATCHMAN_EYE_HEIGHT 1.55f

/*
 * The cone of vision: the cosine of its HALF angle, and its range in units.
 *
 * A COSINE AND NOT AN ANGLE, because that is what point_in_cone3 compares
 * against and converting here would mean an acosf in the frame loop. 0.866 is
 * cos(30 degrees), so the cone is 60 degrees wide -- roughly what a person
 * notices without turning their head.
 *
 * Raise the cosine toward 1.0 for a narrower cone and an easier game. The
 * range is squared at the point of use.
 */
#define WATCHMAN_VIEW_COS 0.866f
#define WATCHMAN_VIEW_RANGE 9.0f

/* ----------------------------------------------------- light and exposure */

/*
 * How many frames of being seen it takes to be caught, and how many of being
 * hidden it takes to recover.
 *
 * ASYMMETRIC ON PURPOSE, and this is the single most important pair of numbers
 * in the game's feel. Rising faster than it falls means a glance across a
 * lamplit floor is survivable and standing in one is not; the other way round
 * reads as a game that forgives nothing and then forgets instantly.
 */
#define EXPOSURE_RISE_FRAMES 48
#define EXPOSURE_FALL_FRAMES 110

/*
 * How much a lamp contributes at its centre, and how far its light reaches in
 * units.
 *
 * Exposure is the sum over lamps of (1 - distance/radius), clamped, and then
 * scaled -- so standing between two lamps is worse than standing by one, which
 * is what makes the level's lamp placement the level design.
 */
#define LAMP_BRIGHTNESS 1.0f
#define LAMP_RADIUS 5.0f

/* What standing in total darkness still contributes. Not zero: a courier who
 * is perfectly invisible outside a lamp's circle makes the whole game a map of
 * circles, and a watchman looking straight at you from two metres should see
 * you regardless. */
#define EXPOSURE_AMBIENT 0.15f

/* How much crouching reduces exposure. 0.55 means a crouched courier in a
 * lamp's edge is about as visible as a standing one in the dark. */
#define EXPOSURE_CROUCH_SCALE 0.55f

/* Above this, the watchman's cone counts as having seen you and the meter
 * starts rising. Below it, you are in shadow as far as the game is concerned.
 * This is the threshold the HUD's meter is drawn against. */
#define EXPOSURE_SEEN_THRESHOLD 0.35f

/* ----------------------------------------------------------- the frame budget
 */

/*
 * The per-frame work this starter is allowed, pinned so that a regression is
 * a test failure rather than a stutter somebody notices on a television.
 *
 * MEASURED FROM THE MESHES, not chosen: the three generated models are 84, 96
 * and 12 triangles, and the test level draws the courier, one watchman, eight
 * crates and the room. test/stealth-3d/test_budget.c computes the real total
 * and fails if it passes these -- so raising one is a deliberate decision with
 * a reason attached, which is the point.
 *
 * THESE ARE A PROXY AND NOT A FRAME RATE. They say the work did not silently
 * triple; they cannot say the console kept up. Only templates/common/perf.c on
 * real hardware can say that.
 */
#define BUDGET_TRIANGLES 1024
#define BUDGET_DRAW_CALLS 24

/* ----------------------------------------------------------------- the HUD */

/* 0xRRGGBBAA, as every template's colours are -- plain literals so config.h
 * stays host-includable. */
#define COL_SKY 0x1a1726ff
#define COL_FLOOR 0x2e2a3aff
#define COL_WALL 0x3b3648ff
#define COL_LAMP_GLOW 0xf0a420ff
#define COL_COURIER 0x9fd6c8ff
#define COL_WATCHMAN 0xd4705aff
#define COL_CRATE 0x6b5a46ff
#define COL_CONE 0xf0a42055
#define COL_METER_SAFE 0x6fcf8cff
#define COL_METER_SEEN 0xf0a420ff
#define COL_METER_CAUGHT 0xd4453aff
#define COL_TEXT 0xe8e4f0ff
#define COL_DIM 0x8a86a0ff

/* The exposure meter, in screen pixels. 640x480 is the framebuffer every
 * devkitPPC template here draws into. */
#define METER_X 40
#define METER_Y 420
#define METER_W 240
#define METER_H 18

/* -------------------------------------------------------------- the level */

/* The test level's floor, in units. One room, because the starter's job is to
 * demonstrate the mechanics rather than to be a game -- PLAN.md's later
 * milestones are where it grows. */
#define LEVEL_WIDTH 24.0f
#define LEVEL_DEPTH 24.0f

/* How tall the walls are, and how thick. Thickness matters: a wall thinner
 * than the courier's step would be passed through in one frame. */
#define WALL_HEIGHT 3.0f
#define WALL_THICKNESS 0.5f

/* Crates are cubes of this size, matching the generated crate mesh so the
 * collision box and the drawn model are the same shape. A crate shorter than
 * COURIER_EYE_HEIGHT and taller than COURIER_CROUCH_EYE_HEIGHT is what makes
 * crouching behind one work. */
#define CRATE_SIZE 1.0f

/* ------------------------------------------------------------------ controls
 */

#ifdef GEKKO

#include "controls.h"

/*
 * NOTHING HERE DECLARES RF_NEEDS_STICK, and the first draft did.
 *
 * It is already a constant in templates/common/controls.h (2u, a flag for
 * controls_init), so defining it here was a redefinition -- and the HOST build
 * never includes controls.h, so it compiled perfectly and only the cross
 * compiler caught it. That is the shape of mistake this template is most
 * exposed to: a config.h that is host-includable by design has a whole section
 * the host never reads.
 *
 * main.c passes the shim's own RF_NEEDS_STICK to controls_init, which is what
 * top-down does. This game wants the stick because it is analogue movement and
 * the GameCube has no pointer.
 */

/*
 * The buttons, named through the shim's RF_BTN_* constants and never through
 * WPAD_* or PAD_* -- the rule Prompt 29 established when it added the
 * GameCube, and what lets one config.h serve both consoles.
 */
#define CROUCH_BUTTON RF_BTN_A
#define PAUSE_BUTTON RF_BTN_HOME
#define QUIT_BUTTON RF_BTN_PLUS

/*
 * Writes the frame capture to the card. On its own button rather than on exit,
 * because a run that ends with the console being switched off is the common
 * case, and a capture nobody triggered is a capture nobody gets.
 *
 * This is the button the 60fps acceptance bar goes through: hold a run, press
 * it, take the card out, and `forge perf` turns what it wrote into a hardware
 * finding in the project's memory.
 */
#define CAPTURE_BUTTON RF_BTN_B

#endif /* GEKKO */

#endif /* STEALTH_3D_CONFIG_H */
