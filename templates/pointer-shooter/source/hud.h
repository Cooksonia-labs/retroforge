/*
 * hud.h -- everything drawn on screen.
 *
 * Split out of main.c so that file is the rules and these are the pixels.
 * Reskinning a template means editing this file and the colours in
 * config.h; changing how it plays means editing main.c and the numbers in
 * config.h. Keeping that line clean is most of what makes a template worth
 * copying.
 *
 * All of it needs GRRLIB, so none of it is in `make test`.
 */

#ifndef POINTER_SHOOTER_HUD_H
#define POINTER_SHOOTER_HUD_H

#include "run.h"

/* The arena, the targets, the HUD band and the crosshair: the live game.
 * PAUSED draws it too, frozen, under a veil. */
void hud_draw_field(const Run *r);

/* "WAVE 7" over the field for the first moments of a wave. */
void hud_draw_banner(const Run *r);

void hud_draw_title(const Run *r);
void hud_draw_paused(const Run *r);
void hud_draw_ending(const Run *r);

#endif /* POINTER_SHOOTER_HUD_H */
