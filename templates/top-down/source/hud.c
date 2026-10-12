#include "hud.h"

#include <stddef.h>
#include <grrlib.h>

#include "text.h"

/* Layout rather than feel, so these live here and not in config.h. */
#define BOSS_BAR_W 170.0f
#define BOSS_BAR_H 10.0f
#define LIFE_PIP 11.0f
#define LIFE_PIP_GAP 16.0f
#define RIGHT_COLUMN 150.0f

static void draw_arena(const Run *r)
{
    const Rect a = r->arena;

    GRRLIB_Rectangle(a.x, a.y, a.w, a.h, COL_ARENA_FLOOR, true);
    /* An outline, so the wall the player is clamped against is somewhere
     * they can see rather than somewhere they discover. */
    GRRLIB_Rectangle(a.x, a.y, a.w, a.h, COL_ARENA_EDGE, false);
}

static void draw_pickups(const Run *r)
{
    for (int i = 0; i < PICKUPS_ON_SCREEN; i++) {
        if (!r->pickups[i].active) {
            continue;
        }
        const Rect b = sprite_bounds(&r->pickups[i].body);

        GRRLIB_Circle(b.x + b.w * 0.5f, b.y + b.h * 0.5f, b.w * 0.5f,
                      COL_PICKUP, true);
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
        const u32 colour = enemy_colour(e);

        GRRLIB_Rectangle(b.x, b.y, b.w, b.h, colour, true);

        /* A dark core, so an enemy reads as a thing with a front rather
         * than as a flat square. */
        GRRLIB_Rectangle(b.x + b.w * 0.3f, b.y + b.h * 0.3f, b.w * 0.4f,
                         b.h * 0.4f, COL_BACKGROUND, true);
    }
}

static void draw_player(const Run *r)
{
    const Rect b = sprite_bounds(&r->player);

    /* Flashing while hurt, so invulnerability is visible rather than
     * something the player has to infer from not dying. */
    const u32 colour =
        (r->hurt > 0 && (r->hurt / 5) % 2 == 0) ? COL_PLAYER_HURT : COL_PLAYER;

    GRRLIB_Rectangle(b.x, b.y, b.w, b.h, colour, true);
    GRRLIB_Rectangle(b.x + 7.0f, b.y + 7.0f, b.w - 14.0f, b.h - 14.0f,
                     COL_BACKGROUND, true);
}

static void draw_hud_band(const Run *r)
{
    GRRLIB_Rectangle(0, 0, r->screen_w, HUD_HEIGHT, COL_HUD_PANEL, true);

    text_draw(12, 6, COL_TEXT, 1.0f, "SCORE %d", r->score);
    text_draw(12, 26, COL_DIM, 1.0f, "BEST %d", r->best_score);

    if (r->spec.is_boss) {
        text_draw_centred(r->screen_w / 2, 6, COL_DANGER, 1.0f, "BOSS STAGE");

        const Enemy *boss = run_find_boss(r);
        if (boss != NULL && boss->max_hp > 0) {
            const f32 x = (r->screen_w - BOSS_BAR_W) / 2.0f;
            const f32 filled = BOSS_BAR_W * (f32) boss->hp / (f32) boss->max_hp;

            GRRLIB_Rectangle(x, 26, BOSS_BAR_W, BOSS_BAR_H, COL_ARENA_EDGE,
                             true);
            GRRLIB_Rectangle(x, 26, filled, BOSS_BAR_H, COL_DANGER, true);
        }
    } else {
        text_draw_centred(r->screen_w / 2, 6, COL_ACCENT, 1.0f, "STAGE %d / %d",
                          r->spec.stage, STAGE_COUNT);
        text_draw_centred(r->screen_w / 2, 26, COL_PICKUP, 1.0f, "LEFT %d",
                          run_remaining(r));
    }

    const int seconds = run_seconds_left(r);
    text_draw(r->screen_w - RIGHT_COLUMN, 6,
              seconds <= 10 ? COL_DANGER : COL_DIM, 1.0f, "TIME %d", seconds);

    for (int i = 0; i < r->lives; i++) {
        GRRLIB_Rectangle(r->screen_w - RIGHT_COLUMN + (f32) i * LIFE_PIP_GAP,
                         26.0f, LIFE_PIP, LIFE_PIP, COL_WARN, true);
    }

    const int multiplier = run_multiplier(r);
    if (multiplier > 1) {
        text_draw_centred(r->screen_w / 2, r->screen_h - 26, COL_WARN, 1.0f,
                          "STREAK x%d", multiplier);
    }
}

void hud_draw_world(const Run *r)
{
    GRRLIB_FillScreen(COL_BACKGROUND);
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
        text_draw_centred(r->screen_w / 2, r->screen_h / 2 - 20, COL_DANGER,
                          3.0f, "BOSS");
    } else {
        text_draw_centred(r->screen_w / 2, r->screen_h / 2 - 20, COL_TEXT, 3.0f,
                          "STAGE %d", r->spec.stage);
    }
}

