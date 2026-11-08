/*
 * camera.h -- a chase camera that cannot end up inside a wall.
 *
 * Prompt 34 asks for "a chase camera with collision", and the collision is the
 * whole difficulty. A third-person camera sits behind the subject, and in a
 * room made of walls "behind the subject" is regularly inside one -- at which
 * point the renderer draws the inside faces of the wall, which GX culls, so
 * the player sees the room from outside through a hole. That is the single
 * most common way a first 3D camera looks broken, and it looks like a
 * rendering bug rather than a camera one.
 *
 * SO THE CAMERA PULLS IN. The ideal position is computed, a segment is tested
 * from the subject's head to it, and a hit moves the camera to just short of
 * the obstruction. It never pushes THROUGH and it never teleports: the
 * smoothing happens on the ideal position, and the pull-in is applied after,
 * so a camera that has been shoved against a wall returns smoothly when the
 * subject steps away rather than snapping back.
 *
 * TWO LAGS, NOT ONE, and the order matters. The camera smooths toward the
 * ideal point and the pull-in is instant. Smoothing the PULLED-IN position
 * would make the camera drift through a wall over several frames every time
 * the subject rounded a corner -- which is the bug this file exists to
 * prevent, arrived at by a different route.
 *
 * THE ONE CASE IT CANNOT HELP WITH: a subject that is itself inside a solid.
 * The ray from its head starts inside, so the pull-in distance is zero and the
 * camera ends up at the head -- inside the wall with it. There is no better
 * answer available, since every point behind the subject is also inside, and
 * the real fix lives one layer up: level_blocked() is what keeps the courier
 * out of walls, and a level whose spawn point is inside one is a level bug this
 * file would only disguise.
 *
 * No console dependency: plain C99 over collide3.h and a level the caller
 * supplies as two function pointers' worth of data. `make test` is the only
 * place this can be checked at all on this machine.
 */

#ifndef STEALTH_3D_CAMERA_H
#define STEALTH_3D_CAMERA_H

#include "collide3.h"

typedef struct {
    /* Where the camera is, and what it is looking at. Both smoothed. */
    Vec3 at;
    Vec3 target;

    /*
     * The distance it ACTUALLY achieved this frame, after the pull-in. Kept so
     * the HUD and the budget test can see it -- a camera that is permanently
     * pulled in to the minimum is a level that is too tight, and that is worth
     * knowing without a controller in hand.
     */
    float distance;

    /* True while a solid is forcing the camera closer than it wants to be. */
    bool pulled_in;
} Camera;

/*
 * Puts the camera where it would be if it had been following forever.
 *
 * Called once at the start of a run rather than letting the smoothing settle
 * from the origin: a camera that lerps in from (0,0,0) on the first frame
 * flies across the room, which on a console looks like a crash.
 */
void camera_reset(Camera *cam, Vec3 subject, Vec3 facing, float distance,
                  float height, float look_height);

/*
 * One frame.
 *
 * `facing` is the subject's direction as a UNIT VECTOR and the camera sits
 * behind it -- a vector rather than an angle, which is what keeps this whole
 * template free of trigonometry. `lag` is the fraction of the remaining
 * distance to close this frame, from config.h.
 *
 * The level is supplied as a callback rather than included, so this file can
 * be tested against a room with one wall in it instead of against the real
 * level -- and so that a later milestone can have two levels without this
 * file knowing.
 */
void camera_follow(Camera *cam, Vec3 subject, Vec3 facing, float lag,
                   float distance, float height, float look_height,
                   float min_distance,
                   bool (*occluded)(Vec3 from, Vec3 to, float *out_t));

/*
 * Is the camera too close to draw the subject?
 *
 * `min_distance` IS NOT A CLAMP ON THE CAMERA, and that is a correction to the
 * obvious design rather than a preference. Raising a pulled-in camera to a
 * minimum distance pushes it back TOWARD the thing that pushed it in -- so a
 * subject standing against a wall ends up with the camera on the wall's face,
 * which is the see-through-the-world failure the pull-in exists to prevent. A
 * clamp that can violate the invariant it sits inside is worse than no clamp.
 *
 * So the wall always wins, the camera goes as close as it must, and the
 * subject is simply not drawn when the camera is inside it. That is the
 * conventional answer, and it belongs to the renderer -- this predicate is
 * here so the threshold has one home.
 */
bool camera_hides_subject(const Camera *cam, float min_distance);

#endif /* STEALTH_3D_CAMERA_H */
