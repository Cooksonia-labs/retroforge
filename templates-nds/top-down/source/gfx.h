/*
 * gfx.h -- bringing up the Nintendo DS's two screens, and ending a frame.
 *
 * The same three functions templates-n64 exposes, and for the same reason:
 * main.c includes no SDK header, so everything it needs to know about this
 * console arrives through here. See the note at the top of main.c.
 */

#ifndef RF_GFX_H
#define RF_GFX_H

/* Brings up the main engine as a double-buffered 16-bit framebuffer on the
 * TOUCH screen, and the sub engine as a text console on the top screen. */
void gfx_init(void);

/* Shows what was drawn and waits for the vertical blank. */
void gfx_frame_end(void);

/* Measured frames per second, for the HUD. Must be called exactly once per
 * frame: it counts its own calls. */
int gfx_fps(void);

#endif /* RF_GFX_H */
