#include "hud.h"

#include <stddef.h>
#include <stdio.h>

#include "draw.h"
#include "text.h"

/*
 * ---------------------------------------------------------------------------
 * FORTY COLUMNS, AND EVERY COORDINATE A MULTIPLE OF EIGHT.
 *
 * The screen is 320 pixels wide and a glyph is 8 pixels, so a line holds 40
 * characters at scale 1 and 20 at scale 2. The Wii has 80 and 40 on a screen
 * twice as wide; the GBA has 30 and 15 on one two thirds as wide. This is a
 * re-layout rather than either one scaled: text does not scale with the
 * playfield, because an 8-pixel glyph is 8 pixels on every console and has to
 * stay legible rather than stay proportional.
 *
 * THE SECOND RULE IS THIS CONSOLE'S OWN. Text is tilemap cells here, not
 * blitted pixels, so a string lands on the 8-pixel grid -- text.h has the
 * reason. Every constant below is therefore a multiple of 8, and so is every
 * y passed to text_draw. A number that is not gets rounded down by up to
 * seven pixels, silently, which is exactly the kind of drift that looks like
 * a sloppy layout rather than a bug.
 *
 * Three consequences, all deliberate:
 *
 *   - The HUD band is 24 pixels (three cells), with text on the second and
 *     third rows. Starting at the first would put the score on the very top
 *     scanline, which a CRT's overscan can eat -- and unlike the GBA's LCD,
 *     this is a television console.
 *   - BEST is still absent from the in-game band, as it is on the GBA. 40
 *     columns would hold it, but the band is two rows on both consoles and
 *     adding a fourth column of numbers to the bottom row would collide with
 *     the life pips at the right edge.
 *   - "PRESS A TO START" is back at scale 2, where the GBA had to drop it to
 *     scale 1. At 16 characters it is 256 pixels doubled, which does not fit
 *     in 240 and does fit in 320. The extra width buys back the one piece of
 *     emphasis that port had to give up.
 *
 * Every string below is counted against 40. Changing one means counting
 * again -- a line that overruns is not clipped into neatness, it collides
 * with the column beside it.
 * ---------------------------------------------------------------------------
 */

/* Layout rather than feel, so these live here and not in config.h. */
#define EDGE 8           /* inset from the screen edge for HUD text */
#define ROW_TOP 8        /* first HUD row's baseline */
#define ROW_BOTTOM 16    /* second HUD row's baseline */
#define BOSS_BAR_X 96.0f /* the boss HP bar, which replaces STAGE n/n */
#define BOSS_BAR_W 160.0f
#define BOSS_BAR_H 8.0f
#define BOSS_BAR_Y 16.0f
#define LIFE_PIP 8.0f
#define LIFE_PIP_GAP 12.0f

/*
 * How far inside a box its darker core sits.
 *
 * 4 where the GBA uses 2 and the Wii uses 7, and it is not a third choice of
 * proportion: the player's box is 16 pixels here, so a 4-pixel inset leaves
 * an 8x8 core -- exactly one tile, which is one hardware sprite. An inset of
 * 2 would leave a 12x12 core, which rounds up to 16x16 and would cover the
 * ring it is supposed to sit inside. The tile grid picks this number.
 */
#define CORE_INSET 4.0f

