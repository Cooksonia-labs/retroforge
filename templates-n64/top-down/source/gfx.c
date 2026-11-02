#include "gfx.h"

#include <libdragon.h>

#include "config.h"
#include "draw.h"

void gfx_init(void)
{
    /*
     * 320x240, 16 bits a pixel, TWO buffers.
     *
     * Two and not three: three buffers would let the CPU run a frame ahead
     * and smooth out a slow frame, at the cost of a frame of input latency
     * and another 150 KB. This game reads the pad and draws in the same
     * frame, so the latency is the thing worth spending on.
     *
     * FILTERS_RESAMPLE is the VI's own scaler. The alternative,
     * FILTERS_DISABLED, puts 320 columns on a 640-column signal as hard
     * doubled pixels; this game is solid rectangles with a one-pixel arena
     * outline, and that outline is exactly what a resample keeps visible on a
     * real television.
     */
    display_init(RESOLUTION_320x240, DEPTH_16_BPP, 2, GAMMA_NONE,
                 FILTERS_RESAMPLE);

    draw_init();
}

void gfx_frame_end(void)
{
    draw_flush();
}

int gfx_fps(void)
{
    return (int) (display_get_fps() + 0.5f);
}
