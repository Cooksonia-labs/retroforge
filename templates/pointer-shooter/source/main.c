/*
 * pointer-shooter -- aim with the Wiimote, A shoots, twenty waves and four
 * bosses.
 *
 *   TITLE      : A starts, HOME leaves
 *   PLAYING    : point and press A; HOME pauses
 *   PAUSED     : HOME resumes, + ends the run
 *   ENDING     : victory or game over, then A for the title
 *
 * This file is the rules and the loop. Everything it is made of lives
 * elsewhere, and all of it except the drawing is host-tested:
 *
 *   ../common/  state machine, text, sprites, collision, sound
 *   wave.c      how hard wave N is
 *   target.c    the six movement patterns and the hit-scan
 *   hiscore.c   the save file
 *   run.c       the state of the run in progress
 *   hud.c       every pixel drawn on screen
 *
 * To change how it PLAYS, edit the numbers in config.h and the rules here.
 * To change how it LOOKS, edit the colours in config.h and hud.c.
 */

#include <stdlib.h>
#include <gccore.h>
#include <grrlib.h>
#include <ogc/lwp_watchdog.h> /* gettime(), ticks_to_millisecs() */

#include "controls.h"
#include "game_state.h"
#include "sound.h"
#include "text.h"

#include "config.h"
#include "hiscore.h"
#include "hud.h"
#include "run.h"
#include "target.h"
#include "wave.h"

static Run run;

static u32 pressed;
static int frames_this_second;
static u64 fps_window_start;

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
    run.spec = wave_spec(number);

    for (int i = 0; i < MAX_TARGETS; i++) {
        run.targets[i].alive = false;
    }

    run.destroyed = 0;
    run.spawn_timer = run.spec.spawn_frames;
    run.round_timer = run.spec.round_frames;
    run.banner_timer = WAVE_BANNER_FRAMES;

    if (run.spec.is_boss) {
        run.targets[0] = target_spawn_boss(&run.spec, run.arena);
        music_play(MUSIC_TENSE);
    } else {
        music_play(MUSIC_ACTION);
    }
}

static void spawn_one(void)
{
    /* The boss holds one of the wave's slots, so escorts cannot bury it. */
    if (run_alive_targets(&run) >= run.spec.max_alive) {
        return;
    }

    for (int i = 0; i < MAX_TARGETS; i++) {
        if (run.targets[i].alive) {
            continue;
        }

        run.targets[i] = target_spawn(
            &run.spec, run.arena,
            wave_pick_pattern(run.spec.wave, run.spawn_seq), run.spawn_seq);
        run.spawn_seq++;
        return;
    }
}

static void end_run(bool victory)
{
    run.won = victory;
    run.new_record = false;

    if (run.score > run.best_score) {
        run.best_score = run.score;
        run.best_wave = run.spec.wave;
        /* The game's only write, and only if a device took one. */
        run.new_record =
            run.save_available && hiscore_save(run.best_score, run.best_wave);
    }

    gs_request(GS_GAME_OVER);
}

static void lose_life(void)
{
    run.combo = 0;
    run.lives--;
    sound_play(SFX_GAME_OVER);

    if (run.lives <= 0) {
        end_run(false);
    }
}

static void clear_wave(void)
{
    sound_play(SFX_PICKUP);
    run_add_score(&run, SCORE_WAVE_CLEAR +
                            run_seconds_left(&run) * SCORE_PER_SECOND_LEFT);

    if (run.spec.wave >= WAVE_COUNT) {
        end_run(true);
        return;
    }

    begin_wave(run.spec.wave + 1);
}

/* -------------------------------------------------------------- shooting */

static void fire(void)
{
    if (run.shot_cooldown > 0) {
        return;
    }

    run.shot_cooldown = SHOT_COOLDOWN_FRAMES;
    run.muzzle_flash = FLASH_FRAMES;
    sound_play(SFX_SHOOT);

    /* No crosshair means the remote is not aimed at the sensor bar, so there
     * is nothing to shoot at -- but the shot is still spent, which is what
     * stops a player firing blind with the pointer off screen. */
    if (!run.pointer_valid) {
        run.combo = 0;
        return;
    }

    const int hit = shot_resolve(run.targets, MAX_TARGETS,
                                 (Vec2) {run.pointer_x, run.pointer_y});

    if (hit < 0) {
        run.combo = 0;
        return;
    }

    Target *t = &run.targets[hit];
    const bool was_boss = t->is_boss;
    const int multiplier = run_combo_multiplier(&run);
    const bool killed = target_hit(t);

    run.combo++;
    sound_play(SFX_HIT);

    if (was_boss) {
        run_add_score(&run, SCORE_PER_BOSS_HIT * multiplier);
        if (killed) {
            run_add_score(&run, SCORE_BOSS_BONUS * run.spec.wave);
        }
    } else if (killed) {
        run_add_score(&run, SCORE_PER_TARGET * run.spec.wave * multiplier);
    }

    /* On a boss wave only the boss counts towards the quota of one. Letting
     * an escort kill clear the wave would end a boss fight the moment it
     * started. */
    if (killed && (!run.spec.is_boss || was_boss)) {
        run.destroyed++;
    }
}

