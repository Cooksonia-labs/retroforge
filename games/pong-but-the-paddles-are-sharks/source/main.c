/*
 * pong, but the paddles are sharks -- swim your shark with the D-pad or a
 * nunchuk stick and bite the ball past the rival pod.
 *
 *   TITLE    : A starts, HOME leaves
 *   PLAYING  : D-pad or stick moves; HOME pauses
 *   PAUSED   : HOME resumes, + ends the run
 *   ENDING   : victory or game over, then A for the title
 *
 * This file is the rules and the loop. Everything it is made of lives
 * elsewhere, and all of it except the drawing is host-tested:
 *
 *   ../common/  state machine, text, sprites, collision, sound, hiscore
 *   arena.c     the pool, its two waters and the spawn placer
 *   ball.c      the serve, the bounce and the bite angle
 *   stages.c    how hard round N is, and which shark types it may send in
 *   enemy.c     the five rival behaviours and the apex shark
 *   input.c     buttons or a stick into a direction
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
#include <wiiuse/wpad.h>

#include "game_state.h"
#include "hiscore.h"
#include "sound.h"
#include "text.h"

#include "arena.h"
#include "ball.h"
#include "config.h"
#include "enemy.h"
#include "hud.h"
#include "input.h"
#include "run.h"
#include "spawn.h"
#include "stages.h"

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

/* ------------------------------------------------------------ the input */

/*
 * The stick if a nunchuk is plugged in, the D-pad otherwise -- and the
 * D-pad always, because it is checked first and only falls through to the
 * stick when no button is held.
 *
 * That ordering is the whole safety net for the one path on this template
 * that could not be verified anywhere (see input.c). If the stick's angle
 * convention turns out to be wrong on hardware, the D-pad still works.
 */
static MoveInput read_move(void)
{
    const MoveInput dpad = input_from_dpad(
        (held & MOVE_UP_BUTTON) != 0, (held & MOVE_DOWN_BUTTON) != 0,
        (held & MOVE_LEFT_BUTTON) != 0, (held & MOVE_RIGHT_BUTTON) != 0);

    if (dpad.active || !run.stick_present) {
        return dpad;
    }

    expansion_t exp;
    WPAD_Expansion(WPAD_CHAN_0, &exp);

    return input_from_stick(exp.nunchuk.js.ang, exp.nunchuk.js.mag);
}

/* ----------------------------------------------------------- stage setup */

static void start_stage(int stage)
{
    run.spec = stage_spec(stage);
    spawn_clear_arena(&run);

    run.player =
        sprite_make(run.lane.x + run.lane.w * 0.5f - PADDLE_W * 0.5f,
                    run.lane.y + run.lane.h * 0.5f - PADDLE_H * 0.5f, PADDLE_W,
                    PADDLE_H);
    run.hurt = 0;
    run.goals = 0;
    run.conceded = 0;
    run.timer = run.spec.stage_frames;
    run.banner = 90;
    run.enemy_timer = run.spec.spawn_frames;

    /* Served at you, so the round opens with a ball you have to go and meet.
     * Before any shark is placed: the placer keeps them clear of the ball,
     * and it can only do that once the ball is somewhere. */
    ball_serve(&run.ball, run.arena, run.spec.ball_speed, SERVE_AT_PLAYER,
               run.spawn_seq++);

    if (run.spec.is_boss) {
        /* The apex's HP is the round's goal target: every goal you put past
         * it lands a hit, so the target and the fight are the same thing. */
        spawn_boss(&run);
        music_play(MUSIC_TENSE);
    } else {
        music_play(MUSIC_ACTION);
    }
}

static void end_run(bool victory)
{
    run.won = victory;
    run.new_record = false;

    if (run.score > run.best_score) {
        run.best_score = run.score;
        run.best_stage = run.spec.stage;
        /* The game's only write, and only if a device took one. */
        run.new_record =
            run.save_available && hiscore_save(run.best_score, run.best_stage);
    }

    gs_request(GS_GAME_OVER);
}

static void lose_life(void)
{
    run.lives--;
    run.streak = 0;
    sound_play(SFX_GAME_OVER);

    if (run.lives <= 0) {
        end_run(false);
        return;
    }

    /* Same stage, from the start. A mid-stage respawn would drop the player
     * back into whatever was closing in on them. */
    start_stage(run.spec.stage);
}

static void clear_stage(void)
{
    sound_play(SFX_PICKUP);
    run_add_score(&run, STAGE_CLEAR_SCORE +
                            run_seconds_left(&run) * SCORE_PER_SECOND_LEFT);
    if (run.spec.is_boss) {
        run_add_score(&run, APEX_SCORE);
    }

    if (run.spec.stage >= STAGE_COUNT) {
        end_run(true);
        return;
    }

    start_stage(run.spec.stage + 1);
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
    run.streak = 0;
    run.spawn_seq = 0;
    run.won = false;

    start_stage(1);
}

/*
 * One bite a frame, at most. Your shark is asked first: if the ball is
 * overlapping both you and a rival -- which a scramble on the midline can
 * genuinely produce -- the player's bite is the one that lands.
 */
static void bite_the_ball(void)
{
    if (ball_bite(&run.ball, sprite_bounds(&run.player), SERVE_AT_POD)) {
        run_add_score(&run, BITE_SCORE);
        sound_play(SFX_SHOOT);
        return;
    }

    for (int i = 0; i < MAX_SHARK_SLOTS; i++) {
        if (!run.enemies[i].alive) {
            continue;
        }
        if (ball_bite(&run.ball, sprite_bounds(&run.enemies[i].body),
                      SERVE_AT_PLAYER)) {
            sound_play(SFX_SHOOT);
            return;
        }
    }
}

