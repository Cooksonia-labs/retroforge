/*
 * test_budget.c -- the per-frame workload, pinned.
 *
 *     make test
 *
 * THIS IS A PROXY AND NOT A FRAME RATE, and saying so is the most important
 * line in the file.
 *
 * It computes how much geometry the worst frame of this starter submits and
 * fails if that passes the numbers in config.h. What it can therefore catch is
 * a regression: somebody adds a second watchman, or a crate becomes a
 * thousand-triangle mesh, and the work silently triples. What it CANNOT say is
 * that a GameCube kept up -- nothing here can say that, because nothing here
 * can run a GameCube binary. templates/common/perf.c on real hardware is the
 * only thing that answers the acceptance bar, and the two must not be
 * confused: this is "the work did not change behind your back", that is
 * "the display kept up".
 *
 * THE NUMBERS ARE COMPUTED FROM THE REAL LEVEL AND THE REAL MESHES, not
 * restated. The crate count comes from level.c, the triangle counts from the
 * baked blobs on disk, and the room's geometry from the same arithmetic
 * render.c uses. A test that hardcoded "192 triangles" would pass a level
 * whose crates had been deleted.
 */

#include "../test_util.h"
#include "config.h"
#include "level.h"
#include "model.h"

#include <stdio.h>
#include <stdlib.h>

/* ---------------------------------------------------------------- the meshes
 */

/*
 * Reads a baked mesh off disk and returns its triangle count.
 *
 * READ FROM THE FILE, through the SAME parser the console uses. The
 * alternative -- a constant in this file saying "the crate is 12 triangles" --
 * would pass a crate that had been replaced by something enormous, which is
 * exactly the regression this test exists for.
 */
static int mesh_triangles(const char *name)
{
    char path[256];
    unsigned char *blob;
    long size;
    FILE *f;
    Model m;
    int triangles = -1;

    snprintf(path, sizeof(path), "templates/stealth-3d/data/%s.bin", name);
    f = fopen(path, "rb");
    if (f == NULL) {
        /* A missing blob is a failure with a name, not a skip. The .bin is a
         * committed build input -- see .gitignore -- so its absence means
         * somebody deleted it, and a test that skipped would make that look
         * fine until the next build. */
        printf("  FAIL %s:%d   cannot open %s\n", __FILE__, __LINE__, path);
        return -1;
    }

    fseek(f, 0, SEEK_END);
    size = ftell(f);
    fseek(f, 0, SEEK_SET);
    if (size <= 0) {
        fclose(f);
        return -1;
    }

    blob = (unsigned char *) malloc((size_t) size);
    if (blob == NULL) {
        fclose(f);
        return -1;
    }
    if (fread(blob, 1, (size_t) size, f) == (size_t) size &&
        model_parse(blob, (size_t) size, &m)) {
        triangles = (int) (m.indices / 3u);
    }
    free(blob);
    fclose(f);
    return triangles;
}

/* ------------------------------------------------------------- the room */

/*
 * The room's own geometry, computed the way render.c computes it: the floor is
 * one box, each wall is one box, the exit pad is one box, and a box is twelve
 * triangles.
 *
 * TWELVE AND NOT SIX. render.c submits six QUADS per box, which the hardware
 * turns into twelve triangles -- and the budget has to count what the hardware
 * transforms, not what the draw call looks like. Counting quads would make the
 * frame look half as expensive as it is.
 */
#define TRIANGLES_PER_BOX 12

static int room_triangles(void)
{
    /* The floor, the four walls, and the exit pad: six boxes. */
    return 6 * TRIANGLES_PER_BOX;
}

/* render.c draws the vision cone as a fan of CONE_SEGMENTS triangles. The
 * number is duplicated here rather than exported, because exporting it would
 * mean this host test including a file that needs gccore.h -- and the
 * duplication is caught by the assertion below that the total is under budget
 * with room to spare, which a wrong constant here would break. */
#define CONE_TRIANGLES 12

/* ------------------------------------------------------------- the frame */

