/*
 * test_art.c -- the one piece of art.c a laptop can reach.
 *
 *     make test
 *
 * art_load_png() needs GRRLIB and a console, so it is compiled out here. The
 * predicate it leans on is not, and it is the one worth testing: a texture
 * that is not power-of-two "may draw as nothing at all rather than erroring"
 * (forge/system-prompt.md:328), which is a failure that reports itself
 * nowhere, on hardware no test here can run on.
 *
 * Zero carries the weight. The usual one-liner -- `(v & (v - 1)) == 0` --
 * says zero IS a power of two, because 0 & 0xFFFFFFFF is 0. Zero is exactly
 * what a failed decode or a truncated asset leaves in tex->w, so the one
 * input most likely to appear in practice is the one the obvious
 * implementation gets wrong.
 */

#include "art.h"
#include "test_util.h"

static void test_powers_of_two_are_accepted(void)
{
    /* Every power of two a texture could plausibly be, and then some. */
    for (uint32_t value = 1u; value <= (1u << 16); value <<= 1) {
        CHECK(art_is_power_of_two(value));
    }

    /* The sizes gen-art.py actually emits. */
    CHECK(art_is_power_of_two(8u));
    CHECK(art_is_power_of_two(16u));
    CHECK(art_is_power_of_two(32u));
    CHECK(art_is_power_of_two(64u));
}

static void test_non_powers_of_two_are_refused(void)
{
    CHECK(!art_is_power_of_two(3u));
    CHECK(!art_is_power_of_two(5u));
    CHECK(!art_is_power_of_two(6u));
    CHECK(!art_is_power_of_two(12u));
    CHECK(!art_is_power_of_two(30u));  /* the near-miss in the --check test */
    CHECK(!art_is_power_of_two(31u));
    CHECK(!art_is_power_of_two(33u));
    CHECK(!art_is_power_of_two(48u));
    CHECK(!art_is_power_of_two(100u)); /* what a provider returns unresized */
    CHECK(!art_is_power_of_two(1024u - 1u));
}

static void test_zero_is_not_a_power_of_two(void)
{
    /*
     * THE CASE THE ONE-LINER GETS WRONG, and the reason this test exists at
     * all. A decode that failed, a truncated file, or a zeroed struct all
     * arrive here as 0 -- and accepting it would wave through precisely the
     * broken textures the check is for.
     */
    CHECK_MSG(!art_is_power_of_two(0u),
              "zero is not a power of two -- it is what a failed decode looks like");
}

static void test_the_top_bit_still_works(void)
{
    /*
     * uint32_t, not int: 1u << 31 is a perfectly good power of two and the
     * subtraction must not be done in a signed type. No texture will ever be
     * this big, but the function should not be quietly wrong at the edge of
     * its own type -- CLAUDE.md is explicit that width assumptions are how
     * bugs reach the console and nowhere else.
     */
    CHECK(art_is_power_of_two(1u << 31));
    CHECK(!art_is_power_of_two((1u << 31) + 1u));
    CHECK(!art_is_power_of_two(0xFFFFFFFFu));
}

int main(void)
{
    test_powers_of_two_are_accepted();
    test_non_powers_of_two_are_refused();
    test_zero_is_not_a_power_of_two();
    test_the_top_bit_still_works();

    return test_report("art");
}
