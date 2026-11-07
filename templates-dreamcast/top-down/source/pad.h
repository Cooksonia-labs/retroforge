/*
 * pad.h -- the Dreamcast controller, as the shared game sees it.
 *
 * The shared logic in templates/top-down/source/input.c takes a bitmask and a
 * Controls struct and knows nothing about any console. This header defines
 * the bits and config.h maps them to actions.
 *
 * NO SDK HEADER IS INCLUDED HERE, deliberately, the same way templates-gba's,
 * templates-n64's and templates-nds's do it. config.h includes this file, and
 * config.h is compiled by the HOST test groups in the root Makefile where
 * there is no KallistiOS. So the pad's bits are written out below as plain
 * literals and pad.c static-asserts every one of them against the real CONT_*
 * values -- the only arrangement that is both host-safe and incapable of
 * drifting from the SDK.
 *
 * THE VALUES ARE THE SDK'S OWN, which on this console is worth a warning
 * rather than a shrug: KallistiOS's bit 0 is C and bit 2 is A, so the
 * ordering is nothing like the GBA's or the N64's and looks wrong until you
 * read dc/maple/controller.h. Copying another tree's pad.h here would compile
 * and remap every button in the game.
 */

#ifndef RF_PAD_H
#define RF_PAD_H

#include <stdbool.h>
#include <stdint.h>

#define RF_BTN_C 0x0001u    /* CONT_C     -- bit 0, not A */
#define RF_BTN_B 0x0002u    /* CONT_B     */
#define RF_BTN_A 0x0004u    /* CONT_A     -- bit 2 */
#define RF_BTN_PLUS 0x0008u /* CONT_START */

#define RF_UPRIGHT_UP 0x0010u    /* CONT_DPAD_UP    */
#define RF_UPRIGHT_DOWN 0x0020u  /* CONT_DPAD_DOWN  */
#define RF_UPRIGHT_LEFT 0x0040u  /* CONT_DPAD_LEFT  */
#define RF_UPRIGHT_RIGHT 0x0080u /* CONT_DPAD_RIGHT */

#define RF_BTN_1 0x0100u /* CONT_Z */
#define RF_BTN_2 0x0200u /* CONT_Y */

/* There is no SELECT button on this console, so the shared RF_BTN_MINUS is
 * mapped to X rather than left undefined: the shared input.c never reads it,
 * but a game built from this template might, and an undefined bit would be a
 * compile error in somebody else's code rather than here. */
#define RF_BTN_MINUS 0x0400u /* CONT_X */
#define RF_BTN_D 0x0800u     /* CONT_D */

/* A Dreamcast is never held sideways. Defined because the shared input.c
 * reads both names. */
#define RF_SIDEWAYS_RIGHT RF_UPRIGHT_RIGHT
#define RF_SIDEWAYS_LEFT RF_UPRIGHT_LEFT
#define RF_SIDEWAYS_UP RF_UPRIGHT_UP
#define RF_SIDEWAYS_DOWN RF_UPRIGHT_DOWN

#define RF_NEEDS_BUTTONS 0u
#define RF_NEEDS_POINTER 1u
#define RF_NEEDS_STICK 2u

typedef struct {
    uint32_t pressed; /* became held this frame */
    uint32_t held;    /* down right now         */

    /* No pointer. A Dreamcast has a light gun and a mouse on the maple bus,
     * and this template supports neither -- the DS and the Wii are the two
     * targets that report one. */
    bool pointer_valid;
    float pointer_x;
    float pointer_y;

    /*
     * AN ANALOGUE STICK AS STANDARD, which makes this the third target of
     * eight that reaches STICK_DEADZONE -- after the Wii's nunchuk and the
     * Nintendo 64. Not an accessory: every Dreamcast shipped with it, so
     * unlike the Wii there is nothing to detect and no fallback to arrange
     * beyond a controller being plugged in at all.
     */
    bool stick_present;
    float stick_angle_deg; /* 0 is up, clockwise -- wiiuse's convention */
    float stick_magnitude; /* 0..1                                      */
} Controls;

void controls_init(int screen_w, int screen_h, uint32_t needs);
void controls_scan(void);
const Controls *controls(void);

#endif /* RF_PAD_H */
