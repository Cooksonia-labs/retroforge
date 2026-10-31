/*
 * top-down, PlayStation 1 -- move with the D-pad, collect the scrap, dodge
 * everything that comes after you.
 *
 *   TITLE    : X starts
 *   PLAYING  : the D-pad moves; START pauses
 *   PAUSED   : START resumes, SELECT ends the run
 *   ENDING   : victory or game over, then X for the title
 *
 * The same game as templates/top-down, and deliberately the same FILE as its
 * main.c wherever it can be. Everything it is made of lives elsewhere, and
 * all of it except the drawing is host-tested -- by the root Makefile's
 * tdps1_ group, which compiles the modules below against THIS template's
 * config.h and runs the whole top-down suite at 320x240:
 *
 *   ../../templates/common/  state machine, sprites, collision, the font
 *   ../../templates/top-down/source/
 *                            arena, stages, enemies, input, run, spawn
 *   gpu.c    the display, the frame boundary and the display list
 *   draw.c   the five shapes
 *   text.c   the 8x8 font, built into VRAM at startup
 *   pad.c    the controller, inverted to active-high
 *   hud.c    every pixel drawn on screen
 *
 * To change how it PLAYS, edit the numbers in config.h and the rules here.
 * To change how it LOOKS, edit the colours in config.h and hud.c.
 *
 * ---------------------------------------------------------------------------
 * THE FOUR THINGS THE WII VERSION DOES THAT THIS ONE CANNOT, SAID UP FRONT
 *
 * 1. THERE IS NO QUIT. The Wii build calls GRRLIB_Exit() and exit(0) and
 *    lands back in the Homebrew Channel. A PlayStation boots one disc and
 *    runs it until the power goes off: there is no loader, no shell and
 *    nowhere to return to. So there is no quit_to_loader(), no QUIT_BUTTON
 *    path, and the title screen does not offer one.
 *
 * 2. THERE IS NO SOUND YET. templates/common/sound.c is libogc's asndlib from
 *    top to bottom. The PS1's SPU is a different device with its own voice
 *    model, and wiring it is its own piece of work rather than something to
 *    half-do inside a frame loop. No call to it is stubbed in: a silent game
 *    plays, and a fake sound_play() would be a place for a future reader to
 *    assume audio exists.
 *
 * 3. SCORES DO NOT SURVIVE A POWER CYCLE. hiscore.c's filesystem half sits
 *    behind #ifdef GEKKO, so hiscore_mount/load/save do not exist for this
 *    target at all -- the format and checksum half still compiles and is
 *    still tested. A Memory Card is the native save path and is not written
 *    yet, so save_available is false and the game SAYS SO, on the title
 *    screen and on the pause screen. A high score that claims to save and
 *    does not is worse than one that admits it cannot.
 *
 * 4. THERE IS NO STICK. See pad.c: converting a DualShock's analogue bytes
 *    means re-tuning a conversion measured against the GameCube's stick, for
 *    a stick nobody here can hold, and a sign error would hand the player
 *    inverted controls. The D-pad is what the console shipped with.
 * ---------------------------------------------------------------------------
 */

#include "game_state.h"
#include "hiscore.h"

#include "arena.h"
#include "config.h"
#include "draw.h"
#include "enemy.h"
#include "gpu.h"
#include "hud.h"
#include "input.h"
#include "pad.h"
#include "run.h"
#include "spawn.h"
#include "stages.h"
#include "text.h"

/*
 * config_check.c exists only to static-assert that the shared headers are
 * seeing THIS config.h and not the Wii's -- a guard that is no longer
 * compiled is a guard that passes, so main() below creates a genuine link
 * dependency on it.
 *
 * IT TAKES A REAL LOAD TO DO THAT, which cost a check to learn. The obvious
 * `(void) rf_ps1_config_checked;` does NOT work: GCC emits no reference for a
 * value it never uses, so no relocation is generated, and the symbol was
 * simply absent from the built ELF --
 *
 *     mipsel-none-elf-nm top-down.elf | grep -c rf_ps1_config_checked  ->  0
 *
 * which means the anchor was decorative and deleting config_check.c from
 * CMakeLists.txt would have silently switched every assertion off. The
 * comparison in main() forces the load.
 */
extern const int rf_ps1_config_checked;

