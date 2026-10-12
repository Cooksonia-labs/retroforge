/*
 * pointer-shooter -- aim with the Wiimote, A shoots, twenty waves and four
 * bosses.
 *
 *   TITLE      : A starts, HOME leaves
 *   PLAYING    : point and press A; HOME pauses
 *   PAUSED     : HOME resumes, + ends the run
 *   ENDING     : victory or game over, then A for the title
 *
 * This file is only the game loop and what each state shows. The pieces it
 * is made of live elsewhere and are host-tested:
 *
 *   ../common/  state machine, text, sprites, collision, sound
 *   wave.c      how hard wave N is
 *   target.c    the six movement patterns and the hit-scan
 *   hiscore.c   the save file
 *
 * Every number that decides how it feels is in config.h.
 */

#include <stdlib.h>
#include <gccore.h>
#include <grrlib.h>
#include <ogc/lwp_watchdog.h> /* gettime(), ticks_to_millisecs() */
#include <wiiuse/wpad.h>

#include "game_state.h"
#include "sound.h"
#include "text.h"

#include "config.h"
#include "hiscore.h"
#include "target.h"
#include "wave.h"

/* ----------------------------------------------------------------- state */

static f32 screen_w, screen_h;
static Rect arena;

static u32 pressed;
static ir_t ir;

static Target targets[MAX_TARGETS];
static WaveSpec spec;

static int lives;
static int score;
static int combo;
static int destroyed;    /* kills that count towards clearing this wave */
static int spawn_seq;    /* every spawn ever, so patterns and lanes vary */
static int spawn_timer;  /* frames until the next arrival */
static int round_timer;  /* frames left on the wave clock */
static int banner_timer; /* frames the "WAVE n" banner stays up */
static int shot_cooldown;
static int muzzle_flash;

static int best_score;
static int best_wave;
static bool save_available;
static bool new_record;
static bool won;

static int fps, frames_this_second;
static u64 fps_window_start;

/* --------------------------------------------------------------- helpers */

static int combo_multiplier(void)
{
    const int extra = combo / COMBO_STEP;

    return 1 + (extra > COMBO_MAX ? COMBO_MAX : extra);
}

static void add_score(int points)
{
    score += points;

    /* Clamped so the score can always be written to the save file. A score
     * the format refuses would fail to save at the exact moment it is worth
     * saving. */
    if (score > HISCORE_MAX) {
        score = HISCORE_MAX;
    }
}

static int alive_targets(void)
{
    int n = 0;

    for (int i = 0; i < MAX_TARGETS; i++) {
        if (targets[i].alive) {
            n++;
        }
    }
    return n;
}

static bool boss_alive(void)
{
    for (int i = 0; i < MAX_TARGETS; i++) {
        if (targets[i].alive && targets[i].is_boss) {
            return true;
        }
    }
    return false;
}

static const Target *find_boss(void)
{
    for (int i = 0; i < MAX_TARGETS; i++) {
        if (targets[i].alive && targets[i].is_boss) {
            return &targets[i];
        }
    }
    return NULL;
}

static void quit_to_loader(void)
{
    sound_shutdown();
    text_exit();
    GRRLIB_Exit();
    exit(0);
}

/* ------------------------------------------------------------ wave setup */

static void begin_wave(int number)
{
    spec = wave_spec(number);

    for (int i = 0; i < MAX_TARGETS; i++) {
        targets[i].alive = false;
    }

    destroyed = 0;
    spawn_timer = spec.spawn_frames;
    round_timer = spec.round_frames;
    banner_timer = WAVE_BANNER_FRAMES;

    if (spec.is_boss) {
        targets[0] = target_spawn_boss(&spec, arena);
        music_play(MUSIC_TENSE);
    } else {
        music_play(MUSIC_ACTION);
    }
}

static void spawn_one(void)
{
    /* The boss occupies one of the wave's slots, so its escorts cannot fill
     * the screen on top of it. */
    if (alive_targets() >= spec.max_alive) {
        return;
    }

    for (int i = 0; i < MAX_TARGETS; i++) {
        if (targets[i].alive) {
            continue;
        }

        targets[i] = target_spawn(
            &spec, arena, wave_pick_pattern(spec.wave, spawn_seq), spawn_seq);
        spawn_seq++;
        return;
    }
}

