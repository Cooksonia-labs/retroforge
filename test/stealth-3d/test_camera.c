/*
 * test_camera.c -- the chase camera, and the wall it must not enter.
 *
 *     make test
 *
 * THE ONE PROPERTY WORTH MORE THAN ALL THE OTHERS is that the camera is never
 * inside a solid. On a console that failure does not look like a camera bug:
 * GX culls back faces, so a camera inside a wall shows the room from outside
 * through a hole, and the first guess is always the renderer. It is also the
 * single most common way a first 3D camera looks broken.
 *
 * So the suite simulates hundreds of frames with the subject walking into a
 * corner and asserts the camera stayed out of the wall on EVERY one of them --
 * not just at the end. A camera that passed through a wall and came out the
 * other side would satisfy a final-state check perfectly.
 *
 * AND THE POSITIVE CONTROL MATTERS AS MUCH. A camera pinned permanently at its
 * minimum distance never enters a wall either, and would be useless. So the
 * open-floor cases assert it reaches the distance it asked for.
 */

#include "../test_util.h"
#include "camera.h"

/* ---- a room with one wall, so the camera has something to be pushed by ----
 */

static Box3 the_wall(void)
{
    /* A slab across z = 4, from x = -10 to 10. The subject walks toward it. */
    const Box3 w = {{-10.0f, 0.0f, 4.0f}, {10.0f, 4.0f, 5.0f}};
    return w;
}

static bool wall_occluded(Vec3 from, Vec3 to, float *out_t)
{
    return segment_hits_box3(from, to, the_wall(), out_t);
}

static bool nothing_occluded(Vec3 from, Vec3 to, float *out_t)
{
    (void) from;
    (void) to;
    (void) out_t;
    return false;
}

static Vec3 v3(float x, float y, float z)
{
    const Vec3 out = {x, y, z};
    return out;
}

/* Facing +z, which is the direction the wall is in. */
static Vec3 forward(void)
{
    return v3(0.0f, 0.0f, 1.0f);
}

#define DIST 4.5f
#define HEIGHT 3.0f
#define LOOK 1.0f
#define MIN_DIST 1.2f
#define LAG 0.18f

/* ---------------------------------------------------------------- the reset */

static void test_reset_places_it_properly(void)
{
    printf("reset\n");

    Camera cam;
    const Vec3 subject = v3(0.0f, 0.0f, 0.0f);
    camera_reset(&cam, subject, forward(), DIST, HEIGHT, LOOK);

    /*
     * AT the ideal point, not on the way to it. The first draft of
     * camera_reset used 1.0 for distance and height on the grounds that
     * camera_follow would fix it next frame -- and it would, over about
     * fifteen frames, which is the fly-in the function exists to prevent, only
     * small enough to pass for a stylistic choice.
     */
    CHECK_NEAR(cam.at.z, -DIST, 1e-4);
    CHECK_NEAR(cam.at.y, HEIGHT, 1e-4);
    CHECK_NEAR(cam.at.x, 0.0f, 1e-4);
    CHECK_NEAR(cam.distance, DIST, 1e-4);
    CHECK(!cam.pulled_in);

    /* And it is looking at the subject's chest, not its feet. */
    CHECK_NEAR(cam.target.y, LOOK, 1e-4);

    camera_reset(NULL, subject, forward(), DIST, HEIGHT, LOOK);
}

static void test_reset_follows_the_facing(void)
{
    printf("reset follows facing\n");

    /* Behind means the opposite of the facing, on every axis it is given. */
    Camera cam;
    camera_reset(&cam, v3(0.0f, 0.0f, 0.0f), v3(1.0f, 0.0f, 0.0f), DIST, HEIGHT,
                 LOOK);
    CHECK_NEAR(cam.at.x, -DIST, 1e-4);
    CHECK_NEAR(cam.at.z, 0.0f, 1e-4);

    camera_reset(&cam, v3(0.0f, 0.0f, 0.0f), v3(-1.0f, 0.0f, 0.0f), DIST,
                 HEIGHT, LOOK);
    CHECK_NEAR(cam.at.x, DIST, 1e-4);
}

/* ------------------------------------------------------- following, no walls
 */

