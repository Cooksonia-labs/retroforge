/*
 * input.h -- turning buttons or a stick into a direction.
 *
 * Pure arithmetic, no console headers: main.c reads libogc and hands the
 * numbers in. That split is not tidiness, it is the only way the nunchuk
 * path gets tested at all -- see the warning in input.c.
 *
 *     const MoveInput in = input_from_dpad(up, down, left, right);
 *     const MoveInput in = input_from_stick(ang, mag);   // if one is plugged
 * in player.vel = (Vec2){ in.x * RUN_SPEED, in.y * RUN_SPEED };
 */

#ifndef TOP_DOWN_INPUT_H
#define TOP_DOWN_INPUT_H

#include <stdbool.h>

/*
 * A direction, as a vector of length 0 or 1. Never longer: a diagonal of
 * length 1.41 is the classic bug that makes corner-running faster than
 * straight-running, and it is invisible until someone notices they always
 * travel diagonally.
 */
typedef struct {
    float x; /* -1..1, positive is right */
    float y; /* -1..1, positive is DOWN, as the screen is */
    bool active;
} MoveInput;

/* Eight-way from the four D-pad buttons. Opposite directions cancel. */
MoveInput input_from_dpad(bool up, bool down, bool left, bool right);

/*
 * The nunchuk stick. `angle_deg` is wiiuse's js.ang and `magnitude` its
 * js.mag (0..1). A magnitude below STICK_DEADZONE reads as untouched.
 */
MoveInput input_from_stick(float angle_deg, float magnitude);

#endif /* TOP_DOWN_INPUT_H */
