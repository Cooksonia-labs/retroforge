/*
 * main.c -- the rules, and the frame loop.
 *
 *     ./toolchain/build.sh templates/stealth-3d --target wii
 *     ./toolchain/build.sh templates/stealth-3d --target gc
 *
 * THE FRAME BOUNDARY IS GRRLIB_Render() AND NOTHING ELSE. It flips the
 * framebuffer AND waits for vsync, so it is the clock every timer in this file
 * counts in. Do not add VIDEO_WaitVSync(): the extra wait would halve the frame
 * rate, and since the watchman's dwell and the exposure meter are both measured
 * in frames, the whole game would run at half speed.
 *
 * That is the same warning every other template here carries, and it matters
 * more in this one: a raw-GX loop would ordinarily end GX_DrawDone ->
 * GX_CopyDisp -> VIDEO_Flush -> VIDEO_WaitVSync, so the temptation to add the
 * wait is real. GRRLIB_3dMode and GRRLIB_2dMode bracket the 3D work inside the
 * ordinary GRRLIB frame instead, which keeps the one flip and the one wait.
 *
 * THE 60FPS MEASUREMENT RUNS THE WHOLE TIME. templates/common/perf.c counts
 * vertical retraces, so a dropped frame is a retrace delta greater than one --
 * which needs no emulator, no screenshot and no screen-recording permission.
 * B writes the tally to the card as CSV. That file IS the acceptance bar for
 * this starter: `forge perf` turns it into a hardware finding in the project's
 * memory, and until somebody runs it on a console this template's frame rate
 * is unmeasured and says so.
 *
 * NOTHING HERE HAS BEEN PLAYED. Dolphin's emulated machine never starts on the
 * machine this was written on, so the first time any of it is seen will be on
 * a television. Every number in config.h is a judgement, and PLAN.md's later
 * milestones are where they get swept and tuned.
 */

#include <gccore.h>
#include <grrlib.h>
#include <stdlib.h>

#include "camera.h"
#include "config.h"
#include "controls.h"
#include "hiscore.h"
#include "hud.h"
#include "input.h"
#include "level.h"
#include "model.h"
#include "perf.h"
#include "render.h"
#include "stealth.h"
#include "text.h"
#include "watchman.h"

/* Where a run can be. A plain enum rather than templates/common/game_state.h's
 * GS_* machine, because that one is built around a score and a stage count and
 * this starter has neither -- it has one room and two endings. */
typedef enum {
    RUN_TITLE,
    RUN_PLAYING,
    RUN_CAUGHT,
    RUN_ESCAPED,
} RunState;

typedef struct {
    RunState state;

    Vec3 courier;
    Vec3 facing;
    bool crouched;

    Watchman watchman;
    Camera camera;
    Stealth stealth;
    PerfTally perf;

    bool captured;

    /* The per-frame budget counters, zeroed each frame and checked against
     * config.h. Kept here rather than in the renderer so the number the HUD
     * could show and the number the budget test reasons about come from the
     * same place. */
    int triangles;
    int draw_calls;
} Run;

static Models models;
static Run run;

/* ------------------------------------------------------------------- input */

/*
 * The stick or the D-pad, as a world direction.
 *
 * THE #ifdef IS THE PRICE templates/common/controls.h NAMES. It reports the
 * stick in whatever form its console natively gives -- polar on the Wii from
 * wiiuse, raw bytes on the GameCube from libogc -- because converting one into
 * the other inside the shim would mean a lossy round trip through an angle on
 * the GameCube. Three lines of #ifdef in one function is the cost, and
 * top-down/source/main.c's read_move() pays the same one.
 */
static MoveDir read_move(const Controls *c)
{
    MoveDir dir;

#ifdef HW_RVL
    if (c->stick_present) {
        dir = move_from_polar(c->stick_angle_deg, c->stick_magnitude,
                              STICK_DEADZONE);
        if (dir.active) {
            return dir;
        }
    }
#else
    if (c->stick_present) {
        const RfStick s = rf_stick_from_raw(c->stick_raw_x, c->stick_raw_y);
        dir = move_from_screen(s.x, s.y, s.active);
        if (dir.active) {
            return dir;
        }
    }
#endif

    /* THE D-PAD IS ALWAYS LIVE, which is what makes a wrong stick convention
     * survivable: a bad angle costs the player the stick, never the game. */
    return move_from_dpad(
        (c->held & RF_UPRIGHT_UP) != 0, (c->held & RF_UPRIGHT_DOWN) != 0,
        (c->held & RF_UPRIGHT_LEFT) != 0, (c->held & RF_UPRIGHT_RIGHT) != 0);
}

