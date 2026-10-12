#include "hud.h"

#include <stddef.h>
#include <grrlib.h>

#include "text.h"

/* Layout rather than feel, so these live here and not in config.h. */
#define COIN_RADIUS 7.0f
#define HAZARD_INSET 6.0f
#define BOSS_BAR_W 160.0f
#define BOSS_BAR_H 10.0f
#define LIFE_PIP 11.0f
#define LIFE_PIP_GAP 16.0f
#define RIGHT_COLUMN 150.0f

/* Screen x for a world x, given where the camera is. */
static f32 sx(const Run *r, float world_x)
{
    return world_x - r->camera_x;
}

static void draw_tiles(const Run *r)
{
    /*
     * Only the columns on screen. Drawing all LEVEL_W of them would be
     * two screens' worth of quads every frame for no visible difference --
     * and this is a 60fps budget shared with the audio.
     */
    const int first = (int) (r->camera_x / (float) TILE) - 1;
    const int last = first + (int) (r->screen_w / (float) TILE) + 2;

    for (int ty = 0; ty < LEVEL_H; ty++) {
        for (int tx = first; tx <= last; tx++) {
            if (tx < 0 || tx >= LEVEL_W) {
                continue;
            }

            const f32 x = sx(r, (float) (tx * TILE));
            const f32 y = (f32) (ty * TILE);

            switch (r->level.cell[ty][tx]) {
            case TILE_SOLID:
                GRRLIB_Rectangle(x, y, TILE, TILE, COL_SOLID, true);
                /* A lighter lip along the top edge, so the surface the
                 * player lands on is the surface they can see. */
                GRRLIB_Rectangle(x, y, TILE, 4, COL_SOLID_TOP, true);
                break;

            case TILE_COIN:
                GRRLIB_Circle(x + TILE / 2, y + TILE / 2, COIN_RADIUS, COL_COIN,
                              true);
                break;

            case TILE_HAZARD:
                /* Inset, so a hazard reads as spikes in the tile rather
                 * than as a solid block the player might try to stand on. */
                GRRLIB_Rectangle(x + HAZARD_INSET, y + HAZARD_INSET,
                                 TILE - 2 * HAZARD_INSET,
                                 TILE - 2 * HAZARD_INSET, COL_HAZARD, true);
                break;

            case TILE_EXIT:
                GRRLIB_Rectangle(x + 4, y + 4, TILE - 8, TILE - 8, COL_EXIT,
                                 true);
                GRRLIB_Rectangle(x + 10, y + 10, TILE - 20, TILE - 20,
                                 COL_BACKGROUND, true);
                break;

            default:
                break;
            }
        }
    }
}

static void draw_player(const Run *r)
{
    const Rect b = sprite_bounds(&r->player.body);

    /* Flashing while hurt, so invulnerability is visible rather than a
     * thing the player has to infer from not dying. */
    const u32 colour = (r->player.hurt > 0 && (r->player.hurt / 4) % 2 == 0)
                           ? COL_PLAYER_HURT
                           : COL_PLAYER;

    GRRLIB_Rectangle(sx(r, b.x), b.y, b.w, b.h, colour, true);

    /* An eye, on the side being faced -- the cheapest way to make a
     * rectangle read as a character that is going somewhere. */
    const f32 eye = r->player.facing_left ? b.x + 5.0f : b.x + b.w - 9.0f;
    GRRLIB_Rectangle(sx(r, eye), b.y + 7.0f, 4.0f, 4.0f, COL_BACKGROUND, true);
}

static void draw_boss(const Run *r)
{
    if (!r->level.has_boss || !r->boss.alive) {
        return;
    }

    const Rect b = sprite_bounds(&r->boss.body);
    const u32 colour = r->boss.stun > 0 ? COL_BOSS_STUNNED : COL_BOSS;

    GRRLIB_Rectangle(sx(r, b.x), b.y, b.w, b.h, colour, true);
    GRRLIB_Rectangle(sx(r, b.x) + 10.0f, b.y + 14.0f, 10.0f, 10.0f,
                     COL_BACKGROUND, true);
    GRRLIB_Rectangle(sx(r, b.x) + b.w - 20.0f, b.y + 14.0f, 10.0f, 10.0f,
                     COL_BACKGROUND, true);
}

