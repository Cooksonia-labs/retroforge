#include "camera.h"

/*
 * Where the camera wants to be: behind the subject's facing, and above it.
 *
 * TAKES A DIRECTION, NOT AN ANGLE. The first draft took a heading in radians
 * and called sin and cos on it, which meant either libm -- which this layer is
 * deliberately without -- or a sine table. Behind a unit direction is just
 * minus that direction times a distance, so there is no trigonometry in this
 * template at all. See watchman.c's header for the same decision made for the
 * same reasons.
 */
static Vec3 ideal_position(Vec3 subject, Vec3 facing, float distance,
                           float height)
{
    Vec3 out = vec3_sub(subject, vec3_scale(facing, distance));
    out.y = subject.y + height;
    return out;
}

static Vec3 look_point(Vec3 subject, float look_height)
{
    Vec3 out = subject;
    out.y += look_height;
    return out;
}

void camera_reset(Camera *cam, Vec3 subject, Vec3 facing, float distance,
                  float height, float look_height)
{
    if (cam == NULL) {
        return;
    }
    /*
     * Placed at the ideal point directly, with no smoothing and no pull-in.
     *
     * A camera that lerped in from (0,0,0) on the first frame would fly across
     * the room, which on a console reads as a crash -- and it would do it on
     * every run, which is the first thing anybody sees.
     *
     * IT TAKES THE REAL CONSTANTS, which is the point of the three extra
     * parameters. The first draft used 1.0 for distance and height on the
     * grounds that camera_follow would fix it next frame -- and it would, over
     * about fifteen frames, which is exactly the fly-in this function exists
     * to prevent, only smaller and therefore harder to notice as a bug.
     */
    cam->at = ideal_position(subject, facing, distance, height);
    cam->target = look_point(subject, look_height);
    cam->distance = distance;
    cam->pulled_in = false;
}

void camera_follow(Camera *cam, Vec3 subject, Vec3 facing, float lag,
                   float distance, float height, float look_height,
                   float min_distance,
                   bool (*occluded)(Vec3 from, Vec3 to, float *out_t))
{
    Vec3 want;
    Vec3 head;
    Vec3 smoothed;
    float t;

    if (cam == NULL) {
        return;
    }

    want = ideal_position(subject, facing, distance, height);
    head = look_point(subject, look_height);

    /*
     * SMOOTHED FIRST, PULLED IN SECOND, and this order is the whole design.
     *
     * Smoothing the pulled-in position instead would make the camera drift
     * THROUGH a wall over several frames every time the subject rounded a
     * corner: each frame it would lerp a fraction of the way toward a point
     * inside the wall, be pulled back, and start from there -- so the pull-in
     * would be fighting the smoothing and the wall would win a little at a
     * time. Smoothing the IDEAL point means the thing being smoothed is always
     * a legal place for a camera to want to be, and the correction is applied
     * fresh each frame from a clean start.
     */
    smoothed = vec3_lerp(cam->at, want, lag);
    cam->target = vec3_lerp(cam->target, head, lag);

    cam->pulled_in = false;
    cam->distance = distance;

    if (occluded != NULL && occluded(head, smoothed, &t)) {
        /*
         * Just short of the hit, not at it. A camera exactly on a wall's face
         * has the wall in its near plane, which on GX means the wall's inside
         * faces get culled and the player sees through it -- the same symptom
         * as being inside it, arrived at by being one millimetre away.
         *
         * 0.9 of the way is a judgement; what it buys is that the pull-in
         * stops before the near plane reaches the surface at every distance,
         * without this file needing to know what the near plane is.
         */
        const float pulled = t * 0.9f;

        /*
         * THE WALL WINS, ALWAYS, AND min_distance IS NOT A CLAMP HERE.
         *
         * The first version of this raised the achieved distance to
         * min_distance whenever the pull-in asked for less -- on the reasoning
         * that a camera closer than that starts cutting the subject in half.
         * The test caught what that actually does: it pushes the camera BACK
         * TOWARD the obstruction, so a subject standing right against a wall
         * ends up with the camera exactly on the wall's face, which is the
         * see-through-the-world failure this whole function exists to prevent.
         * A clamp that can violate the invariant it sits inside is worse than
         * no clamp.
         *
         * So the camera goes to just short of the obstruction however close
         * that is, and `min_distance` becomes a REPORTED threshold rather than
         * an enforced one: camera_hides_subject() tells the renderer when the
         * camera is too close to draw the subject at all, which is the
         * standard answer and belongs to the renderer rather than here.
         */
        cam->at = vec3_lerp(head, smoothed, pulled);
        cam->distance = distance * pulled;
        cam->pulled_in = true;
        (void) min_distance;
        return;
    }

    cam->at = smoothed;
}

bool camera_hides_subject(const Camera *cam, float min_distance)
{
    /*
     * The renderer's question, answered here so the threshold has one home.
     *
     * A camera closer than min_distance has the subject in or across its near
     * plane, which draws as a slice through the courier's chest. Skipping the
     * model is the conventional fix and it is strictly better than the
     * alternative the camera could offer -- backing away into a wall.
     */
    return cam != NULL && cam->distance < min_distance;
}
