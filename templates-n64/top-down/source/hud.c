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
 * Every string below is counted against 40. Changing one means counting
 * again -- a line that overruns is not clipped into neatness, it collides
 * with the column beside it.
 * ---------------------------------------------------------------------------
 */

/* Layout rather than feel, so these live here and not in config.h. */
#define EDGE 7           /* inset from the screen edge, matching ARENA_MARGIN */
#define ROW_TOP 3        /* first HUD row's baseline  */
#define ROW_BOTTOM 13    /* second HUD row's baseline */
#define BOSS_BAR_X 60.0f /* the boss HP bar, which replaces STAGE n/n */
#define BOSS_BAR_W 170.0f
#define BOSS_BAR_H 6.0f
#define BOSS_BAR_Y 14.0f
#define LIFE_PIP 6.0f
#define LIFE_PIP_GAP 8.0f

/* How far inside a box its darker core sits. 3 where the Wii uses 7 and the
 * GBA 2: the player's box is 13 pixels here, so 3 leaves a 7-pixel core and
 * a ring thick enough to read at this size. */
#define CORE_INSET 3.0f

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
    text_draw_centred(SCREEN_WIDTH / 2, 30, COL_TEXT, 2, GAME_TITLE);

    text_draw_centred(SCREEN_WIDTH / 2, 70, COL_DIM, 1, "%d STAGES  %d LIVES",
                      STAGE_COUNT, LIVES_START);
    text_draw_centred(SCREEN_WIDTH / 2, 84, COL_DIM, 1, "A BOSS EVERY %d",
                      BOSS_EVERY);

    /* Scale 2, as on the Mega Drive and unlike the GBA: 16 characters is 256
     * pixels doubled, which does not fit in 240 and is comfortable in 320. */
    text_draw_centred(SCREEN_WIDTH / 2, 110, COL_ACCENT, 2, "PRESS A TO START");

    text_draw_centred(SCREEN_WIDTH / 2, 146, COL_TEXT, 1, "COLLECT THE SCRAP");
    text_draw_centred(SCREEN_WIDTH / 2, 160, COL_TEXT, 1,
                      "DODGE EVERYTHING ELSE");
    text_draw_centred(SCREEN_WIDTH / 2, 174, COL_TEXT, 1,
                      "EACH PICKUP HITS THE BOSS");

    /*
     * THE ONE LINE NO OTHER PORT CAN PRINT.
     *
     * Every other non-Wii target says "D-PAD MOVES", because it has nothing
     * else. This console has a stick and pad.c reports it, so the shared
     * input_from_stick() -- compiled and dead on four other targets -- is
     * live here, and the title screen says so.
     */
    text_draw_centred(SCREEN_WIDTH / 2, 192, COL_DIM, 1,
                      r->stick_present ? "STICK OR D-PAD MOVES"
                                       : "D-PAD MOVES");

    /*
     * Honest about persistence rather than quiet about it. The Wii writes to
     * an SD card and says so; an N64 saves to a Controller Pak and this
     * template ships no code to write one, so a best score survives until the
     * power goes off and the screen says exactly that.
     */
    if (r->best_score > 0) {
        text_draw_centred(SCREEN_WIDTH / 2, 214, COL_WARN, 1, "SESSION BEST %d",
                          r->best_score);
    } else {
        text_draw_centred(SCREEN_WIDTH / 2, 214, COL_DANGER, 1,
                          "NO CONTROLLER PAK SAVE");
    }
}

void hud_draw_paused(const Run *r)
{
    hud_draw_world(r);
    draw_veil(COL_VEIL);

    text_draw_centred(SCREEN_WIDTH / 2, 60, COL_TEXT, 2, "PAUSED");
    text_draw_centred(SCREEN_WIDTH / 2, 100, COL_ACCENT, 1, "START TO RESUME");
    text_draw_centred(SCREEN_WIDTH / 2, 114, COL_ACCENT, 1, "Z ENDS THE RUN");

    /* Where the Wii prints the save path. There is nowhere to print, so it
     * prints why. */
    text_draw_centred(SCREEN_WIDTH / 2, 146, COL_DANGER, 1,
                      "SCORES ARE NOT SAVED");

    text_draw_centred(SCREEN_WIDTH / 2, 180, COL_DIM, 1, "FPS %d", r->fps);
}

void hud_draw_ending(const Run *r)
{
    draw_clear(COL_BACKGROUND);

    if (r->won) {
        text_draw_centred(SCREEN_WIDTH / 2, 40, COL_ACCENT, 2, "VICTORY");
        text_draw_centred(SCREEN_WIDTH / 2, 80, COL_TEXT, 1,
                          "ALL %d STAGES CLEARED", STAGE_COUNT);
    } else {
        text_draw_centred(SCREEN_WIDTH / 2, 40, COL_DANGER, 2, "GAME OVER");
        text_draw_centred(SCREEN_WIDTH / 2, 80, COL_TEXT, 1,
                          "REACHED STAGE %d OF %d", r->spec.stage, STAGE_COUNT);
    }

    text_draw_centred(SCREEN_WIDTH / 2, 110, COL_TEXT, 2, "SCORE %d", r->score);

    if (r->best_score > r->score) {
        text_draw_centred(SCREEN_WIDTH / 2, 150, COL_DIM, 1, "SESSION BEST %d",
                          r->best_score);
    } else {
        text_draw_centred(SCREEN_WIDTH / 2, 150, COL_WARN, 1,
                          "BEST OF THIS SESSION");
    }

    text_draw_centred(SCREEN_WIDTH / 2, 186, COL_DIM, 1, "A FOR TITLE");
}
