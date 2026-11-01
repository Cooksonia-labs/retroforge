/*
 * top-down -- move with the D-pad, collect the scrap, dodge everything that
 * comes after you. The PSP build.
 *
 *   TITLE    : X starts
 *   PLAYING  : D-pad moves; START pauses
 *   PAUSED   : START resumes, SELECT ends the run
 *   ENDING   : victory or game over, then X for the title
 *   ANY TIME : HOME returns to the PSP's own menu
 *
 * This file is the rules and the loop, and it is the PSP's copy of them
 * because the loop is one of the things a console genuinely changes.
 * Everything it is made of lives elsewhere, and the half that is the GAME is
 * compiled straight out of templates/top-down -- see the staging block in the
 * Makefile:
 *
 *   ../common/  state machine, sprites, collision, the font, hiscore format
 *   arena.c     the playfield, the spawn placer and the pickups
 *   stages.c    how hard stage N is, and which enemy types it may spawn
 *   enemy.c     the five homing behaviours and the boss
 *   input.c     buttons into a direction
 *   run.c       the state of the run in progress
 *
 * and the half that is the CONSOLE is here beside it: gfx.c, draw.c, text.c,
 * hud.c, pad.c and config.h.
 */

#include <pspctrl.h>
#include <pspkernel.h>
#include <stdbool.h>
#include <stdint.h>
#include <time.h>

#include "game_state.h"
#include "hiscore.h"

#include "arena.h"
#include "config.h"
#include "enemy.h"
#include "gfx.h"
#include "hud.h"
#include "input.h"
#include "pad.h"
#include "run.h"
#include "spawn.h"
#include "stages.h"

/*
 * The module header the PSP's loader reads. Without it the ELF links and the
 * firmware refuses to start it, which looks like a corrupt EBOOT rather than a
 * missing declaration.
 *
 * THREAD_ATTR_USER because this is a plain user-mode game: it needs no kernel
 * privileges, and asking for them is how homebrew ends up requiring a
 * particular firmware.
 */
PSP_MODULE_INFO("scraprunner", 0, 1, 0);
PSP_MAIN_THREAD_ATTR(THREAD_ATTR_USER);

static Run run;

/*
 * Referenced in main() so the guard cannot be silently dropped.
 *
 * source/config_check.c is entirely compile-time: every assertion in it
 * vanishes if the file stops being compiled, and the build stays green with
 * the guard gone. Naming its symbol means an OBJS list that lost it fails to
 * LINK, and `nm | grep rf_psp_config_checked` on the ELF is a cheap check that
 * the staging proof is still in the binary. templates-ps1 does the same.
 *
 * Read inside main() rather than used as a file-scope initialiser: an extern
 * const is not a constant expression, so that form does not compile, and a
 * variable merely assigned from it is dead code -Werror rejects.
 */
extern const int rf_psp_config_checked;

static uint32_t pressed, held;

static int frames_this_second;
static clock_t fps_window_start;

/* Set from the exit callback, acted on in the loop. See setup_callbacks(). */
static volatile int exit_requested;

/* ------------------------------------------------------- the HOME button */

/*
 * THE EXIT CALLBACK IS WHAT MAKES THE HOME BUTTON WORK, and this console is
 * the only one of the three added after the GameCube that has anywhere to
 * quit TO.
 *
 * A Wii game returns to the Homebrew Channel; a PS1 disc and a GBA cartridge
 * return to nothing, so neither of those ports has a quit path at all. A PSP
 * game returns to the XMB -- but only if it registers this callback. Without
 * it the HOME button does nothing and the player has to hold the power
 * switch, which on a handheld reads as a hung game.
 *
 * pspsdk's own documentation is explicit that installing the exit callback is
 * what activates the button, which is why this is here rather than in pad.c:
 * it is not an input the game polls, it is a request from the firmware.
 *
 * The callback sets a flag instead of calling sceKernelExitGame() itself, so
 * the GU is torn down on the main thread rather than from a callback thread
 * while a display list may still be in flight.
 */
