#include "gfx.h"

#include <tonc.h>

#include "draw.h"

void gfx_init(void)
{
    /*
     * The vertical-blank interrupt, which VBlankIntrWait() sleeps on.
     *
     * Without these two lines VBlankIntrWait() never returns: it halts the CPU
     * waiting for an interrupt flag that nothing is configured to raise, and
     * the game hangs on a black screen before drawing anything. irq_init(NULL)
     * installs libtonc's own switchboard.
     *
     * Sleeping on the interrupt rather than spinning on REG_VCOUNT -- which
     * libtonc also offers, as vid_vsync() -- is what lets the CPU idle for the
     * rest of the frame instead of busy-waiting through it. On a handheld that
     * is battery, and it is free.
     */
    irq_init(NULL);
    irq_enable(II_VBLANK);

    /* Mode 4 on background 2, which is the only background a bitmap mode
     * has. DCNT_PAGE is deliberately not set here: vid_flip() owns that bit
     * from now on, and setting it as well would start the game drawing into
     * the page it is displaying. */
    REG_DISPCNT = DCNT_MODE4 | DCNT_BG2;

    draw_load_palette();
}

void gfx_frame_end(void)
{
    /*
     * Wait, THEN flip -- in that order.
     *
     * Flipping first would point the display at the page just finished while
     * the beam was still partway down the old one, which is the tear that
     * double buffering exists to prevent. Waiting first means the swap happens
     * inside the blanking interval, where nothing is being scanned out.
     */
    VBlankIntrWait();
    vid_flip();
}