static void end_run(bool victory)
{
    won = victory;
    new_record = false;

    if (score > best_score) {
        best_score = score;
        best_wave = spec.wave;
        /* The only write in the game, and only if a device took one. */
        new_record = save_available && hiscore_save(best_score, best_wave);
    }

    gs_request(GS_GAME_OVER);
}

static void lose_life(void)
{
    combo = 0;
    lives--;
    sound_play(SFX_GAME_OVER);

    if (lives <= 0) {
        end_run(false);
    }
}

static void clear_wave(void)
{
    sound_play(SFX_PICKUP);
    add_score(SCORE_WAVE_CLEAR +
              (round_timer / FRAMES_PER_SECOND) * SCORE_PER_SECOND_LEFT);

    if (spec.wave >= WAVE_COUNT) {
        end_run(true);
        return;
    }

    begin_wave(spec.wave + 1);
}

/* --------------------------------------------------------------- shooting */

static void fire(void)
{
    if (shot_cooldown > 0) {
        return;
    }

    shot_cooldown = SHOT_COOLDOWN_FRAMES;
    muzzle_flash = FLASH_FRAMES;
    sound_play(SFX_SHOOT);

    /* No crosshair means the remote is not aimed at the sensor bar, so
     * there is nothing to shoot at -- but the shot is still spent, which is
     * what stops a player firing blind while the pointer is off screen. */
    if (!ir.valid) {
        combo = 0;
        return;
    }

    const int hit = shot_resolve(targets, MAX_TARGETS, (Vec2) {ir.x, ir.y});

    if (hit < 0) {
        combo = 0;
        return;
    }

    Target *t = &targets[hit];
    const bool was_boss = t->is_boss;
    const int multiplier = combo_multiplier();
    const bool killed = target_hit(t);

    combo++;
    sound_play(SFX_HIT);

    if (was_boss) {
        add_score(SCORE_PER_BOSS_HIT * multiplier);
        if (killed) {
            add_score(SCORE_BOSS_BONUS * spec.wave);
        }
    } else if (killed) {
        add_score(SCORE_PER_TARGET * spec.wave * multiplier);
    }

    /* On a boss wave only the boss counts towards the quota of one. Letting
     * an escort kill clear the wave would end a boss fight the moment it
     * started. */
    if (killed && (!spec.is_boss || was_boss)) {
        destroyed++;
    }
}

/* ---------------------------------------------------------------- TITLE */

static void title_enter(void)
{
    music_play(MUSIC_TITLE);
}

static void title_update(void)
{
    if (pressed & WPAD_BUTTON_A) {
        gs_request(GS_PLAYING);
    }
    if (pressed & WPAD_BUTTON_HOME) {
        quit_to_loader();
    }
}

static void title_draw(void)
{
    GRRLIB_FillScreen(COL_BACKGROUND);

    text_draw_centred(screen_w / 2, 72, COL_TEXT, 3.0f, GAME_TITLE);
    text_draw_centred(screen_w / 2, 128, COL_DIM, 1.0f,
                      "%d WAVES   %d BOSSES   %d LIVES", WAVE_COUNT,
                      WAVE_COUNT / BOSS_EVERY, LIVES_START);

    text_draw_centred(screen_w / 2, 196, COL_ACCENT, 2.0f, "PRESS A TO START");

    text_draw_centred(screen_w / 2, 262, COL_TEXT, 1.0f, "POINT TO AIM");
    text_draw_centred(screen_w / 2, 282, COL_TEXT, 1.0f, "A SHOOTS");
    text_draw_centred(screen_w / 2, 302, COL_TEXT, 1.0f, "HOME PAUSES");

    if (best_score > 0) {
        text_draw_centred(screen_w / 2, 350, COL_WARN, 1.0f,
                          "BEST %d  ON WAVE %d", best_score, best_wave);
    } else if (!save_available) {
        text_draw_centred(screen_w / 2, 350, COL_DANGER, 1.0f,
                          "NO SD CARD - SCORES WILL NOT BE KEPT");
    }

    text_draw_centred(screen_w / 2, 404, COL_DIM, 1.0f, "HOME TO EXIT");
}

