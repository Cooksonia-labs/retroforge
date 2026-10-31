/*
 * pad.h -- the controller API, for the PlayStation 1.
 *
 * The PS1 half of what templates/common/controls.h is for the Wii and the
 * GameCube: the same three functions, the same Controls struct, the same
 * RF_BTN_* and RF_UPRIGHT_* macro names. A template reads input through this
 * and never touches PADTYPE itself, which is what lets main.c here read the
 * same way main.c there does.
 *
 *     controls_init(SCREEN_W, SCREEN_H, RF_NEEDS_BUTTONS);
 *     ...
 *     while (1) {
 *         controls_scan();
 *         if (controls()->pressed & RF_BTN_A) { start(); }
 *     }
 *
 * ---------------------------------------------------------------------------
 * WHY THIS IS A SEPARATE FILE AND NOT A THIRD ARM OF controls.h
 *
 * templates/common/controls.h is wrapped, in its entirety, in #ifdef GEKKO --
 * the define devkitPPC supplies for the PowerPC core -- with HW_RVL and
 * HW_DOL dividing the two consoles inside it. A MIPS build defines none of
 * the three, so that file compiles to nothing here, which is exactly right:
 * it is also included by templates/platformer and templates/pointer-shooter,
 * and putting <psxpad.h> inside it would reach into two templates that have
 * no PlayStation port.
 *
 * So the shim is per-target and the NAMES are the contract. That is the same
 * decision CMakeLists.txt makes about the game logic in reverse: logic is
 * shared because it is identical, and this is not shared because it is not.
 * ---------------------------------------------------------------------------
 */

#ifndef RF_PAD_H
#define RF_PAD_H

#include <psxpad.h>
#include <stdbool.h>
#include <stdint.h>

/* ------------------------------------------------------------ the buttons */

/*
 * Logical names over the NATIVE bitmask, the same trick controls.h plays:
 * these expand to the console's own constants, so `pressed & RF_BTN_A` needs
 * no translation step at runtime and costs nothing.
 *
 * THERE IS NO RF_BTN_HOME. The Wii has a system button and the GameCube
 * borrows Z for one; a PlayStation controller has neither, and inventing one
 * by doubling up on SELECT would mean "pause" and "end the run" fired from
 * the same press. config.h chooses among the buttons that exist instead --
 * START pauses, SELECT ends the run -- and that choice is visible there
 * rather than hidden behind a macro that claims a button the pad lacks.
 */
#define RF_BTN_A PAD_CROSS
#define RF_BTN_B PAD_CIRCLE
#define RF_BTN_1 PAD_SQUARE
#define RF_BTN_2 PAD_TRIANGLE
#define RF_BTN_PLUS PAD_START
#define RF_BTN_MINUS PAD_SELECT
#define RF_BTN_L PAD_L1
#define RF_BTN_R PAD_R1

/* No orientation to correct for: a pad is held one way. Both of the Wii's
 * grip sets collapse onto the same four directions, as they do on a
 * GameCube. */
#define RF_UPRIGHT_UP PAD_UP
#define RF_UPRIGHT_DOWN PAD_DOWN
#define RF_UPRIGHT_LEFT PAD_LEFT
#define RF_UPRIGHT_RIGHT PAD_RIGHT

#define RF_SIDEWAYS_UP PAD_UP
#define RF_SIDEWAYS_DOWN PAD_DOWN
#define RF_SIDEWAYS_LEFT PAD_LEFT
#define RF_SIDEWAYS_RIGHT PAD_RIGHT

/* ------------------------------------------------------------- what to read */

/*
 * Kept for parity with controls.h, where on the Wii the flag genuinely picks
 * a WPAD data format and getting it wrong silently stops the expansion port
 * being polled. There is nothing to configure here -- the BIOS pad driver
 * reports whatever is plugged in -- so these are documentation.
 */
#define RF_NEEDS_BUTTONS 0u
#define RF_NEEDS_POINTER 1u
#define RF_NEEDS_STICK 2u

/*
 * Everything a game can know about the controller this frame.
 *
 * Unlike controls.h's version this has no target-conditional stick fields,
 * because there is no stick path: see controls_scan() in pad.c. `pressed`
 * and `held` are ACTIVE HIGH -- a set bit means the button is down -- which
 * is the inverse of what the hardware reports and the same convention the
 * other two consoles use. Normalising it here is the point of a shim.
 */
typedef struct {
    uint32_t pressed; /* became held this frame */
    uint32_t held;    /* down right now */

    /* No infrared pointer and nothing driving a cursor, so this is always
     * false. A template that needs an aiming point cannot use this target
     * as it stands, and says so rather than aiming at (0,0). */
    bool pointer_valid;
    float pointer_x;
    float pointer_y;

    /* Always false on the digital pad this template supports. The template
     * must keep its D-pad path live for the false case, which top-down
     * already does -- read_move() checks the D-pad first. */
    bool stick_present;
} Controls;

/*
 * Bring the controller up. `screen_w`/`screen_h` are accepted so the call
 * site matches the Wii's, where they are what makes the pointer arrive in
 * pixels; nothing here uses them. Call it after gpu_init().
 */
void controls_init(int screen_w, int screen_h, uint32_t needs);

/* Read the controller. Call once per frame, before anything reads state. */
void controls_scan(void);

/* This frame's state. Never NULL; all zeroes before the first scan. */
const Controls *controls(void);

#endif /* RF_PAD_H */