static void draw_hud_band(const Run *r)
{
    GRRLIB_Rectangle(0, 0, r->screen_w, HUD_HEIGHT, COL_HUD_PANEL, true);

    text_draw(12, 6, COL_TEXT, 1.0f, "SCORE %d", r->score);
    text_draw(12, 22, COL_DIM, 1.0f, "BEST %d", r->best_score);

    if (r->level.has_boss) {
        text_draw_centred(r->screen_w / 2, 6, COL_DANGER, 1.0f, "BOSS");
        if (r->boss.alive && r->boss.max_hp > 0) {
            const f32 x = (r->screen_w - BOSS_BAR_W) / 2.0f;
            const f32 filled =
                BOSS_BAR_W * (f32) r->boss.hp / (f32) r->boss.max_hp;

            GRRLIB_Rectangle(x, 24, BOSS_BAR_W, BOSS_BAR_H, COL_SOLID, true);
            GRRLIB_Rectangle(x, 24, filled, BOSS_BAR_H, COL_DANGER, true);
        }
    } else {
        text_draw_centred(r->screen_w / 2, 6, COL_ACCENT, 1.0f, "LEVEL %d / %d",
                          run_level_number(r), LEVEL_COUNT);
        text_draw_centred(r->screen_w / 2, 22, COL_COIN, 1.0f, "COINS %d / %d",
                          r->coins_taken, r->level.coins_total);
    }

    const int seconds = run_seconds_left(r);
    text_draw(r->screen_w - RIGHT_COLUMN, 6,
              seconds <= 10 ? COL_DANGER : COL_DIM, 1.0f, "TIME %d", seconds);

    for (int i = 0; i < r->lives; i++) {
        GRRLIB_Rectangle(r->screen_w - RIGHT_COLUMN + (f32) i * LIFE_PIP_GAP,
                         24.0f, LIFE_PIP, LIFE_PIP, COL_WARN, true);
    }
}

void hud_draw_world(const Run *r)
{
    GRRLIB_FillScreen(COL_BACKGROUND);
    draw_tiles(r);
    draw_boss(r);
    draw_player(r);
    draw_hud_band(r);
}

void hud_draw_banner(const Run *r)
{
    if (r->banner <= 0) {
        return;
    }

    if (r->level.has_boss) {
        text_draw_centred(r->screen_w / 2, r->screen_h / 2 - 20, COL_DANGER,
                          3.0f, "BOSS");
    } else {
        text_draw_centred(r->screen_w / 2, r->screen_h / 2 - 20, COL_TEXT, 3.0f,
                          "LEVEL %d", run_level_number(r));
    }
}

void hud_draw_title(const Run *r)
{
    GRRLIB_FillScreen(COL_BACKGROUND);

    text_draw_centred(r->screen_w / 2, 60, COL_TEXT, 3.0f, GAME_TITLE);
    text_draw_centred(r->screen_w / 2, 116, COL_DIM, 1.0f,
                      "%d LEVELS   A BOSS   %d LIVES", LEVEL_COUNT,
                      LIVES_START);

    text_draw_centred(r->screen_w / 2, 168, COL_ACCENT, 2.0f,
                      "PRESS 2 TO START");

    /* The grip is the thing a player will get wrong, so the title screen
     * says it before they pick the remote up the other way. */
    text_draw_centred(r->screen_w / 2, 226, COL_WARN, 1.0f,
                      "HOLD THE REMOTE SIDEWAYS");
    text_draw_centred(r->screen_w / 2, 250, COL_TEXT, 1.0f,
                      "D-PAD RUNS   2 JUMPS   1 PAUSES");
    text_draw_centred(r->screen_w / 2, 274, COL_DIM, 1.0f,
                      "HOLD 2 LONGER TO JUMP HIGHER");

    if (r->best_score > 0) {
        text_draw_centred(r->screen_w / 2, 340, COL_WARN, 1.0f,
                          "BEST %d  ON LEVEL %d", r->best_score, r->best_level);
    } else if (!r->save_available) {
        text_draw_centred(r->screen_w / 2, 340, COL_DANGER, 1.0f,
                          "NO SD CARD - SCORES WILL NOT BE KEPT");
    }

    text_draw_centred(r->screen_w / 2, 404, COL_DIM, 1.0f, "HOME TO EXIT");
}

void hud_draw_paused(const Run *r)
{
    hud_draw_world(r);
    GRRLIB_Rectangle(0, 0, r->screen_w, r->screen_h, COL_VEIL, true);

    text_draw_centred(r->screen_w / 2, 130, COL_TEXT, 3.0f, "PAUSED");
    text_draw_centred(r->screen_w / 2, 200, COL_ACCENT, 1.0f, "1 TO RESUME");
    text_draw_centred(r->screen_w / 2, 224, COL_ACCENT, 1.0f,
                      "+ TO END THE RUN");

    /* Where the score will be written, or that it will not be -- so "my
     * high score vanished" has an answer on screen rather than in a log
     * nobody can read on a console. */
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
                          "THE CAVERN IS CLEAR");
    } else {
        text_draw_centred(r->screen_w / 2, 80, COL_DANGER, 3.0f, "GAME OVER");
        text_draw_centred(r->screen_w / 2, 136, COL_TEXT, 1.0f,
                          "REACHED LEVEL %d OF %d", run_level_number(r),
                          LEVEL_COUNT);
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

    text_draw_centred(r->screen_w / 2, 350, COL_DIM, 1.0f, "2 FOR TITLE");
    text_draw_centred(r->screen_w / 2, 374, COL_DIM, 1.0f, "HOME TO EXIT");
}