/* ----------------------------------------------------------------- TITLE */

static void title_enter(void)
{
    music_play(MUSIC_TITLE);
}

static void title_update(void)
{
    if (pressed & RF_BTN_A) {
        gs_request(GS_PLAYING);
    }
    if (pressed & RF_BTN_HOME) {
        quit_to_loader();
    }
}

static void title_draw(void)
{
    hud_draw_title(&run);
}

/* --------------------------------------------------------------- PLAYING */

static void playing_enter(void)
{
    run.lives = LIVES_START;
    run.score = 0;
    run.combo = 0;
    run.spawn_seq = 0;
    run.shot_cooldown = 0;
    run.muzzle_flash = 0;
    run.won = false;

    begin_wave(1);
}

static void playing_update(void)
{
    if (pressed & RF_BTN_HOME) {
        gs_request(GS_PAUSED);
        return;
    }

    if (run.shot_cooldown > 0) {
        run.shot_cooldown--;
    }
    if (run.muzzle_flash > 0) {
        run.muzzle_flash--;
    }
    if (run.banner_timer > 0) {
        run.banner_timer--;
    }

    if (pressed & RF_BTN_A) {
        fire();
    }

    for (int i = 0; i < MAX_TARGETS; i++) {
        if (!run.targets[i].alive) {
            continue;
        }

        target_update(&run.targets[i], run.arena);

        if (target_escaped(&run.targets[i], run.arena)) {
            run.targets[i].alive = false;
            lose_life();

            /* lose_life() can end the run, and the rest of this tick would
             * then be moving targets belonging to a wave nobody is playing. */
            if (gs_current() != GS_PLAYING) {
                return;
            }
        }
    }

    if (run.destroyed >= run.spec.targets) {
        clear_wave();
        return;
    }

    /* Escorts keep arriving during a boss fight; ordinary waves just spawn. */
    if (--run.spawn_timer <= 0) {
        run.spawn_timer = run.spec.spawn_frames;
        spawn_one();
    }

    if (--run.round_timer <= 0) {
        lose_life();
        if (gs_current() == GS_PLAYING) {
            /* Out of time but not out of lives: the wave starts over. */
            begin_wave(run.spec.wave);
        }
    }
}

static void playing_draw(void)
{
    hud_draw_field(&run);
    hud_draw_banner(&run);
}

/* ---------------------------------------------------------------- PAUSED */

static void paused_update(void)
{
    if (pressed & RF_BTN_HOME) {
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

/* ---------------------------------------------------------------- ENDING */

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
    if (pressed & RF_BTN_A) {
        gs_request(GS_TITLE);
    }
    if (pressed & RF_BTN_HOME) {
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

    /*
     * rmode is GRRLIB's global, valid once GRRLIB_Init() has run, and the
     * screen size is what makes the aiming point arrive in SCREEN PIXELS --
     * which is what lets shot_resolve() compare it with target boxes.
     *
     * On a Wii the aiming point is the remote's infrared pointer, told this
     * resolution so it reports pixels. ON A GAMECUBE THERE IS NO POINTER AT
     * ALL, so the shim drives a cursor with the analogue stick and clamps it
     * to this same rectangle. Either way this file reads one aiming point and
     * cannot tell which it was handed -- see templates/common/controls.h.
     */
    run.screen_w = rmode->fbWidth;
    run.screen_h = rmode->xfbHeight;
    controls_init(run.screen_w, run.screen_h, RF_NEEDS_POINTER);

    run.arena = arena_make(run.screen_w, run.screen_h);

    if (!text_init()) {
        GRRLIB_Exit();
        exit(1);
    }

    /* Neither of these is worth refusing to run over: a silent game still
     * plays, and a game that cannot save still plays -- it just says so. */
    sound_init();
    /* Narrow the save file's stage range from the format's generic 1..999
     * to this game's actual wave count, so a save claiming wave 400 is
     * refused rather than loaded. */
    hiscore_set_stage_limit(WAVE_COUNT);
    run.save_available = hiscore_mount("pointer-shooter");
    if (run.save_available) {
        run.best_score = hiscore_load();
        run.best_wave = hiscore_load_stage();
    }

    /* So the ending screen has a wave to report even if the player leaves
     * from the title without ever starting a run. */
    run.spec = wave_spec(1);

    fps_window_start = gettime();
    gs_init(STATES, GS_TITLE);

    while (1) {
        controls_scan();

        const Controls *in = controls();

        pressed = in->pressed;
        run.pointer_valid = in->pointer_valid;
        run.pointer_x = in->pointer_x;
        run.pointer_y = in->pointer_y;

        gs_tick();
        gs_draw();

        /* GRRLIB_Render() flips the framebuffer AND waits for vsync -- it is
         * the frame boundary, and the clock every timer in this file counts
         * in. Do not add VIDEO_WaitVSync(): the extra wait would halve the
         * frame rate and every wave would take twice as long as config.h
         * says it should. */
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
