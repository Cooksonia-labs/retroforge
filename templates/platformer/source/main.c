/*
 * platformer -- hold the Wiimote sideways, run with the D-pad, jump with 2.
 *
 *   TITLE    : 2 starts, HOME leaves
 *   PLAYING  : D-pad runs, 2 jumps, 1 pauses
 *   PAUSED   : 1 resumes, + ends the run
 *   ENDING   : victory or game over, then 2 for the title
 *
 * This file is the rules and the loop. Everything it is made of lives
 * elsewhere, and all of it except the drawing is host-tested:
 *
 *   ../common/  state machine, text, sprites, collision, sound, hiscore
 *   levels.c    the level art and the loader
 *   physics.c   gravity, the jump arc, tile collision
 *   boss.c      the fight at the end
 *   run.c       the state of the run in progress
 *   hud.c       every pixel drawn on screen
 *
 * To change how it PLAYS, edit the numbers in config.h and the rules here.
 * To change how it LOOKS, edit the colours in config.h and hud.c.
 * To change the LEVELS, edit the character art in levels.h.
 */

#include <stdlib.h>
#include <gccore.h>
#include <grrlib.h>
#include <ogc/lwp_watchdog.h> /* gettime(), ticks_to_millisecs() */

#include "controls.h"
#include "game_state.h"
#include "hiscore.h"
#include "sound.h"
#include "text.h"

#include "boss.h"
#include "config.h"
#include "hud.h"
#include "levels.h"
#include "physics.h"
#include "run.h"

static Run run;

static u32 pressed, held;
static int frames_this_second;
static u64 fps_window_start;

static void quit_to_loader(void)
{
    sound_shutdown();
    text_exit();
    GRRLIB_Exit();
    exit(0);
}

/* ----------------------------------------------------------- level setup */

static void start_level(int index)
{
    if (!level_load(&run.level, index)) {
        /* A level that will not load is a corrupt build, not a game state.
         * levels.h is validated by `make test`, so reaching this means the
         * data and the code disagree -- restart the run rather than play a
         * level that is not there. */
        level_load(&run.level, 0);
    }

    player_spawn(&run.player, run.level.start);
    run.coins_taken = 0;
    run.timer = run.level.time_frames;
    run.banner = 90;
    run.camera_x = camera_for(&run.player, run.screen_w);

    if (run.level.has_boss) {
        boss_spawn(&run.boss, run.level.boss_start);
        music_play(MUSIC_TENSE);
    } else {
        run.boss.alive = false;
        music_play(MUSIC_ACTION);
    }
}

static void end_run(bool victory)
{
    run.won = victory;
    run.new_record = false;

    if (run.score > run.best_score) {
        run.best_score = run.score;
        run.best_level = run_level_number(&run);
        /* The game's only write, and only if a device took one. */
        run.new_record =
            run.save_available && hiscore_save(run.best_score, run.best_level);
    }

    gs_request(GS_GAME_OVER);
}

static void lose_life(void)
{
    run.lives--;
    sound_play(SFX_GAME_OVER);

    if (run.lives <= 0) {
        end_run(false);
        return;
    }

    /* Same level, from the start. A checkpoint system would be kinder, but
     * restarting the level is what makes the lives mean something. */
    start_level(run.level.index);
}

static void clear_level(void)
{
    sound_play(SFX_PICKUP);
    run_add_score(&run, LEVEL_CLEAR_SCORE +
                            run_seconds_left(&run) * SCORE_PER_SECOND_LEFT);

    if (run_all_coins_taken(&run)) {
        run_add_score(&run, ALL_COINS_BONUS);
    }

    if (run.level.index >= LEVEL_COUNT - 1) {
        end_run(true);
        return;
    }

    start_level(run.level.index + 1);
}

/* ---------------------------------------------------------------- TITLE */

static void title_enter(void)
{
    music_play(MUSIC_TITLE);
}

static void title_update(void)
{
    if (pressed & START_BUTTON) {
        gs_request(GS_PLAYING);
    }
    if (pressed & QUIT_BUTTON) {
        quit_to_loader();
    }
}

static void title_draw(void)
{
    hud_draw_title(&run);
}

/* -------------------------------------------------------------- PLAYING */

static void playing_enter(void)
{
    run.lives = LIVES_START;
    run.score = 0;
    run.won = false;

    start_level(0);
}

