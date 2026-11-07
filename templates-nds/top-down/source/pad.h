/*
 * pad.h -- the Nintendo DS controller, as the shared game sees it.
 *
 * The shared logic in templates/top-down/source/input.c takes a bitmask and
 * a Controls struct and knows nothing about any console. This header defines
 * the bits and config.h maps them to actions.
 *
 * NO SDK HEADER IS INCLUDED HERE, deliberately, and the same way
 * templates-gba's and templates-n64's do it. config.h includes this file, and
 * config.h is compiled by the HOST test groups in the root Makefile where
 * there is no libnds and no calico. So the DS pad's bits are written out
 * below as plain literals and pad.c static-asserts every one of them against
 * the real KEY_* values -- which is the only arrangement that is both
 * host-safe and incapable of drifting from the SDK.
 *
 * THE VALUES BELOW ARE THE SDK'S OWN, AND THAT IS NOT A COINCIDENCE WORTH
 * RELYING ON. calico/gba/keypad.h gives KEY_A = 1<<0 through KEY_L = 1<<9 in
 * exactly this order, which is the Game Boy Advance's keypad layout with X
 * and Y appended -- the DS inherited the register. So mask_of() in pad.c is
 * an identity map today. It is still written as an explicit per-bit
 * conversion with assertions, because "these two numbering schemes happen to
 * agree" is a fact about one SDK version and a silent reordering would
 * remap every button in the game.
 */

#ifndef RF_PAD_H
#define RF_PAD_H

#include <stdbool.h>
#include <stdint.h>

#define RF_BTN_A 0x0001u     /* KEY_A      */
#define RF_BTN_B 0x0002u     /* KEY_B      */
#define RF_BTN_MINUS 0x0004u /* KEY_SELECT */
#define RF_BTN_PLUS 0x0008u  /* KEY_START  */
#define RF_BTN_2 0x0100u     /* KEY_R      */
#define RF_BTN_1 0x0200u     /* KEY_L      */

#define RF_UPRIGHT_RIGHT 0x0010u /* KEY_RIGHT */
#define RF_UPRIGHT_LEFT 0x0020u  /* KEY_LEFT  */
#define RF_UPRIGHT_UP 0x0040u    /* KEY_UP    */
#define RF_UPRIGHT_DOWN 0x0080u  /* KEY_DOWN  */

/* A DS is never held sideways, so these are the same bits. Defined because
 * the shared input.c reads both names. */
#define RF_SIDEWAYS_RIGHT RF_UPRIGHT_RIGHT
#define RF_SIDEWAYS_LEFT RF_UPRIGHT_LEFT
#define RF_SIDEWAYS_UP RF_UPRIGHT_UP
#define RF_SIDEWAYS_DOWN RF_UPRIGHT_DOWN

/* The two extra face buttons this console has and the GBA does not. Nothing
 * in this template maps them; they are here so a game that wants them does
 * not have to work out the bits again. */
#define RF_BTN_X 0x0400u /* KEY_X */
#define RF_BTN_Y 0x0800u /* KEY_Y */

#define RF_NEEDS_BUTTONS 0u
#define RF_NEEDS_POINTER 1u
#define RF_NEEDS_STICK 2u

typedef struct {
    uint32_t pressed; /* became held this frame */
    uint32_t held;    /* down right now         */

    /*
     * A REAL POINTER, WHICH IS TRUE OF NO OTHER TARGET HERE EXCEPT THE WII.
     *
     * The touch screen is the bottom screen, and gfx.c calls
     * lcdMainOnBottom() so that the game's framebuffer is on that same
     * screen. So these coordinates are the game's coordinates with no
     * mapping and no scaling -- touching a thing on screen gives its
     * position in the arena directly.
     *
     * pointer_valid is false whenever the screen is not being touched, which
     * on this console means "the stylus is lifted" rather than the Wii's
     * "pointing off the sensor bar". The top-down template asks for
     * RF_NEEDS_BUTTONS and never reads any of this; a pointer-shooter port
     * would need no new plumbing.
     */
    bool pointer_valid;
    float pointer_x;
    float pointer_y;

    /*
     * No analogue stick. Reported false so the shared input_from_stick()
     * compiles and is never called -- the same as the PS1, GBA, PSP and Mega
     * Drive, and unlike the N64, which is the one target where
     * STICK_DEADZONE does anything.
     */
    bool stick_present;
} Controls;

void controls_init(int screen_w, int screen_h, uint32_t needs);
void controls_scan(void);
const Controls *controls(void);

#endif /* RF_PAD_H */