/* ------------------------------------------------------------- the courier */

/*
 * Moves the courier, sliding along walls rather than stopping dead.
 *
 * AXIS BY AXIS, AND THAT IS THE WHOLE TRICK. Testing the combined step and
 * rejecting it would stop the courier dead against any wall approached at an
 * angle -- which is the single most common way third-person movement feels
 * broken, because a player walking diagonally into a wall expects to slide
 * along it. Trying x and z separately gives sliding for free and costs one
 * extra collision query.
 */
static void move_courier(MoveDir dir, float speed)
{
    Vec3 probe;

    if (!dir.active) {
        return;
    }

    probe = run.courier;
    probe.x += dir.x * speed;
    if (!level_blocked(probe, COURIER_RADIUS)) {
        run.courier.x = probe.x;
    }

    probe = run.courier;
    probe.z += dir.z * speed;
    if (!level_blocked(probe, COURIER_RADIUS)) {
        run.courier.z = probe.z;
    }

    /*
     * THE BODY TURNS TOWARD WHERE IT IS GOING, smoothed -- and the camera sits
     * behind the turned body, so this is also what steers the camera. A
     * courier that snapped to its heading would make the camera snap with it.
     */
    {
        Vec3 want;
        Vec3 blended;
        want.x = dir.x;
        want.y = 0.0f;
        want.z = dir.z;
        blended = vec3_lerp(run.facing, vec3_normalise(want), COURIER_TURN_LAG);
        if (vec3_len_sq(blended) > 1e-6f) {
            run.facing = vec3_normalise(blended);
        }
    }
}

static void start_run(void)
{
    run.courier = level_spawn();
    run.facing = watchman_default_facing();
    run.crouched = false;
    run.captured = false;

    watchman_reset(&run.watchman, level_waypoints(), level_waypoint_count());
    stealth_reset(&run.stealth);
    perf_tally_reset(&run.perf);
    camera_reset(&run.camera, run.courier, run.facing, CAMERA_DISTANCE,
                 CAMERA_HEIGHT, CAMERA_LOOK_HEIGHT);

    run.state = RUN_PLAYING;
}

/* -------------------------------------------------------------- one frame */

static void step_playing(const Controls *c)
{
    const MoveDir dir = read_move(c);
    Vec3 eye;
    float exposure;

    run.crouched = (c->held & CROUCH_BUTTON) != 0;
    move_courier(dir, run.crouched ? COURIER_CROUCH_SPEED : COURIER_SPEED);

    watchman_step(&run.watchman, level_waypoints(), level_waypoint_count(),
                  WATCHMAN_SPEED, WATCHMAN_TURN_LAG, WATCHMAN_DWELL_FRAMES,
                  WATCHMAN_WAYPOINT_REACHED);

    /*
     * THE WATCHMAN LOOKS AT THE COURIER'S EYES, not at its feet.
     *
     * A cone test against the floor would let a guard miss somebody standing
     * in the open behind a knee-high crate -- and would make crouching
     * pointless, since the point being tested would not move.
     */
    eye = run.courier;
    eye.y += run.crouched ? COURIER_CROUCH_EYE_HEIGHT : COURIER_EYE_HEIGHT;

    run.watchman.sees = watchman_can_see(&run.watchman, eye,
                                         WATCHMAN_EYE_HEIGHT, WATCHMAN_VIEW_COS,
                                         WATCHMAN_VIEW_RANGE, level_occluded);

    exposure = stealth_exposure_at(
        run.courier, level_lamps(), level_lamp_count(), LAMP_RADIUS,
        LAMP_BRIGHTNESS, EXPOSURE_AMBIENT, run.crouched, EXPOSURE_CROUCH_SCALE);

    stealth_step(&run.stealth, run.watchman.sees, exposure,
                 EXPOSURE_SEEN_THRESHOLD, EXPOSURE_RISE_FRAMES,
                 EXPOSURE_FALL_FRAMES);

    camera_follow(&run.camera, run.courier, run.facing, CAMERA_LAG,
                  CAMERA_DISTANCE, CAMERA_HEIGHT, CAMERA_LOOK_HEIGHT,
                  CAMERA_MIN_DISTANCE, level_occluded);

    if (stealth_caught(&run.stealth)) {
        run.state = RUN_CAUGHT;
        return;
    }

    /* The exit pad is two units across, so a squared radius of one unit is
     * standing on it. */
    if (vec3_dist_sq(run.courier, level_exit()) < 1.0f) {
        run.state = RUN_ESCAPED;
    }
}

