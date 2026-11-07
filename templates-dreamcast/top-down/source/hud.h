/*
 * hud.h -- everything drawn on screen.
 *
 * Split out of main.c so that file is the rules and these are the pixels.
 * Reskinning means editing hud.c and the colours in config.h; changing how it
 * plays means editing main.c and the numbers in config.h.
 *
 * Per-target and not staged from templates/top-down: every function here
 * draws, and drawing is the half of this game that each console does
 * differently.
 */

#ifndef TOP_DOWN_HUD_H
#define TOP_DOWN_HUD_H

#include "run.h"

void hud_draw_world(const Run *r);
void hud_draw_banner(const Run *r);
void hud_draw_title(const Run *r);
void hud_draw_paused(const Run *r);
void hud_draw_ending(const Run *r);

#endif /* TOP_DOWN_HUD_H */
