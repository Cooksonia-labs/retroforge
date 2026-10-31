#include "hud.h"

#include <stddef.h>

#include "draw.h"
#include "gpu.h"
#include "text.h"

/*
 * Layout rather than feel, so these live here and not in config.h -- the same
 * division the Wii's hud.c makes, and every one of these is exactly half its
 * Wii counterpart, for the reason config.h's geometry section gives.
 */
#define BOSS_BAR_W 85
#define BOSS_BAR_H 5
#define LIFE_PIP 6
#define LIFE_PIP_GAP 8
#define RIGHT_COLUMN 75

/* The HUD band's two rows of text. HUD_HEIGHT is 24 and a glyph is 8 tall, so
 * 3 and 13 leaves a 3-pixel gutter above and below and 2 between -- the
 * tightest the band fits two readable rows into. */
#define ROW_ONE 3
#define ROW_TWO 13

/*
 * Rounded, not truncated.
 *
 * The Run struct is floats, because the shared game logic is -- and a cast
 * alone would bias every coordinate downward by up to a pixel. On a 640-wide
 * screen that is invisible; on a 320-wide one with a 13-pixel player it is a
 * player that reads as sitting a pixel left of where the collision says it
 * is. Every value this is used on is a screen coordinate inside the arena,
 * so it is never negative and the +0.5 is safe without a floor().
 */
static int px(float v)
{
    return (int) (v + 0.5f);
}

/* ------------------------------------------------------------- the world */

static void draw_arena(const Run *r)
{
    const Rect a = r->arena;

    draw_rect(px(a.x), px(a.y), px(a.w), px(a.h), COL_ARENA_FLOOR);
    /* An outline, so the wall the player is clamped against is somewhere
     * they can see rather than somewhere they discover. */
    draw_rect_outline(px(a.x), px(a.y), px(a.w), px(a.h), COL_ARENA_EDGE);
}

static void draw_pickups(const Run *r)
{
    for (int i = 0; i < PICKUPS_ON_SCREEN; i++) {
        if (!r->pickups[i].active) {
            continue;
        }

        const Rect b = sprite_bounds(&r->pickups[i].body);

        draw_disc(px(b.x + b.w * 0.5f), px(b.y + b.h * 0.5f), px(b.w * 0.5f),
                  COL_PICKUP);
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

        draw_rect(px(b.x), px(b.y), px(b.w), px(b.h), enemy_colour(e));

        /*
         * A dark core, so an enemy reads as a thing with a front rather than
         * as a flat square.
         *
         * The core is drawn AFTER the body and therefore on top of it, which
         * is only true because gpu.c appends to its display list instead of
         * prepending the way addPrim does. See the note in gpu.h -- with the
         * usual PSn00bSDK ordering this pair would come out inverted and the
         * core would be invisible under the body.
         */
        draw_rect(px(b.x + b.w * 0.3f), px(b.y + b.h * 0.3f), px(b.w * 0.4f),
                  px(b.h * 0.4f), COL_BACKGROUND);
    }
}

static void draw_player(const Run *r)
{
    const Rect b = sprite_bounds(&r->player);

    /* Flashing while hurt, so invulnerability is visible rather than
     * something the player has to infer from not dying. */
    const unsigned colour =
        (r->hurt > 0 && (r->hurt / 5) % 2 == 0) ? COL_PLAYER_HURT : COL_PLAYER;

    draw_rect(px(b.x), px(b.y), px(b.w), px(b.h), colour);

    /* The Wii insets this by 7 of a 26-pixel box; 3 of a 13-pixel one is the
     * same proportion at this resolution, and a 3-pixel inset is the smallest
     * that still leaves a visible ring at 1x. */
    draw_rect(px(b.x) + 3, px(b.y) + 3, px(b.w) - 6, px(b.h) - 6,
              COL_BACKGROUND);
}

