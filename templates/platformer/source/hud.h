/*
 * hud.h -- everything drawn on screen.
 *
 * Split out of main.c so that file is the rules and these are the pixels.
 * Reskinning the template means editing this file and the colours in
 * config.h; changing how it plays means editing main.c and the numbers in
 * config.h. Keeping that line clean is most of what makes a template worth
 * copying.
 *
 * All of it needs GRRLIB, so none of it is in `make test`.
 */

#ifndef PLATFORMER_HUD_H
#define PLATFORMER_HUD_H

#include "run.h"

/* The level, the player, the boss and the HUD band: the live game. PAUSED
 * draws it too, frozen, under a veil. */
void hud_draw_world(const Run *r);

/* "LEVEL 3" over the world for the first moments of a level. */
void hud_draw_banner(const Run *r);

void hud_draw_title(const Run *r);
void hud_draw_paused(const Run *r);
void hud_draw_ending(const Run *r);

#endif /* PLATFORMER_HUD_H */