static void score_goal(void)
{
    run.goals++;
    run.streak++;
    run_add_score(&run, GOAL_SCORE * run_multiplier(&run));
    sound_play(SFX_PICKUP);

    /* On an apex round the goal is the weapon. */
    if (run.spec.is_boss) {
        for (int i = 0; i < MAX_SHARK_SLOTS; i++) {
            if (run.enemies[i].alive && run.enemies[i].type == SHARK_APEX) {
                sound_play(SFX_HIT);
                enemy_hit(&run.enemies[i]);
                break;
            }
        }
    }

    /* Served at whoever was just scored on, which is the fair way round. */
    ball_serve(&run.ball, run.arena, run.spec.ball_speed, SERVE_AT_POD,
               run.spawn_seq++);
}

static void concede_goal(void)
{
    run.conceded++;
    run.streak = 0;
    run.hurt = HURT_FRAMES;
    sound_play(SFX_HIT);

    ball_serve(&run.ball, run.arena, run.spec.ball_speed, SERVE_AT_PLAYER,
               run.spawn_seq++);
}

static bool stage_is_cleared(void)
{
    /*
     * An apex round ends when the apex does AND the target is met, an
     * ordinary one when the target is met. The apex has exactly as many hit
     * points as the round has goals in it, so on a clean round the two land
     * together; asking for both means a serve that slipped past a missing
     * apex cannot end the round early, and neither can the goal that is
     * about to land the killing blow.
     */
    if (run.spec.is_boss) {
        return run.goals >= run.spec.goals && run_find_boss(&run) == NULL;
    }
    return run.goals >= run.spec.goals;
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
    if (run.hurt > 0) {
        run.hurt--;
    }

    const MoveInput move = read_move();
    run.player.vel = (Vec2) {move.x * RUN_SPEED, move.y * RUN_SPEED};
    sprite_integrate(&run.player);
    /* The lane, not the whole pool: your shark defends your own goal line
     * and cannot swim out to meet the ball in the pod's water. */
    sprite_clamp_to(&run.player, run.lane);

    ball_step(&run.ball, run.arena);

    /* Every rival swims at the BALL, not at you -- they are paddles with
     * opinions, and the pool is wide enough that they never reach you. */
    const Vec2 centre = sprite_centre(&run.ball.body);
    for (int i = 0; i < MAX_SHARK_SLOTS; i++) {
        enemy_step(&run.enemies[i], centre, run.water);
    }

    bite_the_ball();

    const int crossed = ball_crossed(&run.ball, run.arena);
    if (crossed > 0) {
        score_goal();
    } else if (crossed < 0) {
        concede_goal();
    }

    if (stage_is_cleared()) {
        clear_stage();
        return;
    }

    /* The pod playing to the same number is what makes a round a race
     * rather than a chore: reaching it first costs a life. */
    if (run.conceded >= run.spec.goals) {
        lose_life();
        return;
    }

    if (--run.enemy_timer <= 0) {
        run.enemy_timer = run.spec.spawn_frames;
        spawn_enemy(&run);
    }

    if (--run.timer <= 0) {
        lose_life();
    }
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
    if (pressed & END_RUN_BUTTON) {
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

    WPAD_Init();
    /* BTNS_ACC rather than BTNS: the expansion port is only polled with a
     * data format that includes more than buttons, and the nunchuk's stick
     * arrives through WPAD_Expansion(). No IR is read -- the remote is held
     * upright but never pointed at the sensor bar. */
    WPAD_SetDataFormat(WPAD_CHAN_0, WPAD_FMT_BTNS_ACC);

    run.screen_w = rmode->fbWidth;
    run.screen_h = rmode->xfbHeight;
    run.arena = arena_make(run.screen_w, run.screen_h);
    run.lane = arena_player_lane(run.arena);
    run.water = arena_rival_water(run.arena);

    if (!text_init()) {
        GRRLIB_Exit();
        exit(1);
    }

    /* None of these is worth refusing to run over: a silent game still
     * plays, a game that cannot save still plays, and a missing nunchuk
     * just means the D-pad. */
    sound_init();

    hiscore_set_stage_limit(STAGE_COUNT);
    run.save_available = hiscore_mount(SAVE_NAME);
    if (run.save_available) {
        run.best_score = hiscore_load();
        run.best_stage = hiscore_load_stage();
    }

    /* So the ending screen has a stage to report even if the player leaves
     * from the title without starting a run. */
    run.spec = stage_spec(1);

    fps_window_start = gettime();
    gs_init(STATES, GS_TITLE);

    while (1) {
        WPAD_ScanPads();
        pressed = WPAD_ButtonsDown(WPAD_CHAN_0);
        held = WPAD_ButtonsHeld(WPAD_CHAN_0);

        /*
         * Probed every frame rather than once at startup, so a nunchuk
         * plugged in mid-game starts working and one pulled out stops
         * being read. WPAD_Probe is cheap; a stale answer costs the player
         * their controls until they restart the game.
         */
        u32 expansion = WPAD_EXP_NONE;
        run.stick_present =
            (WPAD_Probe(WPAD_CHAN_0, &expansion) == WPAD_ERR_NONE) &&
            (expansion == WPAD_EXP_NUNCHUK);

        gs_tick();
        gs_draw();

        /* GRRLIB_Render() flips the framebuffer AND waits for vsync -- it is
         * the frame boundary, and the clock every timer in this file counts
         * in. Do not add VIDEO_WaitVSync(): the extra wait would halve the
         * frame rate, and since the stage clocks and every spawn timer are
         * measured in frames, the whole game would run at half speed. */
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
