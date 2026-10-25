/*
 * controls.h -- one controller API for both consoles.
 *
 * A template reads input through this and never calls WPAD_* or PAD_* itself,
 * which is what lets the same main.c build for a Wii and for a GameCube.
 * The two are not variations on a theme: the Wii has a Wiimote on a Bluetooth
 * stack with an infrared pointer and an optional nunchuk, and the GameCube has
 * a wired pad with two analogue sticks and no pointer at all. Everything that
 * differs is in controls.c; everything a game says is here.
 *
 *     controls_init(rmode->fbWidth, rmode->xfbHeight, RF_NEEDS_POINTER);
 *     ...
 *     while (1) {
 *         controls_scan();
 *         if (controls()->pressed & RF_BTN_A) { shoot(); }
 *     }
 *
 * EVERYTHING BELOW IS BEHIND #ifdef GEKKO, like sprite.h and hiscore.h, and
 * for the same reason: a template's config.h names these buttons, and
 * config.h is also compiled on the host by `make test`. An unexpanded macro
 * costs nothing there; a #include <wiiuse/wpad.h> would not build at all.
 *
 * `GEKKO` is defined for BOTH targets -- it names the PowerPC core, not the
 * console. The pair that actually distinguishes them is HW_RVL (Wii) and
 * HW_DOL (GameCube), predefined by the -mrvl / -mogc in each rules file's
 * $(MACHDEP) and re-asserted by libogc's gctypes.h.
 */

#ifndef RF_CONTROLS_H
#define RF_CONTROLS_H

#include "controls_math.h"

#ifdef GEKKO

#include <gctypes.h>

/* ------------------------------------------------------------ the buttons */
/*
 * Logical names over the NATIVE bitmask. `pressed` and `held` below carry
 * whatever libogc returned, unmodified, and these macros are that console's
 * own constants -- so `pressed & RF_BTN_A` needs no translation step at
 * runtime and costs nothing. The price is that the two sets must stay
 * disjoint in meaning rather than in value, which they are: a game never sees
 * both.
 *
 * The GameCube pairings are the obvious ones for a pad held normally. 1 and 2
 * become X and Y because that is where a thumb already is; HOME becomes Z
 * because the GameCube has no system button and Z is the one nothing else
 * wants; MINUS becomes L for the same reason.
 */
#ifdef HW_RVL

#include <wiiuse/wpad.h>

#define RF_BTN_A     WPAD_BUTTON_A
#define RF_BTN_B     WPAD_BUTTON_B
#define RF_BTN_1     WPAD_BUTTON_1
#define RF_BTN_2     WPAD_BUTTON_2
#define RF_BTN_PLUS  WPAD_BUTTON_PLUS
#define RF_BTN_MINUS WPAD_BUTTON_MINUS
#define RF_BTN_HOME  WPAD_BUTTON_HOME

/*
 * THE D-PAD, IN SCREEN DIRECTIONS, AND WHY THERE ARE TWO SETS.
 *
 * How a Wiimote's D-pad maps to the screen depends on how the player is
 * holding it, which is a fact about the TEMPLATE and not about the console.
 * Held upright, up is up. Held sideways -- the NES grip, which is how the
 * platformer is played -- the remote's top points to the player's left, so
 * the remote's UP is the screen's LEFT and the whole pad is rotated a quarter
 * turn.
 *
 * Before this file existed, each template encoded its own grip by naming a
 * rotated constant directly (platformer's config.h had
 * `RUN_LEFT_BUTTON WPAD_BUTTON_UP`, which read as a typo and had a comment
 * in CUSTOMIZING.md insisting it was not). Naming the grip instead says the
 * same thing out loud, and it is what makes the GameCube mapping possible at
 * all: a GameCube pad has no orientation, so BOTH sets collapse onto its
 * plain D-pad and `RF_SIDEWAYS_LEFT` is simply PAD_BUTTON_LEFT.
 */
#define RF_UPRIGHT_UP    WPAD_BUTTON_UP
#define RF_UPRIGHT_DOWN  WPAD_BUTTON_DOWN
#define RF_UPRIGHT_LEFT  WPAD_BUTTON_LEFT
#define RF_UPRIGHT_RIGHT WPAD_BUTTON_RIGHT

#define RF_SIDEWAYS_LEFT  WPAD_BUTTON_UP
#define RF_SIDEWAYS_RIGHT WPAD_BUTTON_DOWN
#define RF_SIDEWAYS_UP    WPAD_BUTTON_RIGHT
#define RF_SIDEWAYS_DOWN  WPAD_BUTTON_LEFT

