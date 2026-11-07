#include "render.h"

#include <grrlib.h>

#include "config.h"
#include "level.h"

/*
 * The baked meshes, through the headers bin2s generates.
 *
 * INCLUDED RATHER THAN HAND-DECLARED, and the first draft of this file did the
 * latter -- on the reasoning that a generated header does not exist until the
 * build has run. That reasoning produced three undefined references at link
 * time, because `courier_bin_size` is not an extern symbol at all: bin2s emits
 *
 *     extern const uint8_t courier_bin[];
 *     extern const uint8_t courier_bin_end[];
 *     static const size_t  courier_bin_size = 4576;
 *
 * so the size is a compile-time constant living IN the header, and the only
 * extern is the end pointer. A hand-written `extern const unsigned int
 * courier_bin_size` compiles perfectly and links against nothing.
 *
 * Including them is also just devkitPro's convention -- base_rules puts the
 * build directory on the include path for exactly this -- and the headers are
 * reproducible by running make, which is the answer to the objection the first
 * draft had.
 */
#include "courier_bin.h"
#include "crate_bin.h"
#include "watchman_bin.h"

/* ---------------------------------------------------------------- loading */

bool render_load_models(Models *out)
{
    if (out == NULL) {
        return false;
    }
    out->ready = false;

    if (!model_load(courier_bin, (size_t) courier_bin_size, &out->courier)) {
        return false;
    }
    if (!model_load(watchman_bin, (size_t) watchman_bin_size, &out->watchman)) {
        return false;
    }
    if (!model_load(crate_bin, (size_t) crate_bin_size, &out->crate)) {
        return false;
    }

    out->ready = true;
    return true;
}

/* ---------------------------------------------------------------- the view */

void render_begin(const Camera *cam, Mtx view)
{
    guVector eye;
    guVector at;
    guVector up;

    /*
     * GRRLIB_3dMode loads the projection, the viewport and a TEV stage.
     *
     * The last two arguments are `texturemode` and `normalmode`: no textures in
     * this starter, and normals yes -- the meshes carry them and they are what
     * makes a box look like a box rather than a silhouette.
     */
    GRRLIB_3dMode(CAMERA_NEAR, CAMERA_FAR, CAMERA_FOV_DEGREES, false, true);

    /*
     * DEPTH TESTING ON, EXPLICITLY. Without it the draw order decides what is
     * in front, so a crate drawn after the courier hides it regardless of where
     * either is -- which reads as the models being drawn in the wrong order
     * rather than as a missing GX call. GX_LEQUAL and update enabled is the
     * ordinary configuration; GRRLIB's 2D mode turns depth off, which is why
     * this is set per frame rather than once.
     */
    GX_SetZMode(GX_TRUE, GX_LEQUAL, GX_TRUE);

    /*
     * BACK FACES CULLED, which halves the triangles the hardware transforms --
     * and is why scripts/gen-obj.py's winding comment is load-bearing. A face
     * wound the wrong way is invisible from outside and visible from inside,
     * which looks like a hole in the model rather than a winding error.
     */
    GX_SetCullMode(GX_CULL_BACK);

    eye.x = cam->at.x;
    eye.y = cam->at.y;
    eye.z = cam->at.z;
    at.x = cam->target.x;
    at.y = cam->target.y;
    at.z = cam->target.z;
    up.x = 0.0f;
    up.y = 1.0f;
    up.z = 0.0f;

    /*
     * guLookAt, read from $DEVKITPRO/libogc/include/ogc/gu.h rather than
     * recalled: `void guLookAt(Mtx mt, guVector *camPos, guVector *camUp,
     * guVector *target)`. The argument order is position, UP, target -- not
     * position, target, up, which is the order most other libraries use and the
     * order somebody writing this from memory would produce. Getting it wrong
     * gives a camera that rolls with the subject's height.
     */
    guLookAt(view, &eye, &up, &at);
}

void render_end(void)
{
    /* Back to screen pixels, so the HUD can draw. Also what turns depth
     * testing back off, which the 2D primitives assume. */
    GRRLIB_2dMode();
}

/* ------------------------------------------------------------------ the room
 */

/* One axis-aligned box, as twelve triangles, drawn immediately.
 *
 * NOT THROUGH A MODEL. The room's boxes are a floor and four walls at known
 * sizes, and baking five one-off meshes for them would mean five more blobs in
 * the binary and five more things to load -- where a box is twenty-four lines
 * of GX_Position3f32. The crates DO use a model, because there are eight of
 * them and they are the thing a user is most likely to want to replace. */
