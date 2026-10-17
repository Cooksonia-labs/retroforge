#include "hud.h"

#include <stddef.h>
#include <grrlib.h>

#include "text.h"

/* Layout rather than feel, so these live here and not in config.h. */
#define BOSS_BAR_W 170.0f
#define BOSS_BAR_H 6.0f
#define LIFE_PIP 11.0f
#define LIFE_PIP_GAP 16.0f
#define RIGHT_COLUMN 150.0f

static void draw_arena(const Run *r)
{
    const Rect a = r->arena;

    GRRLIB_Rectangle(a.x, a.y, a.w, a.h, COL_POOL, true);

    /* The two waters, tinted, so whose half the ball is in is something the
     * player sees rather than something they work out from the sharks. */
    GRRLIB_Rectangle(r->lane.x, r->lane.y, r->lane.w, r->lane.h, COL_MY_WATER,
                     true);
    GRRLIB_Rectangle(r->water.x, r->water.y, r->water.w, r->water.h,
                     COL_RIVAL_WATER, true);

    GRRLIB_Rectangle(a.x + a.w * 0.5f - 1.0f, a.y, 2.0f, a.h, COL_MIDLINE,
                     true);

    /* The two goal lines: yours to defend, theirs to aim at. */
    GRRLIB_Rectangle(a.x, a.y, 3.0f, a.h, COL_GOAL_MINE, true);
    GRRLIB_Rectangle(a.x + a.w - 3.0f, a.y, 3.0f, a.h, COL_GOAL_THEIRS, true);

    /* An outline, so the wall the ball bounces off is somewhere they can see
     * rather than somewhere they discover. */
    GRRLIB_Rectangle(a.x, a.y, a.w, a.h, COL_POOL_EDGE, false);
}

static void draw_ball(const Run *r)
{
    const Rect b = sprite_bounds(&r->ball.body);

    /* Paler while it hangs at the middle, so a serve is something you can
     * see coming rather than something that is suddenly in play. */
    const u32 colour = r->ball.live ? COL_BALL : COL_BALL_WAKE;

    GRRLIB_Circle(b.x + b.w * 0.5f, b.y + b.h * 0.5f, b.w * 0.5f, colour, true);
}

static void draw_enemies(const Run *r)
{
    for (int i = 0; i < MAX_SHARK_SLOTS; i++) {
        const Enemy *e = &r->enemies[i];

        if (!e->alive) {
            continue;
        }

        const Rect b = sprite_bounds(&e->body);
        const u32 colour = enemy_colour(e);

        GRRLIB_Rectangle(b.x, b.y, b.w, b.h, colour, true);

        /* A pale underside along the bottom, so a shark reads as a thing
         * with a belly and a back rather than as a flat slab. */
        GRRLIB_Rectangle(b.x, b.y + b.h * 0.66f, b.w, b.h * 0.34f,
                         COL_SHARK_BELLY, true);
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
        text_draw_centred(r->screen_w / 2, 6, COL_DANGER, 1.0f, "APEX ROUND");
    } else {
        text_draw_centred(r->screen_w / 2, 6, COL_ACCENT, 1.0f, "ROUND %d / %d",
                          r->spec.stage, STAGE_COUNT);
    }

    /* A round is first to spec.goals from both ends, so both numbers have to
     * be on screen -- yours alone would hide how close the pod is. */
    text_draw_centred(r->screen_w / 2, 24, COL_BALL, 1.0f, "YOU %d - POD %d",
                      r->goals, r->conceded);

    if (r->spec.is_boss) {
        const Enemy *boss = run_find_boss(r);

        if (boss != NULL && boss->max_hp > 0) {
            const f32 x = (r->screen_w - BOSS_BAR_W) / 2.0f;
            const f32 filled = BOSS_BAR_W * (f32) boss->hp / (f32) boss->max_hp;

            GRRLIB_Rectangle(x, 40, BOSS_BAR_W, BOSS_BAR_H, COL_POOL_EDGE,
                             true);
            GRRLIB_Rectangle(x, 40, filled, BOSS_BAR_H, COL_DANGER, true);
        }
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
    draw_ball(r);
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
                          3.0f, "APEX");
    } else {
        text_draw_centred(r->screen_w / 2, r->screen_h / 2 - 20, COL_TEXT, 3.0f,
                          "ROUND %d", r->spec.stage);
    }
}

void hud_draw_title(const Run *r)
{
    GRRLIB_FillScreen(COL_BACKGROUND);

    text_draw_centred(r->screen_w / 2, 56, COL_TEXT, 3.0f, GAME_TITLE);
    text_draw_centred(r->screen_w / 2, 112, COL_DIM, 1.0f,
                      "%d ROUNDS   AN APEX EVERY %d   %d LIVES", STAGE_COUNT,
                      BOSS_EVERY, LIVES_START);

    text_draw_centred(r->screen_w / 2, 164, COL_ACCENT, 2.0f,
                      "PRESS A TO START");

    text_draw_centred(r->screen_w / 2, 218, COL_TEXT, 1.0f,
                      "SWIM YOUR SHARK   BITE THE BALL PAST THE POD");
    text_draw_centred(r->screen_w / 2, 242, COL_TEXT, 1.0f,
                      "ON AN APEX ROUND EACH GOAL HITS THE APEX SHARK");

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
                          "BEST %d  ON ROUND %d", r->best_score, r->best_stage);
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
                          "ALL %d ROUNDS WON", STAGE_COUNT);
    } else {
        text_draw_centred(r->screen_w / 2, 80, COL_DANGER, 3.0f, "GAME OVER");
        text_draw_centred(r->screen_w / 2, 136, COL_TEXT, 1.0f,
                          "REACHED ROUND %d OF %d", r->spec.stage, STAGE_COUNT);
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
