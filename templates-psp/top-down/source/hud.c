#include "hud.h"

#include <stddef.h>
#include <stdio.h>

#include "draw.h"
#include "text.h"

/*
 * ---------------------------------------------------------------------------
 * SIXTY CHARACTERS A LINE, WHICH IS WHY THIS IS NEARLY THE WII'S LAYOUT.
 *
 * The screen is 480 pixels and a glyph is 8, so a line holds 60 characters at
 * scale 1 and 30 at scale 2. The Wii has 80 and 40. The GBA has 30 and 15 --
 * and that halving is what forced its HUD to drop a column and split two of
 * its sentences across extra lines.
 *
 * Here almost nothing had to move. The band keeps all four columns the Wii
 * has, including BEST, and every sentence on the title screen fits as written.
 * The coordinates are the Wii's scaled by the same 0.567 as the geometry,
 * except where an 8-pixel glyph does not scale and the row spacing had to stay
 * 8-pixel-shaped.
 *
 * Every string below is still counted against 60. A line that overruns is not
 * clipped into neatness -- it collides with the column beside it.
 * ---------------------------------------------------------------------------
 */

/* Layout rather than feel, so these live here and not in config.h. */
#define EDGE 6        /* inset from the screen edge for HUD text */
#define ROW_TOP 4     /* first HUD row's baseline */
#define ROW_BOTTOM 16 /* second HUD row's baseline */
#define BOSS_BAR_W 110.0f
#define BOSS_BAR_H 8.0f
#define BOSS_BAR_Y 17.0f
#define LIFE_PIP 7.0f
#define LIFE_PIP_GAP 10.0f

static void draw_arena(const Run *r)
{
    const Rect a = r->arena;

    draw_rect(a.x, a.y, a.w, a.h, COL_ARENA_FLOOR);
    /* An outline, so the wall the player is clamped against is somewhere they
     * can see rather than somewhere they discover. */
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

        /* A dark core, so an enemy reads as a thing with a front rather than a
         * flat square. The Wii's 0.3/0.4 proportions work at this size -- an
         * ordinary enemy is 14 pixels, not the GBA's 8 -- so unlike that port
         * this keeps the original arithmetic rather than a fixed inset. */
        draw_rect(b.x + b.w * 0.3f, b.y + b.h * 0.3f, b.w * 0.4f, b.h * 0.4f,
                  COL_BACKGROUND);
    }
}

static void draw_player(const Run *r)
{
    const Rect b = sprite_bounds(&r->player);

    /* Flashing while hurt, so invulnerability is visible rather than something
     * the player has to infer from not dying. */
    const unsigned colour =
        (r->hurt > 0 && (r->hurt / 5) % 2 == 0) ? COL_PLAYER_HURT : COL_PLAYER;

    draw_rect(b.x, b.y, b.w, b.h, colour);
    /* 4, where the Wii uses 7 on a 26-pixel box: the same proportion on a
     * 15-pixel one. */
    draw_rect(b.x + 4.0f, b.y + 4.0f, b.w - 8.0f, b.h - 8.0f, COL_BACKGROUND);
}

static void draw_hud_band(const Run *r)
{
    draw_rect(0.0f, 0.0f, (float) SCREEN_WIDTH, HUD_HEIGHT, COL_HUD_PANEL);

    text_draw(EDGE, ROW_TOP, COL_TEXT, 1, "SCORE %d", r->score);
    text_draw(EDGE, ROW_BOTTOM, COL_DIM, 1, "BEST %d", r->best_score);

    if (r->spec.is_boss) {
        text_draw_centred(SCREEN_WIDTH / 2, ROW_TOP, COL_DANGER, 1,
                          "BOSS STAGE");

        const Enemy *boss = run_find_boss(r);
        if (boss != NULL && boss->max_hp > 0) {
            const float x = ((float) SCREEN_WIDTH - BOSS_BAR_W) / 2.0f;
            const float filled =
                BOSS_BAR_W * (float) boss->hp / (float) boss->max_hp;

            draw_rect(x, BOSS_BAR_Y, BOSS_BAR_W, BOSS_BAR_H, COL_ARENA_EDGE);
            draw_rect(x, BOSS_BAR_Y, filled, BOSS_BAR_H, COL_DANGER);
        }
    } else {
        text_draw_centred(SCREEN_WIDTH / 2, ROW_TOP, COL_ACCENT, 1,
                          "STAGE %d / %d", r->spec.stage, STAGE_COUNT);
        text_draw_centred(SCREEN_WIDTH / 2, ROW_BOTTOM, COL_PICKUP, 1,
                          "LEFT %d", run_remaining(r));
    }

    const int seconds = run_seconds_left(r);
    char clock[16];

    /* Formatted first so it can be right-aligned: "TIME 7" and "TIME 70" are
     * different widths and it is the rendered one that has to end flush. */
    snprintf(clock, sizeof(clock), "TIME %d", seconds);
    text_draw(SCREEN_WIDTH - EDGE - text_width(clock, 1), ROW_TOP,
              seconds <= 10 ? COL_DANGER : COL_DIM, 1, "%s", clock);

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
        text_draw_centred(SCREEN_WIDTH / 2, SCREEN_HEIGHT / 2 - 12, COL_DANGER,
                          3, "BOSS");
    } else {
        text_draw_centred(SCREEN_WIDTH / 2, SCREEN_HEIGHT / 2 - 12, COL_TEXT, 3,
                          "STAGE %d", r->spec.stage);
    }
}

