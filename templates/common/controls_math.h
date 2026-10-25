/*
 * controls_math.h -- the arithmetic half of the input shim.
 *
 * No console headers, no libogc, no libm. controls.c reads the hardware and
 * hands the numbers in; everything that could be WRONG rather than merely
 * absent lives here, where `make test` can reach it.
 *
 * That split is the same one hiscore.c and top-down/source/input.c already
 * use, and for the same reason: there is no GameCube, no SD Gecko and no
 * drivable emulator on the machine this was written on, so the only parts
 * that can be proven are the parts a laptop can run.
 *
 *     const RfStick dir = rf_stick_from_raw(PAD_StickX(0), PAD_StickY(0));
 *     const RfPoint at  = rf_cursor_step(x, y, dx, dy, w, h);
 */

#ifndef RF_CONTROLS_MATH_H
#define RF_CONTROLS_MATH_H

#include <stdbool.h>

/*
 * THE GAMECUBE STICK'S RANGE, READ OUT OF libogc RATHER THAN REMEMBERED.
 *
 * PAD_StickX/Y return a sign-extended raw byte. libogc's own PAD_Clamp()
 * would fold that into a usable range, and disassembling it in the toolchain
 * image shows the constants it uses for the main stick: a full-scale radius of
 * 72, a per-axis minimum of 15, and a diagonal limit of 40.
 *
 * BUT PAD_ScanPads() DOES NOT CALL PAD_Clamp. Its only calls are PAD_Read and
 * PAD_Reset, and PAD_StickX is a bare array read plus `extsb` -- so a game
 * using the ScanPads/StickX pair, as every libogc example does, gets raw
 * undeadzoned values and has to do this itself. That is why these numbers are
 * here at all rather than being libogc's problem.
 *
 * Values beyond full scale are possible on a given pad and are clamped to 1.0
 * rather than refused: an unusually strong stick should reach full speed, not
 * overflow past it.
 */
#define RF_GC_STICK_FULL 72.0f

/*
 * A CIRCULAR deadzone, deliberately NOT libogc's octagonal clamp.
 *
 * libogc's version is per-axis; this one is on the magnitude, because that is
 * what the nunchuk path does (top-down/source/input.c tests
 * `magnitude < STICK_DEADZONE` against wiiuse's js.mag) and the two input
 * paths have to feel the same on the same stage curve. Matching libogc here
 * would make the GameCube stick play measurably differently from the Wii's
 * for no gain.
 */
#define RF_GC_STICK_DEADZONE 15.0f

/*
 * A direction, as a vector of length 0 or 1 -- never longer, and never
 * scaled by how far the stick is pushed.
 *
 * Both of those are decisions copied from input_from_stick(): a diagonal of
 * length 1.41 makes corner-running faster than straight-running, and
 * analogue speed would make the stick and the D-pad play differently.
 */
typedef struct {
    float x; /* -1..1, positive is right                   */
    float y; /* -1..1, positive is DOWN, as the screen is  */
    bool active;
} RfStick;

/*
 * The GameCube stick as a direction. `raw_x`/`raw_y` are PAD_StickX() and
 * PAD_StickY() exactly as libogc returns them -- so raw, sign-extended, and
 * with +Y meaning UP, which this function flips to screen order.
 *
 * A magnitude inside the deadzone reads as untouched.
 */
RfStick rf_stick_from_raw(int raw_x, int raw_y);

/* A cursor position in screen pixels. */
typedef struct {
    float x;
    float y;
} RfPoint;

/*
 * Move a cursor and keep it on screen.
 *
 * The GameCube has no IR pointer, so a template that aims at something has to
 * drive a cursor with the stick instead. The caller supplies the step it wants
 * (a direction times a speed); this clamps the result into
 * [0, width-1] x [0, height-1], so the cursor can reach the last pixel of the
 * screen but never leaves it.
 *
 * A width or height of zero pins the axis at 0 rather than returning a
 * negative coordinate: an empty screen has no last pixel to sit on.
 */
RfPoint rf_cursor_step(float x, float y, float dx, float dy, int width,
                       int height);

#endif /* RF_CONTROLS_MATH_H */
