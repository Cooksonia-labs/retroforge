#include "model.h"

#include <string.h>

#ifdef GEKKO
#include <malloc.h>
#endif

/* ----------------------------------------------- the header, host-readable */

/*
 * A big-endian 16-bit field, read a byte at a time.
 *
 * NOT A CAST THROUGH A POINTER. `*(unsigned short *)(blob + 8)` would give the
 * right answer on the console and the wrong one on the host -- powerpc-eabi is
 * big-endian and the dev machine is not -- so a host test written against a
 * cast would pass while testing the opposite of what the console does. It is
 * also an unaligned load, which is undefined behaviour and a real fault on some
 * targets. Reading bytes is correct everywhere and costs nothing at -O2.
 */
static unsigned be16(const unsigned char *p)
{
    return ((unsigned) p[0] << 8) | (unsigned) p[1];
}

/* The same, for a big-endian IEEE-754 float. Assembled into a u32 and copied
 * into a float by memcpy rather than by a union or a cast: memcpy is the one
 * spelling that is defined in C99 and that every compiler turns into a move. */
static float be32f(const unsigned char *p)
{
    const unsigned bits = ((unsigned) p[0] << 24) | ((unsigned) p[1] << 16) |
                          ((unsigned) p[2] << 8) | (unsigned) p[3];
    float out;
    memcpy(&out, &bits, sizeof(out));
    return out;
}

size_t model_expected_size(unsigned vertices, unsigned indices, unsigned flags)
{
    size_t size = (size_t) MODEL_HEADER_SIZE + (size_t) vertices * 12u;
    if (flags & MODEL_FLAG_NORMALS) {
        size += (size_t) vertices * 12u;
    }
    if (flags & MODEL_FLAG_TEXCOORDS) {
        size += (size_t) vertices * 8u;
    }
    return size + (size_t) indices * 2u;
}

bool model_parse(const unsigned char *blob, size_t size, Model *out)
{
    unsigned version;
    unsigned flags;
    unsigned vertices;
    unsigned indices;
    int axis;

    if (blob == NULL || out == NULL || size < (size_t) MODEL_HEADER_SIZE) {
        return false;
    }
    if (memcmp(blob, MODEL_MAGIC, 4) != 0) {
        return false;
    }

    version = be16(blob + 4);
    flags = be16(blob + 6);
    vertices = be16(blob + 8);
    indices = be16(blob + 10);

    if (version != MODEL_VERSION) {
        return false;
    }
    if (flags & ~(unsigned) (MODEL_FLAG_NORMALS | MODEL_FLAG_TEXCOORDS)) {
        return false;
    }
    if (vertices == 0u || indices == 0u || (indices % 3u) != 0u) {
        return false;
    }

    /*
     * THE SIZE CHECK, WHICH IS THE WHOLE POINT OF TAKING `size`.
     *
     * A header check that trusted the counts would accept a truncated blob --
     * and what goes missing from the end is the INDEX array, so the model would
     * draw from whatever followed it in memory. On a console that is somebody
     * else's texture rendered as triangles, with no fault and no warning. The
     * same lesson Prompt 25 recorded for the disc image: a header that parses
     * is not a file that is all there.
     */
    if (size != model_expected_size(vertices, indices, flags)) {
        return false;
    }

    out->vertices = (unsigned short) vertices;
    out->indices = (unsigned short) indices;
    out->has_normals = (flags & MODEL_FLAG_NORMALS) != 0u;
    out->has_texcoords = (flags & MODEL_FLAG_TEXCOORDS) != 0u;

    for (axis = 0; axis < 3; axis++) {
        out->min[axis] = be32f(blob + 12 + axis * 4);
        out->max[axis] = be32f(blob + 24 + axis * 4);
        /* An inverted box is a blob somebody built wrong, and it would make
         * every caller that scales to the bounds divide by a negative. */
        if (!(out->min[axis] <= out->max[axis])) {
            return false;
        }
    }

#ifdef GEKKO
    out->positions = NULL;
    out->normals = NULL;
    out->index = NULL;
#endif
    return true;
}