/* -------------------------------------------------------------- PLAYING */

static void playing_enter(void)
{
    lives = LIVES_START;
    score = 0;
    combo = 0;
    spawn_seq = 0;
    shot_cooldown = 0;
    muzzle_flash = 0;
    won = false;

    begin_wave(1);
}

static void playing_update(void)
{
    if (pressed & WPAD_BUTTON_HOME) {
        gs_request(GS_PAUSED);
        return;
    }

    if (shot_cooldown > 0) {
        shot_cooldown--;
    }
    if (muzzle_flash > 0) {
        muzzle_flash--;
    }
    if (banner_timer > 0) {
        banner_timer--;
    }

    if (pressed & WPAD_BUTTON_A) {
        fire();
    }

    for (int i = 0; i < MAX_TARGETS; i++) {
        if (!targets[i].alive) {
            continue;
        }

        target_update(&targets[i], arena);

        if (target_escaped(&targets[i], arena)) {
            targets[i].alive = false;
            lose_life();

            /* lose_life() can end the run, and the rest of this tick would
             * then be moving targets belonging to a wave nobody is playing. */
            if (gs_current() != GS_PLAYING) {
                return;
            }
        }
    }

    if (spec.is_boss && !boss_alive() && destroyed < spec.targets) {
        /* Can only happen if a boss died without being counted, which would
         * be a bug in fire(). Clearing the wave is the safe reading: better
         * than a boss fight with no boss in it. */
        destroyed = spec.targets;
    }

    if (destroyed >= spec.targets) {
        clear_wave();
        return;
    }

    /* Escorts keep arriving during a boss fight; ordinary waves just spawn. */
    if (--spawn_timer <= 0) {
        spawn_timer = spec.spawn_frames;
        spawn_one();
    }

    if (--round_timer <= 0) {
        lose_life();
        if (gs_current() == GS_PLAYING) {
            /* Out of time, but not out of lives: the wave starts over. */
            begin_wave(spec.wave);
        }
    }
}

static void draw_crosshair(void)
{
    if (!ir.valid) {
        return;
    }

    const u32 colour = (muzzle_flash > 0) ? COL_FLASH : COL_CROSSHAIR;

    GRRLIB_Circle(ir.x, ir.y, CROSSHAIR_RADIUS, colour, false);
    GRRLIB_Line(ir.x - CROSSHAIR_ARM, ir.y, ir.x + CROSSHAIR_ARM, ir.y, colour);
    GRRLIB_Line(ir.x, ir.y - CROSSHAIR_ARM, ir.x, ir.y + CROSSHAIR_ARM, colour);

    /* A dot while the shot is recharging, so the cooldown is visible rather
     * than felt as the game ignoring the button. */
    if (shot_cooldown == 0) {
        GRRLIB_Circle(ir.x, ir.y, 2.0f, colour, true);
    }
}