static void test_follows_on_open_floor(void)
{
    printf("follows on open floor\n");

    Camera cam;
    Vec3 subject = v3(0.0f, 0.0f, 0.0f);
    int i;

    camera_reset(&cam, subject, forward(), DIST, HEIGHT, LOOK);

    /* Walk forward for two seconds. */
    for (i = 0; i < 120; i++) {
        subject.z += 0.08f;
        camera_follow(&cam, subject, forward(), LAG, DIST, HEIGHT, LOOK,
                      MIN_DIST, nothing_occluded);
    }

    /*
     * THE POSITIVE CONTROL for every pull-in test below. With nothing in the
     * way the camera must be at the distance it asked for -- a camera pinned
     * at its minimum would pass "never inside a wall" and be useless.
     *
     * It trails slightly, which is what CAMERA_LAG is for: the subject moves
     * 0.08 a frame and the camera closes 18% of the gap, so the steady-state
     * lag is about 0.08 * (1/0.18 - 1) = 0.36 units. The tolerance covers it.
     */
    CHECK(!cam.pulled_in);
    CHECK_NEAR(cam.distance, DIST, 1e-3);
    CHECK_MSG(cam.at.z < subject.z, "the camera should be behind the subject");
    CHECK_NEAR(subject.z - cam.at.z, DIST, 0.5);
}

static void test_smoothing_actually_smooths(void)
{
    printf("smoothing\n");

    Camera cam;
    const Vec3 subject = v3(0.0f, 0.0f, 0.0f);

    camera_reset(&cam, subject, forward(), DIST, HEIGHT, LOOK);

    /*
     * The subject teleports twenty units sideways. One frame must move the
     * camera PART of the way, not all of it -- a camera with no smoothing is
     * welded to the subject and jitters on every step, and one with lag 0 never
     * moves at all. Both directions, so neither extreme passes.
     */
    {
        const Vec3 jumped = v3(20.0f, 0.0f, 0.0f);
        camera_follow(&cam, jumped, forward(), LAG, DIST, HEIGHT, LOOK,
                      MIN_DIST, nothing_occluded);
        CHECK_MSG(cam.at.x > 0.5f, "one frame should move the camera somewhat");
        CHECK_MSG(cam.at.x < 19.0f, "one frame should NOT move it all the way");
    }

    /* And it gets there eventually. */
    {
        const Vec3 jumped = v3(20.0f, 0.0f, 0.0f);
        int i;
        for (i = 0; i < 200; i++) {
            camera_follow(&cam, jumped, forward(), LAG, DIST, HEIGHT, LOOK,
                          MIN_DIST, nothing_occluded);
        }
        CHECK_NEAR(cam.at.x, 20.0f, 0.01);
    }
}

/* ---------------------------------------------------- the wall, every frame */

static void test_never_enters_the_wall(void)
{
    printf("never enters the wall -- the load-bearing test\n");

    Camera cam;
    Vec3 subject = v3(0.0f, 0.0f, 10.0f);
    int i;
    int frames_inside = 0;
    int frames_pulled = 0;

    /*
     * The subject starts BEYOND the wall and walks back toward it, so the
     * camera's ideal position -- behind the subject, which here means on the
     * far side of the slab -- is inside the wall for most of the run. That is
     * the geometry a real room produces whenever the player backs into a
     * corner, and it is the one the camera has to survive.
     */
    camera_reset(&cam, subject, forward(), DIST, HEIGHT, LOOK);

    for (i = 0; i < 400; i++) {
        /* Walk toward the wall, then stand against it. */
        if (subject.z > 5.4f) {
            subject.z -= 0.05f;
        }
        camera_follow(&cam, subject, forward(), LAG, DIST, HEIGHT, LOOK,
                      MIN_DIST, wall_occluded);

        /*
         * CHECKED ON EVERY FRAME, not at the end. A camera that passed through
         * the wall and came out the other side would satisfy a final-state
         * assertion perfectly, and that is exactly what a smoothing bug
         * produces -- it drifts through over several frames.
         */
        if (point_in_box3(cam.at, the_wall())) {
            frames_inside++;
        }
        if (cam.pulled_in) {
            frames_pulled++;
        }
    }

    CHECK_MSG(frames_inside == 0,
              "the camera was inside the wall on some frame");

    /*
     * AND THE WALL WAS ACTUALLY IN THE WAY, which stops the assertion above
     * from being vacuous. If the geometry never put the camera behind the
     * slab, "never inside it" would be true of a camera with no collision
     * code at all.
     */
    CHECK_MSG(
        frames_pulled > 50,
        "the wall should have been pulling the camera in for many frames");
}

