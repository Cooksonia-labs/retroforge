/*
 * render.h -- the GX 3D setup, and the one thing in this repository that has
 * never existed before.
 *
 * EVERY OTHER devkitPPC TEMPLATE HERE IS 2D. pointer-shooter, platformer and
 * top-down draw GRRLIB rectangles and circles in screen pixels; a grep for
 * `GX_` or `guPerspective` across templates/ before this file returned
 * nothing. So this is the first perspective projection, the first depth
 * buffer, the first vertex array and the first light in the project, and the
 * comments are longer than the code because none of it can be checked here:
 * Dolphin's emulated machine never starts on this machine, so the first time
 * any of this is seen will be on a television.
 *
 * GRRLIB FOR THE SCAFFOLDING, RAW GX FOR THE GEOMETRY, and the split is
 * deliberate. GRRLIB_3dMode() loads a perspective projection, sets the
 * viewport and configures a TEV stage -- all of which this file would
 * otherwise have to write from scratch against headers nobody here can test
 * against -- and GRRLIB is already built for both PLATFORM=wii and
 * PLATFORM=cube in the toolchain image, so it costs nothing. The geometry then
 * goes through GX vertex arrays directly, because GRRLIB's own 3D interface
 * (GRRLIB_ObjectView*) takes Euler angles in degrees and would put
 * trigonometry back into a template that has none.
 *
 * THE FRAME BOUNDARY STAYS GRRLIB_Render(), AND THAT IS A GATE DECISION.
 * A raw-GX loop would ordinarily end GX_DrawDone -> GX_CopyDisp ->
 * VIDEO_Flush -> VIDEO_WaitVSync. Three tests in
 * test/forge/system-prompt.test.js forbid recommending VIDEO_WaitVSync(), and
 * the reason is real: GRRLIB_Render() already flips AND waits, so a second
 * wait halves the frame rate and every frame-counted timer in the game runs at
 * half speed. So the order is GRRLIB_3dMode -> our geometry -> GRRLIB_2dMode
 * -> the HUD -> GRRLIB_Render, and no gate has to be loosened.
 *
 * AND THE STATE IS RE-DECLARED EVERY FRAME. Nothing in this repository
 * establishes what GX state GRRLIB leaves the pipeline in -- it draws its own
 * 2D primitives through the same hardware -- so a vertex descriptor set once at
 * startup may not be the one in force when a model draws. Re-declaring is a
 * handful of register writes and removes the question; CLAUDE.md's rule about
 * never coding against a GRRLIB API from memory applies to its side effects as
 * much as to its signatures.
 */

#ifndef STEALTH_3D_RENDER_H
#define STEALTH_3D_RENDER_H

#include <gccore.h>

#include "camera.h"
#include "model.h"

/* The meshes, loaded once at init. Held together so main.c passes one thing
 * around and the budget counter has one place to look. */
typedef struct {
    Model courier;
    Model watchman;
    Model crate;
    bool ready;
} Models;

/*
 * Loads the three baked meshes from the symbols bin2s produced.
 *
 * Returns false if any of them fails to parse, and `ready` stays false -- the
 * game then draws the room and no figures, which is a visible and explicable
 * failure rather than a crash. A model that silently failed to load would be
 * indistinguishable from one that loaded and drew nothing, which is the
 * failure docs/ART.md spends a page on.
 */
bool render_load_models(Models *out);

/*
 * Enters 3D, points the camera, and returns the view matrix.
 *
 * The view matrix is RETURNED rather than stashed, so model_draw takes it as an
 * argument and there is exactly one copy of "where the camera is" in flight.
 * The alternative -- a module-level matrix the draw calls read -- is how a
 * second camera eventually gets added and half the scene keeps using the first.
 */
void render_begin(const Camera *cam, Mtx view);

/* Draws the room: the floor, the four walls, and a marker at the exit.
 * Returns the triangles submitted, for the budget counter. */
int render_room(const Mtx view);

/*
 * Draws the watchman's vision cone on the floor, as a translucent fan.
 *
 * ON THE FLOOR AND NOT IN THE AIR, because that is what a player can read: a
 * cone drawn as a 3D wedge from the eye is mostly invisible from behind the
 * courier, and the whole point of showing it is that the player can judge
 * whether a crossing is safe before committing to it.
 */
int render_cone(const Mtx view, const f32 *apex, const f32 *facing,
                float cos_half_angle, float range);

/* Leaves 3D, so the HUD can draw in screen pixels. Call before any
 * GRRLIB_Rectangle or text_draw_*. */
void render_end(void);

#endif /* STEALTH_3D_RENDER_H */