static void draw_hud(void)
{
    GRRLIB_Rectangle(0, 0, screen_w, HUD_HEIGHT, COL_HUD_PANEL, true);

    text_draw(16, 10, COL_TEXT, 1.0f, "SCORE %d", score);
    text_draw(16, 30, COL_DIM, 1.0f, "BEST %d", best_score);

    const char *label = spec.is_boss ? "BOSS" : "WAVE";
    text_draw_centred(screen_w / 2, 10, COL_ACCENT, 1.0f, "%s %d / %d", label,
                      spec.wave, WAVE_COUNT);

    const int seconds_left = round_timer / FRAMES_PER_SECOND;
    const u32 clock_colour = (seconds_left <= 10) ? COL_DANGER : COL_DIM;
    text_draw_centred(screen_w / 2, 30, clock_colour, 1.0f, "TIME %d",
                      seconds_left);

    if (spec.is_boss) {
        const Target *boss = find_boss();
        if (boss != NULL && boss->max_hp > 0) {
            const f32 bar_w = 180.0f;
            const f32 bar_x = screen_w - bar_w - 16.0f;
            const f32 filled = bar_w * (f32) boss->hp / (f32) boss->max_hp;

            GRRLIB_Rectangle(bar_x, 12, bar_w, 12, COL_ARENA_EDGE, true);
            GRRLIB_Rectangle(bar_x, 12, filled, 12, COL_DANGER, true);
        }
    } else {
        text_draw(screen_w - 150, 10, COL_TEXT, 1.0f, "LEFT %d",
                  spec.targets - destroyed);
    }

    /* Lives as pips rather than a number: countable at a glance mid-wave. */
    for (int i = 0; i < lives; i++) {
        GRRLIB_Rectangle(screen_w - 150.0f + (f32) i * 18.0f, 34.0f, 12.0f,
                         12.0f, COL_WARN, true);
    }

    if (combo_multiplier() > 1) {
        text_draw_centred(screen_w / 2, screen_h - 28, COL_WARN, 1.0f,
                          "COMBO x%d", combo_multiplier());
    }
}

static void draw_field(void)
{
    GRRLIB_FillScreen(COL_BACKGROUND);

    /* The arena outline, so the bottom edge a target escapes through is
     * somewhere the player can see. */
    GRRLIB_Rectangle(arena.x, arena.y, arena.w, arena.h, COL_ARENA_EDGE, false);

    for (int i = 0; i < MAX_TARGETS; i++) {
        target_draw(&targets[i]);
    }

    draw_hud();
    draw_crosshair();
}

static void playing_draw(void)
{
    draw_field();

    if (banner_timer > 0) {
        const char *headline = spec.is_boss ? "BOSS" : "WAVE";

        text_draw_centred(screen_w / 2, screen_h / 2 - 20, COL_TEXT, 3.0f,
                          "%s %d", headline, spec.wave);
    }
}

/* --------------------------------------------------------------- PAUSED */

static void paused_update(void)
{
    if (pressed & WPAD_BUTTON_HOME) {
        gs_request(GS_PLAYING);
    }
    if (pressed & WPAD_BUTTON_PLUS) {
        end_run(false);
    }
}

static void paused_draw(void)
{
    draw_field();
    GRRLIB_Rectangle(0, 0, screen_w, screen_h, COL_VEIL, true);

    text_draw_centred(screen_w / 2, 130, COL_TEXT, 3.0f, "PAUSED");
    text_draw_centred(screen_w / 2, 206, COL_ACCENT, 1.0f, "HOME TO RESUME");
    text_draw_centred(screen_w / 2, 230, COL_ACCENT, 1.0f, "+ TO END THE RUN");

    /* Where the score will be written, or that it will not be -- so "my
     * high score vanished" has an answer on screen. */
    const char *path = hiscore_path();
    if (path != NULL) {
        text_draw_centred(screen_w / 2, 320, COL_DIM, 1.0f, "SAVING TO %s",
                          path);
    } else {
        text_draw_centred(screen_w / 2, 320, COL_DANGER, 1.0f,
                          "NO WRITABLE SD CARD - SCORES ARE NOT SAVED");
    }

    text_draw_centred(screen_w / 2, 356, COL_DIM, 1.0f, "FPS %d", fps);
}

/* --------------------------------------------------------------- ENDING */

/*
 * Win and lose share this state. The shared state machine in common/ has
 * four states and growing a fifth for one screen would push that change
 * onto every other template; a flag picks the copy instead.
 */
static void ending_enter(void)
{
    music_stop();
    sound_play(won ? SFX_PICKUP : SFX_GAME_OVER);
}

static void ending_update(void)
{
    if (pressed & WPAD_BUTTON_A) {
        gs_request(GS_TITLE);
    }
    if (pressed & WPAD_BUTTON_HOME) {
        quit_to_loader();
    }
}

