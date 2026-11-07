#include "gfx.h"

#include <nds.h>
#include <stdio.h>

#include "config.h"
#include "draw.h"

/*
 * THE SCREEN SIZE, CHECKED AGAINST THE SDK'S OWN NAMES FOR IT.
 *
 * config.h has to #undef libnds's SCREEN_WIDTH and SCREEN_HEIGHT before
 * defining its own -- see the long note there -- which means the SDK's
 * numbers are no longer reachable under those names. They are still reachable
 * under LCD_WIDTH and LCD_HEIGHT, which nothing redefines, so this is where
 * the two are made to agree.
 *
 * It is a real check rather than a formality. pad.c reports the touch
 * position as a game coordinate with no scaling, and that correspondence is
 * only true while the framebuffer is the panel's own size; gfx_init() below
 * maps two VRAM banks on the same assumption. If a later edit changed
 * config.h's screen, this is what would say so, at compile time, instead of a
 * pointer quietly reporting the wrong place.
 */
_Static_assert(SCREEN_WIDTH == LCD_WIDTH,
               "config.h's SCREEN_WIDTH disagrees with libnds's LCD_WIDTH");
_Static_assert(SCREEN_HEIGHT == LCD_HEIGHT,
               "config.h's SCREEN_HEIGHT disagrees with libnds's LCD_HEIGHT");

/*
 * THE FRAME RATE, MEASURED RATHER THAN ASSERTED.
 *
 * The N64's libdragon has display_get_fps(); libnds has nothing equivalent,
 * so this counts its own calls against a hardware timer.
 *
 * Timer 0 at ClockDivider_1024 runs at BUS_CLOCK >> 10, about 32728 Hz, and
 * timerElapsed() returns the ticks since it was last read. The counter is 16
 * bits, so it wraps about every two seconds -- which is why the window below
 * is 32 frames (a little over half a second) rather than a round one second.
 * A one-second window would be inside the wrap margin on a console running
 * slowly, which is precisely when the number is worth reading.
 */
#define FPS_WINDOW_FRAMES 32

static int fps_window_count;
static int fps_measured;