static void draw_scene(void)
{
    Mtx view;
    f32 pos[3];
    f32 facing[3];
    int i;

    run.triangles = 0;
    run.draw_calls = 0;

    render_begin(&run.camera, view);

    run.triangles += render_room(view);
    run.draw_calls += 5; /* the floor, four walls -- draw_box each */

    /* The crates, from the one model. */
    if (models.ready) {
        const Box3 *crates = level_crates();
        facing[0] = 0.0f;
        facing[1] = 0.0f;
        facing[2] = 1.0f;
        for (i = 0; i < level_crate_count(); i++) {
            const Vec3 centre = box3_centre(crates[i]);
            pos[0] = centre.x;
            pos[1] = crates[i].min.y;
            pos[2] = centre.z;
            run.triangles +=
                model_draw(&models.crate, view, pos, facing, 1.0f, COL_CRATE);
            run.draw_calls++;
        }
    }

    /* The cone, before the figures, so a figure standing in it is drawn over
     * it rather than under. */
    {
        const Vec3 apex = run.watchman.at;
        const Vec3 fwd = watchman_forward(&run.watchman);
        pos[0] = apex.x;
        pos[1] = apex.y;
        pos[2] = apex.z;
        facing[0] = fwd.x;
        facing[1] = fwd.y;
        facing[2] = fwd.z;
        run.triangles += render_cone(view, pos, facing, WATCHMAN_VIEW_COS,
                                     WATCHMAN_VIEW_RANGE);
        run.draw_calls++;
    }

    if (models.ready) {
        const Vec3 wf = watchman_forward(&run.watchman);
        pos[0] = run.watchman.at.x;
        pos[1] = run.watchman.at.y;
        pos[2] = run.watchman.at.z;
        facing[0] = wf.x;
        facing[1] = wf.y;
        facing[2] = wf.z;
        run.triangles +=
            model_draw(&models.watchman, view, pos, facing, 1.0f, COL_WATCHMAN);
        run.draw_calls++;

        /*
         * THE COURIER IS SKIPPED WHEN THE CAMERA IS INSIDE IT, which is
         * camera.h's answer to a pull-in that had to come very close. Drawing
         * it anyway gives a slice through its chest across the whole screen.
         */
        if (!camera_hides_subject(&run.camera, CAMERA_MIN_DISTANCE)) {
            pos[0] = run.courier.x;
            pos[1] = run.courier.y;
            pos[2] = run.courier.z;
            facing[0] = run.facing.x;
            facing[1] = run.facing.y;
            facing[2] = run.facing.z;
            run.triangles +=
                model_draw(&models.courier, view, pos, facing,
                           run.crouched ? 0.7f : 1.0f, COL_COURIER);
            run.draw_calls++;
        }
    }

    render_end();
}

static void write_capture(void)
{
    const char *path = hiscore_path();
    char csv_path[160];

    if (path == NULL) {
        return;
    }

    /*
     * THE PATH COMES FROM hiscore_path(), which is the one place in this engine
     * that has worked out which device actually mounted -- `sd:` on a Wii,
     * `carda:` on a GameCube, and a bare relative path when a loader left a
     * working directory behind. A second root decision here would be a second
     * thing to get wrong on hardware nobody here can test.
     *
     * The suffix is swapped rather than the root re-derived: hiscore_path()
     * ends in ".hi", so dropping three characters and appending gives a
     * sibling file beside the save.
     */
    {
        size_t len = 0;
        while (path[len] != '\0' && len < sizeof(csv_path) - 16u) {
            csv_path[len] = path[len];
            len++;
        }
        if (len > 3u) {
            len -= 3u; /* drop ".hi" */
        }
        csv_path[len++] = '-';
        csv_path[len++] = 'f';
        csv_path[len++] = 'r';
        csv_path[len++] = 'a';
        csv_path[len++] = 'm';
        csv_path[len++] = 'e';
        csv_path[len++] = 's';
        csv_path[len++] = '.';
        csv_path[len++] = 'c';
        csv_path[len++] = 's';
        csv_path[len++] = 'v';
        csv_path[len] = '\0';
    }

    run.captured = perf_write_csv(csv_path, &run.perf, GAME_TITLE);
}