static void draw_arena(const Run *r)
{
    const Rect a = r->arena;

    draw_rect(a.x, a.y, a.w, a.h, COL_ARENA_FLOOR);
    /* An outline, so the wall the player is clamped against is somewhere
     * they can see rather than somewhere they discover. config.h's margins
     * put this rectangle on the cell grid, which is what lets draw_frame draw
     * a genuine one-pixel line here rather than snapping. */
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
         * The guard is 8 rather than the GBA's 5 because a core smaller than
         * one tile cannot be drawn: it would round up to 8x8 and swallow the
         * ring. config.h's ENEMY_SIZE is 16 and BOSS_SIZE is 32, so both
         * clear it; a forged game that shrank an enemy below two tiles gets a
         * plain square, which is legible rather than wrong.
         */
        if (b.w > 8.0f && b.h > 8.0f) {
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
     * different widths and it is the rendered one that has to end flush. A
     * glyph is 8 pixels and EDGE is 8, so the result is still on the cell
     * grid however many digits the clock has. */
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

            /* The empty bar is on the cell grid and draws as cells; the fill
             * is a fraction of it and draws as sprites, at most five of them
             * across 160 pixels. draw.h has the rule. */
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
        text_draw_centred(SCREEN_WIDTH / 2, SCREEN_HEIGHT - 16, COL_WARN, 1,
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
    text_draw_centred(SCREEN_WIDTH / 2, 24, COL_TEXT, 2, GAME_TITLE);

    text_draw_centred(SCREEN_WIDTH / 2, 64, COL_DIM, 1, "%d STAGES  %d LIVES",
                      STAGE_COUNT, LIVES_START);
    text_draw_centred(SCREEN_WIDTH / 2, 80, COL_DIM, 1, "A BOSS EVERY %d",
                      BOSS_EVERY);

    /* Scale 2, where the GBA had to use scale 1: "PRESS A TO START" is 16
     * characters, which is 256 pixels doubled -- too wide for 240 and
     * comfortable in 320. */
    text_draw_centred(SCREEN_WIDTH / 2, 104, COL_ACCENT, 2, "PRESS A TO START");

    /* One line each, where the GBA had to split the first: 40 columns holds
     * "COLLECT THE SCRAP DODGE EVERYTHING ELSE" at 38 characters, but as two
     * lines it reads as two instructions, which is what it is. */
    text_draw_centred(SCREEN_WIDTH / 2, 136, COL_TEXT, 1, "COLLECT THE SCRAP");
    text_draw_centred(SCREEN_WIDTH / 2, 152, COL_TEXT, 1,
                      "DODGE EVERYTHING ELSE");
    text_draw_centred(SCREEN_WIDTH / 2, 168, COL_TEXT, 1,
                      "EACH PICKUP HITS THE BOSS");

    /* No "nunchuk found" branch to make: this console has a D-pad and that is
     * the whole input story. pad.h says why. */
    text_draw_centred(SCREEN_WIDTH / 2, 184, COL_DIM, 1, "D-PAD MOVES");

    /*
     * Honest about persistence rather than quiet about it.
     *
     * The Wii writes to an SD card and says so. A Mega Drive cartridge CAN
     * have battery-backed SRAM -- the header SGDK generates even declares the
     * window for it -- but this template ships no code to write any, so a
     * best score survives until the power goes off and the screen says
     * exactly that. The alternative, showing BEST with no qualifier, would
     * read as a saved score and be wrong every time the player came back.
     */
    if (r->best_score > 0) {
        text_draw_centred(SCREEN_WIDTH / 2, 200, COL_WARN, 1, "SESSION BEST %d",
                          r->best_score);
    } else {
        text_draw_centred(SCREEN_WIDTH / 2, 200, COL_DANGER, 1,
                          "NO SAVE ON THIS CART");
    }
}

void hud_draw_paused(const Run *r)
{
    hud_draw_world(r);
    draw_veil(COL_VEIL);

    text_draw_centred(SCREEN_WIDTH / 2, 56, COL_TEXT, 2, "PAUSED");
    text_draw_centred(SCREEN_WIDTH / 2, 96, COL_ACCENT, 1, "START TO RESUME");
    text_draw_centred(SCREEN_WIDTH / 2, 112, COL_ACCENT, 1, "C ENDS THE RUN");

    /* Where the Wii prints the save path. There is nowhere to print, so it
     * prints why. */
    text_draw_centred(SCREEN_WIDTH / 2, 144, COL_DANGER, 1,
                      "SCORES ARE NOT SAVED");

    text_draw_centred(SCREEN_WIDTH / 2, 176, COL_DIM, 1, "FPS %d", r->fps);
}

void hud_draw_ending(const Run *r)
{
    draw_clear(COL_BACKGROUND);

    if (r->won) {
        text_draw_centred(SCREEN_WIDTH / 2, 32, COL_ACCENT, 2, "VICTORY");
        text_draw_centred(SCREEN_WIDTH / 2, 72, COL_TEXT, 1,
                          "ALL %d STAGES CLEARED", STAGE_COUNT);
    } else {
        text_draw_centred(SCREEN_WIDTH / 2, 32, COL_DANGER, 2, "GAME OVER");
        text_draw_centred(SCREEN_WIDTH / 2, 72, COL_TEXT, 1,
                          "REACHED STAGE %d OF %d", r->spec.stage, STAGE_COUNT);
    }

    text_draw_centred(SCREEN_WIDTH / 2, 104, COL_TEXT, 2, "SCORE %d", r->score);

    if (r->best_score > r->score) {
        text_draw_centred(SCREEN_WIDTH / 2, 144, COL_DIM, 1, "SESSION BEST %d",
                          r->best_score);
    } else {
        text_draw_centred(SCREEN_WIDTH / 2, 144, COL_WARN, 1,
                          "BEST OF THIS SESSION");
    }

    text_draw_centred(SCREEN_WIDTH / 2, 176, COL_DIM, 1, "A FOR TITLE");
}
