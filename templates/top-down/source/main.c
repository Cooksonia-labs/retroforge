/*
 * top-down -- move with the D-pad or a nunchuk stick, collect the scrap,
 * dodge everything that comes after you.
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
 *   arena.c     the playfield, the spawn placer and the pickups
 *   stages.c    how hard stage N is, and which enemy types it may spawn
 *   enemy.c     the five homing behaviours and the boss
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

#include "controls.h"
#include "game_state.h"
#include "hiscore.h"
#include "sound.h"
#include "text.h"

#include "arena.h"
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
 * The stick if there is one, the D-pad otherwise -- and the D-pad always,
 * because it is checked first and only falls through to the stick when no
 * button is held.
 *
 * That ordering is the whole safety net for the one path on this template
 * that could not be verified anywhere (see input.c), and the GameCube has
 * not widened that risk: it has added a second unplayed stick path beside
 * the first. If either convention is wrong on hardware, the D-pad works.
 *
 * THE #ifdef IS THE ONE PLACE THE TWO CONSOLES GENUINELY DIVERGE, and it is
 * here rather than in the shim because the two report a stick in different
 * shapes and neither shape is wrong. wiiuse gives a polar reading -- an
 * angle and a magnitude -- and libogc's pad gives two raw bytes. Making the
 * shim hand over one agreed form would mean a lossy round trip through an
 * angle on the GameCube, and on the Wii it would mean feeding
 * input_from_stick() something other than the exact floats it gets today,
 * which is the one thing the GameCube port promised not to do.
 */
static MoveInput read_move(void)
{
    const MoveInput dpad = input_from_dpad(
        (held & MOVE_UP_BUTTON) != 0, (held & MOVE_DOWN_BUTTON) != 0,
        (held & MOVE_LEFT_BUTTON) != 0, (held & MOVE_RIGHT_BUTTON) != 0);

    if (dpad.active || !run.stick_present) {
        return dpad;
    }

#ifdef HW_RVL
    /* The nunchuk, in wiiuse's own units. Unchanged from before the shim. */
    return input_from_stick(controls()->stick_angle_deg,
                            controls()->stick_magnitude);
#else
    /*
     * The GameCube stick. rf_stick_from_raw does the deadzone and the
     * normalising that input_from_stick does for the nunchuk -- including
     * the flip from the stick's +Y-is-up to the screen's +Y-is-down -- and
     * it is host-tested, which the nunchuk path cannot be.
     */
    const RfStick stick =
        rf_stick_from_raw(controls()->stick_raw_x, controls()->stick_raw_y);

    return (MoveInput) {stick.x, stick.y, stick.active};
#endif
}

/* ----------------------------------------------------------- stage setup */

static void start_stage(int stage)
{
    run.spec = stage_spec(stage);
    spawn_clear_arena(&run);

    run.player = sprite_make(run.arena.x + run.arena.w * 0.5f - PLAYER_SIZE / 2,
                             run.arena.y + run.arena.h * 0.5f - PLAYER_SIZE / 2,
                             PLAYER_SIZE, PLAYER_SIZE);
    run.hurt = 0;
    run.taken = 0;
    run.timer = run.spec.stage_frames;
    run.banner = 90;
    run.enemy_timer = run.spec.spawn_frames;
    run.pickup_timer = 1; /* one appears immediately, or the stage is empty */

    if (run.spec.is_boss) {
        /* The boss's HP is the stage's pickup quota: each pickup collected
         * lands a hit, so the quota and the fight are the same thing. */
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
        run_add_score(&run, BOSS_SCORE);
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

static void collect_pickups(void)
{
    const Rect player_box = sprite_bounds(&run.player);

    for (int i = 0; i < PICKUPS_ON_SCREEN; i++) {
        if (!run.pickups[i].active) {
            continue;
        }
        if (!arena_touching(player_box, sprite_bounds(&run.pickups[i].body))) {
            continue;
        }

        /* Deactivated as it is counted, so one pickup can never be
         * collected twice in the same frame. */
        run.pickups[i].active = false;
        run.taken++;
        run.streak++;
        run_add_score(&run, PICKUP_SCORE * run_multiplier(&run));
        sound_play(SFX_PICKUP);

        /* On a boss stage the pickup is the weapon. */
        if (run.spec.is_boss) {
            for (int e = 0; e < MAX_ENEMY_SLOTS; e++) {
                if (run.enemies[e].alive && run.enemies[e].type == ENEMY_BOSS) {
                    sound_play(SFX_HIT);
                    enemy_hit(&run.enemies[e]);
                    break;
                }
            }
        }
    }
}

static bool stage_is_cleared(void)
{
    /* A boss stage ends when the boss does; an ordinary one when the quota
     * is met. Checking the quota on a boss stage would clear it the moment
     * the last pickup was taken, a frame before the killing blow landed. */
    if (run.spec.is_boss) {
        return run_find_boss(&run) == NULL;
    }
    return run.taken >= run.spec.pickups;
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
    sprite_clamp_to(&run.player, run.arena);

    const Vec2 centre = sprite_centre(&run.player);
    for (int i = 0; i < MAX_ENEMY_SLOTS; i++) {
        enemy_step(&run.enemies[i], centre, run.arena);
    }

    collect_pickups();

    if (stage_is_cleared()) {
        clear_stage();
        return;
    }

    /* Contact. The invulnerability window is what stops one enemy taking
     * every life while the player is still inside it. */
    if (run.hurt <= 0) {
        const Rect player_box = sprite_bounds(&run.player);

        for (int i = 0; i < MAX_ENEMY_SLOTS; i++) {
            if (enemy_touches(&run.enemies[i], player_box)) {
                run.hurt = HURT_FRAMES;
                lose_life();
                return;
            }
        }
    }

    if (--run.enemy_timer <= 0) {
        run.enemy_timer = run.spec.spawn_frames;
        spawn_enemy(&run);
    }
    if (--run.pickup_timer <= 0) {
        run.pickup_timer = PICKUP_SPAWN_FRAMES;
        spawn_pickup(&run);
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

    /* A stick, and no aiming point -- the remote is held upright but never
     * pointed at the sensor bar. On a Wii that flag is what makes the shim
     * ask for a data format the expansion port is actually polled under,
     * without which a plugged-in nunchuk reports as absent and nothing
     * says so. */
    controls_init(rmode->fbWidth, rmode->xfbHeight, RF_NEEDS_STICK);

    run.screen_w = rmode->fbWidth;
    run.screen_h = rmode->xfbHeight;
    run.arena = arena_make(run.screen_w, run.screen_h);

    if (!text_init()) {
        GRRLIB_Exit();
        exit(1);
    }

    /* None of these is worth refusing to run over: a silent game still
     * plays, a game that cannot save still plays, and no stick at all just
     * means the D-pad. */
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
        controls_scan();
        pressed = controls()->pressed;
        held = controls()->held;

        /*
         * Answered every frame rather than once at startup, so a nunchuk
         * plugged in mid-game starts working and one pulled out stops being
         * read. The probe behind this is cheap; a stale answer costs the
         * player their controls until they restart the game.
         *
         * "Is there a stick" is a different question on each console -- a
         * probed nunchuk on a Wii, a connected pad on a GameCube -- which is
         * why it is the shim's to answer and not this file's.
         */
        run.stick_present = controls()->stick_present;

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
