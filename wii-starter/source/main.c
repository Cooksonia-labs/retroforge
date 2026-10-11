/*
 * wii-starter — minimal Wii homebrew game skeleton
 *
 * What it does:
 *   - Boots into console (text) mode
 *   - Reads Wiimote buttons and the IR pointer
 *   - Moves a little '@' player around the screen with the D-pad
 *   - HOME exits back to the Homebrew Channel
 *
 * This is the "hello world with input" that every Wii game grows out of.
 * Next step beyond this file is switching from console mode to GX or GRRLIB
 * for real graphics — the input and main-loop structure stay the same.
 */

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <gccore.h>
#include <wiiuse/wpad.h>

static void *xfb = NULL;              /* external framebuffer */
static GXRModeObj *rmode = NULL;      /* TV render mode */

static void video_init(void)
{
    VIDEO_Init();
    rmode = VIDEO_GetPreferredMode(NULL);
    xfb = MEM_K0_TO_K1(SYS_AllocateFramebuffer(rmode));

    /* Console (text) output onto the framebuffer */
    console_init(xfb, 20, 20, rmode->fbWidth, rmode->xfbHeight,
                 rmode->fbWidth * VI_DISPLAY_PIX_SZ);

    VIDEO_Configure(rmode);
    VIDEO_SetNextFramebuffer(xfb);
    VIDEO_SetBlack(FALSE);
    VIDEO_Flush();
    VIDEO_WaitVSync();
    if (rmode->viTVMode & VI_NON_INTERLACE)
        VIDEO_WaitVSync();
}

int main(int argc, char **argv)
{
    video_init();
    WPAD_Init();
    /* Ask the Wiimote for IR (pointer) + accelerometer data too */
    WPAD_SetDataFormat(WPAD_CHAN_0, WPAD_FMT_BTNS_ACC_IR);
    WPAD_SetVRes(WPAD_CHAN_0, rmode->fbWidth, rmode->xfbHeight);

    int px = 10, py = 8;              /* player position in text cells */
    int frame = 0;

    while (1) {
        WPAD_ScanPads();
        u32 pressed = WPAD_ButtonsDown(WPAD_CHAN_0);
        u32 held    = WPAD_ButtonsHeld(WPAD_CHAN_0);

        if (pressed & WPAD_BUTTON_HOME)
            exit(0);                  /* back to Homebrew Channel */

        if (held & WPAD_BUTTON_UP    && py > 4)  py--;
        if (held & WPAD_BUTTON_DOWN  && py < 20) py++;
        if (held & WPAD_BUTTON_LEFT  && px > 1)  px--;
        if (held & WPAD_BUTTON_RIGHT && px < 60) px++;

        /* IR pointer */
        ir_t ir;
        WPAD_IR(WPAD_CHAN_0, &ir);

        /* "Render": clear screen, draw HUD + player */
        printf("\x1b[2J");            /* clear console */
        printf("\x1b[2;2H  wii-starter  |  frame %d", frame++);
        printf("\x1b[3;2H  D-pad: move   A: ping   HOME: quit");
        if (ir.valid)
            printf("\x1b[4;2H  pointer: %4.0f, %4.0f", ir.x, ir.y);
        else
            printf("\x1b[4;2H  pointer: (point at the screen)");
        if (pressed & WPAD_BUTTON_A)
            printf("\x1b[5;2H  * A pressed! *");

        printf("\x1b[%d;%dH@", py, px);

        VIDEO_WaitVSync();            /* lock the loop to 60/50 Hz */
    }

    return 0;
}
