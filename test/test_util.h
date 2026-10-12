/*
 * test_util.h -- the whole test framework.
 *
 * No dependency beyond stdio, so `cc test/test_x.c ... && ./a.out` is the
 * entire story. Each test file is its own binary with its own main().
 */

#ifndef RETROFORGE_TEST_UTIL_H
#define RETROFORGE_TEST_UTIL_H

#include <stdio.h>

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
        printf("%s: %d of %d checks FAILED\n", suite, checks_failed,
               checks_run);
        return 1;
    }
    printf("%s: %d checks passed\n", suite, checks_run);
    return 0;
}

#endif /* RETROFORGE_TEST_UTIL_H */