static void draw_hud_band(const Run *r)
{
    draw_rect(0, 0, SCREEN_W, (int) HUD_HEIGHT, COL_HUD_PANEL);

    text_draw(6, ROW_ONE, COL_TEXT, 1, "SCORE %d", r->score);
    text_draw(6, ROW_TWO, COL_DIM, 1, "BEST %d", r->best_score);

    if (r->spec.is_boss) {
        text_draw_centred(SCREEN_W / 2, ROW_ONE, COL_DANGER, 1, "BOSS STAGE");

        const Enemy *boss = run_find_boss(r);

        if (boss != NULL && boss->max_hp > 0) {
            const int x = (SCREEN_W - BOSS_BAR_W) / 2;
            /* Integer arithmetic, and in this order: hp * W before the
             * divide, so a boss on its last hit of six still shows a bar
             * rather than rounding to nothing. */
            const int filled = (BOSS_BAR_W * boss->hp) / boss->max_hp;

            draw_rect(x, ROW_TWO, BOSS_BAR_W, BOSS_BAR_H, COL_ARENA_EDGE);
            draw_rect(x, ROW_TWO, filled, BOSS_BAR_H, COL_DANGER);
        }
    } else {
        text_draw_centred(SCREEN_W / 2, ROW_ONE, COL_ACCENT, 1, "STAGE %d / %d",
                          r->spec.stage, STAGE_COUNT);
        text_draw_centred(SCREEN_W / 2, ROW_TWO, COL_PICKUP, 1, "LEFT %d",
                          run_remaining(r));
    }

    const int seconds = run_seconds_left(r);

    text_draw(SCREEN_W - RIGHT_COLUMN, ROW_ONE,
              seconds <= 10 ? COL_DANGER : COL_DIM, 1, "TIME %d", seconds);

    for (int i = 0; i < r->lives; i++) {
        draw_rect(SCREEN_W - RIGHT_COLUMN + i * LIFE_PIP_GAP, ROW_TWO,
                  LIFE_PIP, LIFE_PIP, COL_WARN);
    }

    const int multiplier = run_multiplier(r);

    if (multiplier > 1) {
        text_draw_centred(SCREEN_W / 2, SCREEN_H - 13, COL_WARN, 1,
                          "STREAK x%d", multiplier);
    }
}

void hud_draw_world(const Run *r)
{
    /* No clear: the DRAWENV did it. See draw.h. */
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
        text_draw_centred(SCREEN_W / 2, SCREEN_H / 2 - 10, COL_DANGER, 3,
                          "BOSS");
    } else {
        text_draw_centred(SCREEN_W / 2, SCREEN_H / 2 - 10, COL_TEXT, 3,
                          "STAGE %d", r->spec.stage);
    }
}

/* -------------------------------------------------------------- the screens */

/*
 * EVERY LINE BELOW FITS 320 PIXELS, AND TWO OF THE WII'S DID NOT.
 *
 * A glyph is 8 pixels, so the limits are 40 characters at scale 1, 20 at
 * scale 2 and 13 at scale 3. The Wii title screen's two longest lines are 41
 * characters each -- "COLLECT THE SCRAP   DODGE EVERYTHING ELSE" and "ON A
 * BOSS STAGE EACH PICKUP HITS THE BOSS" -- which overflow by a single
 * character and would have run off the right edge with nothing to say why.
 * They are split and shortened here rather than scaled down, because text
 * small enough to fit would not be readable on a CRT.
 *
 * The y coordinates are the Wii's halved, so the two screens have the same
 * proportions.
 */

void hud_draw_title(const Run *r)
{
    text_draw_centred(SCREEN_W / 2, 28, COL_TEXT, 3, GAME_TITLE);
    text_draw_centred(SCREEN_W / 2, 56, COL_DIM, 1,
                      "%d STAGES  A BOSS EVERY %d  %d LIVES", STAGE_COUNT,
                      BOSS_EVERY, LIVES_START);

    text_draw_centred(SCREEN_W / 2, 82, COL_ACCENT, 2, "PRESS X TO START");

    text_draw_centred(SCREEN_W / 2, 109, COL_TEXT, 1, "COLLECT THE SCRAP");
    text_draw_centred(SCREEN_W / 2, 121, COL_TEXT, 1, "DODGE EVERYTHING ELSE");
    text_draw_centred(SCREEN_W / 2, 133, COL_TEXT, 1,
                      "EACH PICKUP HITS THE BOSS");

    /*
     * What moves the player, and it says D-PAD because that is the truth on
     * this console. pad.c reports no stick on purpose -- converting a
     * DualShock's analogue bytes would mean re-tuning a conversion measured
     * against the GameCube's stick for a stick nobody here can hold, and an
     * untested sign error would hand the player inverted controls. The Wii's
     * line about a nunchuk has no counterpart, so there is none.
     */
    text_draw_centred(SCREEN_W / 2, 155, COL_DIM, 1, "D-PAD MOVES");

    if (r->best_score > 0) {
        text_draw_centred(SCREEN_W / 2, 177, COL_WARN, 1, "BEST %d  STAGE %d",
                          r->best_score, r->best_stage);
    } else {
        /*
         * SAID PLAINLY, BECAUSE IT IS TRUE. There is no Memory Card code in
         * this template yet, so a score does not survive a power cycle. The
         * Wii build says "NO SD CARD" when it cannot write; this says the
         * same kind of thing for the same reason -- a high score that claims
         * to save and does not is worse than one that admits it cannot.
         */
        text_draw_centred(SCREEN_W / 2, 177, COL_DANGER, 1,
                          "SCORES ARE NOT KEPT YET");
    }

    text_draw_centred(SCREEN_W / 2, 202, COL_DIM, 1,
                      "START PAUSES  SELECT ENDS A RUN");
}