static Run run;

static uint32_t pressed, held;

/* ------------------------------------------------------------ the input */

/*
 * The D-pad, and only the D-pad.
 *
 * The Wii's read_move() falls through to a stick when one is present; here
 * stick_present is always false, so the shared input_from_dpad() is the whole
 * story. input.c's stick half still compiles -- it is one translation unit --
 * and --gc-sections drops it from the executable because nothing calls it.
 */
static MoveInput read_move(void)
{
    return input_from_dpad((held & MOVE_UP_BUTTON) != 0,
                           (held & MOVE_DOWN_BUTTON) != 0,
                           (held & MOVE_LEFT_BUTTON) != 0,
                           (held & MOVE_RIGHT_BUTTON) != 0);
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
    run.new_record = false;

    if (run.score > run.best_score) {
        run.best_score = run.score;
        run.best_stage = run.spec.stage;
        /*
         * NO WRITE, AND new_record STAYS FALSE.
         *
         * The Wii sets this from hiscore_save()'s return, so it means "the
         * score was written". With no Memory Card code there is nothing to
         * write, and a "NEW HIGH SCORE" banner would claim a save that did
         * not happen. The best score still rises and is still shown; it just
         * does not outlive the power.
         */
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
    /* No quit. See the note at the top of this file. */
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
 * Win and lose share this state. The shared state machine in common/ has four
 * states, and growing a fifth for one screen would push that change onto every
 * other template -- including two with no PlayStation port; run.won picks the
 * copy instead.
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

static const GameStateDef STATES[GS_COUNT] = {
    [GS_TITLE] = {NULL, title_update, title_draw, "TITLE"},
    [GS_PLAYING] = {playing_enter, playing_update, playing_draw, "PLAYING"},
    [GS_PAUSED] = {NULL, paused_update, paused_draw, "PAUSED"},
    [GS_GAME_OVER] = {NULL, ending_update, ending_draw, "ENDING"},
};

int main(void)
{
    /*
     * Forces config_check.c into the link; see the declaration above. The
     * branch is unreachable -- config_check.c defines the value as 1 -- and
     * exists so the load cannot be optimised away. Verified by the symbol
     * being present in the ELF, which it was not before this.
     */
    if (rf_ps1_config_checked != 1) {
        return 1;
    }

    gpu_init();
    controls_init(SCREEN_W, SCREEN_H, RF_NEEDS_BUTTONS);

    run.screen_w = (float) SCREEN_WIDTH;
    run.screen_h = (float) SCREEN_HEIGHT;
    run.arena = arena_make(run.screen_w, run.screen_h);

    /*
     * A failed font is not worth refusing to run over. The Wii build exits
     * when text_init() fails because it has somewhere to exit to; this one
     * does not, and a playable game with no HUD beats a black screen.
     * text.c's calls are safe no-ops in that case.
     */
    text_init();

    /* The format half of hiscore.c is compiled and tested even though nothing
     * writes a file yet, so its stage range is narrowed to this game's the
     * same way the Wii build narrows it. */
    hiscore_set_stage_limit(STAGE_COUNT);
    run.save_available = false;

    /* So the ending screen has a stage to report even if the player leaves
     * from the title without starting a run. */
    run.spec = stage_spec(1);

    gs_init(STATES, GS_TITLE);

    while (1) {
        controls_scan();
        pressed = controls()->pressed;
        held = controls()->held;
        run.stick_present = controls()->stick_present;

        gpu_begin();

        gs_tick();
        gs_draw();

        /*
         * gpu_end() waits for the vertical blank, flips the buffers and hands
         * the GPU this frame's list -- it is the frame boundary, and the clock
         * every timer in this file counts in.
         *
         * DO NOT ADD A SECOND VSync ANYWHERE IN THIS LOOP. The stage clocks,
         * the spawn timers, the hurt window and the banner are all frame
         * counts, so an extra wait would not just halve the frame rate, it
         * would halve the speed of the entire game. This is the same warning
         * the Wii's main.c carries about GRRLIB_Render(), and it is the same
         * trap.
         */
        gpu_end();

        /* True by construction: one vertical blank per iteration. The pause
         * screen shows it as FRAMES rather than as a frame rate, for the
         * reason hud.c gives. */
        run.fps++;
    }

    return 0;
}