/* ------------------------------------------------------------------- main */

int main(int argc, char **argv)
{
    (void) argc;
    (void) argv;

    if (GRRLIB_Init() < 0) {
        exit(1);
    }

    controls_init(rmode->fbWidth, rmode->xfbHeight, RF_NEEDS_STICK);

    if (!text_init()) {
        GRRLIB_Exit();
        exit(1);
    }

    /*
     * THE CARD IS MOUNTED EVEN THOUGH THERE IS NO HIGH SCORE, because the
     * frame capture is written through the same mount -- and because
     * hiscore_mount() is the one piece of code here that knows the per-console
     * device names. A starter with no score still has a measurement to hand
     * back, which is the whole acceptance bar.
     */
    hiscore_mount(SAVE_NAME);

    /*
     * REFERENCED SO THE LINKER CANNOT DROP THE MODEL CODE. See model.h: bin2s
     * puts each blob in its own section, the linker drops unreferenced
     * sections, and a game whose loader was optimised away builds green,
     * produces a .dol of the same size, and draws nothing. Touching the symbol
     * from main() is what makes scripts/check-model-build.sh able to prove the
     * chain reached the binary.
     */
    if (rf_stealth3d_model_linked != 1) {
        exit(1);
    }

    if (!render_load_models(&models)) {
        /*
         * NOT FATAL, AND NOT SILENT. The room still draws and the mechanics
         * still run; the figures are missing. A model that failed to load and
         * a model that loaded and drew nothing look identical on screen, so
         * the title card is the place this is visible -- and `ready` staying
         * false is what the HUD and the draw loop both read.
         */
        models.ready = false;
    }

    perf_begin();
    run.state = RUN_TITLE;
    perf_tally_reset(&run.perf);

    while (1) {
        const Controls *c;

        perf_frame_begin();
        controls_scan();
        c = controls();

        if ((c->pressed & QUIT_BUTTON) != 0) {
            break;
        }

        switch (run.state) {
        case RUN_TITLE:
            if ((c->pressed & CROUCH_BUTTON) != 0) {
                start_run();
            }
            break;
        case RUN_PLAYING:
            if ((c->pressed & PAUSE_BUTTON) != 0) {
                /* Pause is a no-op state rather than a loop: a nested loop
                 * would stop counting retraces, and a pause that showed 100%
                 * on-time frames because it was not measuring would make the
                 * capture a lie. */
                break;
            }
            step_playing(c);
            break;
        case RUN_CAUGHT:
        case RUN_ESCAPED:
            if ((c->pressed & CROUCH_BUTTON) != 0) {
                start_run();
            }
            break;
        }

        if ((c->pressed & CAPTURE_BUTTON) != 0) {
            write_capture();
        }

        GRRLIB_FillScreen(COL_SKY);

        if (run.state != RUN_TITLE) {
            HudState hud;
            draw_scene();

            hud.stealth = &run.stealth;
            hud.perf = &run.perf;
            hud.crouched = run.crouched;
            hud.escaped = run.state == RUN_ESCAPED;
            hud.camera_distance = run.camera.distance;
            hud.camera_pulled_in = run.camera.pulled_in;
            hud.captured = run.captured;
            hud_draw(&hud);
        }

        switch (run.state) {
        case RUN_TITLE:
            hud_draw_title();
            break;
        case RUN_CAUGHT:
            hud_draw_caught();
            break;
        case RUN_ESCAPED:
            hud_draw_escaped();
            break;
        case RUN_PLAYING:
            break;
        }

        /*
         * MEASURED BEFORE THE FLIP, so `cpu_us` covers this frame's own work
         * and not the vsync wait -- and the retrace delta is read across the
         * same boundary, which is what makes a delta of 1 mean the display kept
         * up.
         */
        perf_frame_end(&run.perf);

        /* GRRLIB_Render() flips the framebuffer AND waits for vsync -- it is
         * the frame boundary, and the clock every timer in this file counts
         * in. Do not add VIDEO_WaitVSync(): the extra wait would halve the
         * frame rate, and since the dwell and the exposure meter are measured
         * in frames, the whole game would run at half speed. */
        GRRLIB_Render();
    }

    GRRLIB_Exit();
    return 0;
}
