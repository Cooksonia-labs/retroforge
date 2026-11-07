/*
 * top-down -- move with the stick or the D-pad, collect the scrap, dodge
 * everything that comes after you. The Nintendo 64 build.
 *
 *   TITLE    : A starts
 *   PLAYING  : stick or D-pad moves; START pauses
 *   PAUSED   : START resumes, Z ends the run
 *   ENDING   : victory or game over, then A for the title
 *
 * This file is the rules and the loop, and it is the Mega Drive's copy of
 * them because the loop is one of the things a console genuinely changes.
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
 *
 * To change how it PLAYS, edit the numbers in config.h and the rules here.
 * To change how it LOOKS, edit the colours in config.h and hud.c.
 */

/*
 * No SDK header here either, though for a milder reason than the Mega
 * Drive's: nothing in this file needs KallistiOS once gfx.h exposes the frame
 * rate, and a rules file that cannot reach the hardware cannot accidentally
 * depend on it.
 */
#include <stdbool.h>
#include <stddef.h>

#include "game_state.h"
#include "hiscore.h"

#include "arena.h"
#include "config.h"
#include "draw.h"
#include "enemy.h"
#include "gfx.h"
#include "hud.h"
#include "input.h"
#include "pad.h"
#include "run.h"
#include "spawn.h"
#include "stages.h"
#include "text.h"

static Run run;

/*
 * Referenced in main() so the staging proof cannot be silently dropped.
 *
 * source/config_check.c is entirely compile-time: every assertion in it
 * vanishes if the file stops being compiled, and the build stays green with
 * the guard gone. Naming its symbol means a source list that lost it fails to
 * LINK, and `sh-elf-nm | grep rf_dreamcast_config_checked` on the ELF is a
 * cheap check that the proof is still in the ROM -- which is what
 * scripts/smoke.sh does.
 */
extern const int rf_dreamcast_config_checked;

static uint32_t pressed, held;

/* ------------------------------------------------------------ the input */

/*
 * THE STICK FIRST, AND THIS CONSOLE SHIPPED WITH ONE IN EVERY BOX.
 *
 * input_from_stick() is shared code that the PS1, GBA, PSP, Mega Drive and DS
 * all compile and never call -- five consoles with no analogue stick between
 * them. A Dreamcast pad has one as STANDARD rather than as an accessory, which
 * makes this the third of eight targets that reaches it, after the Wii's
 * nunchuk and the Nintendo 64. pad.c converts it into the Wii's polar form and
 * this function prefers it whenever it is deflected past STICK_DEADZONE.
 *
 * The D-pad stays live underneath rather than being replaced. A stick that is
 * worn, drifting or simply let go reads as untouched, and a game that then
 * had no other input would be a game that had stopped responding.
 *
 * Both halves are host-tested: input_from_dpad is what guarantees a diagonal
 * is not 1.41 times faster than a straight line, and input_from_stick applies
 * the deadzone the same way on both consoles that reach it.
 */
static MoveInput read_move(void)
{
    const Controls *c = controls();

    if (c->stick_present && c->stick_magnitude >= STICK_DEADZONE) {
        return input_from_stick(c->stick_angle_deg, c->stick_magnitude);
    }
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
     * The Wii writes to an SD card here. A Dreamcast saves to a VMU -- a
     * memory card with its own screen that plugs into the controller -- over
     * the maple bus, and this template ships no VMU code, so best_score is a
     * session figure and new_record stays false. Claiming a new HIGH SCORE for
     * something that will not be there next time would be a lie on screen;
     * hud.c says "SESSION BEST" and "NO SAVE ON THIS CART" for the same
     * reason.
     *
     * The shared hiscore.c is still compiled: its format-and-checksum half is
     * what any future VMU code would write, and keeping it in the build keeps
     * the record format one format across every console.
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
    /* No quit. A Wii game returns to the Homebrew Channel; a cartridge
     * returns to nothing, so there is nowhere for a QUIT_BUTTON to go and
     * config.h does not define one. */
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
 * Win and lose share this state. The shared state machine has four states,
 * and growing a fifth for one screen would push that change onto every other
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
 * No enter() callbacks for TITLE or ENDING, where the Wii has two.
 *
 * Both of its are sound -- music_play(MUSIC_TITLE) and a sting on the ending
 * -- and this template has no audio, so there is nothing for them to do. The
 * gap is deliberate and the shared state machine allows it: "any callback may
 * be NULL when a state has nothing to do for that phase."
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
    if (!rf_dreamcast_config_checked) {
        return 1;
    }

    gfx_init();
    controls_init(SCREEN_WIDTH, SCREEN_HEIGHT, RF_NEEDS_STICK);

    /*
     * Constants, where the Wii asks libogc for whatever video mode the
     * console happens to be in. gfx_init() has just ASKED KallistiOS for
     * DM_640x480, so these two are not a guess about the hardware -- they are
     * the mode that was selected.
     *
     * They are also the WII's numbers, which is true of no other port here:
     * this is the first target whose screen is the same size as the Wii's.
     * config.h's header note explains what that costs the staging proof.
     */
    run.screen_w = (float) SCREEN_WIDTH;
    run.screen_h = (float) SCREEN_HEIGHT;
    run.arena = arena_make(run.screen_w, run.screen_h);

    hiscore_set_stage_limit(STAGE_COUNT);

    /* Stated rather than probed: there is no save device in this build, and
     * hud.c tells the player so. */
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

        gs_tick();
        gs_draw();

        /*
         * Once per frame, as gfx_fps() requires, and BEFORE gfx_frame_end()
         * so the count belongs to the frame whose work has just finished. If
         * that work ever overran the roughly 3.3 million SH-4 cycles in a
         * frame, the wait would return on the NEXT blank instead and this would
         * read about 30 -- the halving that a frame counter cannot see and the
         * pause screen can.
         */
        run.fps = gfx_fps();

        /* Sends the frame and waits for the vertical blank: the frame
         * boundary, and the clock every timer in this file counts in. Adding
         * a second wait anywhere in this loop would halve the frame rate and,
         * because the stage clocks and spawn timers are frame counts, halve
         * the speed of the whole game. */
        gfx_frame_end();
    }

    return 0;
}