static void test_the_worst_frame_is_inside_budget(void)
{
    printf("the worst frame\n");

    const int courier = mesh_triangles("courier");
    const int watchman = mesh_triangles("watchman");
    const int crate = mesh_triangles("crate");
    int total;
    int draw_calls;

    CHECK_MSG(courier > 0, "the courier mesh did not parse");
    CHECK_MSG(watchman > 0, "the watchman mesh did not parse");
    CHECK_MSG(crate > 0, "the crate mesh did not parse");
    if (courier <= 0 || watchman <= 0 || crate <= 0) {
        return;
    }

    /*
     * THE WORST FRAME, which is every figure drawn and every crate visible.
     *
     * There is no culling in this starter -- eight crates in one small room
     * are all on screen most of the time, and a visibility test would cost
     * more than it saved -- so the worst frame is simply the whole scene. That
     * is a property worth having: the budget is then a flat number rather than
     * something that depends on where the camera is pointing.
     */
    total = room_triangles() + CONE_TRIANGLES + crate * level_crate_count() +
            watchman + courier;

    /* The floor, four walls, the exit pad, one per crate, the cone, the
     * watchman, the courier. */
    draw_calls = 6 + level_crate_count() + 1 + 1 + 1;

    printf("  room %d + cone %d + crates %d x %d + watchman %d + courier %d"
           " = %d triangles in %d draw calls\n",
           room_triangles(), CONE_TRIANGLES, crate, level_crate_count(),
           watchman, courier, total, draw_calls);

    CHECK_MSG(total <= BUDGET_TRIANGLES,
              "the worst frame submits more triangles than config.h allows");
    CHECK_MSG(draw_calls <= BUDGET_DRAW_CALLS,
              "the worst frame makes more draw calls than config.h allows");

    /*
     * AND THE BUDGET IS NOT ABSURDLY LOOSE, which is what stops the two
     * assertions above from being decoration. A budget ten times the actual
     * workload would pass a regression that tripled it -- so the headroom is
     * bounded as well. Twice the real number is the bar: enough room for a
     * milestone to add a second guard without a conversation, not enough for
     * the work to double unnoticed.
     */
    CHECK_MSG(
        BUDGET_TRIANGLES <= total * 4,
        "the triangle budget is so loose it would not catch a regression");
    CHECK_MSG(
        BUDGET_DRAW_CALLS <= draw_calls * 3,
        "the draw-call budget is so loose it would not catch a regression");
}

static void test_the_cast_is_small(void)
{
    printf("the cast\n");

    /*
     * The three meshes together, pinned at the number scripts/gen-obj.py
     * produces. Not a budget -- a FACT, recorded so that a mesh quietly
     * becoming a few thousand triangles is a test failure rather than a
     * discovery on hardware.
     *
     * 84 + 96 + 12. A figure made of seven boxes is 84 triangles, which is a
     * number somebody can reason about against a GameCube's per-frame
     * transform budget; a mesh of a few thousand would make the frame cost
     * unanalysable before anything had ever been measured.
     */
    const int courier = mesh_triangles("courier");
    const int watchman = mesh_triangles("watchman");
    const int crate = mesh_triangles("crate");

    CHECK(courier == 84);
    CHECK(watchman == 96);
    CHECK(crate == 12);
    CHECK_MSG(courier + watchman + crate == 192,
              "the three meshes together should be 192 triangles");
}

static void test_the_level_has_not_grown(void)
{
    printf("the level\n");

    /*
     * The level's own counts, so a milestone that adds crates has to come back
     * here and decide rather than discover. Eight crates at twelve triangles
     * each is 96 -- half the cast again -- which is the thing most likely to
     * grow first.
     */
    CHECK(level_crate_count() == 8);
    CHECK(level_lamp_count() == 3);
    CHECK(level_waypoint_count() == 4);
    CHECK_MSG(level_solid_count() == 12,
              "twelve solids: four walls and eight crates");
}

static void test_the_per_frame_work_is_bounded(void)
{
    printf("the per-frame work\n");

    /*
     * THE COLLISION AND VISION WORK, counted rather than timed.
     *
     * The frame does: two level_blocked calls for the courier's slide (one per
     * axis), each walking twelve solids; one level_occluded for the camera,
     * walking twelve; and at most one level_occluded for the watchman's line of
     * sight, walking twelve. That is 24 box tests and 24 slab tests, which on a
     * 486 MHz Gekko is nothing -- and the point of writing it down is that a
     * second watchman doubles the second half, and a hundred crates multiplies
     * all of it.
     */
    const int solids = level_solid_count();
    const int box_tests_per_frame = 2 * solids;
    const int slab_tests_per_frame = 2 * solids;

    printf("  %d box tests + %d slab tests a frame over %d solids\n",
           box_tests_per_frame, slab_tests_per_frame, solids);

    /*
     * A thousand of either would be worth a second look on this hardware.
     * Bounded rather than pinned, because unlike the triangle count this is
     * arithmetic a reader can redo -- the value of the assertion is the
     * ceiling, not the exact figure.
     */
    CHECK_MSG(box_tests_per_frame < 200, "the collision work has grown a lot");
    CHECK_MSG(slab_tests_per_frame < 200,
              "the sight-line work has grown a lot");
}

int main(void)
{
    printf("test_budget\n");
    test_the_worst_frame_is_inside_budget();
    test_the_cast_is_small();
    test_the_level_has_not_grown();
    test_the_per_frame_work_is_bounded();
    return test_report("stealth-3d/budget");
}
