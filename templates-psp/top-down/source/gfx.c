#include "gfx.h"

#include <pspdisplay.h>
#include <pspgu.h>

#include "config.h"

/*
 * THE FRAMEBUFFER STRIDE IS 512, NOT 480, and that is not a typo.
 *
 * The PSP's display hardware wants a power-of-two row pitch, so a 480-pixel
 * picture lives in a 512-pixel-wide buffer with 32 columns nobody sees.
 * sceGuDrawBuffer and sceGuDispBuffer take the STRIDE; sceGuDispBuffer's first
 * two arguments and sceGuScissor take the VISIBLE size. Passing 480 as the
 * stride produces a picture that shears progressively down the screen, which
 * looks like a corrupt framebuffer rather than a wrong constant.
 *
 * config.h deliberately does not hold this: SCREEN_WIDTH is what the game is
 * laid out against and what the host tests read, and a stride is a fact about
 * this console's memory rather than about the game.
 */
#define BUF_WIDTH 512

/*
 * Where the two buffers live in VRAM, as OFFSETS rather than pointers -- the
 * GU resolves them against the EDRAM base itself.
 *
 * 480x272 at 4 bytes a pixel, on a 512 stride, is 512*272*4 = 557056 bytes
 * each. The second starts where the first ends.
 */
#define FRAME_BYTES (BUF_WIDTH * SCREEN_HEIGHT * 4)

/*
 * The display list.
 *
 * 16-byte aligned because the GU reads it by DMA and an unaligned list is
 * read as garbage. Sized for the worst frame this game draws: the title
 * screen, whose text is the only thing here that scales with content. Six
 * lines of up to 60 characters, merged into roughly three spans per glyph row,
 * is on the order of 8,000 sprites -- 16 bytes of vertex each plus command
 * words. 256 KB is comfortably over that, and the GU's own
 * sceGuGetMemory allocates from this same block, so running out would corrupt
 * the list rather than fail cleanly.
 */
static unsigned int __attribute__((aligned(16))) display_list[65536];

void gfx_init(void)
{
    sceGuInit();

    sceGuStart(GU_DIRECT, display_list);

    /* Draw into the first buffer, display the second, both 32-bit. */
    sceGuDrawBuffer(GU_PSM_8888, (void *) 0, BUF_WIDTH);
    sceGuDispBuffer(SCREEN_WIDTH, SCREEN_HEIGHT, (void *) FRAME_BYTES,
                    BUF_WIDTH);

    /*
     * The 2D coordinate system.
     *
     * The GU's viewport is centred on 2048,2048 -- the middle of its 4096-unit
     * guard band -- so the offset shifts the origin to put pixel 0,0 at the
     * top left. Getting this pair inconsistent moves the whole picture by half
     * a screen, which looks like a layout bug in hud.c.
     */
    sceGuOffset(2048 - (SCREEN_WIDTH / 2), 2048 - (SCREEN_HEIGHT / 2));
    sceGuViewport(2048, 2048, SCREEN_WIDTH, SCREEN_HEIGHT);

    /*
     * The scissor, and the reason draw.c has no clipping in it.
     *
     * Enemies legitimately approach from outside the arena and the HUD band
     * spans the full width, so primitives really do extend past the edges.
     * libtonc's equivalents are unclipped and the GBA port had to clip every
     * span by hand; here the hardware does it, and does it per pixel.
     */
    sceGuScissor(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
    sceGuEnable(GU_SCISSOR_TEST);

    /* Flat, not smooth: every primitive this game draws is one solid colour,
     * and GU_SMOOTH would interpolate between the two sprite vertices. */
    sceGuShadeModel(GU_FLAT);

    /*
     * Alpha blending, on for the whole run.
     *
     * Only draw_veil() uses it -- every other colour in config.h has an alpha
     * of 0xFF and so blends to itself -- but enabling it once here is cheaper
     * than toggling state mid-frame, and a veil that forgot to enable it would
     * paint solid black over the paused game.
     */
    sceGuEnable(GU_BLEND);
    sceGuBlendFunc(GU_ADD, GU_SRC_ALPHA, GU_ONE_MINUS_SRC_ALPHA, 0, 0);

    sceGuFinish();
    sceGuSync(GU_SYNC_FINISH, GU_SYNC_WAIT);

    /* Only now, and after a vblank: turning the display on before the first
     * buffer has been cleared shows whatever VRAM happened to contain. */
    sceDisplayWaitVblankStart();
    sceGuDisplay(GU_TRUE);
}

void gfx_frame_begin(void)
{
    sceGuStart(GU_DIRECT, display_list);
}

void gfx_frame_end(void)
{
    sceGuFinish();
    /* Wait for the GU to finish consuming the list before the buffers swap
     * underneath it. */
    sceGuSync(GU_SYNC_FINISH, GU_SYNC_WAIT);

    /* Then the display, so the swap lands in the blanking interval where it is
     * invisible. In this order and once each. */
    sceDisplayWaitVblankStart();
    sceGuSwapBuffers();
}

void gfx_term(void)
{
    sceGuTerm();
}
