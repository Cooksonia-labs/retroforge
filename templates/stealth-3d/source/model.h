/*
 * model.h -- a baked mesh, drawn through GX vertex arrays.
 *
 * THE FORMAT IS scripts/obj2gx.py's OUTPUT, and the two have to agree byte for
 * byte. The header below is forty bytes, big-endian, and every offset in it is
 * recomputed here from the counts rather than hard-coded, so a mesh with no
 * texcoords and one with them both load from the same code path.
 *
 * THREE SILENT FAILURES THIS FILE IS WRITTEN AROUND, all of them from
 * docs/ART.md, all of them costing real time the first time:
 *
 *   1. THE LINKER DISCARDS AN IMAGE WHOSE LOADER IS NEVER CALLED FROM main().
 *      bin2s puts each blob in its own section and the linker drops
 *      unreferenced sections -- so the build is green, the .dol does not grow,
 *      and the game draws nothing. `rf_stealth3d_model_linked` exists purely so
 *      a symbol scan can prove the chain reached the binary; scripts/
 *      check-model-build.sh is what runs it.
 *
 *   2. AN UNFLUSHED BUFFER DRAWS NOTHING. GX reads vertex arrays from main
 *      memory, not through the CPU's cache, so a copy that is still sitting in
 *      cache is invisible to the hardware. DCFlushRange once at load is the
 *      fix, and it is why the arrays are COPIED rather than pointed at.
 *
 *   3. A NON-POWER-OF-TWO TEXTURE DRAWS AS NOTHING. Not reachable here --
 *      nothing in this starter is textured -- but it is the reason the format
 *      carries a texcoord flag that is currently never set, rather than
 *      pretending texture coordinates do not exist.
 *
 * WHY THE ARRAYS ARE COPIED. bin2o emits a 32-byte-aligned array, so the blob
 * itself is aligned -- but the arrays INSIDE it are not, because the position
 * array's length depends on the vertex count and the normal array starts right
 * after it. GX wants each array it is handed to be 32-byte aligned for cache
 * coherency, and that is only true of the blob's first array. One memalign per
 * mesh at load, flushed once, makes every array aligned by construction; the
 * alternative is a format with padding between arrays whose correctness
 * depends on arithmetic nobody will re-check.
 */

#ifndef STEALTH_3D_MODEL_H
#define STEALTH_3D_MODEL_H

#include <stdbool.h>
#include <stddef.h>

#ifdef GEKKO
#include <gccore.h>
#endif

/* The header's own numbers, which must match scripts/obj2gx.py. */
#define MODEL_MAGIC "RFM1"
#define MODEL_VERSION 1
#define MODEL_HEADER_SIZE 40
#define MODEL_FLAG_NORMALS 1
#define MODEL_FLAG_TEXCOORDS 2

typedef struct {
    /* Counts, read from the blob. */
    unsigned short vertices;
    unsigned short indices;

    bool has_normals;
    bool has_texcoords;

    /* The bounding box, for the record and for a caller that wants to scale a
     * mesh to a known size without measuring it. */
    float min[3];
    float max[3];

#ifdef GEKKO
    /* The aligned copies GX is pointed at. NULL until model_load succeeds. */
    f32 *positions;
    f32 *normals;
    u16 *index;
#endif
} Model;

/*
 * Reads a header and tells you whether the blob is one of ours.
 *
 * SEPARATE FROM LOADING, and host-callable, because this is the half that can
 * be checked without a console: the magic, the version, the counts, and
 * whether the file is the size its own header implies. test/stealth-3d/
 * test_model.c runs it against a real baked mesh and against mutations of one.
 *
 * `size` is how many bytes are actually there -- which is the whole point. A
 * header check that trusted the counts would accept a truncated blob, and the
 * missing bytes would be the index array, so the model would draw from
 * whatever followed it in memory.
 */
bool model_parse(const unsigned char *blob, size_t size, Model *out);

/* How large a blob with these counts and flags must be. Exported so the check
 * above has one definition and a test can assert it against the generator. */
size_t model_expected_size(unsigned vertices, unsigned indices, unsigned flags);

#ifdef GEKKO

/*
 * Parses, copies the arrays into aligned memory, and flushes them.
 *
 * ONCE, AT INIT. There is no malloc in the frame loop here -- the same rule
 * templates/common/art.h states -- so this is called during setup and the
 * memory is never freed, because the game ends when the console is switched
 * off and a free() on the way out buys nothing.
 */
bool model_load(const unsigned char *blob, size_t size, Model *out);

/*
 * Draws the model at a position, rotated to a facing, scaled uniformly.
 *
 * `facing` is a unit direction, not an angle -- see watchman.c for why there
 * is no trigonometry in this template. The rotation matrix is built from it
 * directly: a direction plus world up is already two of the three basis
 * vectors, and the third is their cross product.
 *
 * `view` is the camera's view matrix, handed in rather than fetched: GRRLIB
 * has no accessor for its current matrix -- the first draft of model.c invented
 * one -- and its own 3D interface takes Euler angles in degrees, which would
 * put trigonometry back into a template that has none. render.c owns the
 * camera and builds it with guLookAt.
 *
 * Returns the number of triangles submitted, so the caller can keep a per-frame
 * count against the budget in config.h without the renderer and the counter
 * being able to disagree.
 */
int model_draw(const Model *m, const Mtx view, const f32 *pos,
               const f32 *facing, float scale, unsigned colour);

/*
 * The symbol a link-time scan looks for, defined in model.c and referenced
 * from main.c.
 *
 * NOT A NO-OP WITH A COMMENT. It is the only thing that can prove the loader
 * reached the binary at all: bin2s gives each blob its own section, the linker
 * drops unreferenced sections, and a game whose model loader was optimised
 * away builds green, produces a .dol of the same size, and draws nothing. This
 * is the same guard templates/common/art.c carries, for the same bug.
 */
extern const int rf_stealth3d_model_linked;

#endif /* GEKKO */

#endif /* STEALTH_3D_MODEL_H */