void hud_draw_paused(const Run *r)
{
    hud_draw_world(r);
    draw_veil(COL_VEIL);

    text_draw_centred(SCREEN_W / 2, 65, COL_TEXT, 3, "PAUSED");
    text_draw_centred(SCREEN_W / 2, 100, COL_ACCENT, 1, "START TO RESUME");
    text_draw_centred(SCREEN_W / 2, 112, COL_ACCENT, 1,
                      "SELECT TO END THE RUN");

    /* Where the score would be written, or that it will not be -- the same
     * question the Wii's pause screen answers with hiscore_path(). */
    text_draw_centred(SCREEN_W / 2, 140, COL_DANGER, 1,
                      "NO MEMORY CARD SUPPORT YET");
    text_draw_centred(SCREEN_W / 2, 152, COL_DIM, 1,
                      "SCORES LAST UNTIL POWER OFF");

    /*
     * FRAMES, NOT FPS, AND THE DIFFERENCE IS DELIBERATE.
     *
     * The Wii's pause screen shows a measured frame rate, counted against
     * gettime(). Measuring one here needs a clock independent of the frame,
     * and the two candidates -- VSync's mode argument and GetRCnt's root
     * counter spec -- are declared in the installed PSn00bSDK headers with no
     * documentation of what their values mean. CLAUDE.md is explicit that an
     * invented signature that happens to compile is worse than one that does
     * not, so rather than print a number derived from a guess, this prints
     * one that is true by construction: gpu_end() waits exactly one vertical
     * blank, so this is the count of frames the run has actually completed.
     *
     * A real frame-rate readout wants a verified clock and is listed with the
     * sound and save work, not bodged in here.
     */
    text_draw_centred(SCREEN_W / 2, 175, COL_DIM, 1, "FRAMES %d", r->fps);

    /*
     * Shown only when it is not zero, which is the point.
     *
     * gpu.c drops primitives rather than overrunning its buffer, and a
     * dropped primitive is a shape missing from the screen. Without this the
     * symptom would be "sometimes an enemy is invisible" with nothing to
     * connect it to a buffer size -- so the pause screen reports it, and a
     * frame that fitted says nothing at all.
     */
    if (gpu_dropped() > 0) {
        text_draw_centred(SCREEN_W / 2, 187, COL_DANGER, 1, "DROPPED %d PRIMS",
                          gpu_dropped());
    }
}

void hud_draw_ending(const Run *r)
{
    if (r->won) {
        text_draw_centred(SCREEN_W / 2, 40, COL_ACCENT, 3, "VICTORY");
        text_draw_centred(SCREEN_W / 2, 68, COL_TEXT, 1, "ALL %d STAGES CLEARED",
                          STAGE_COUNT);
    } else {
        text_draw_centred(SCREEN_W / 2, 40, COL_DANGER, 3, "GAME OVER");
        text_draw_centred(SCREEN_W / 2, 68, COL_TEXT, 1,
                          "REACHED STAGE %d OF %d", r->spec.stage, STAGE_COUNT);
    }

    text_draw_centred(SCREEN_W / 2, 96, COL_TEXT, 2, "SCORE %d", r->score);

    if (r->new_record) {
        text_draw_centred(SCREEN_W / 2, 124, COL_WARN, 2, "NEW BEST");
    } else if (r->best_score > 0) {
        text_draw_centred(SCREEN_W / 2, 126, COL_DIM, 1, "BEST %d",
                          r->best_score);
    }

    text_draw_centred(SCREEN_W / 2, 175, COL_DIM, 1, "X FOR TITLE");
}