static int exit_callback(int arg1, int arg2, void *common)
{
    (void) arg1;
    (void) arg2;
    (void) common;

    exit_requested = 1;
    return 0;
}

static int callback_thread(SceSize args, void *argp)
{
    (void) args;
    (void) argp;

    const int cbid =
        sceKernelCreateCallback("ExitCallback", exit_callback, NULL);

    sceKernelRegisterExitCallback(cbid);
    /* Sleeps until a callback is delivered -- the CB suffix is what makes this
     * thread able to receive them at all. */
    sceKernelSleepThreadCB();
    return 0;
}

static void setup_callbacks(void)
{
    const SceUID thid = sceKernelCreateThread("rf_callbacks", callback_thread,
                                              0x11, 0xFA0, 0, NULL);

    /* Not fatal if it fails: the game is still playable, the HOME button just
     * will not work. Refusing to start over it would be the wrong trade. */
    if (thid >= 0) {
        sceKernelStartThread(thid, 0, 0);
    }
}

/* ------------------------------------------------------------ the input */

/*
 * The D-pad, and only the D-pad.
 *
 * On the Wii this function is the one place the two PowerPC consoles genuinely
 * diverge -- an #ifdef picking between a nunchuk's polar reading and a
 * GameCube stick's raw bytes. The PSP HAS an analogue nub, so unlike the GBA
 * and the PS1 that divergence could apply here; pad.c explains why it does
 * not, and the D-pad path is the one that was always the safety net anyway.
 *
 * input_from_dpad is shared and host-tested: it is what guarantees a diagonal
 * is not 1.41 times faster than a straight line.
 */
static MoveInput read_move(void)
{
    return input_from_dpad(
        (held & MOVE_UP_BUTTON) != 0, (held & MOVE_DOWN_BUTTON) != 0,
        (held & MOVE_LEFT_BUTTON) != 0, (held & MOVE_RIGHT_BUTTON) != 0);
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
    }
}

static void end_run(bool victory)
{
    run.won = victory;

    /*
     * The score survives until the power goes off, and no further.
     *
     * The Wii writes to an SD card here. This game runs FROM a memory stick,
     * so a player could reasonably expect it to write to one -- there is no
     * save code in this template, so best_score is a session figure and
     * new_record stays false. Claiming a NEW HIGH SCORE for something that
     * will not be there next time would be a lie on screen; hud.c says
     * "SESSION BEST" and "SCORES ARE NOT SAVED TO THE STICK" instead.
     *
     * The shared hiscore.c is still compiled: its format-and-checksum half is
     * what any future save code would write, and keeping it in the build keeps
     * the record format one format across all five consoles.
     */
    run.new_record = false;

    if (run.score > run.best_score) {
        run.best_score = run.score;
        run.best_stage = run.spec.stage;
    }

    gs_request(GS_GAME_OVER);
}

static void lose_life(void)
{
    run.lives--;
    run.streak = 0;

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

static void title_update(void)
{
    if (pressed & START_BUTTON) {
        gs_request(GS_PLAYING);
    }
    /* No QUIT_BUTTON. HOME is the firmware's, and the exit callback above is
     * how it is honoured. */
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

        /* Deactivated as it is counted, so one pickup can never be collected
         * twice in the same frame. */
        run.pickups[i].active = false;
        run.taken++;
        run.streak++;
        run_add_score(&run, PICKUP_SCORE * run_multiplier(&run));

        /* On a boss stage the pickup is the weapon. */
        if (run.spec.is_boss) {
            for (int e = 0; e < MAX_ENEMY_SLOTS; e++) {
                if (run.enemies[e].alive && run.enemies[e].type == ENEMY_BOSS) {
                    enemy_hit(&run.enemies[e]);
                    break;
                }
            }
        }
    }
}

