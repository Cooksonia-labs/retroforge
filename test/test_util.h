/*
 * test_util.h -- the whole test framework.
 *
 * No dependency beyond stdio, so `cc test/test_x.c ... && ./a.out` is the
 * entire story. Each test file is its own binary with its own main().
 */

#ifndef RETROFORGE_TEST_UTIL_H
#define RETROFORGE_TEST_UTIL_H

#include <stdio.h>

/*
 * WHICH CONSOLE'S CONSTANTS THIS BINARY WAS COMPILED AGAINST.
 *
 * test/top-down/test_arena.c is compiled SEVEN times -- once per target --
 * and every copy called test_report("top-down/arena"), so a failing run named
 * the test and not the console. With two groups that was survivable; the root
 * Makefile now builds seven from one source, and "6 of 4107 checks FAILED" in
 * a wall of identical labels does not say whose config.h is wrong.
 *
 * Set per group from the Makefile's INC_* variables as
 * -DRF_TEST_GROUP='"<target>"'. The default is the devkitPPC group, which is
 * the one that compiles with no staging and no extra defines, so an
 * unlabelled binary is correctly labelled rather than labelled "unknown".
 */
#ifndef RF_TEST_GROUP
#define RF_TEST_GROUP "wii/gc"
#endif

static int checks_run = 0;
static int checks_failed = 0;

/* Prints file:line and the failing expression, then keeps going -- one run
 * should report every broken case, not just the first. */
#define CHECK(expr)                                                            \
    do {                                                                       \
        checks_run++;                                                          \
        if (!(expr)) {                                                         \
            checks_failed++;                                                   \
            printf("  FAIL %s:%d   %s\n", __FILE__, __LINE__, #expr);          \
        }                                                                      \
    } while (0)

/* For cases where the expression alone does not explain the intent. */
#define CHECK_MSG(expr, msg)                                                   \
    do {                                                                       \
        checks_run++;                                                          \
        if (!(expr)) {                                                         \
            checks_failed++;                                                   \
            printf("  FAIL %s:%d   %s\n               (%s)\n", __FILE__,       \
                   __LINE__, #expr, (msg));                                    \
        }                                                                      \
    } while (0)

#define CHECK_NEAR(a, b, tol)                                                  \
    do {                                                                       \
        const double d_ = (double) (a) - (double) (b);                         \
        checks_run++;                                                          \
        if (!(d_ < (tol) && d_ > -(tol))) {                                    \
            checks_failed++;                                                   \
            printf("  FAIL %s:%d   %s == %s  (got %g, want %g)\n", __FILE__,   \
                   __LINE__, #a, #b, (double) (a), (double) (b));              \
        }                                                                      \
    } while (0)

static int test_report(const char *suite)
{
    if (checks_failed > 0) {
        printf("%s [%s]: %d of %d checks FAILED\n", suite, RF_TEST_GROUP,
               checks_failed, checks_run);
        return 1;
    }
    printf("%s [%s]: %d checks passed\n", suite, RF_TEST_GROUP, checks_run);
    return 0;
}

#endif /* RETROFORGE_TEST_UTIL_H */
