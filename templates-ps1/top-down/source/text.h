/*
 * text.h -- drawing words, on the PlayStation 1.
 *
 * The PS1 half of templates/common/text.h. Same four calls, same bundled
 * font, same job: a game gets text without shipping any asset, because the
 * glyphs are compiled in from templates/common/font8x8.c and built into a
 * texture at startup.
 *
 *     text_init();                               // once, after gpu_init()
 *     text_draw(6, 3, COL_TEXT, 1, "SCORE %d", score);
 *     text_draw_centred(SCREEN_W / 2, 60, COL_ACCENT, 2, "PRESS X TO START");
 *
 * There is no text_exit(). The Wii's frees a GRRLIB texture; this one's
 * atlas is a fixed region of VRAM that nothing else ever claims, so there is
 * nothing to release and a function that did nothing would only invite
 * someone to wonder what it was for.
 *
 * ---------------------------------------------------------------------------
 * INTEGER SCALES, 1 2 OR 3, NOT AN f32
 *
 * The Wii takes a float scale and GRRLIB resamples. Here a glyph is a quad
 * with integer corners, so a scale of 1.5 would land half its edges between
 * pixels and shimmer differently on each character. The three scales this
 * game actually uses are the three it is given, and anything else is clamped
 * rather than silently rounded -- see text.c.
 *
 * WHAT FITS, which matters far more at 320 pixels than at 640:
 *
 *     scale 1   8 px/char    40 characters
 *     scale 2  16 px/char    20 characters
 *     scale 3  24 px/char    13 characters
 *
 * Two of the Wii title screen's lines are 41 characters and do not fit at
 * any scale; hud.c splits them rather than letting them run off the edge.
 * ---------------------------------------------------------------------------
 */

#ifndef RF_TEXT_H
#define RF_TEXT_H

#include <stdbool.h>

/*
 * Builds the font atlas in VRAM. Returns false only if the upload could not
 * be verified, in which case every call below is a safe no-op -- a game with
 * no text still plays, and a crash in a text routine during a boss fight is
 * a worse outcome than a silent HUD.
 */
bool text_init(void);

/* Both take printf-style formats. Characters outside the font's ASCII 32..95
 * range are folded (lowercase to uppercase) or replaced with '?', never
 * passed through: the glyph index is an offset into the atlas and an
 * unfolded character would read past the glyphs into whatever VRAM follows
 * and draw it. */
void text_draw(int x, int y, unsigned rgba, int scale, const char *fmt, ...);
void text_draw_centred(int centre_x, int y, unsigned rgba, int scale,
                       const char *fmt, ...);

/* Width in pixels a string will occupy at the given scale. */
int text_width(const char *text, int scale);

/* Height of one line at the given scale. */
int text_height(int scale);

#endif /* RF_TEXT_H */
