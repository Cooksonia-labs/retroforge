#include "stealth.h"

static float clamp01(float v)
{
    if (v < 0.0f) {
        return 0.0f;
    }
    if (v > 1.0f) {
        return 1.0f;
    }
    return v;
}

void stealth_reset(Stealth *s)
{
    if (s == NULL) {
        return;
    }
    s->meter = 0.0f;
    s->exposure = 0.0f;
    s->seen = false;
}

float stealth_exposure_at(Vec3 at, const Lamp *lamps, int count, float radius,
                          float brightness, float ambient, bool crouched,
                          float crouch_scale)
{
    float total = ambient;
    int i;

    if (lamps == NULL || count <= 0 || radius <= 0.0f) {
        /* No lamps is total darkness, which is still `ambient` and not zero --
         * see the header. A radius of zero would divide, so it reads as a lamp
         * that lights nothing. */
        return clamp01(crouched ? ambient * crouch_scale : ambient);
    }

    for (i = 0; i < count; i++) {
        /*
         * MEASURED IN THE FLOOR PLANE, not in three dimensions. A lamp hangs
         * at 2.6 units and the courier stands on the floor, so a 3D distance
         * would make the brightest spot under a lamp dimmer than one a metre
         * away at the same height -- the vertical offset is the same
         * everywhere and would only ever shrink the lit circle by a constant.
         * Flattening makes the number mean what the player sees: a pool of
         * light on the ground.
         */
        Vec3 flat = vec3_sub(at, lamps[i].at);
        float dist_sq;
        float lamp_radius = lamps[i].radius > 0.0f ? lamps[i].radius : radius;

        flat.y = 0.0f;
        dist_sq = vec3_len_sq(flat);

        /*
         * SQUARED COMPARISON FIRST, so a lamp out of range costs one multiply
         * and no reciprocal square root. With three lamps that is three
         * rejections instead of three inverse square roots per frame, and the
         * common case is that most lamps are out of range.
         */
        if (dist_sq >= lamp_radius * lamp_radius) {
            continue;
        }

        /*
         * LINEAR FALLOFF, 1 at the centre to 0 at the radius.
         *
         * Not inverse-square, which is what light actually does and the wrong
         * choice here: inverse-square puts nearly all the brightness in the
         * first half-metre and leaves the rest of the pool indistinguishable
         * from darkness, so the lit circle a player can SEE would not match
         * the exposure the game computes. A stealth game has to be legible
         * before it is physical.
         */
        {
            const float inv = vec3_inv_len(flat);
            /* inv is 1/distance; distance/radius is therefore 1/(inv*radius).
             * At the lamp's exact centre inv is 0, which the guard below turns
             * into full brightness rather than a division. */
            const float falloff =
                inv == 0.0f ? 1.0f : 1.0f - (1.0f / (inv * lamp_radius));
            total += brightness * clamp01(falloff);
        }
    }

    if (crouched) {
        total *= crouch_scale;
    }
    return clamp01(total);
}

void stealth_step(Stealth *s, bool seen, float exposure, float seen_threshold,
                  int rise_frames, int fall_frames)
{
    if (s == NULL) {
        return;
    }

    s->exposure = clamp01(exposure);

    /*
     * BOTH CONDITIONS, AND THAT CONJUNCTION IS THE GAME.
     *
     * A courier in full light that nobody is looking at is safe; a courier in
     * a watchman's cone standing in the dark is safe. Either one alone would
     * make the other mechanic decoration -- lamps you can ignore if you stay
     * behind the guard, or a guard you can ignore if you stay in the dark.
     */
    s->seen = seen && s->exposure >= seen_threshold;

    if (s->seen) {
        /* Guarded against a zero or negative frame count, which would divide
         * or run the meter backwards. A rise of 0 frames means instantly
         * caught, which is a legitimate thing to configure. */
        s->meter = clamp01(
            s->meter + (rise_frames > 0 ? 1.0f / (float) rise_frames : 1.0f));
        return;
    }

    s->meter = clamp01(s->meter -
                       (fall_frames > 0 ? 1.0f / (float) fall_frames : 1.0f));
}

bool stealth_caught(const Stealth *s)
{
    /*
     * >= 1, not > 0.99 and not == 1.0f. The meter is built by adding
     * 1/rise_frames the right number of times, and floating-point addition
     * does not land on exactly 1.0 -- clamp01 is what puts it there, so the
     * comparison is against the clamp's own ceiling rather than against the
     * arithmetic's.
     */
    return s != NULL && s->meter >= 1.0f;
}