void hud_draw_title(const Run *r)
{
    GRRLIB_FillScreen(COL_BACKGROUND);

    text_draw_centred(r->screen_w / 2, 56, COL_TEXT, 3.0f, GAME_TITLE);
    text_draw_centred(r->screen_w / 2, 112, COL_DIM, 1.0f,
                      "%d STAGES   A BOSS EVERY %d   %d LIVES", STAGE_COUNT,
                      BOSS_EVERY, LIVES_START);

    text_draw_centred(r->screen_w / 2, 164, COL_ACCENT, 2.0f,
                      "PRESS A TO START");

    text_draw_centred(r->screen_w / 2, 218, COL_TEXT, 1.0f,
                      "COLLECT THE SCRAP   DODGE EVERYTHING ELSE");
    text_draw_centred(r->screen_w / 2, 242, COL_TEXT, 1.0f,
                      "ON A BOSS STAGE EACH PICKUP HITS THE BOSS");

    /* Which stick is live, so the player knows whether the nunchuk was
     * found rather than wondering why it does nothing. */
    if (r->stick_present) {
        text_draw_centred(r->screen_w / 2, 282, COL_ACCENT, 1.0f,
                          "NUNCHUK FOUND - STICK OR D-PAD MOVES");
    } else {
        text_draw_centred(r->screen_w / 2, 282, COL_DIM, 1.0f, "D-PAD MOVES");
    }

    if (r->best_score > 0) {
        text_draw_centred(r->screen_w / 2, 336, COL_WARN, 1.0f,
                          "BEST %d  ON STAGE %d", r->best_score, r->best_stage);
    } else if (!r->save_available) {
        text_draw_centred(r->screen_w / 2, 336, COL_DANGER, 1.0f,
                          "NO SD CARD - SCORES WILL NOT BE KEPT");
    }

    text_draw_centred(r->screen_w / 2, 404, COL_DIM, 1.0f, "HOME TO EXIT");
}

void hud_draw_paused(const Run *r)
{
    hud_draw_world(r);
    GRRLIB_Rectangle(0, 0, r->screen_w, r->screen_h, COL_VEIL, true);

    text_draw_centred(r->screen_w / 2, 130, COL_TEXT, 3.0f, "PAUSED");
    text_draw_centred(r->screen_w / 2, 200, COL_ACCENT, 1.0f, "HOME TO RESUME");
    text_draw_centred(r->screen_w / 2, 224, COL_ACCENT, 1.0f,
                      "+ TO END THE RUN");

    /* Where the score will be written, or that it will not be -- so "my
     * high score vanished" has an answer on screen. */
    const char *path = hiscore_path();
    if (path != NULL) {
        text_draw_centred(r->screen_w / 2, 310, COL_DIM, 1.0f, "SAVING TO %s",
                          path);
    } else {
        text_draw_centred(r->screen_w / 2, 310, COL_DANGER, 1.0f,
                          "NO WRITABLE SD CARD - SCORES ARE NOT SAVED");
    }

    text_draw_centred(r->screen_w / 2, 350, COL_DIM, 1.0f, "FPS %d", r->fps);
}

void hud_draw_ending(const Run *r)
{
    GRRLIB_FillScreen(COL_BACKGROUND);

    if (r->won) {
        text_draw_centred(r->screen_w / 2, 80, COL_ACCENT, 3.0f, "VICTORY");
        text_draw_centred(r->screen_w / 2, 136, COL_TEXT, 1.0f,
                          "ALL %d STAGES CLEARED", STAGE_COUNT);
    } else {
        text_draw_centred(r->screen_w / 2, 80, COL_DANGER, 3.0f, "GAME OVER");
        text_draw_centred(r->screen_w / 2, 136, COL_TEXT, 1.0f,
                          "REACHED STAGE %d OF %d", r->spec.stage, STAGE_COUNT);
    }

    text_draw_centred(r->screen_w / 2, 192, COL_TEXT, 2.0f, "SCORE %d",
                      r->score);

    if (r->new_record) {
        text_draw_centred(r->screen_w / 2, 248, COL_WARN, 2.0f,
                          "NEW HIGH SCORE");
    } else if (r->save_available) {
        text_draw_centred(r->screen_w / 2, 252, COL_DIM, 1.0f, "BEST %d",
                          r->best_score);
    } else {
        text_draw_centred(r->screen_w / 2, 252, COL_DANGER, 1.0f,
                          "NOT SAVED - NO WRITABLE SD CARD");
    }

    text_draw_centred(r->screen_w / 2, 350, COL_DIM, 1.0f, "A FOR TITLE");
    text_draw_centred(r->screen_w / 2, 374, COL_DIM, 1.0f, "HOME TO EXIT");
}
