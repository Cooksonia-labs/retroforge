/*
 * gfx.h -- the display and the frame boundary.
 *
 * What GRRLIB_Init() and GRRLIB_Render() are to the Wii build.
 *
 *     gfx_init();
 *     while (1) {
 *         gfx_frame_begin();
 *         ... draw.c / text.c calls ...
 *         gfx_frame_end();      // wait for vblank, show it, start the next
 *     }
 *
 * ---------------------------------------------------------------------------
 * THE GU, AND WHY THAT MAKES THIS THE EASIEST OF THE THREE PORTS.
 *
 * This game's entire drawing requirement is a screen clear, a filled
 * rectangle, a one-pixel outline, a filled disc, a dimming overlay and an 8x8
 * glyph. On the GBA that meant a software bitmap renderer with hand-written
 * clipping, because libtonc's m4_* primitives are documented "not clipped" and
 * would otherwise run off the end of a row. On the PS1 it meant building a
 * display list of TILE primitives in submission order.
 *
 * The PSP's GU gives three things that remove most of that work:
 *
 *   - GU_SPRITES, a two-vertex axis-aligned quad, which IS a filled rectangle.
 *     Everything this game draws is expressible as one or more of them.
 *   - A hardware SCISSOR. sceGuScissor + GU_SCISSOR_TEST clips every primitive
 *     to the screen for free, so draw.c carries no clipping code at all --
 *     the one place this port is genuinely simpler than the GBA's.
 *   - Real per-pixel ALPHA BLENDING, so COL_VEIL's 0x96 is honoured exactly
 *     rather than approximated with a 50/50 mode (PS1) or a scanline stipple
 *     (GBA).
 *
 * So there is no texture in this template and no font atlas: text is drawn as
 * merged horizontal spans, which are sprites too. One primitive type for the
 * whole game.
 * ---------------------------------------------------------------------------
 */

#ifndef RF_GFX_H
#define RF_GFX_H

void gfx_init(void);

/* Open this frame's display list. Everything drawn after this appears in the
 * order it was drawn -- the GU consumes the list front to back, so painter's
 * order is simply submission order and needs no depth bookkeeping. */
void gfx_frame_begin(void);

/*
 * Close the list, wait for the vertical blank, and show the frame.
 *
 * This is the frame boundary and the clock every timer in main.c counts in,
 * the role GRRLIB_Render() plays on the Wii. sceDisplayWaitVblankStart() is
 * the single wait; a second one anywhere in the loop would halve the frame
 * rate and, because the stage clocks and spawn timers are all frame counts,
 * halve the speed of the whole game.
 */
void gfx_frame_end(void);

/*
 * Hand the GU back, for the HOME-button exit path.
 *
 * Here rather than a sceGuTerm() in main.c so that file names no GU call at
 * all: the loop is the rules, and which SDK draws them is this file's
 * business. The PSP is the only one of the five consoles that has anywhere to
 * return to, so it is the only one that needs this.
 */
void gfx_term(void);

#endif /* RF_GFX_H */