static bool stage_is_cleared(void)
{
    /* A boss stage ends when the boss does; an ordinary one when the quota is
     * met. Checking the quota on a boss stage would clear it the moment the
     * last pickup was taken, a frame before the killing blow landed. */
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

    /* Contact. The invulnerability window is what stops one enemy taking every
     * life while the player is still inside it. */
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
 * Win and lose share this state. The shared state machine has four states, and
 * growing a fifth for one screen would push that change onto every other
 * template; run.won picks the copy instead.
 */
static void ending_update(void)
{
    if (pressed & START_BUTTON) {
        gs_request(GS_TITLE);
    }
}

static void ending_draw(void)
{
    hud_draw_ending(&run);
}

/* ------------------------------------------------------------------ main */

/*
 * No enter() callbacks for TITLE or ENDING, where the Wii has two. Both of its
 * are sound, and this template has no audio, so there is nothing for them to
 * do. The shared state machine allows it: "any callback may be NULL when a
 * state has nothing to do for that phase."
 */
static const GameStateDef STATES[GS_COUNT] = {
    [GS_TITLE] = {NULL, title_update, title_draw, "TITLE"},
    [GS_PLAYING] = {playing_enter, playing_update, playing_draw, "PLAYING"},
    [GS_PAUSED] = {NULL, paused_update, paused_draw, "PAUSED"},
    [GS_GAME_OVER] = {NULL, ending_update, ending_draw, "ENDING"},
};

int main(void)
{
    /* The one reference that keeps config_check.c's assertions in the build.
     * Reading an extern const the compiler cannot fold means the load survives
     * optimisation and the link really does depend on that file. */
    if (!rf_psp_config_checked) {
        sceKernelExitGame();
        return 1;
    }

    setup_callbacks();

    gfx_init();
    controls_init(SCREEN_WIDTH, SCREEN_HEIGHT, RF_NEEDS_BUTTONS);

    /* Constants, where the Wii asks libogc for whatever video mode the console
     * happens to be in. A PSP has one panel. */
    run.screen_w = (float) SCREEN_WIDTH;
    run.screen_h = (float) SCREEN_HEIGHT;
    run.arena = arena_make(run.screen_w, run.screen_h);

    hiscore_set_stage_limit(STAGE_COUNT);

    /* Stated rather than probed: there is no save code in this build, and
     * hud.c tells the player so. */
    run.save_available = false;

    /* So the ending screen has a stage to report even if the player leaves
     * from the title without starting a run. */
    run.spec = stage_spec(1);

    /*
     * clock() rather than a frame counter, for the reason the GBA port spells
     * out: counting frames and dividing by 60 would report 60 however long a
     * frame actually took, because the count and the clock would be the same
     * thing. An independent clock is what makes the number worth showing -- if
     * the frame's work ever overran, sceDisplayWaitVblankStart() would return
     * on the next blank instead and this would read about 30.
     */
    fps_window_start = clock();

    gs_init(STATES, GS_TITLE);

    while (!exit_requested) {
        controls_scan();
        pressed = controls()->pressed;
        held = controls()->held;
        run.stick_present = controls()->stick_present;

        gfx_frame_begin();
        gs_tick();
        gs_draw();
        /* Waits for the vertical blank and swaps the buffers: the frame
         * boundary, and the clock every timer in this file counts in. A second
         * wait anywhere in this loop would halve the frame rate and, because
         * the stage clocks and spawn timers are frame counts, halve the speed
         * of the whole game. */
        gfx_frame_end();

        frames_this_second++;
        if (clock() - fps_window_start >= CLOCKS_PER_SEC) {
            run.fps = frames_this_second;
            frames_this_second = 0;
            fps_window_start = clock();
        }
    }

    /* The HOME menu asked for this. Tear the GU down before handing control
     * back, so the firmware's own rendering does not inherit our state. */
    gfx_term();
    sceKernelExitGame();
    return 0;
}