static void playing_update(void)
{
    if (pressed & PAUSE_BUTTON) {
        gs_request(GS_PAUSED);
        return;
    }

    if (run.banner > 0) {
        run.banner--;
    }

    /*
     * The sideways grip, in one place. config.h names these because the
     * mapping is genuinely confusing: the remote is rotated 90 degrees
     * anticlockwise, so libogc's UP is the player's LEFT.
     */
    const PlayerInput in = {
        (held & RUN_LEFT_BUTTON) != 0,
        (held & RUN_RIGHT_BUTTON) != 0,
        (pressed & JUMP_BUTTON) != 0,
        (held & JUMP_BUTTON) != 0,
    };

    const StepEvents ev = player_step(&run.player, &run.level, in);

    if (ev.jumped) {
        sound_play(SFX_SHOOT); /* the only short blip in the shared set */
    }
    if (ev.coins > 0) {
        run.coins_taken += ev.coins;
        run_add_score(&run, COIN_SCORE * ev.coins);
        sound_play(SFX_PICKUP);
    }

    /* The boss moves after the player, so a stomp is resolved against where
     * the player actually landed this frame. */
    if (run.level.has_boss && run.boss.alive) {
        const BossEvents bev = boss_step(&run.boss, &run.player, &run.level);

        if (bev.stomped) {
            sound_play(SFX_HIT);
            run_add_score(&run, COIN_SCORE);
        }
        if (bev.killed) {
            run_add_score(&run, BOSS_SCORE);
            clear_level();
            return;
        }
        if (bev.hurt_player) {
            lose_life();
            return;
        }
    }

    if (ev.hit_hazard || ev.fell_out) {
        lose_life();
        return;
    }

    /* The boss arena has no exit: it is cleared by the kill above. */
    if (ev.reached_exit && !run.level.has_boss) {
        clear_level();
        return;
    }

    if (--run.timer <= 0) {
        lose_life();
        return;
    }

    run.camera_x = camera_for(&run.player, run.screen_w);
}

static void playing_draw(void)
{
    hud_draw_world(&run);
    hud_draw_banner(&run);
}

/* --------------------------------------------------------------- PAUSED */

static void paused_update(void)
{
    if (pressed & PAUSE_BUTTON) {
        gs_request(GS_PLAYING);
    }
    if (pressed & RF_BTN_PLUS) {
        end_run(false);
    }
}

static void paused_draw(void)
{
    hud_draw_paused(&run);
}

/* --------------------------------------------------------------- ENDING */

/*
 * Win and lose share this state. The shared state machine in common/ has
 * four states, and growing a fifth for one screen would push that change
 * onto every other template; run.won picks the copy instead.
 */
static void ending_enter(void)
{
    music_stop();
    sound_play(run.won ? SFX_PICKUP : SFX_GAME_OVER);
}

static void ending_update(void)
{
    if (pressed & START_BUTTON) {
        gs_request(GS_TITLE);
    }
    if (pressed & QUIT_BUTTON) {
        quit_to_loader();
    }
}

static void ending_draw(void)
{
    hud_draw_ending(&run);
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

    /* Buttons only: this template never reads a pointer or a stick, because
     * the remote is held sideways and is not aimed at the sensor bar. On a
     * Wii that choice is the WPAD data format, which controls_init picks from
     * this flag; on a GameCube there is nothing to configure. */
    controls_init(rmode->fbWidth, rmode->xfbHeight, RF_NEEDS_BUTTONS);

    run.screen_w = rmode->fbWidth;
    run.screen_h = rmode->xfbHeight;

    if (!text_init()) {
        GRRLIB_Exit();
        exit(1);
    }

    /* Neither of these is worth refusing to run over: a silent game still
     * plays, and a game that cannot save still plays -- it just says so. */
    sound_init();

    /* Narrow the save file's generic 1..999 stage range to this game's
     * actual level count, so a save claiming level 400 is refused rather
     * than loaded. */
    hiscore_set_stage_limit(LEVEL_COUNT);
    run.save_available = hiscore_mount(SAVE_NAME);
    if (run.save_available) {
        run.best_score = hiscore_load();
        run.best_level = hiscore_load_stage();
    }

    /* So the ending screen has a level to report even if the player leaves
     * from the title without starting a run. */
    level_load(&run.level, 0);

    fps_window_start = gettime();
    gs_init(STATES, GS_TITLE);

    while (1) {
        controls_scan();
        pressed = controls()->pressed;
        held = controls()->held;

        gs_tick();
        gs_draw();

        /* GRRLIB_Render() flips the framebuffer AND waits for vsync -- it is
         * the frame boundary, and the clock every timer in this file counts
         * in. Do not add VIDEO_WaitVSync(): the extra wait would halve the
         * frame rate, and gravity and the level clocks are both measured in
         * frames, so the whole game would run at half speed. */
        GRRLIB_Render();

        frames_this_second++;
        if (ticks_to_millisecs(gettime() - fps_window_start) >= 1000) {
            run.fps = frames_this_second;
            frames_this_second = 0;
            fps_window_start = gettime();
        }
    }

    return 0;
}
