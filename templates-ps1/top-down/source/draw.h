/*
 * draw.h -- the five shapes this game is made of.
 *
 * The PS1 answer to the handful of GRRLIB calls templates/top-down/hud.c
 * makes. The whole drawing requirement of this game is small enough to list:
 *
 *     a filled rectangle    the arena floor, the player, every enemy, the
 *                           HUD band, the life pips, the boss bar
 *     a one-pixel outline   the arena edge, so the wall the player is
 *                           clamped against is visible rather than learned
 *     a filled disc         a pickup
 *     a semi-transparent    the pause veil
 *       full-screen wash
 *     an 8x8 glyph          text.h, which is its own file
 *
 * That is the entire list. It is also why libpsxgte is not linked: there is
 * no rotation, no perspective, no loaded texture and nothing 3D anywhere in
 * it, so the geometry coprocessor is not avoided at a cost, it is irrelevant.
 * See the header of CMakeLists.txt.
 *
 * ---------------------------------------------------------------------------
 * THERE IS NO draw_clear(), AND THAT IS DELIBERATE.
 *
 * The Wii build opens every frame with GRRLIB_FillScreen(COL_BACKGROUND).
 * Here the DRAWENV does it: gpu_init() sets isbg and the background colour on
 * both draw environments, so the GPU clears the buffer as part of putting the
 * environment at the end of the previous frame. A full-screen TILE would be a
 * second clear, slower than the hardware's own and one more thing to forget.
 *
 * INTEGER COORDINATES, unlike the Wii's f32. The R3000A has no FPU, the GPU
 * takes 16-bit integers, and every one of these numbers ends up truncated
 * anyway -- so the truncation happens once, where the caller can see it,
 * rather than inside each function. hud.c rounds when it means to.
 * ---------------------------------------------------------------------------
 */

#ifndef RF_DRAW_H
#define RF_DRAW_H

#include <stdint.h>

/*
 * 0xRRGGBBAA -- the form config.h writes a colour in, shared byte for byte
 * with the Wii build -- split into the three bytes a primitive wants.
 *
 * The ALPHA BYTE IS DROPPED, and this is the one place the two consoles
 * genuinely cannot match. The PS1 has no per-pixel alpha: it has four fixed
 * blend modes and a single bit per primitive saying whether to use the
 * current one. So an arbitrary alpha cannot be honoured, and the only colour
 * in config.h that carries a meaningful one is COL_VEIL. draw_veil() is where
 * that is dealt with, and it says what it actually does.
 */
void draw_rgb(unsigned rgba, uint8_t *r, uint8_t *g, uint8_t *b);

/* A filled rectangle. Negative or zero extents draw nothing rather than
 * wrapping into a 65535-wide primitive, which is what passing a negative w to
 * the GPU's unsigned width field would otherwise do. */
void draw_rect(int x, int y, int w, int h, unsigned rgba);

/* A one-pixel outline, as four thin filled rectangles. The GPU has a line
 * primitive, but four TILEs are the same cost and cannot be caught out by the
 * off-by-one at the corners that LINE_F2's endpoint rules invite. */
void draw_rect_outline(int x, int y, int w, int h, unsigned rgba);

/*
 * A filled disc, as horizontal spans.
 *
 * No libm and no GTE: the half-width of each span comes from an integer
 * square root written in this file. At this game's radii -- a pickup is 4
 * pixels -- that is nine spans and a handful of multiplies, which is cheaper
 * than any cleverer method and obviously correct, which matters more.
 */
void draw_disc(int cx, int cy, int r, unsigned rgba);

/*
 * The full-screen wash the pause screen draws the frozen game under.
 *
 * HALF, NOT 59%. config.h's COL_VEIL is black at alpha 0x96, which is 59% on
 * a console with real alpha. This one has four blend modes and the nearest is
 * an even 50% mix, so that is what this does -- a slightly lighter veil than
 * the Wii's, and the closest the hardware offers rather than a number
 * invented to look like a match.
 *
 * It sets the blend mode itself with a DR_TPAGE rather than relying on
 * whatever the last textured primitive left behind, so the veil looks the
 * same no matter what was drawn before it.
 */
void draw_veil(unsigned rgba);

#endif /* RF_DRAW_H */
