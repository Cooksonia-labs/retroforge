/*
 * pad.h -- the controller API, for the Nintendo 64.
 *
 * The N64 half of what templates/common/controls.h is for the Wii and the
 * GameCube: the same three functions, the same Controls struct, the same
 * RF_BTN_* and RF_UPRIGHT_* macro names. A template reads input through this
 * and never calls joypad_get_buttons_held() itself.
 *
 * ---------------------------------------------------------------------------
 * THIS HEADER INCLUDES NO SDK HEADER, DELIBERATELY.
 *
 * templates/common/controls.h is wrapped entirely in #ifdef GEKKO so that a
 * template's config.h -- which names its buttons and is ALSO compiled on the
 * host by `make test` -- does not drag <wiiuse/wpad.h> into a laptop build.
 * This file solves the same problem the way templates-gba and
 * templates-genesis do: the button bits below are this shim's own, and pad.c
 * asserts each one against libdragon's joypad_buttons_t on the device build,
 * so a transcription slip is a compile error rather than a button that does
 * the wrong thing.
 *
 * THE BITS ARE THIS SHIM'S, NOT THE HARDWARE'S, and that is the one place
 * this file differs from its siblings. The Mega Drive and the GBA report
 * their buttons as a bitmask, so those shims could adopt the hardware's own
 * numbering. libdragon reports a STRUCT OF BITFIELDS -- `buttons.a`,
 * `buttons.d_up` -- with no documented bit order, so there is no hardware
 * mask to copy. pad.c builds the mask from the named fields instead, which is
 * the only form that cannot be wrong about a bit position.
 * ---------------------------------------------------------------------------
 */

#ifndef RF_PAD_H
#define RF_PAD_H

#include <stdbool.h>
#include <stdint.h>

/* ------------------------------------------------------------ the buttons */

#define RF_BTN_A 0x0001u     /* joypad_buttons_t.a     */
#define RF_BTN_B 0x0002u     /* joypad_buttons_t.b     */
#define RF_BTN_2 0x0004u     /* joypad_buttons_t.z     */
#define RF_BTN_PLUS 0x0008u  /* joypad_buttons_t.start */
#define RF_BTN_1 0x0010u     /* joypad_buttons_t.l     */
#define RF_BTN_MINUS 0x0020u /* joypad_buttons_t.r     */

/* No orientation to correct for: a pad is held one way. Both of the Wii's
 * grip sets collapse onto the same four directions. */
#define RF_UPRIGHT_UP 0x0100u
#define RF_UPRIGHT_DOWN 0x0200u
#define RF_UPRIGHT_LEFT 0x0400u
#define RF_UPRIGHT_RIGHT 0x0800u

#define RF_SIDEWAYS_RIGHT RF_UPRIGHT_RIGHT
#define RF_SIDEWAYS_LEFT RF_UPRIGHT_LEFT
#define RF_SIDEWAYS_UP RF_UPRIGHT_UP
#define RF_SIDEWAYS_DOWN RF_UPRIGHT_DOWN

/* ------------------------------------------------------------- what to read */

#define RF_NEEDS_BUTTONS 0u
#define RF_NEEDS_POINTER 1u
#define RF_NEEDS_STICK 2u

/*
 * Everything a game can know about the controller this frame.
 *
 * `pressed` and `held` are ACTIVE HIGH -- a set bit means down.
 */
typedef struct {
    uint32_t pressed; /* became held this frame */
    uint32_t held;    /* down right now         */

    /* No pointer: the N64 has no cursor device this template supports. */
    bool pointer_valid;
    float pointer_x;
    float pointer_y;

    /*
     * TRUE HERE, AND ON NO OTHER TARGET IN THIS REPO BUT THE WII.
     *
     * The PS1, GBA, PSP and Mega Drive all report false -- two of them
     * because the hardware has no stick and two because converting one was
     * not worth shipping untested. The N64's stick is the machine's defining
     * feature, so pad.c reports it in the Wii's own polar form and the shared
     * input_from_stick() finally runs somewhere other than a Wii.
     */
    bool stick_present;
    float stick_angle_deg; /* 0 is up, clockwise -- wiiuse's convention */
    float stick_magnitude; /* 0..1                                      */
} Controls;

void controls_init(int screen_w, int screen_h, uint32_t needs);
void controls_scan(void);
const Controls *controls(void);

#endif /* RF_PAD_H */
