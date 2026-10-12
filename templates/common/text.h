/*
 * text.h -- drawing words, wrapping GRRLIB_Printf with the bundled font.
 *
 * GRRLIB can render text but will not give you a font: GRRLIB_Printf needs a
 * tile-set texture you supply. text_init() builds one in memory from
 * font8x8.c, so a game gets text without shipping any asset.
 *
 *     text_init();                                  // once, after GRRLIB_Init
 *     text_draw(16, 16, RGBA(255,255,255,255), 1.0f, "SCORE %d", score);
 *     text_draw_centred(screen_w / 2, 120, col, 2.0f, "PRESS A TO START");
 *     text_exit();                                  // before GRRLIB_Exit
 */

#ifndef RETROFORGE_TEXT_H
#define RETROFORGE_TEXT_H

#include <grrlib.h>

/* Builds the font atlas. Returns false if the texture could not be created,
 * in which case the draw calls below are safe no-ops rather than crashes. */
bool text_init(void);

void text_exit(void);

/* Both take printf-style formats. Characters outside the font's ASCII 32..95
 * range are folded (lowercase to uppercase) or replaced, never passed
 * through -- GRRLIB_Printf indexes the atlas by character code and would
 * happily draw garbage from past its end. */
void text_draw(f32 x, f32 y, u32 colour, f32 scale, const char *fmt, ...);
void text_draw_centred(f32 centre_x, f32 y, u32 colour, f32 scale,
                       const char *fmt, ...);

/* Width in pixels a string will occupy at the given scale. */
f32 text_width(const char *text, f32 scale);

/* Height of one line at the given scale. */
f32 text_height(f32 scale);

#endif /* RETROFORGE_TEXT_H */