static void test_pull_in_respects_the_floor(void)
{
    printf("pull-in floor\n");

    Camera cam;
    /* Standing with its back right against the wall: the ideal camera position
     * is deep inside it, so the pull-in is asked for more than it can give. */
    const Vec3 subject = v3(0.0f, 0.0f, 5.2f);
    int i;

    camera_reset(&cam, subject, forward(), DIST, HEIGHT, LOOK);
    for (i = 0; i < 200; i++) {
        camera_follow(&cam, subject, forward(), LAG, DIST, HEIGHT, LOOK,
                      MIN_DIST, wall_occluded);
    }

    CHECK(cam.pulled_in);

    /*
     * IT COMES AS CLOSE AS IT MUST, and stays out of the wall doing it.
     *
     * The first version of camera.c raised the distance to MIN_DIST here, and
     * this test asserted that. Both were wrong: raising it pushes the camera
     * back toward the wall, and at this subject position that put it exactly
     * on the wall's face -- which the every-frame check above then caught.
     * The wall wins; "too close to draw the subject" is the renderer's
     * problem, and camera_hides_subject() is how it is told.
     */
    CHECK_MSG(!point_in_box3(cam.at, the_wall()),
              "the camera must be out of the wall even when that means coming "
              "very close");
    CHECK_MSG(cam.distance < DIST,
              "it should be closer than it wants, or the wall did nothing");
    CHECK_MSG(camera_hides_subject(&cam, MIN_DIST),
              "this close, the renderer should be told to skip the subject");

    /* And the other direction: on open floor the subject IS drawn. */
    {
        Camera open_cam;
        camera_reset(&open_cam, v3(0.0f, 0.0f, -20.0f), forward(), DIST, HEIGHT,
                     LOOK);
        CHECK(!camera_hides_subject(&open_cam, MIN_DIST));
        CHECK(!camera_hides_subject(NULL, MIN_DIST));
    }
}

static void test_returns_when_the_wall_is_gone(void)
{
    printf("returns from a pull-in\n");

    Camera cam;
    Vec3 subject = v3(0.0f, 0.0f, 5.2f);
    int i;

    camera_reset(&cam, subject, forward(), DIST, HEIGHT, LOOK);
    for (i = 0; i < 100; i++) {
        camera_follow(&cam, subject, forward(), LAG, DIST, HEIGHT, LOOK,
                      MIN_DIST, wall_occluded);
    }
    CHECK(cam.pulled_in);

    /*
     * Walk SIDEWAYS out of the corner, past the end of the slab -- which is
     * what a player does, and what the level permits.
     *
     * The first draft walked the subject straight BACK through the wall, and
     * the camera followed it in. That was a bad test rather than a bad camera:
     * when the subject is itself inside a solid, the ray from its head starts
     * inside, the pull-in distance is zero, and the camera is placed at the
     * head -- which is the only sensible answer, since there is nowhere
     * outside the wall that is also behind the subject. level_blocked() is
     * what stops the courier being there in the first place, and camera.h now
     * says so.
     */
    for (i = 0; i < 500; i++) {
        if (subject.x > -14.0f) {
            subject.x -= 0.05f;
        }
        camera_follow(&cam, subject, forward(), LAG, DIST, HEIGHT, LOOK,
                      MIN_DIST, wall_occluded);
        CHECK_MSG(!point_in_box3(cam.at, the_wall()),
                  "the camera went through the wall on the way out");
    }

    /* Clear of the slab's end, so the pull-in has released and the camera is
     * back at the distance it wants. */
    CHECK(!cam.pulled_in);
    CHECK_NEAR(cam.distance, DIST, 1e-3);
}

static void test_no_occluder_callback(void)
{
    printf("no occluder callback\n");

    /* A caller with no level yet -- a title screen -- must not crash, and must
     * get a camera at its full distance. */
    Camera cam;
    camera_reset(&cam, v3(0.0f, 0.0f, 0.0f), forward(), DIST, HEIGHT, LOOK);
    camera_follow(&cam, v3(0.0f, 0.0f, 0.0f), forward(), LAG, DIST, HEIGHT,
                  LOOK, MIN_DIST, NULL);
    CHECK(!cam.pulled_in);

    camera_follow(NULL, v3(0.0f, 0.0f, 0.0f), forward(), LAG, DIST, HEIGHT,
                  LOOK, MIN_DIST, NULL);
}

int main(void)
{
    printf("test_camera\n");
    test_reset_places_it_properly();
    test_reset_follows_the_facing();
    test_follows_on_open_floor();
    test_smoothing_actually_smooths();
    test_never_enters_the_wall();
    test_pull_in_respects_the_floor();
    test_returns_when_the_wall_is_gone();
    test_no_occluder_callback();
    return test_report("stealth-3d/camera");
}
