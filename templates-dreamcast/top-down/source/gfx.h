/*
 * gfx.h -- bringing up the Dreamcast's display, and ending a frame.
 *
 * The same three functions templates-n64 and templates-nds expose, and for
 * the same reason: main.c includes no SDK header, so everything it needs to
 * know about this console arrives through here.
 */

#ifndef RF_GFX_H
#define RF_GFX_H

/* 640x480 RGB565, double buffered in video memory. */
void gfx_init(void);

/* Shows what was drawn and waits for the vertical blank. */
void gfx_frame_end(void);

/* Measured frames per second, for the HUD. Must be called exactly once per
 * frame: it counts its own calls. */
int gfx_fps(void);

#endif /* RF_GFX_H */