void gfx_init(void)
{
    /*
     * A 16-BIT BITMAP BACKGROUND, NOT MODE_FB0 -- AND THAT CHOICE WAS MADE
     * THE HARD WAY.
     *
     * The obvious reading of libnds is that MODE_FB0 and MODE_FB1 scan VRAM
     * banks A and B straight out to the panel with no tilemap in the way,
     * which is exactly the arrangement this game wants and is what this file
     * did first. IT PRODUCED A BLANK SCREEN. Captured out of DeSmuME under
     * Xvfb, the two panels came back as one flat colour each -- 2 distinct
     * colours over 512x768, against 218 for an xclock drawn as a control, so
     * the capture was working and the game was not reaching the hardware.
     *
     * NOT ONE of devkitPro's own NDS examples uses MODE_FB0; `grep -rl
     * MODE_FB0 $DEVKITPRO/examples/nds` returns nothing. The route every one
     * of them takes instead is MODE_5_2D with a bitmap BACKGROUND, which goes
     * through the 2D engine's layer machinery rather than bypassing it.
     *
     * So this is the supported path, and the lesson is the one CLAUDE.md
     * already states: never code against an SDK from memory or from what the
     * headers appear to offer. An LCD-direct mode that exists, compiles, and
     * is accepted is not the same as one the library drives correctly.
     *
     * THE TWO BUFFERS ARE TWO VRAM BANKS MAPPED CONTIGUOUSLY. Bank A at
     * 0x06000000 and bank B right behind it at 0x06020000 give 256 KB of
     * background memory; a 256x256 16-bit bitmap is 128 KB, so the two
     * buffers are the bank boundary and the flip is one register write. Bank
     * C goes to the SUB engine for the text console below, and bank D is left
     * in LCD mode because nothing here needs it.
     */
    vramSetPrimaryBanks(VRAM_A_MAIN_BG_0x06000000, VRAM_B_MAIN_BG_0x06020000,
                        VRAM_C_SUB_BG, VRAM_D_LCD);
    videoSetMode(MODE_5_2D);

    /*
     * Layer 3, which is the only one that can be a 16-bit bitmap in mode 5.
     * mapBase 0 selects the first buffer; draw.c flips it to 8 for the
     * second, because a bitmap background's base is counted in 16 KB units
     * and the second buffer is 0x20000 bytes along.
     */
    const int bg = bgInit(3, BgType_Bmp16, BgSize_B16_256x256, 0, 0);

    /*
     * THE GAME GOES ON THE TOUCH SCREEN, AND THAT IS A DESIGN DECISION.
     *
     * By default the main engine drives the TOP screen. lcdMainOnBottom()
     * swaps them, which puts the framebuffer this file just set up on the
     * bottom panel -- the one with the digitiser over it.
     *
     * The payoff is in pad.c: the touch screen's coordinates and the game's
     * coordinates become THE SAME COORDINATES, so a pointer can be reported
     * with no mapping and no scaling. This is the only target besides the Wii
     * where Controls.pointer_valid is ever true. config.h's header note has
     * the full reasoning.
     *
     * The top-down template never reads the pointer. A pointer-shooter port
     * to this console would need no new plumbing, which is the point.
     */
    lcdMainOnBottom();

    /*
     * The second screen, which no other console here has.
     *
     * consoleDemoInit() sets up a text console on the SUB engine using VRAM
     * bank C -- a different bank from the two above, so it cannot collide
     * with the framebuffer. It is a tile-based text layer, which is why the
     * panel below is plain characters rather than anything drawn: the sub
     * engine is not a framebuffer and the shared font8x8 glyphs do not reach
     * it.
     *
     * This is a STATIC panel, printed once. It is not a second HUD: a HUD
     * that updated here would have to be redrawn through iprintf every frame
     * and would compete with the game loop for no benefit, and the real HUD
     * is drawn into the arena's own screen by hud.c exactly as on every other
     * console.
     */
    consoleDemoInit();

    iprintf("\x1b[2J");
    iprintf("  " GAME_TITLE "\n");
    iprintf("  made with Retro Forge\n\n");
    iprintf("  The game is on the lower\n");
    iprintf("  screen.\n\n");
    iprintf("  D-PAD   move\n");
    iprintf("  A       start / confirm\n");
    iprintf("  START   pause\n");
    iprintf("  SELECT  end the run\n\n");
    /*
     * Said here as well as on the title screen, because this panel is the one
     * thing a player can read while they are losing. CLAUDE.md's rule is that
     * where the output runs, and what it cannot do, is stated everywhere it
     * is mentioned.
     */
    iprintf("  High scores are NOT saved\n");
    iprintf("  on this console yet.\n");

    /*
     * Started before the first frame so the first window has a full span of
     * ticks to divide by. A zero elapsed count would be a divide by zero, and
     * gfx_fps() guards it anyway -- but the guard should never be the thing
     * that saves it.
     */
    timerStart(0, ClockDivider_1024, 0, NULL);
    fps_window_count = 0;
    fps_measured = FRAMES_PER_SECOND;

    draw_init(bg);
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

    const unsigned ticks = timerElapsed(0);

    fps_window_count = 0;

    if (ticks == 0u) {
        return fps_measured;
    }

    /*
     * frames * tick_rate / ticks, with the multiply first so the integer
     * division happens once and at the end. BUS_CLOCK >> 10 is the rate
     * ClockDivider_1024 produces, named from the SDK's own constant rather
     * than written out as 32728 -- the divider and the rate have to agree and
     * only one of them should be a literal.
     */
    fps_measured =
        (int) (((unsigned) FPS_WINDOW_FRAMES * (BUS_CLOCK >> 10)) / ticks);

    return fps_measured;
}
