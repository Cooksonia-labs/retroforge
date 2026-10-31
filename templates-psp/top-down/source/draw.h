/*
 * draw.h -- the shapes this game is made of, as GU sprites.
 *
 * The five primitives hud.c needs, taking the SAME 0xRRGGBBAA colour literals
 * config.h defines -- so hud.c here reads like hud.c on the Wii and passes
 * COL_PLAYER rather than a converted value. Translating a colour into the GU's
 * byte order is this file's job.
 *
 * Coordinates are floats because the game's are: sprite positions are floats
 * and rounding them at the call site would scatter the same cast across every
 * draw in hud.c.
 */

#ifndef RF_DRAW_H
#define RF_DRAW_H

/* One axis-aligned box, in screen pixels. Shorts because that is what a
 * GU_VERTEX_16BIT vertex holds, and the screen is 480x272. */
typedef struct {
    short x, y, w, h;
} RfSpan;

/* The whole screen, which is also how a frame starts. */
void draw_clear(unsigned rgba);

/* A filled rectangle. */
void draw_rect(float x, float y, float w, float h, unsigned rgba);

/* A one-pixel outline, so the wall the player is clamped against is somewhere
 * they can see rather than somewhere they discover. */
void draw_frame(float x, float y, float w, float h, unsigned rgba);

/* A filled disc, which is what a pickup is. */
void draw_disc(float cx, float cy, float r, unsigned rgba);

/*
 * Dim the whole frame, for the pause screen drawn over a frozen world.
 *
 * Unlike the GBA's and the PS1's, this one honours the alpha byte exactly --
 * the GU blends per pixel. See COL_VEIL in config.h.
 */
void draw_veil(unsigned rgba);

/*
 * Many boxes, one colour, ONE draw call.
 *
 * This exists for text.c. A string is drawn as merged horizontal spans, and a
 * 60-character line comes to a few hundred of them; issuing a separate
 * sceGuDrawArray per span would be a few hundred command packets for one
 * colour of one string. Batching them into a single primitive array is the
 * difference between text being free and text being the most expensive thing
 * on screen.
 */
void draw_spans(const RfSpan *spans, int count, unsigned rgba);

#endif /* RF_DRAW_H */