static int draw_box(const Mtx view, Box3 b, unsigned colour)
{
    static const int FACE[6][4] = {
        {0, 2, 3, 1}, {4, 5, 7, 6}, {0, 1, 5, 4},
        {2, 6, 7, 3}, {0, 4, 6, 2}, {1, 3, 7, 5},
    };
    static const float NORMAL[6][3] = {
        {0.0f, 0.0f, -1.0f}, {0.0f, 0.0f, 1.0f},  {-1.0f, 0.0f, 0.0f},
        {1.0f, 0.0f, 0.0f},  {0.0f, -1.0f, 0.0f}, {0.0f, 1.0f, 0.0f},
    };
    float corner[8][3];
    int face;
    int i = 0;
    int z;
    int x;
    int y;

    /* The same corner ordering gen-obj.py uses, so FACE and NORMAL above are
     * the same tables -- bit 0 is +y, bit 1 is +x, bit 2 is +z. Two copies of
     * a winding convention is one copy too many, and the test suite cannot see
     * either of them. */
    for (z = 0; z < 2; z++) {
        for (x = 0; x < 2; x++) {
            for (y = 0; y < 2; y++) {
                corner[i][0] = x ? b.max.x : b.min.x;
                corner[i][1] = y ? b.max.y : b.min.y;
                corner[i][2] = z ? b.max.z : b.min.z;
                i++;
            }
        }
    }

    GX_LoadPosMtxImm((f32(*)[4]) view, GX_PNMTX0);

    GX_ClearVtxDesc();
    GX_SetVtxDesc(GX_VA_POS, GX_DIRECT);
    GX_SetVtxDesc(GX_VA_NRM, GX_DIRECT);
    GX_SetVtxDesc(GX_VA_CLR0, GX_DIRECT);
    GX_SetVtxAttrFmt(GX_VTXFMT0, GX_VA_POS, GX_POS_XYZ, GX_F32, 0);
    GX_SetVtxAttrFmt(GX_VTXFMT0, GX_VA_NRM, GX_NRM_XYZ, GX_F32, 0);
    GX_SetVtxAttrFmt(GX_VTXFMT0, GX_VA_CLR0, GX_CLR_RGBA, GX_RGBA8, 0);

    GX_Begin(GX_QUADS, GX_VTXFMT0, 24);
    for (face = 0; face < 6; face++) {
        int c;
        for (c = 0; c < 4; c++) {
            const float *p = corner[FACE[face][c]];
            GX_Position3f32(p[0], p[1], p[2]);
            GX_Normal3f32(NORMAL[face][0], NORMAL[face][1], NORMAL[face][2]);
            GX_Color1u32(colour);
        }
    }
    GX_End();

    /* Six quads is twelve triangles, which is what the budget counts. */
    return 12;
}

int render_room(const Mtx view)
{
    const Box3 room = level_bounds();
    const Box3 *solids = level_solids();
    Box3 floor;
    int triangles = 0;
    int i;

    /*
     * THE FLOOR IS A FLAT BOX, not a quad. A single quad has no thickness, so
     * at a grazing angle the depth buffer cannot decide whether it or a crate
     * resting on it is nearer -- which shows as the crates' bottom edges
     * flickering. A box a tenth of a unit deep costs eleven extra triangles
     * and removes the question.
     */
    floor = room;
    floor.min.y = -0.1f;
    floor.max.y = 0.0f;
    triangles += draw_box(view, floor, COL_FLOOR);

    /* The four walls. Crates are drawn from the model, by main.c, because
     * there are eight of them and they are what a user replaces first. */
    for (i = 0; i < 4; i++) {
        triangles += draw_box(view, solids[i], COL_WALL);
    }

    /* The exit, as a flat pad on the floor -- somewhere to be trying to get
     * to. A marker rather than a door, because a door that does not open is
     * worse than no door. */
    {
        const Vec3 at = level_exit();
        Box3 pad;
        pad.min.x = at.x - 1.0f;
        pad.min.y = 0.0f;
        pad.min.z = at.z - 1.0f;
        pad.max.x = at.x + 1.0f;
        pad.max.y = 0.05f;
        pad.max.z = at.z + 1.0f;
        triangles += draw_box(view, pad, COL_LAMP_GLOW);
    }

    return triangles;
}

/* ------------------------------------------------------------------ the cone
 */

/* How many segments the cone's arc is drawn with. 12 is enough that the arc
 * reads as an arc at the sizes this level produces, and it is 12 triangles --
 * a number the frame budget can afford without thinking about it. */
