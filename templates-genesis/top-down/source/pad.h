/*
 * pad.h -- the controller API, for the Sega Mega Drive.
 *
 * The Mega Drive half of what templates/common/controls.h is for the Wii and
 * the GameCube: the same three functions, the same Controls struct, the same
 * RF_BTN_* and RF_UPRIGHT_* macro names. A template reads input through this
 * and never calls JOY_readJoypad() itself, which is what lets main.c here
 * read the same way main.c there does.
 *
 *     controls_init(SCREEN_WIDTH, SCREEN_HEIGHT, RF_NEEDS_BUTTONS);
 *     ...
 *     while (TRUE) {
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
 * This file solves the same problem the way templates-gba/top-down/source
 * does: the button constants below are the Mega Drive's own pad bits,
 * written out, so the header costs a host build nothing and needs no guard.
 *
 * Writing the bits out is only safe because something checks them. pad.c
 * static-asserts every one against SGDK's BUTTON_* on the device build, so a
 * transcription slip is a compile error and not a button that does the wrong
 * thing. Without that assertion this would be exactly the "coded against the
 * SDK from memory" that CLAUDE.md forbids.
 * ---------------------------------------------------------------------------
 */

#ifndef RF_PAD_H
#define RF_PAD_H

#include <stdbool.h>
#include <stdint.h>

/* ------------------------------------------------------------ the buttons */

/*
 * The four controls every Mega Drive pad has, which are SGDK's BUTTON_*
 * values and the hardware's. Asserted identical in pad.c.
 *
 * C becomes RF_BTN_2 -- "the third face button" -- because that is what it
 * is. The Wii's 2 is the far one of a pair under the thumb and C is the far
 * one of a row of three, so a config.h that wants the button a thumb is least
 * likely to hit by accident gets the same name on both.
 *
 * THERE IS NO RF_BTN_MINUS AND NO RF_BTN_1, where the Wii has both and the
 * GBA maps them onto SELECT and the shoulders. A three-button Mega Drive pad
 * -- the one in the box with every model -- has no fourth face button and no
 * select. Six-button pads add X, Y, Z and MODE, and SGDK reports them, but a
 * template that reached for one would play differently depending on which pad
 * was plugged in, which is worse than having one fewer button. config.h
 * chooses among the four below and that choice is visible there rather than
 * hidden behind a macro claiming a button the hardware may not have.
 * templates-ps1 and templates-gba each reached the same conclusion about
 * their own missing buttons.
 */
#define RF_BTN_A 0x0040u    /* BUTTON_A */
#define RF_BTN_B 0x0010u    /* BUTTON_B */
#define RF_BTN_2 0x0020u    /* BUTTON_C */
#define RF_BTN_PLUS 0x0080u /* BUTTON_START */

/* No orientation to correct for: a pad is held one way. Both of the Wii's
 * grip sets collapse onto the same four directions, as they do on a GameCube
 * and a GBA. */
#define RF_UPRIGHT_UP 0x0001u    /* BUTTON_UP */
#define RF_UPRIGHT_DOWN 0x0002u  /* BUTTON_DOWN */
#define RF_UPRIGHT_LEFT 0x0004u  /* BUTTON_LEFT */
#define RF_UPRIGHT_RIGHT 0x0008u /* BUTTON_RIGHT */

#define RF_SIDEWAYS_RIGHT RF_UPRIGHT_RIGHT
#define RF_SIDEWAYS_LEFT RF_UPRIGHT_LEFT
#define RF_SIDEWAYS_UP RF_UPRIGHT_UP
#define RF_SIDEWAYS_DOWN RF_UPRIGHT_DOWN

/* ------------------------------------------------------------- what to read */

/*
 * Kept for parity with controls.h, where on the Wii the flag genuinely picks
 * a WPAD data format and choosing wrongly silently stops the expansion port
 * being polled. There is nothing to configure here: SGDK's joypad support
 * reads every port it finds on every vertical blank.
 */
#define RF_NEEDS_BUTTONS 0u
#define RF_NEEDS_POINTER 1u
#define RF_NEEDS_STICK 2u

/*
 * Everything a game can know about the controller this frame.
 *
 * `pressed` and `held` are ACTIVE HIGH -- a set bit means down. The Mega
 * Drive's pad lines are active low and multiplexed behind a select line, and
 * SGDK's joypad driver has already undone both by the time
 * JOY_readJoypad() returns, so this struct is reporting its answer rather
 * than inverting anything itself.
 */
typedef struct {
    uint32_t pressed; /* became held this frame */
    uint32_t held;    /* down right now */

    /* No pointer and nothing driving a cursor: always false. A template that
     * needs an aiming point cannot use this target as it stands, and says so
     * rather than aiming at (0,0). (A Mega Mouse exists and SGDK supports it;
     * nothing here has been tested against one.) */
    bool pointer_valid;
    float pointer_x;
    float pointer_y;

    /*
     * Always false, and here this is a fact about the hardware rather than a
     * decision: a Mega Drive pad is a D-pad. The PS1 reports false too, but
     * for the different reason that converting its stick was not worth
     * shipping untested. The template keeps its D-pad path live for the false
     * case either way.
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
