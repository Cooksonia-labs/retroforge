#include "hud.h"

#include <stddef.h>
#include <stdio.h>

#include "draw.h"
#include "text.h"

/*
 * ---------------------------------------------------------------------------
 * FORTY COLUMNS, AND THE SAME SCREEN AS THE PLAYSTATION.
 *
 * 320 pixels wide at 8 pixels a glyph is 40 characters, and 20 at scale 2 --
 * exactly what templates-ps1 has, because it is exactly the same resolution.
 * The Wii has 80 and 40 on a screen twice as wide; the GBA has 30 and 15.
 *
 * So the layout constants below are the PlayStation's, and where this file
 * differs from that one the difference is about the API rather than the
 * geometry: this tree uses the float-coordinate draw contract that
 * templates-gba and templates-genesis share, so there is no px() rounding
 * helper and the outline is draw_frame rather than draw_rect_outline.
 *
 * NOTHING HERE SNAPS TO A GRID, unlike the Mega Drive's. This console has a
 * real framebuffer, so a rectangle lands where it is put and the arena
 * margin can be an odd number.
 *
 * Every string below is counted against 32, which is 256 pixels at 8 a
 * glyph and the NARROWEST text column of the seven consoles. Changing one
 * means counting again -- a line that overruns is not clipped into neatness,
 * it collides with the column beside it.
 *
 * ---------------------------------------------------------------------------
 * THE VERTICAL LAYOUT IS CONVERTED, NOT REWRITTEN.
 *
 * This file arrived from templates-n64, whose panels are placed on a 240-tall
 * screen with absolute coordinates. This screen is 192 tall, and 192/240 is
 * exactly 0.8 -- the same factor the horizontal axis needs, since 256/320 is
 * also 0.8. So every absolute Y below goes through Y() rather than being
 * hand-picked, which keeps the thirty of them consistent with each other and
 * makes the conversion one reviewable line instead of thirty.
 *
 * Y() is integer arithmetic with the multiply first on purpose: written the
 * other way round, SCREEN_HEIGHT / 240 is 0 and every panel collapses onto
 * the top row.
 * ---------------------------------------------------------------------------
 */

#define Y(v) ((int) ((v) * SCREEN_HEIGHT / 240))

/* Layout rather than feel, so these live here and not in config.h. */
#define EDGE 6           /* inset from the screen edge, matching ARENA_MARGIN */
#define ROW_TOP 3        /* first HUD row's baseline  */
#define ROW_BOTTOM 13    /* second HUD row's baseline */
#define BOSS_BAR_X 48.0f /* the boss HP bar, which replaces STAGE n/n */
#define BOSS_BAR_W 136.0f
#define BOSS_BAR_H 6.0f
#define BOSS_BAR_Y 14.0f
#define LIFE_PIP 6.0f
#define LIFE_PIP_GAP 8.0f

/* How far inside a box its darker core sits. 2, as on the GBA, where the Wii
 * uses 7 and the N64 3: the player's box is 10 pixels here, so 2 leaves a
 * 6-pixel core and a ring still thick enough to read at this size. */
#define CORE_INSET 2.0f

static void draw_arena(const Run *r)
{
    const Rect a = r->arena;

    draw_rect(a.x, a.y, a.w, a.h, COL_ARENA_FLOOR);
    /* An outline, so the wall the player is clamped against is somewhere
     * they can see rather than somewhere they discover. */
    draw_frame(a.x, a.y, a.w, a.h, COL_ARENA_EDGE);
}

static void draw_pickups(const Run *r)
{
    for (int i = 0; i < PICKUPS_ON_SCREEN; i++) {
        if (!r->pickups[i].active) {
            continue;
        }
        const Rect b = sprite_bounds(&r->pickups[i].body);

        draw_disc(b.x + b.w * 0.5f, b.y + b.h * 0.5f, b.w * 0.5f, COL_PICKUP);
    }
}

static void draw_enemies(const Run *r)
{
    for (int i = 0; i < MAX_ENEMY_SLOTS; i++) {
        const Enemy *e = &r->enemies[i];

        if (!e->alive) {
            continue;
        }

        const Rect b = sprite_bounds(&e->body);

        draw_rect(b.x, b.y, b.w, b.h, enemy_colour(e));

        /* A dark core, so an enemy reads as a thing with a front rather than
         * as a flat square. The guard keeps a core out of anything too small
         * to hold one with a ring still visible around it. */
        if (b.w > 7.0f && b.h > 7.0f) {
            draw_rect(b.x + CORE_INSET, b.y + CORE_INSET,
                      b.w - (CORE_INSET * 2.0f), b.h - (CORE_INSET * 2.0f),
                      COL_BACKGROUND);
        }
    }
}

