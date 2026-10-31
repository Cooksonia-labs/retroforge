/*
 * pad.h -- the controller API, for the PSP.
 *
 * The PSP's half of what templates/common/controls.h is for the Wii and the
 * GameCube: the same three functions, the same Controls struct, the same
 * RF_BTN_* and RF_UPRIGHT_* names. A template reads input through this and
 * never calls sceCtrlPeekBufferPositive itself, which is what lets main.c here
 * read the same way main.c there does.
 *
 *     controls_init(SCREEN_WIDTH, SCREEN_HEIGHT, RF_NEEDS_BUTTONS);
 *     ...
 *     while (1) {
 *         controls_scan();
 *         if (controls()->pressed & RF_BTN_A) { start(); }
 *     }
 *
 * THIS HEADER INCLUDES NO SDK HEADER, the same decision the GBA's pad.h makes
 * and for the same reason: a template's config.h names its buttons and is also
 * compiled on the host, so dragging <pspctrl.h> in here would break a laptop
 * build. The constants below are the hardware's own bits, written out --
 * which is only safe because source/config_check.c asserts every one of them
 * against <pspctrl.h> on the device build. Without that assertion this would
 * be exactly the "coded against the SDK from memory" CLAUDE.md forbids.
 */

#ifndef RF_PAD_H
#define RF_PAD_H

#include <stdbool.h>
#include <stdint.h>

/* ------------------------------------------------------------ the buttons */

/*
 * SceCtrlData.Buttons bits, ACTIVE HIGH -- a set bit means pressed.
 *
 * Worth saying out loud because the PS1, whose controller is the direct
 * ancestor of this one and whose button names are the same four shapes, is
 * active LOW and needs inverting in its shim. The PSP does not.
 *
 * 1 and 2 become SQUARE and TRIANGLE: the Wii's 1 and 2 are a thumb's reach
 * from A, and so are these.
 *
 * THERE IS NO RF_BTN_HOME. PSP_CTRL_HOME exists in the SDK, but that button
 * belongs to the firmware -- installing an exit callback is what makes it
 * work, which is main.c's job. A macro here would imply a game could poll it.
 */
#define RF_BTN_MINUS 0x0001u /* PSP_CTRL_SELECT */
#define RF_BTN_PLUS 0x0008u  /* PSP_CTRL_START */
#define RF_BTN_2 0x1000u     /* PSP_CTRL_TRIANGLE */
#define RF_BTN_B 0x2000u     /* PSP_CTRL_CIRCLE */
#define RF_BTN_A 0x4000u     /* PSP_CTRL_CROSS */
#define RF_BTN_1 0x8000u     /* PSP_CTRL_SQUARE */

/* No orientation to correct for: a handheld is held one way. Both of the Wii's
 * grip sets collapse onto the same four directions. */
#define RF_UPRIGHT_UP 0x0010u    /* PSP_CTRL_UP */
#define RF_UPRIGHT_RIGHT 0x0020u /* PSP_CTRL_RIGHT */
#define RF_UPRIGHT_DOWN 0x0040u  /* PSP_CTRL_DOWN */
#define RF_UPRIGHT_LEFT 0x0080u  /* PSP_CTRL_LEFT */

#define RF_SIDEWAYS_UP RF_UPRIGHT_UP
#define RF_SIDEWAYS_RIGHT RF_UPRIGHT_RIGHT
#define RF_SIDEWAYS_DOWN RF_UPRIGHT_DOWN
#define RF_SIDEWAYS_LEFT RF_UPRIGHT_LEFT

/* ------------------------------------------------------------- what to read */

/* Kept for parity with controls.h, where on the Wii the flag genuinely picks a
 * WPAD data format and choosing wrongly silently stops the expansion port
 * being polled. Here the sampling mode is set once in controls_init and these
 * are documentation. */
#define RF_NEEDS_BUTTONS 0u
#define RF_NEEDS_POINTER 1u
#define RF_NEEDS_STICK 2u

typedef struct {
    uint32_t pressed; /* became held this frame */
    uint32_t held;    /* down right now */

    /* No pointer on this console. */
    bool pointer_valid;
    float pointer_x;
    float pointer_y;

    /*
     * FALSE, AND THIS IS THE ONE TARGET WHERE THAT IS A CHOICE RATHER THAN A
     * FACT.
     *
     * A GBA has no stick and a PS1 digital pad has none either, so both report
     * false because there is nothing to report. The PSP has an analogue nub,
     * and SceCtrlData carries its Lx/Ly as raw bytes centred on 128 -- very
     * nearly the shape templates/common/controls_math.h already converts for
     * the GameCube.
     *
     * It stays false anyway. RF_GC_STICK_FULL and RF_GC_STICK_DEADZONE are
     * measured against the GameCube stick's own range, not this one, and the
     * sign convention cannot be checked by anybody here -- an untested
     * conversion with a flipped axis hands the player a control scheme that
     * moves the wrong way. The D-pad is correct and host-tested, and the
     * template already prefers it.
     *
     * Worth recording for whoever picks this up: PPSSPP's headless build takes
     * --press, so a stick port on THIS console could be verified in an
     * emulator rather than guessed at. That is true on none of the others.
     */
    bool stick_present;
} Controls;

void controls_init(int screen_w, int screen_h, uint32_t needs);
void controls_scan(void);
const Controls *controls(void);

#endif /* RF_PAD_H */
