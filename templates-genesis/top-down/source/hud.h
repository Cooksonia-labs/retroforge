/*
 * hud.h -- everything drawn on screen.
 *
 * Split out of main.c so that file is the rules and these are the pixels.
 * Reskinning means editing hud.c and the colours in config.h; changing how it
 * plays means editing main.c and the numbers in config.h.
 *
 * Per-target and not staged from templates/top-down, unlike run.h and the
 * five headers beside it: every function here draws, and drawing is the half
 * of this game that each console does differently. On this console it is also
 * where the 8-pixel tile grid shows -- see the note at the top of hud.c.
 */

#ifndef TOP_DOWN_HUD_H
#define TOP_DOWN_HUD_H

#include "run.h"

/* The arena, the pickups, the enemies, the player and the HUD band: the live
 * game. PAUSED draws it too, frozen, under a veil. */
void hud_draw_world(const Run *r);

/* "STAGE 4" over the world for the first moments of a stage. */
void hud_draw_banner(const Run *r);

void hud_draw_title(const Run *r);
void hud_draw_paused(const Run *r);
void hud_draw_ending(const Run *r);

#endif /* TOP_DOWN_HUD_H */
