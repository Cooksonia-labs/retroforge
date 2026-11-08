/*
 * input.h -- a stick or a D-pad, as a direction on the floor.
 *
 * The same shape as templates/top-down/source/input.h, deliberately: that
 * template faced the same problem (free movement on two consoles whose sticks
 * report in different coordinate systems) and templates/README.md's claim that
 * the templates are "the same shape" is only worth anything if a second one
 * actually keeps it.
 *
 * TWO DECISIONS COPIED FROM IT, both of which are about fairness rather than
 * taste:
 *
 *   A direction is length 0 or 1, NEVER longer. A diagonal of length 1.41
 *   makes corner-running faster than straight-running, which players find and
 *   then have to use.
 *
 *   Speed is NOT analogue. A half-pushed stick moves at full speed, so the
 *   stick and the D-pad play identically -- and a template that behaved
 *   differently depending on which one you held would be two games.
 *
 * THE RETURN IS IN WORLD AXES, NOT SCREEN AXES, which is the one place this
 * differs from top-down's. That template is a top-down arena where +y is down
 * the screen; this one is 3D, so a push forward means +z and a push right
 * means +x, and the camera -- which sits behind the courier -- is what makes
 * those the same thing on screen.
 */

#ifndef STEALTH_3D_INPUT_H
#define STEALTH_3D_INPUT_H

#include <stdbool.h>

/* A direction on the floor plane. Length 0 or 1. */
typedef struct {
    float x; /* -1..1, positive is world +x */
    float z; /* -1..1, positive is world +z */
    bool active;
} MoveDir;

/* Which of the four directions are held. The caller reads the shim's
 * RF_UPRIGHT_* constants and passes booleans, so this file needs no console
 * header and can be tested on the host. */
MoveDir move_from_dpad(bool up, bool down, bool left, bool right);

/*
 * The Wii's nunchuk, which reports in POLAR coordinates.
 *
 * THIS PATH HAS NEVER BEEN RUN AND CANNOT BE, HERE. wiiuse.h documents
 * `js.ang` only as "angle the joystick is being held" with no units, and there
 * is no nunchuk, no Wii and no drivable emulator on this machine -- so the
 * convention below is an ASSUMPTION, written down exactly as
 * top-down/source/input.c writes down the same one:
 *
 *     degrees, 0 = away from the player, increasing CLOCKWISE
 *
 * That is wiiuse's own convention as its source uses it. If it is wrong on
 * hardware the symptom is obvious and the fix is one line: controls rotated a
 * quarter turn means swapping the two trig terms; mirrored left-to-right means
 * negating x; inverted forward-back means negating z.
 *
 * Everything around it is arranged so being wrong is survivable: main.c only
 * calls it when the shim reports a stick, a magnitude inside the deadzone
 * reads as untouched, and the D-pad stays live beside it. So a bad angle
 * convention costs the player the stick, never the game.
 */
MoveDir move_from_polar(float angle_deg, float magnitude, float deadzone);

/* The GameCube's stick, already converted to a screen-order direction by
 * templates/common/controls_math.h's rf_stick_from_raw(). Its +y is DOWN, so
 * this flips it into world +z. */
MoveDir move_from_screen(float x, float y_down, bool active);

#endif /* STEALTH_3D_INPUT_H */
