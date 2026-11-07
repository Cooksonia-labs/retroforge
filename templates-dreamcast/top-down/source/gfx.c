#include "gfx.h"

#include <kos.h>

#include "config.h"
#include "draw.h"

/*
 * THE FRAME RATE, MEASURED RATHER THAN ASSERTED.
 *
 * libdragon has display_get_fps(); KallistiOS has no equivalent, so this
 * counts its own calls against the SH-4's own timer. `timer_us_gettime64()`
 * returns microseconds since boot as a 64-bit count, which needs no wrap
 * handling at all -- unlike the DS's 16-bit timer, which is why that port's
 * window is 32 frames and this one's can be a round second's worth.
 */
#define FPS_WINDOW_FRAMES 60

static int fps_window_count;
static int fps_measured;
static uint64 fps_window_start_us;

void gfx_init(void)
{
    /*
     * 640x480, RGB565.
     *
     * DM_640x480 and not DM_640x480_VGA: the VGA mode is sharper and only
     * works on a monitor through a VGA box, and a Dreamcast is far more
     * likely to be on a television. KallistiOS picks the right television
     * timing for the console's region itself, so this one constant covers
     * both NTSC and PAL machines -- which is why config.h does not have the
     * region note templates-genesis needs.
     *
     * PM_RGB565 rather than PM_RGB555: the Dreamcast offers both and 565 has
     * a sixth bit of green, which is the channel the eye resolves best. There
     * is no alpha bit in either, so draw_veil() blends in software.
     */
    vid_set_mode(DM_640x480, PM_RGB565);

    /*
     * A black border, so an overscanning television shows black around the
     * arena rather than whatever the previous program left in the border
     * register. One call, and it is the kind of thing that is invisible on an
     * emulator and obvious on a CRT.
     */
    vid_border_color(0, 0, 0);

    fps_window_count = 0;
    fps_measured = FRAMES_PER_SECOND;
    fps_window_start_us = timer_us_gettime64();

    draw_init();
}

void gfx_frame_end(void)
{
    draw_flush();
}

int gfx_fps(void)
{
    if (++fps_window_count < FPS_WINDOW_FRAMES) {
        return fps_measured;
    }

    const uint64 now = timer_us_gettime64();
    const uint64 elapsed = now - fps_window_start_us;

    fps_window_count = 0;
    fps_window_start_us = now;

    if (elapsed == 0) {
        return fps_measured;
    }

    /* frames * 1e6 / microseconds, with the multiply first so the integer
     * division happens once and at the end. */
    fps_measured = (int) (((uint64) FPS_WINDOW_FRAMES * 1000000u) / elapsed);

    return fps_measured;
}