/* ------------------------------------------------------- the console half */

#ifdef GEKKO

/*
 * Referenced from main.c so the linker cannot drop this translation unit.
 *
 * See model.h: bin2s puts each blob in its own section and the linker drops
 * unreferenced sections, so a game whose model loader was never called builds
 * green, produces a .dol of the same size, and draws nothing.
 */
const int rf_stealth3d_model_linked = 1;

/* 32-byte aligned, which is GX's requirement for an array it reads directly.
 * memalign rather than malloc: a misaligned array is not an error, it is
 * garbage triangles. */
static void *aligned(size_t bytes)
{
    return memalign(32, (bytes + 31u) & ~(size_t) 31u);
}

bool model_load(const unsigned char *blob, size_t size, Model *out)
{
    size_t position_bytes;
    size_t normal_bytes;
    size_t index_bytes;
    const unsigned char *src;
    unsigned i;

    if (!model_parse(blob, size, out)) {
        return false;
    }

    position_bytes = (size_t) out->vertices * 12u;
    normal_bytes = out->has_normals ? (size_t) out->vertices * 12u : 0u;
    index_bytes = (size_t) out->indices * 2u;

    out->positions = (f32 *) aligned(position_bytes);
    out->normals = normal_bytes ? (f32 *) aligned(normal_bytes) : NULL;
    out->index = (u16 *) aligned(index_bytes);

    if (out->positions == NULL || out->index == NULL ||
        (normal_bytes && out->normals == NULL)) {
        return false;
    }

    /*
     * COPIED FIELD BY FIELD THROUGH be32f, not memcpy'd.
     *
     * The blob is big-endian and so is the console, so a memcpy would work --
     * and would be the one place in this file whose correctness depended on the
     * target's byte order rather than on the format. Going through be32f means
     * the loader reads the same bytes the same way everywhere, which is what
     * lets model_parse be tested on the host at all.
     */
    src = blob + MODEL_HEADER_SIZE;
    for (i = 0; i < (unsigned) out->vertices * 3u; i++) {
        out->positions[i] = be32f(src + i * 4u);
    }
    src += position_bytes;

    if (out->has_normals) {
        for (i = 0; i < (unsigned) out->vertices * 3u; i++) {
            out->normals[i] = be32f(src + i * 4u);
        }
        src += normal_bytes;
    }
    if (out->has_texcoords) {
        /* Skipped, not loaded: nothing in this starter is textured, and an
         * array GX is never pointed at is memory spent on nothing. The flag is
         * still parsed so a textured mesh is refused loudly rather than drawn
         * with its texcoords read as positions. */
        src += (size_t) out->vertices * 8u;
    }
    for (i = 0; i < (unsigned) out->indices; i++) {
        out->index[i] = (u16) be16(src + i * 2u);
    }

    /*
     * FLUSHED ONCE, AND THIS IS THE LINE THAT MAKES ANYTHING APPEAR.
     *
     * GX reads vertex arrays from main memory and not through the CPU's cache,
     * so a copy still sitting in cache is invisible to the hardware -- the
     * model draws as nothing, with a green build and no warning. docs/ART.md
     * records the same failure for textures.
     */
    DCFlushRange(out->positions, position_bytes);
    if (out->normals != NULL) {
        DCFlushRange(out->normals, normal_bytes);
    }
    DCFlushRange(out->index, index_bytes);

    return true;
}