static void draw_player(const Run *r)
{
    const Rect b = sprite_bounds(&r->player);

    /* Flashing while hurt, so invulnerability is visible rather than
     * something the player has to infer from not dying. */
    const unsigned colour =
        (r->hurt > 0 && (r->hurt / 5) % 2 == 0) ? COL_PLAYER_HURT : COL_PLAYER;

    draw_rect(b.x, b.y, b.w, b.h, colour);
    draw_rect(b.x + CORE_INSET, b.y + CORE_INSET, b.w - (CORE_INSET * 2.0f),
              b.h - (CORE_INSET * 2.0f), COL_BACKGROUND);
}

static void draw_hud_band(const Run *r)
{
    draw_rect(0.0f, 0.0f, (float) SCREEN_WIDTH, HUD_HEIGHT, COL_HUD_PANEL);

    /* Top row: the score on the left, the clock right-aligned. */
    text_draw(EDGE, ROW_TOP, COL_TEXT, 1, "SCORE %d", r->score);

    const int seconds = run_seconds_left(r);
    char clock[12];

    /* Formatted first so it can be right-aligned: "TIME 7" and "TIME 70" are
     * different widths and it is the rendered one that has to end flush. */
    snprintf(clock, sizeof(clock), "TIME %d", seconds);
    text_draw(SCREEN_WIDTH - EDGE - text_width(clock, 1), ROW_TOP,
              seconds <= 10 ? COL_DANGER : COL_DIM, 1, "%s", clock);

    /* Bottom row: what this stage is, how much of it is left, and the lives
     * remaining -- three columns counted so they cannot collide. */
    if (r->spec.is_boss) {
        text_draw(EDGE, ROW_BOTTOM, COL_DANGER, 1, "BOSS");

        const Enemy *boss = run_find_boss(r);
        if (boss != NULL && boss->max_hp > 0) {
            const float filled =
                BOSS_BAR_W * (float) boss->hp / (float) boss->max_hp;

            draw_rect(BOSS_BAR_X, BOSS_BAR_Y, BOSS_BAR_W, BOSS_BAR_H,
                      COL_ARENA_EDGE);
            draw_rect(BOSS_BAR_X, BOSS_BAR_Y, filled, BOSS_BAR_H, COL_DANGER);
        }
    } else {
        text_draw(EDGE, ROW_BOTTOM, COL_ACCENT, 1, "STAGE %d/%d", r->spec.stage,
                  STAGE_COUNT);
        text_draw_centred(SCREEN_WIDTH / 2, ROW_BOTTOM, COL_PICKUP, 1,
                          "LEFT %d", run_remaining(r));
    }

    for (int i = 0; i < r->lives; i++) {
        const float x = (float) SCREEN_WIDTH - EDGE - LIFE_PIP -
                        (float) (r->lives - 1 - i) * LIFE_PIP_GAP;

        draw_rect(x, (float) ROW_BOTTOM, LIFE_PIP, LIFE_PIP, COL_WARN);
    }

    const int multiplier = run_multiplier(r);
    if (multiplier > 1) {
        text_draw_centred(SCREEN_WIDTH / 2, SCREEN_HEIGHT - 14, COL_WARN, 1,
                          "STREAK x%d", multiplier);
    }
}

void hud_draw_world(const Run *r)
{
    draw_clear(COL_BACKGROUND);
    draw_arena(r);
    draw_pickups(r);
    draw_enemies(r);
    draw_player(r);
    draw_hud_band(r);
}

void hud_draw_banner(const Run *r)
{
    if (r->banner <= 0) {
        return;
    }

    if (r->spec.is_boss) {
        text_draw_centred(SCREEN_WIDTH / 2, (SCREEN_HEIGHT / 2) - 8, COL_DANGER,
                          2, "BOSS");
    } else {
        text_draw_centred(SCREEN_WIDTH / 2, (SCREEN_HEIGHT / 2) - 8, COL_TEXT,
                          2, "STAGE %d", r->spec.stage);
    }
}