#else /* HW_DOL -- GameCube */

#include <ogc/pad.h>

#define RF_BTN_A     PAD_BUTTON_A
#define RF_BTN_B     PAD_BUTTON_B
#define RF_BTN_1     PAD_BUTTON_X
#define RF_BTN_2     PAD_BUTTON_Y
#define RF_BTN_PLUS  PAD_BUTTON_START
#define RF_BTN_MINUS PAD_TRIGGER_L
#define RF_BTN_HOME  PAD_TRIGGER_Z

/* No orientation to correct for: both grips are the same four buttons. */
#define RF_UPRIGHT_UP    PAD_BUTTON_UP
#define RF_UPRIGHT_DOWN  PAD_BUTTON_DOWN
#define RF_UPRIGHT_LEFT  PAD_BUTTON_LEFT
#define RF_UPRIGHT_RIGHT PAD_BUTTON_RIGHT

#define RF_SIDEWAYS_LEFT  PAD_BUTTON_LEFT
#define RF_SIDEWAYS_RIGHT PAD_BUTTON_RIGHT
#define RF_SIDEWAYS_UP    PAD_BUTTON_UP
#define RF_SIDEWAYS_DOWN  PAD_BUTTON_DOWN

#endif /* HW_RVL */

/* ------------------------------------------------------------- what to read */
/*
 * What a template needs, declared once at startup.
 *
 * On the Wii this picks the WPAD data format, and picking it wrongly is a
 * silent failure: the expansion port is only polled by a format that asks for
 * more than buttons, so a nunchuk read under RF_NEEDS_BUTTONS returns nothing
 * and looks like an unplugged nunchuk. On the GameCube there is nothing to
 * configure and the flags are only documentation.
 */
#define RF_NEEDS_BUTTONS 0u
#define RF_NEEDS_POINTER 1u
#define RF_NEEDS_STICK   2u

/*
 * Everything a game can know about the controller this frame.
 *
 * THE STICK IS REPORTED IN WHATEVER FORM ITS CONSOLE NATIVELY GIVES, and the
 * fields are target-conditional because of it. wiiuse hands over a polar
 * reading (an angle and a magnitude) and libogc's pad hands over two raw
 * bytes, and converting one into the other here would mean a lossy round trip
 * through an angle on the GameCube -- plus, on the Wii, feeding
 * input_from_stick() something other than the exact floats it gets today,
 * which is the one thing this whole change promises not to do.
 *
 * The caller's cost is three lines of #ifdef in one function. See
 * top-down/source/main.c's read_move().
 */
typedef struct {
    u32 pressed; /* became held this frame -- RF_BTN_* / RF_*_UP etc. */
    u32 held;    /* down right now                                    */

    /*
     * The aiming point, in screen pixels, on BOTH consoles -- the Wii's
     * infrared pointer and, since the GameCube has none, a cursor this shim
     * drives with the stick. `pointer_valid` is the Wii's ir.valid and is
     * always true on a GameCube once a pad is connected.
     */
    bool pointer_valid;
    float pointer_x;
    float pointer_y;

    /*
     * Whether there is a stick to read at all: a probed nunchuk on the Wii,
     * a connected pad on the GameCube. A template must keep its D-pad path
     * live for the false case.
     */
    bool stick_present;

#ifdef HW_RVL
    float stick_angle_deg; /* wiiuse js.ang: 0 is up, clockwise  */
    float stick_magnitude; /* wiiuse js.mag: 0..1                */
#else
    int stick_raw_x; /* PAD_StickX(): raw, sign-extended, +X right */
    int stick_raw_y; /* PAD_StickY(): raw, sign-extended, +Y UP    */
#endif
} Controls;

/*
 * Bring the controller up. `screen_w`/`screen_h` are the framebuffer size,
 * which the pointer needs: on the Wii it is what makes ir.x/ir.y arrive in
 * pixels rather than in the sensor bar's own units, and on the GameCube it is
 * what the cursor is clamped to. Call it after GRRLIB_Init(), which is what
 * makes rmode valid.
 */
void controls_init(int screen_w, int screen_h, u32 needs);

/* Read the controller. Call once per frame, before anything reads state. */
void controls_scan(void);

/* This frame's state. Never NULL; all zeroes before the first scan. */
const Controls *controls(void);

#endif /* GEKKO */

#endif /* RF_CONTROLS_H */