#define CONE_SEGMENTS 12

int render_cone(const Mtx view, const f32 *apex, const f32 *facing,
                float cos_half_angle, float range)
{
    /*
     * DRAWN AS A FAN ON THE FLOOR, from the watchman's feet.
     *
     * The arc's endpoints are found by rotating `facing` by plus and minus the
     * half angle -- and since there is no trigonometry in this template, the
     * rotation is done by MIXING the facing with its own perpendicular. For a
     * half angle whose cosine is c, the direction at the cone's edge is
     * c * facing + s * perpendicular where s = sqrt(1 - c*c); the sine comes
     * from collide3's reciprocal square root rather than from libm, which is
     * the one place in this file that needs it.
     *
     * The intermediate directions are then linear interpolations between the
     * two edges, renormalised. That is not an exact arc -- the angular spacing
     * is slightly uneven toward the middle -- and for a translucent indicator
     * twelve segments wide it is indistinguishable from one.
     */
    Vec3 f;
    Vec3 perp;
    Vec3 left;
    Vec3 right;
    float sin_half;
    int i;

    f.x = facing[0];
    f.y = 0.0f;
    f.z = facing[2];
    f = vec3_normalise(f);
    if (vec3_len_sq(f) < 0.5f) {
        return 0;
    }

    /* The floor-plane perpendicular: rotating (x, z) a quarter turn gives
     * (z, -x). No trigonometry needed for a right angle. */
    perp.x = f.z;
    perp.y = 0.0f;
    perp.z = -f.x;

    {
        const float c = cos_half_angle;
        const float one_minus = 1.0f - c * c;
        if (one_minus <= 0.0f) {
            /* A cone with no width draws nothing, which is correct and is also
             * what a cosine of 1 means. */
            return 0;
        }
        /* sqrt(x) is x * (1/sqrt(x)), and the reciprocal is the one collide3
         * provides. */
        {
            Vec3 scratch;
            scratch.x = one_minus;
            scratch.y = 0.0f;
            scratch.z = 0.0f;
            sin_half = one_minus * vec3_inv_len(scratch);
        }
    }

    left = vec3_normalise(
        vec3_add(vec3_scale(f, cos_half_angle), vec3_scale(perp, sin_half)));
    right = vec3_normalise(
        vec3_add(vec3_scale(f, cos_half_angle), vec3_scale(perp, -sin_half)));

    GX_LoadPosMtxImm((f32(*)[4]) view, GX_PNMTX0);

    GX_ClearVtxDesc();
    GX_SetVtxDesc(GX_VA_POS, GX_DIRECT);
    GX_SetVtxDesc(GX_VA_CLR0, GX_DIRECT);
    GX_SetVtxAttrFmt(GX_VTXFMT0, GX_VA_POS, GX_POS_XYZ, GX_F32, 0);
    GX_SetVtxAttrFmt(GX_VTXFMT0, GX_VA_CLR0, GX_CLR_RGBA, GX_RGBA8, 0);

    /*
     * NO DEPTH WRITE for the cone. It is an indicator lying on the floor, and
     * writing it into the depth buffer would make it occlude the courier's
     * feet when the camera is low. Testing stays on so a crate still hides it.
     */
    GX_SetZMode(GX_TRUE, GX_LEQUAL, GX_FALSE);

    GX_Begin(GX_TRIANGLES, GX_VTXFMT0, CONE_SEGMENTS * 3);
    for (i = 0; i < CONE_SEGMENTS; i++) {
        const float t0 = (float) i / (float) CONE_SEGMENTS;
        const float t1 = (float) (i + 1) / (float) CONE_SEGMENTS;
        const Vec3 a = vec3_normalise(vec3_lerp(right, left, t0));
        const Vec3 b = vec3_normalise(vec3_lerp(right, left, t1));

        /* A hair above the floor, or the floor and the cone fight for the same
         * depth and the result flickers as the camera moves. */
        GX_Position3f32(apex[0], 0.02f, apex[2]);
        GX_Color1u32(COL_CONE);
        GX_Position3f32(apex[0] + a.x * range, 0.02f, apex[2] + a.z * range);
        GX_Color1u32(COL_CONE);
        GX_Position3f32(apex[0] + b.x * range, 0.02f, apex[2] + b.z * range);
        GX_Color1u32(COL_CONE);
    }
    GX_End();

    GX_SetZMode(GX_TRUE, GX_LEQUAL, GX_TRUE);

    return CONE_SEGMENTS;
}
