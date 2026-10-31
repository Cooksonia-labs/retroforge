#include "hud.h"

#include <stddef.h>
#include <stdio.h>

#include "draw.h"
#include "text.h"

/*
 * ---------------------------------------------------------------------------
 * THIRTY CHARACTERS IS THE CONSTRAINT THAT SHAPES THIS WHOLE FILE.
 *
 * The screen is 240 pixels wide and a glyph is 8 pixels, so a line holds 30
 * characters at scale 1 and 15 at scale 2. The Wii has 80 and 40 on a screen
 * two and a half times wider, which is why this is a re-layout rather than
 * the Wii's coordinates divided by three: text does not scale with the
 * playfield. An 8-pixel glyph is 8 pixels on every console because it has to
 * stay legible, not stay proportional.
 *
 * Two consequences, both deliberate:
 *
 *   - The HUD band is 20 pixels, not 48/3=16, because two rows of 8-pixel
 *     text plus padding do not fit in 16.
 *   - BEST is gone from the in-game band. Four columns of numbers do not fit
 *     across 240 pixels without abbreviating them into things like "S 1250",
 *     and a score nobody can read is worse than a score shown on the title
 *     and ending screens, where there is room for it.
 *
 * Every string below is counted against 30. Changing one means counting
 * again -- a line that overruns is not clipped into neatness, it collides
 * with the column beside it.
 * ---------------------------------------------------------------------------
 */

