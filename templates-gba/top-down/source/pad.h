/*
 * pad.h -- the controller API, for the Game Boy Advance.
 *
 * The GBA half of what templates/common/controls.h is for the Wii and the
 * GameCube: the same three functions, the same Controls struct, the same
 * RF_BTN_* and RF_UPRIGHT_* macro names. A template reads input through this
 * and never calls key_hit() itself, which is what lets main.c here read the
 * same way main.c there does.
 *
 *     controls_init(SCREEN_WIDTH, SCREEN_HEIGHT, RF_NEEDS_BUTTONS);
 *     ...
 *     while (1) {
 *         controls_scan();
 *         if (controls()->pressed & RF_BTN_A) { start(); }
 *     }
 *
 * ---------------------------------------------------------------------------
 * THIS HEADER INCLUDES NO SDK HEADER, DELIBERATELY.
 *
 * templates/common/controls.h is wrapped entirely in #ifdef GEKKO so that a
 * template's config.h -- which names its buttons and is ALSO compiled on the
 * host by `make test` -- does not drag <wiiuse/wpad.h> into a laptop build.
 * This file solves the same problem the other way round: the button constants
 * below are the GBA's own hardware bits, written out, so the header costs a
 * host build nothing and needs no guard.
 *
 * Writing the bits out is only safe because something checks them.
 * source/config_check.c static-asserts every one of them against libtonc's
 * KEY_* on the device build, so a transcription slip is a compile error and
 * not a button that does the wrong thing. Without that assertion this would
 * be exactly the "coded against the SDK from memory" that CLAUDE.md forbids.
 * ---------------------------------------------------------------------------
 */

#ifndef RF_PAD_H
#define RF_PAD_H

#include <stdbool.h>
#include <stdint.h>

/* ------------------------------------------------------------ the buttons */

/*
 * REG_KEYINPUT's ten bits, which are libtonc's KEY_* values and the
 * hardware's. Asserted identical in config_check.c.
 *
 * 1 and 2 become L and R because that is where the remaining fingers are;
 * the Wii's 1 and 2 are a thumb's reach and the GBA's shoulders are the
 * nearest thing to a spare pair.
 *
 * THERE IS NO RF_BTN_HOME. The Wii has a system button and the GameCube
 * borrows Z for one; a GBA has neither, and doubling up on SELECT would mean
 * "pause" and "end the run" fired from one press. config.h chooses among the
 * buttons that exist -- START pauses, SELECT ends the run -- and that choice
 * is visible there rather than hidden behind a macro claiming a button the
 * hardware lacks. templates-ps1 reached the same conclusion for the same
 * reason.
 */
#define RF_BTN_A 0x0001u     /* KEY_A */
#define RF_BTN_B 0x0002u     /* KEY_B */
#define RF_BTN_MINUS 0x0004u /* KEY_SELECT */
#define RF_BTN_PLUS 0x0008u  /* KEY_START */
#define RF_BTN_2 0x0100u     /* KEY_R */
#define RF_BTN_1 0x0200u     /* KEY_L */

/* No orientation to correct for: a handheld is held one way. Both of the
 * Wii's grip sets collapse onto the same four directions, as they do on a
 * GameCube. */
#define RF_UPRIGHT_RIGHT 0x0010u /* KEY_RIGHT */
#define RF_UPRIGHT_LEFT 0x0020u  /* KEY_LEFT */
#define RF_UPRIGHT_UP 0x0040u    /* KEY_UP */
#define RF_UPRIGHT_DOWN 0x0080u  /* KEY_DOWN */

#define RF_SIDEWAYS_RIGHT RF_UPRIGHT_RIGHT
#define RF_SIDEWAYS_LEFT RF_UPRIGHT_LEFT
#define RF_SIDEWAYS_UP RF_UPRIGHT_UP
#define RF_SIDEWAYS_DOWN RF_UPRIGHT_DOWN

/* ------------------------------------------------------------- what to read */

/*
 * Kept for parity with controls.h, where on the Wii the flag genuinely picks
 * a WPAD data format and choosing wrongly silently stops the expansion port
 * being polled. There is nothing to configure here: the GBA's buttons are ten
 * bits in a hardware register that is always current.
 */
#define RF_NEEDS_BUTTONS 0u
#define RF_NEEDS_POINTER 1u
#define RF_NEEDS_STICK 2u

/*
 * Everything a game can know about the controller this frame.
 *
 * `pressed` and `held` are ACTIVE HIGH -- a set bit means down -- which is
 * the inverse of what REG_KEYINPUT reports. Normalising that is the point of
 * a shim; libtonc's key_held()/key_hit() already do it, so this struct is
 * reporting their answer rather than inverting anything itself.
 */
typedef struct {
    uint32_t pressed; /* became held this frame */
    uint32_t held;    /* down right now */

    /* No pointer and nothing driving a cursor: always false. A template that
     * needs an aiming point cannot use this target as it stands, and says so
     * rather than aiming at (0,0). */
    bool pointer_valid;
    float pointer_x;
    float pointer_y;

    /*
     * Always false, and here this is a fact about the hardware rather than a
     * decision: a GBA has a D-pad and no analogue stick. The PS1 reports
     * false too, but for the different reason that converting its stick was
     * not worth shipping untested. The template keeps its D-pad path live for
     * the false case either way.
     */
    bool stick_present;
} Controls;

/*
 * Bring the controller up. `screen_w`/`screen_h` are accepted so the call
 * site matches the Wii's, where they are what makes the pointer arrive in
 * pixels; nothing here uses them.
 */
void controls_init(int screen_w, int screen_h, uint32_t needs);

/* Read the controller. Call once per frame, before anything reads state. */
void controls_scan(void);

/* This frame's state. Never NULL; all zeroes before the first scan. */
const Controls *controls(void);

#endif /* RF_PAD_H */
