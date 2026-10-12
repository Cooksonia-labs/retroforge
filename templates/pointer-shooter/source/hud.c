#include "hud.h"

#include <stddef.h>
#include <grrlib.h>

#include "hiscore.h"
#include "text.h"

/* Width of the boss health bar, and the inset of the right-hand HUD column.
 * Layout rather than feel, so they live here and not in config.h. */
#define BOSS_BAR_W 180.0f
#define BOSS_BAR_H 12.0f
#define RIGHT_COLUMN 150.0f
#define LIFE_PIP 12.0f
#define LIFE_PIP_GAP 18.0f

static void draw_crosshair(const Run *r)
{
    if (!r->pointer_valid) {
        return;
    }

    const u32 colour = (r->muzzle_flash > 0) ? COL_FLASH : COL_CROSSHAIR;
    const f32 x = r->pointer_x, y = r->pointer_y;

    GRRLIB_Circle(x, y, CROSSHAIR_RADIUS, colour, false);
    GRRLIB_Line(x - CROSSHAIR_ARM, y, x + CROSSHAIR_ARM, y, colour);
    GRRLIB_Line(x, y - CROSSHAIR_ARM, x, y + CROSSHAIR_ARM, colour);

    /* A dot only while the shot is ready, so the cooldown is something the
     * player can see rather than the game appearing to ignore the button. */
    if (r->shot_cooldown == 0) {
        GRRLIB_Circle(x, y, 2.0f, colour, true);
    }
}

static void draw_boss_bar(const Run *r)
{
    const Target *boss = run_find_boss(r);

    if (boss == NULL || boss->max_hp <= 0) {
        return;
    }

    const f32 x = r->screen_w - BOSS_BAR_W - 16.0f;
    const f32 filled = BOSS_BAR_W * (f32) boss->hp / (f32) boss->max_hp;

    GRRLIB_Rectangle(x, 12.0f, BOSS_BAR_W, BOSS_BAR_H, COL_ARENA_EDGE, true);
    GRRLIB_Rectangle(x, 12.0f, filled, BOSS_BAR_H, COL_DANGER, true);
}

static void draw_hud_band(const Run *r)
{
    GRRLIB_Rectangle(0, 0, r->screen_w, HUD_HEIGHT, COL_HUD_PANEL, true);

    text_draw(16, 10, COL_TEXT, 1.0f, "SCORE %d", r->score);
    text_draw(16, 30, COL_DIM, 1.0f, "BEST %d", r->best_score);

    text_draw_centred(r->screen_w / 2, 10, COL_ACCENT, 1.0f, "%s %d / %d",
                      r->spec.is_boss ? "BOSS" : "WAVE", r->spec.wave,
                      WAVE_COUNT);

    const int seconds = run_seconds_left(r);
    text_draw_centred(r->screen_w / 2, 30, seconds <= 10 ? COL_DANGER : COL_DIM,
                      1.0f, "TIME %d", seconds);

    if (r->spec.is_boss) {
        draw_boss_bar(r);
    } else {
        text_draw(r->screen_w - RIGHT_COLUMN, 10, COL_TEXT, 1.0f, "LEFT %d",
                  run_targets_left(r));
    }

    /* Lives as pips, not a number: countable at a glance mid-wave. */
    for (int i = 0; i < r->lives; i++) {
        GRRLIB_Rectangle(r->screen_w - RIGHT_COLUMN + (f32) i * LIFE_PIP_GAP,
                         34.0f, LIFE_PIP, LIFE_PIP, COL_WARN, true);
    }

    const int multiplier = run_combo_multiplier(r);
    if (multiplier > 1) {
        text_draw_centred(r->screen_w / 2, r->screen_h - 28, COL_WARN, 1.0f,
                          "COMBO x%d", multiplier);
    }
}

void hud_draw_field(const Run *r)
{
    GRRLIB_FillScreen(COL_BACKGROUND);

    /* The arena outline, so the bottom edge a target escapes through is
     * somewhere the player can actually see. */
    GRRLIB_Rectangle(r->arena.x, r->arena.y, r->arena.w, r->arena.h,
                     COL_ARENA_EDGE, false);

    for (int i = 0; i < MAX_TARGETS; i++) {
        target_draw(&r->targets[i]);
    }

    draw_hud_band(r);
    draw_crosshair(r);
}

void hud_draw_banner(const Run *r)
{
    if (r->banner_timer <= 0) {
        return;
    }

    text_draw_centred(r->screen_w / 2, r->screen_h / 2 - 20, COL_TEXT, 3.0f,
                      "%s %d", r->spec.is_boss ? "BOSS" : "WAVE", r->spec.wave);
}

