/*
 * art.c -- see art.h.
 *
 * The whole of the console-side work is: hand GRRLIB the bytes, check what
 * came back, flush it, and refuse anything that would draw as nothing.
 */

#include "art.h"

bool art_is_power_of_two(uint32_t value)
{
    /*
     * Zero is not a power of two, and the mask trick says it is -- 0 & -1 is
     * 0 -- so it is excluded explicitly. A zero-sized texture is exactly what
     * a failed decode or a truncated file produces, so this is the case that
     * matters rather than a pedantic one.
     */
    return value != 0u && (value & (value - 1u)) == 0u;
}

#ifdef GEKKO

GRRLIB_texImg *art_load_png(const uint8_t *png, uint32_t expect_w, uint32_t expect_h)
{
    if (png == NULL) {
        return NULL;
    }

    /*
     * GRRLIB_LoadTexturePNG takes the bytes and nothing else -- a PNG carries
     * its own dimensions, so there is no length to pass and no way to tell it
     * how big the buffer is. It returns NULL when libpng will not decode.
     */
    GRRLIB_texImg *tex = GRRLIB_LoadTexturePNG(png);
    if (tex == NULL) {
        return NULL;
    }

    if (!art_is_power_of_two(tex->w) || !art_is_power_of_two(tex->h)) {
        /* It would draw as nothing. Fail where somebody can see it instead. */
        GRRLIB_FreeTexture(tex);
        return NULL;
    }

    if ((expect_w != 0u && tex->w != expect_w) ||
        (expect_h != 0u && tex->h != expect_h)) {
        /*
         * The asset changed size without the code being told. Drawing it
         * anyway is the bad outcome: it would silently render at the wrong
         * scale, which looks like a game bug rather than an asset one.
         */
        GRRLIB_FreeTexture(tex);
        return NULL;
    }

    /*
     * The CPU's writes have not reached the GPU's view until this runs.
     * Without it the texture draws as nothing -- the same silent failure as a
     * bad size, from a completely different cause. GRRLIB's own loader does
     * flush, but this costs nothing and the rule in system-prompt.md is
     * unconditional, so it is not worth being clever about.
     */
    GRRLIB_FlushTex(tex);
    return tex;
}

void art_free(GRRLIB_texImg *tex)
{
    /* GRRLIB_FreeTexture already ignores NULL; this is here so callers do not
     * have to know that, and so teardown can be unconditional. */
    if (tex != NULL) {
        GRRLIB_FreeTexture(tex);
    }
}

#endif /* GEKKO */
