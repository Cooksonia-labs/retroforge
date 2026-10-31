/*
 * hud.h -- everything drawn on screen, on the PlayStation 1.
 *
 * The same five functions templates/top-down/source/hud.h declares, with the
 * same split of responsibility: this file is the pixels, main.c is the rules.
 * Reskinning means editing this file and the colours in config.h; changing
 * how it plays means editing main.c and the numbers in config.h.
 *
 * All of it needs the GPU, so none of it is in `make test` -- which is why
 * the root Makefile's tdps1_ group compiles the game logic and leaves this
 * out, exactly as the Wii group leaves the Wii's hud.c out.
 */

#ifndef RF_HUD_H
#define RF_HUD_H

#include "run.h"

/* The arena, the pickups, the enemies, the player and the HUD band: the live
 * game. PAUSED draws it too, frozen, under a veil. */
void hud_draw_world(const Run *r);

/* "STAGE 4" over the world for the first moments of a stage. */
void hud_draw_banner(const Run *r);

void hud_draw_title(const Run *r);
void hud_draw_paused(const Run *r);
void hud_draw_ending(const Run *r);

#endif /* RF_HUD_H */
