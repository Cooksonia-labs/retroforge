/*
 * draw.h -- the five primitives the whole game is drawn with, plus a pixel.
 *
 * Identical to templates-n64/top-down/source/draw.h, deliberately: both
 * consoles own a linear 16-bit framebuffer, so hud.c and text.c compile
 * against the same surface on either. The Mega Drive's equivalent cannot be
 * this shape, and the GBA's carries two extra palette calls.
 */

#ifndef RF_DRAW_H
#define RF_DRAW_H

#include <stdint.h>

/* Takes the background layer gfx.c created, because every primitive here
 * writes into that layer's VRAM and the flip in draw_flush() is a property of
 * it. Passed rather than looked up: there is exactly one, and a module-level
 * guess about which layer is live is the kind of thing that works until a
 * second one exists. */
void draw_init(int layer);
void draw_flush(void);

void draw_clear(unsigned rgba);
void draw_rect(float x, float y, float w, float h, unsigned rgba);
void draw_frame(float x, float y, float w, float h, unsigned rgba);
void draw_disc(float cx, float cy, float r, unsigned rgba);
void draw_veil(unsigned rgba);
void draw_pixel(int x, int y, unsigned rgba);

#endif /* RF_DRAW_H */
