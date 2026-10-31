#include "pad.h"

#include <psxapi.h>
#include <string.h>

/*
 * The BIOS pad driver's two slot buffers.
 *
 * 34 bytes each, which is what InitPAD's own documentation asks for and what
 * a DualShock's longest response needs; a digital pad fills the first four.
 * Static and file-scope because the driver keeps the pointers and writes
 * into them on every vertical blank for as long as the game runs -- a local
 * would be reused memory the moment controls_init() returned.
 */
static uint8_t pad_buff[2][34];

static Controls state;

void controls_init(int screen_w, int screen_h, uint32_t needs)
{
    (void) screen_w;
    (void) screen_h;
    (void) needs;

    memset(&state, 0, sizeof(state));

    InitPAD(pad_buff[0], sizeof(pad_buff[0]), pad_buff[1],
            sizeof(pad_buff[1]));
    StartPAD();

    /*
     * Stop the driver zeroing the first byte of each buffer every frame.
     *
     * With the default behaviour that byte -- which is PADTYPE's `stat` --
     * is cleared on each poll, so "is a pad connected" cannot be read from
     * it. ChangeClearPAD(0) is what makes the status byte mean something,
     * and it has to come after StartPAD().
     */
    ChangeClearPAD(0);
}

void controls_scan(void)
{
    const PADTYPE *pad = (const PADTYPE *) pad_buff[0];
    const uint32_t previous = state.held;

    /*
     * ACTIVE LOW, INVERTED HERE.
     *
     * The hardware reports a pressed button as a CLEARED bit, so raw `btn`
     * reads 0xFFFF with nothing held. Every other console in this repo hands
     * a template active-high bits, and a game that had to remember which
     * console inverted its buttons would have the shim doing nothing. The
     * mask keeps the inversion inside sixteen bits, so the unused upper half
     * does not come back as a wall of phantom presses.
     */
    if (pad->stat == 0 && pad->type != PAD_ID_NONE) {
        state.held = (uint32_t) ((uint16_t) ~pad->btn);
    } else {
        /* Unplugged mid-game: everything releases, rather than the last
         * frame's buttons staying stuck down forever. */
        state.held = 0u;
    }

    state.pressed = state.held & ~previous;

    /*
     * NO STICK, DELIBERATELY, AND NOT BECAUSE THE HARDWARE LACKS ONE.
     *
     * PADTYPE carries ls_x/ls_y for an analogue pad, in raw bytes centred on
     * 128 -- very nearly the shape templates/common/controls_math.h already
     * converts for the GameCube. Reusing it would mean compiling
     * controls_math.c here and re-tuning RF_GC_STICK_FULL and
     * RF_GC_STICK_DEADZONE, which are measured against the GameCube stick's
     * own range, for a different stick nobody here can hold.
     *
     * An untested conversion with a wrong sign would put the player in the
     * hands of a control scheme that moves the wrong way, so the honest
     * answer is the digital pad the console shipped with. The title screen
     * says "D-PAD MOVES" and means it.
     */
    state.stick_present = false;
    state.pointer_valid = false;
}

const Controls *controls(void)
{
    return &state;
}