void hud_draw_title(const Run *r)
{
    draw_clear(COL_BACKGROUND);

    /* GAME_TITLE at scale 2 is 12 characters of 16 pixels: 192 of the 320
     * available. A title up to 20 characters still fits. */
    text_draw_centred(SCREEN_WIDTH / 2, Y(30), COL_TEXT, 2, GAME_TITLE);

    text_draw_centred(SCREEN_WIDTH / 2, Y(70), COL_DIM, 1,
                      "%d STAGES  %d LIVES", STAGE_COUNT, LIVES_START);
    text_draw_centred(SCREEN_WIDTH / 2, Y(84), COL_DIM, 1, "A BOSS EVERY %d",
                      BOSS_EVERY);

    /*
     * SCALE 1 HERE, WHERE THE N64 AND MEGA DRIVE USE 2, AND THE ARITHMETIC IS
     * WHY. "PRESS A TO START" is 16 characters; at scale 2 that is 16 x 16 =
     * 256 pixels, which is EXACTLY this screen's width -- so it would touch
     * both edges with not one pixel of margin, and a slightly longer string
     * in a forged game would run straight off. 240-wide screens reject it
     * outright and 320-wide ones have room to spare; 256 is the width where
     * it fits precisely and still looks wrong.
     */
    text_draw_centred(SCREEN_WIDTH / 2, Y(110), COL_ACCENT, 1,
                      "PRESS A TO START");

    text_draw_centred(SCREEN_WIDTH / 2, Y(146), COL_TEXT, 1,
                      "COLLECT THE SCRAP");
    text_draw_centred(SCREEN_WIDTH / 2, Y(160), COL_TEXT, 1,
                      "DODGE EVERYTHING ELSE");
    text_draw_centred(SCREEN_WIDTH / 2, Y(174), COL_TEXT, 1,
                      "EACH PICKUP HITS THE BOSS");

    /*
     * "D-PAD MOVES", unconditionally, and the branch the N64 has is gone.
     *
     * That port tests r->stick_present because it is the one target besides
     * the Wii that reports one. A DS has no analogue stick, so the test would
     * be a branch with a constant condition -- and printing "STICK OR D-PAD"
     * on a console with no stick is the kind of inherited copy that survives
     * a port precisely because it still compiles.
     *
     * The touch screen is NOT advertised here either, because this template
     * does not read it: main.c's read_move() says why, and promising a
     * control the game ignores would be worse than saying nothing.
     */
    text_draw_centred(SCREEN_WIDTH / 2, Y(192), COL_DIM, 1, "D-PAD MOVES");

    /*
     * Honest about persistence rather than quiet about it. The Wii writes to
     * an SD card and says so; a DS saves to its own cartridge's chip and this
     * template ships no code to write one, so a best score survives until the
     * power goes off and the screen says exactly that.
     */
    if (r->best_score > 0) {
        text_draw_centred(SCREEN_WIDTH / 2, Y(214), COL_WARN, 1,
                          "SESSION BEST %d", r->best_score);
    } else {
        text_draw_centred(SCREEN_WIDTH / 2, Y(214), COL_DANGER, 1,
                          "NO CONTROLLER PAK SAVE");
    }
}

void hud_draw_paused(const Run *r)
{
    hud_draw_world(r);
    draw_veil(COL_VEIL);

    text_draw_centred(SCREEN_WIDTH / 2, Y(60), COL_TEXT, 2, "PAUSED");
    text_draw_centred(SCREEN_WIDTH / 2, Y(100), COL_ACCENT, 1,
                      "START TO RESUME");
    text_draw_centred(SCREEN_WIDTH / 2, Y(114), COL_ACCENT, 1,
                      "SELECT ENDS THE RUN");

    /* Where the Wii prints the save path. There is nowhere to print, so it
     * prints why. */
    text_draw_centred(SCREEN_WIDTH / 2, Y(146), COL_DANGER, 1,
                      "SCORES ARE NOT SAVED");

    text_draw_centred(SCREEN_WIDTH / 2, Y(180), COL_DIM, 1, "FPS %d", r->fps);
}

void hud_draw_ending(const Run *r)
{
    draw_clear(COL_BACKGROUND);

    if (r->won) {
        text_draw_centred(SCREEN_WIDTH / 2, Y(40), COL_ACCENT, 2, "VICTORY");
        text_draw_centred(SCREEN_WIDTH / 2, Y(80), COL_TEXT, 1,
                          "ALL %d STAGES CLEARED", STAGE_COUNT);
    } else {
        text_draw_centred(SCREEN_WIDTH / 2, Y(40), COL_DANGER, 2, "GAME OVER");
        text_draw_centred(SCREEN_WIDTH / 2, Y(80), COL_TEXT, 1,
                          "REACHED STAGE %d OF %d", r->spec.stage, STAGE_COUNT);
    }

    text_draw_centred(SCREEN_WIDTH / 2, Y(110), COL_TEXT, 2, "SCORE %d",
                      r->score);

    if (r->best_score > r->score) {
        text_draw_centred(SCREEN_WIDTH / 2, Y(150), COL_DIM, 1,
                          "SESSION BEST %d", r->best_score);
    } else {
        text_draw_centred(SCREEN_WIDTH / 2, Y(150), COL_WARN, 1,
                          "BEST OF THIS SESSION");
    }

    text_draw_centred(SCREEN_WIDTH / 2, Y(186), COL_DIM, 1, "A FOR TITLE");
}