void hud_draw_title(const Run *r)
{
    GRRLIB_FillScreen(COL_BACKGROUND);

    text_draw_centred(r->screen_w / 2, 72, COL_TEXT, 3.0f, GAME_TITLE);
    text_draw_centred(r->screen_w / 2, 128, COL_DIM, 1.0f,
                      "%d WAVES   %d BOSSES   %d LIVES", WAVE_COUNT,
                      WAVE_COUNT / BOSS_EVERY, LIVES_START);

    text_draw_centred(r->screen_w / 2, 196, COL_ACCENT, 2.0f,
                      "PRESS A TO START");

    text_draw_centred(r->screen_w / 2, 262, COL_TEXT, 1.0f, "POINT TO AIM");
    text_draw_centred(r->screen_w / 2, 282, COL_TEXT, 1.0f, "A SHOOTS");
    text_draw_centred(r->screen_w / 2, 302, COL_TEXT, 1.0f, "HOME PAUSES");

    if (r->best_score > 0) {
        text_draw_centred(r->screen_w / 2, 350, COL_WARN, 1.0f,
                          "BEST %d  ON WAVE %d", r->best_score, r->best_wave);
    } else if (!r->save_available) {
        text_draw_centred(r->screen_w / 2, 350, COL_DANGER, 1.0f,
                          "NO SD CARD - SCORES WILL NOT BE KEPT");
    }

    text_draw_centred(r->screen_w / 2, 404, COL_DIM, 1.0f, "HOME TO EXIT");
}

void hud_draw_paused(const Run *r)
{
    hud_draw_field(r);
    GRRLIB_Rectangle(0, 0, r->screen_w, r->screen_h, COL_VEIL, true);

    text_draw_centred(r->screen_w / 2, 130, COL_TEXT, 3.0f, "PAUSED");
    text_draw_centred(r->screen_w / 2, 206, COL_ACCENT, 1.0f, "HOME TO RESUME");
    text_draw_centred(r->screen_w / 2, 230, COL_ACCENT, 1.0f,
                      "+ TO END THE RUN");

    /* Where the score will be written, or that it will not be -- so "my high
     * score vanished" has an answer on screen rather than in a log nobody
     * can read on a console. */
    const char *path = hiscore_path();
    if (path != NULL) {
        text_draw_centred(r->screen_w / 2, 320, COL_DIM, 1.0f, "SAVING TO %s",
                          path);
    } else {
        text_draw_centred(r->screen_w / 2, 320, COL_DANGER, 1.0f,
                          "NO WRITABLE SD CARD - SCORES ARE NOT SAVED");
    }

    text_draw_centred(r->screen_w / 2, 356, COL_DIM, 1.0f, "FPS %d", r->fps);
}

void hud_draw_ending(const Run *r)
{
    GRRLIB_FillScreen(COL_BACKGROUND);

    if (r->won) {
        text_draw_centred(r->screen_w / 2, 84, COL_ACCENT, 3.0f, "VICTORY");
        text_draw_centred(r->screen_w / 2, 140, COL_TEXT, 1.0f,
                          "ALL %d WAVES CLEARED", WAVE_COUNT);
    } else {
        text_draw_centred(r->screen_w / 2, 84, COL_DANGER, 3.0f, "GAME OVER");
        text_draw_centred(r->screen_w / 2, 140, COL_TEXT, 1.0f,
                          "REACHED WAVE %d OF %d", r->spec.wave, WAVE_COUNT);
    }

    text_draw_centred(r->screen_w / 2, 198, COL_TEXT, 2.0f, "SCORE %d",
                      r->score);

    if (r->new_record) {
        text_draw_centred(r->screen_w / 2, 254, COL_WARN, 2.0f,
                          "NEW HIGH SCORE");
    } else if (r->save_available) {
        text_draw_centred(r->screen_w / 2, 258, COL_DIM, 1.0f, "BEST %d",
                          r->best_score);
    } else {
        text_draw_centred(r->screen_w / 2, 258, COL_DANGER, 1.0f,
                          "NOT SAVED - NO WRITABLE SD CARD");
    }

    text_draw_centred(r->screen_w / 2, 352, COL_DIM, 1.0f, "A FOR TITLE");
    text_draw_centred(r->screen_w / 2, 376, COL_DIM, 1.0f, "HOME TO EXIT");
}