void hud_draw_title(const Run *r)
{
    draw_clear(COL_BACKGROUND);

    text_draw_centred(SCREEN_WIDTH / 2, 30, COL_TEXT, 2, GAME_TITLE);

    text_draw_centred(SCREEN_WIDTH / 2, 62, COL_DIM, 1,
                      "%d STAGES   A BOSS EVERY %d   %d LIVES", STAGE_COUNT,
                      BOSS_EVERY, LIVES_START);

    /* X rather than A: this console's affirmative button is Cross, and config.h
     * maps RF_BTN_A onto it. Telling a PSP player to press A would have them
     * looking for a button that is not there. */
    text_draw_centred(SCREEN_WIDTH / 2, 92, COL_ACCENT, 2, "PRESS X TO START");

    /* Both of these fit on one line here. The GBA had to split them. */
    text_draw_centred(SCREEN_WIDTH / 2, 124, COL_TEXT, 1,
                      "COLLECT THE SCRAP   DODGE EVERYTHING ELSE");
    text_draw_centred(SCREEN_WIDTH / 2, 140, COL_TEXT, 1,
                      "ON A BOSS STAGE EACH PICKUP HITS THE BOSS");

    /* No stick branch to make: pad.c reports none, deliberately. */
    text_draw_centred(SCREEN_WIDTH / 2, 168, COL_DIM, 1, "D-PAD MOVES");

    /*
     * Honest about persistence rather than quiet about it.
     *
     * The game runs FROM a memory stick, so a player could reasonably expect
     * it to save to one. There is no save code in this template, so a best
     * score lasts until the power goes off and the screen says exactly that.
     */
    if (r->best_score > 0) {
        text_draw_centred(SCREEN_WIDTH / 2, 196, COL_WARN, 1,
                          "SESSION BEST %d  ON STAGE %d", r->best_score,
                          r->best_stage);
    } else {
        text_draw_centred(SCREEN_WIDTH / 2, 196, COL_DANGER, 1,
                          "SCORES ARE NOT SAVED TO THE STICK");
    }

    /* The only one of the three new consoles with somewhere to quit TO. main.c
     * installs the exit callback that makes this true. */
    text_draw_centred(SCREEN_WIDTH / 2, 230, COL_DIM, 1,
                      "HOME RETURNS TO THE PSP MENU");
}

void hud_draw_paused(const Run *r)
{
    hud_draw_world(r);
    draw_veil(COL_VEIL);

    text_draw_centred(SCREEN_WIDTH / 2, 70, COL_TEXT, 3, "PAUSED");
    text_draw_centred(SCREEN_WIDTH / 2, 112, COL_ACCENT, 1, "START RESUMES");
    text_draw_centred(SCREEN_WIDTH / 2, 128, COL_ACCENT, 1,
                      "SELECT ENDS THE RUN");

    /* Where the Wii prints the save path. There is nowhere to print, so it
     * prints why. */
    text_draw_centred(SCREEN_WIDTH / 2, 160, COL_DANGER, 1,
                      "SCORES ARE NOT SAVED");

    text_draw_centred(SCREEN_WIDTH / 2, 190, COL_DIM, 1, "FPS %d", r->fps);
}

void hud_draw_ending(const Run *r)
{
    draw_clear(COL_BACKGROUND);

    if (r->won) {
        text_draw_centred(SCREEN_WIDTH / 2, 40, COL_ACCENT, 3, "VICTORY");
        text_draw_centred(SCREEN_WIDTH / 2, 86, COL_TEXT, 1,
                          "ALL %d STAGES CLEARED", STAGE_COUNT);
    } else {
        text_draw_centred(SCREEN_WIDTH / 2, 40, COL_DANGER, 3, "GAME OVER");
        text_draw_centred(SCREEN_WIDTH / 2, 86, COL_TEXT, 1,
                          "REACHED STAGE %d OF %d", r->spec.stage, STAGE_COUNT);
    }

    text_draw_centred(SCREEN_WIDTH / 2, 112, COL_TEXT, 2, "SCORE %d", r->score);

    if (r->best_score > r->score) {
        text_draw_centred(SCREEN_WIDTH / 2, 150, COL_DIM, 1, "SESSION BEST %d",
                          r->best_score);
    } else {
        text_draw_centred(SCREEN_WIDTH / 2, 150, COL_WARN, 1,
                          "BEST OF THIS SESSION");
    }

    text_draw_centred(SCREEN_WIDTH / 2, 200, COL_DIM, 1, "X FOR TITLE");
    text_draw_centred(SCREEN_WIDTH / 2, 220, COL_DIM, 1,
                      "HOME RETURNS TO THE PSP MENU");
}