static void ending_draw(void)
{
    GRRLIB_FillScreen(COL_BACKGROUND);

    if (won) {
        text_draw_centred(screen_w / 2, 84, COL_ACCENT, 3.0f, "VICTORY");
        text_draw_centred(screen_w / 2, 140, COL_TEXT, 1.0f,
                          "ALL %d WAVES CLEARED", WAVE_COUNT);
    } else {
        text_draw_centred(screen_w / 2, 84, COL_DANGER, 3.0f, "GAME OVER");
        text_draw_centred(screen_w / 2, 140, COL_TEXT, 1.0f,
                          "REACHED WAVE %d OF %d", spec.wave, WAVE_COUNT);
    }

    text_draw_centred(screen_w / 2, 198, COL_TEXT, 2.0f, "SCORE %d", score);

    if (new_record) {
        text_draw_centred(screen_w / 2, 254, COL_WARN, 2.0f, "NEW HIGH SCORE");
    } else if (save_available) {
        text_draw_centred(screen_w / 2, 258, COL_DIM, 1.0f, "BEST %d",
                          best_score);
    } else {
        text_draw_centred(screen_w / 2, 258, COL_DANGER, 1.0f,
                          "NOT SAVED - NO WRITABLE SD CARD");
    }

    text_draw_centred(screen_w / 2, 352, COL_DIM, 1.0f, "A FOR TITLE");
    text_draw_centred(screen_w / 2, 376, COL_DIM, 1.0f, "HOME TO EXIT");
}

/* ------------------------------------------------------------------ main */

static const GameStateDef STATES[GS_COUNT] = {
    [GS_TITLE] = {title_enter, title_update, title_draw, "TITLE"},
    [GS_PLAYING] = {playing_enter, playing_update, playing_draw, "PLAYING"},
    [GS_PAUSED] = {NULL, paused_update, paused_draw, "PAUSED"},
    [GS_GAME_OVER] = {ending_enter, ending_update, ending_draw, "ENDING"},
};

int main(int argc, char **argv)
{
    (void) argc;
    (void) argv;

    if (GRRLIB_Init() < 0) {
        exit(1);
    }

    WPAD_Init();
    WPAD_SetDataFormat(WPAD_CHAN_0, WPAD_FMT_BTNS_ACC_IR);

    /* rmode is GRRLIB's global, valid once GRRLIB_Init() has run. Giving
     * WPAD the same resolution means ir.x / ir.y arrive in screen pixels,
     * which is what lets shot_resolve() compare them with target boxes. */
    screen_w = rmode->fbWidth;
    screen_h = rmode->xfbHeight;
    WPAD_SetVRes(WPAD_CHAN_0, rmode->fbWidth, rmode->xfbHeight);

    arena = arena_make(screen_w, screen_h);

    if (!text_init()) {
        GRRLIB_Exit();
        exit(1);
    }

    /* Neither of these is worth refusing to run over: a silent game still
     * plays, and a game that cannot save still plays -- it just says so. */
    sound_init();
    save_available = hiscore_mount();
    if (save_available) {
        best_score = hiscore_load();
        best_wave = hiscore_load_wave();
    }

    /* So the ending screen has a wave to report even if the player quits
     * from the title without ever starting a run. */
    spec = wave_spec(1);

    fps_window_start = gettime();
    gs_init(STATES, GS_TITLE);

    while (1) {
        WPAD_ScanPads();
        pressed = WPAD_ButtonsDown(WPAD_CHAN_0);
        WPAD_IR(WPAD_CHAN_0, &ir);

        gs_tick();
        gs_draw();

        /* GRRLIB_Render() flips the framebuffer AND waits for vsync -- it is
         * the frame boundary, and the clock every timer in this file counts
         * in. Do not add VIDEO_WaitVSync(): the extra wait would halve the
         * frame rate and every wave would take twice as long as config.h
         * says. */
        GRRLIB_Render();

        frames_this_second++;
        if (ticks_to_millisecs(gettime() - fps_window_start) >= 1000) {
            fps = frames_this_second;
            frames_this_second = 0;
            fps_window_start = gettime();
        }
    }

    return 0;
}