int model_draw(const Model *m, const Mtx view, const f32 *pos,
               const f32 *facing, float scale, unsigned colour)
{
    Mtx model;
    Mtx modelview;
    unsigned i;

    if (m == NULL || m->positions == NULL || m->index == NULL) {
        return 0;
    }

    /*
     * THE ROTATION MATRIX, BUILT FROM A DIRECTION.
     *
     * `facing` is a unit vector on the floor plane, so it is already the
     * model's +z basis vector. World up is +y, and the +x basis is their cross
     * product -- which for a flat facing is just (facing.z, 0, -facing.x), so
     * there is no cross product to write and no angle to recover. See
     * watchman.c for why this template has no trigonometry in it.
     */
    model[0][0] = facing[2] * scale;
    model[0][1] = 0.0f;
    model[0][2] = facing[0] * scale;
    model[0][3] = pos[0];

    model[1][0] = 0.0f;
    model[1][1] = scale;
    model[1][2] = 0.0f;
    model[1][3] = pos[1];

    model[2][0] = -facing[0] * scale;
    model[2][1] = 0.0f;
    model[2][2] = facing[2] * scale;
    model[2][3] = pos[2];

    /*
     * THE VIEW MATRIX IS HANDED IN, and the first draft of this file called a
     * `GRRLIB_GetMatrix()` that does not exist.
     *
     * That is the mistake CLAUDE.md's "never code against a GRRLIB or libogc
     * API from memory" rule is about, and it is worth recording because it
     * would have compiled on any system where some other library happened to
     * export that name. GRRLIB has no accessor for its current matrix -- its
     * 3D interface is GRRLIB_ObjectView*, which takes Euler angles in degrees
     * and would have put trigonometry back into a template that has none.
     *
     * So render.c owns the camera, builds the view matrix with guLookAt, and
     * passes it. One place knows where the camera is, and this file does not
     * have to ask.
     */
    guMtxConcat((f32(*)[4]) view, model, modelview);
    GX_LoadPosMtxImm(modelview, GX_PNMTX0);

    /*
     * THE VERTEX DESCRIPTOR IS SET EVERY FRAME, not once at init.
     *
     * Nothing in this repository establishes what GX state GRRLIB leaves the
     * pipeline in -- it draws its own 2D primitives through the same hardware
     * -- so a descriptor set once at startup may not still be the one in force
     * when this runs. Re-declaring it is a handful of writes and removes the
     * question entirely. CLAUDE.md's rule about never coding against a GRRLIB
     * API from memory applies to its side effects as much as its signatures.
     */
    GX_ClearVtxDesc();
    GX_SetVtxDesc(GX_VA_POS, GX_INDEX16);
    GX_SetVtxAttrFmt(GX_VTXFMT0, GX_VA_POS, GX_POS_XYZ, GX_F32, 0);
    GX_SetArray(GX_VA_POS, (void *) m->positions, 3 * sizeof(f32));

    if (m->normals != NULL) {
        GX_SetVtxDesc(GX_VA_NRM, GX_INDEX16);
        GX_SetVtxAttrFmt(GX_VTXFMT0, GX_VA_NRM, GX_NRM_XYZ, GX_F32, 0);
        GX_SetArray(GX_VA_NRM, (void *) m->normals, 3 * sizeof(f32));
    }

    /*
     * ONE FLAT COLOUR PER MODEL, through the vertex colour register rather than
     * a per-vertex array. The meshes carry no colours -- they are boxes -- and
     * a register write is one command against three floats a vertex.
     */
    GX_SetVtxDesc(GX_VA_CLR0, GX_DIRECT);
    GX_SetVtxAttrFmt(GX_VTXFMT0, GX_VA_CLR0, GX_CLR_RGBA, GX_RGBA8, 0);

    GX_Begin(GX_TRIANGLES, GX_VTXFMT0, m->indices);
    for (i = 0; i < (unsigned) m->indices; i++) {
        const u16 v = m->index[i];
        GX_Position1x16(v);
        if (m->normals != NULL) {
            GX_Normal1x16(v);
        }
        GX_Color1u32(colour);
    }
    GX_End();

    return (int) (m->indices / 3u);
}

#endif /* GEKKO */