/* Layout rather than feel, so these live here and not in config.h. */
#define EDGE 2           /* inset from the screen edge for HUD text */
#define ROW_TOP 2        /* first HUD row's baseline */
#define ROW_BOTTOM 11    /* second HUD row's baseline */
#define BOSS_BAR_X 40.0f /* the boss HP bar, which replaces STAGE n/n */
#define BOSS_BAR_W 120.0f
#define BOSS_BAR_H 6.0f
#define BOSS_BAR_Y 12.0f
#define LIFE_PIP 6.0f
#define LIFE_PIP_GAP 8.0f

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

        /*
         * A dark core, so an enemy reads as a thing with a front rather than
         * as a flat square.
         *
         * An ordinary enemy is 8 pixels here against the Wii's 24, so the
         * Wii's 0.3/0.4 proportions would put a 3-pixel core inside an
         * 8-pixel box and leave a 2-pixel border that reads as noise. A
         * 2-pixel inset with whatever is left in the middle keeps the shape
         * legible at this size and still scales up for the 17-pixel boss.
         */
        if (b.w > 5.0f && b.h > 5.0f) {
            draw_rect(b.x + 2.0f, b.y + 2.0f, b.w - 4.0f, b.h - 4.0f,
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
    /* 2 rather than the Wii's 7, for the same reason the enemy core is: the
     * player's box is 9 pixels, not 26. */
    draw_rect(b.x + 2.0f, b.y + 2.0f, b.w - 4.0f, b.h - 4.0f, COL_BACKGROUND);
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
     * remaining -- three columns that have been counted so they cannot
     * collide. */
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
        text_draw_centred(SCREEN_WIDTH / 2, SCREEN_HEIGHT - 10, COL_WARN, 1,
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
        text_draw_centred(SCREEN_WIDTH / 2, SCREEN_HEIGHT / 2 - 8, COL_DANGER,
                          2, "BOSS");
    } else {
        text_draw_centred(SCREEN_WIDTH / 2, SCREEN_HEIGHT / 2 - 8, COL_TEXT, 2,
                          "STAGE %d", r->spec.stage);
    }
}

void hud_draw_title(const Run *r)
{
    draw_clear(COL_BACKGROUND);

    /* GAME_TITLE at scale 2 is 12 characters of 16 pixels: 192 of the 240
     * available. A longer title would need scale 1. */
    text_draw_centred(SCREEN_WIDTH / 2, 18, COL_TEXT, 2, GAME_TITLE);

    text_draw_centred(SCREEN_WIDTH / 2, 44, COL_DIM, 1, "%d STAGES  %d LIVES",
                      STAGE_COUNT, LIVES_START);
    text_draw_centred(SCREEN_WIDTH / 2, 54, COL_DIM, 1, "A BOSS EVERY %d",
                      BOSS_EVERY);

    /* Scale 1, not the Wii's 2: "PRESS A TO START" at scale 2 would be 256
     * pixels on a 240-pixel screen. The accent colour carries the emphasis
     * instead of the size. */
    text_draw_centred(SCREEN_WIDTH / 2, 72, COL_ACCENT, 1, "PRESS A TO START");

    /* Split across two lines where the Wii had one: "COLLECT THE SCRAP DODGE
     * EVERYTHING ELSE" is 41 characters and 30 is the budget. */
    text_draw_centred(SCREEN_WIDTH / 2, 92, COL_TEXT, 1, "COLLECT THE SCRAP");
    text_draw_centred(SCREEN_WIDTH / 2, 102, COL_TEXT, 1,
                      "DODGE EVERYTHING ELSE");
    text_draw_centred(SCREEN_WIDTH / 2, 112, COL_TEXT, 1,
                      "EACH PICKUP HITS THE BOSS");

    /* No "nunchuk found" branch to make: this console has a D-pad and that is
     * the whole input story. pad.c says why. */
    text_draw_centred(SCREEN_WIDTH / 2, 128, COL_DIM, 1, "D-PAD MOVES");

    /*
     * Honest about persistence rather than quiet about it.
     *
     * The Wii writes to an SD card and says so; this template has no
     * cartridge-SRAM code, so a best score survives until the power goes off
     * and the screen says exactly that. The alternative -- showing BEST with
     * no qualifier -- would read as a saved score and be wrong every time the
     * player came back.
     */
    if (r->best_score > 0) {
        text_draw_centred(SCREEN_WIDTH / 2, 144, COL_WARN, 1, "SESSION BEST %d",
                          r->best_score);
    } else {
        text_draw_centred(SCREEN_WIDTH / 2, 144, COL_DANGER, 1,
                          "NO SAVE ON THIS CART");
    }
}

void hud_draw_paused(const Run *r)
{
    hud_draw_world(r);
    draw_veil(COL_VEIL);

    text_draw_centred(SCREEN_WIDTH / 2, 40, COL_TEXT, 2, "PAUSED");
    text_draw_centred(SCREEN_WIDTH / 2, 66, COL_ACCENT, 1, "START TO RESUME");
    text_draw_centred(SCREEN_WIDTH / 2, 78, COL_ACCENT, 1,
                      "SELECT ENDS THE RUN");

    /* Where the Wii prints the save path. There is nowhere to print, so it
     * prints why. */
    text_draw_centred(SCREEN_WIDTH / 2, 100, COL_DANGER, 1,
                      "SCORES ARE NOT SAVED");

    text_draw_centred(SCREEN_WIDTH / 2, 120, COL_DIM, 1, "FPS %d", r->fps);
}

void hud_draw_ending(const Run *r)
{
    draw_clear(COL_BACKGROUND);

    if (r->won) {
        text_draw_centred(SCREEN_WIDTH / 2, 24, COL_ACCENT, 2, "VICTORY");
        text_draw_centred(SCREEN_WIDTH / 2, 50, COL_TEXT, 1,
                          "ALL %d STAGES CLEARED", STAGE_COUNT);
    } else {
        text_draw_centred(SCREEN_WIDTH / 2, 24, COL_DANGER, 2, "GAME OVER");
        text_draw_centred(SCREEN_WIDTH / 2, 50, COL_TEXT, 1,
                          "REACHED STAGE %d OF %d", r->spec.stage, STAGE_COUNT);
    }

    text_draw_centred(SCREEN_WIDTH / 2, 70, COL_TEXT, 2, "SCORE %d", r->score);

    if (r->best_score > r->score) {
        text_draw_centred(SCREEN_WIDTH / 2, 100, COL_DIM, 1, "SESSION BEST %d",
                          r->best_score);
    } else {
        text_draw_centred(SCREEN_WIDTH / 2, 100, COL_WARN, 1,
                          "BEST OF THIS SESSION");
    }

    text_draw_centred(SCREEN_WIDTH / 2, 124, COL_DIM, 1, "A FOR TITLE");
}
