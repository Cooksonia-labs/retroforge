/*
 * test_perf.c -- the frame measurement's arithmetic, on the host.
 *
 *     make test
 *
 * WHAT THIS CAN AND CANNOT CHECK, said plainly because the distinction is the
 * whole reason the module is split the way it is.
 *
 * It CAN check every number: that a retrace delta of 2 counts as a dropped
 * frame, that "held 60" means every frame and not almost every, that the mean
 * and the percentile come out of the histogram correctly, and that the CSV says
 * what the tally says. Those are the things that could be silently wrong, and
 * silently wrong is the only kind of wrong available on a console nobody here
 * can watch.
 *
 * It CANNOT check the clock or the retrace callback. Those need a console, and
 * the whole point of this file's existence is that everything EXCEPT them is
 * checkable without one -- so a hardware run has one unknown in it rather than
 * a dozen.
 *
 * THE "HELD SIXTY" TESTS ARE THE LOAD-BEARING ONES. That function is what a
 * pull request will eventually quote as evidence against the acceptance bar, so
 * it is tested from both sides: a perfect run must say true, and a run with ONE
 * dropped frame in sixty thousand must say false. A predicate that rounded
 * would pass the first and is the one that would let a stutter ship.
 */

#include "../test_util.h"
#include "perf.h"

#include <string.h>

/* A run of `frames` perfect frames, each costing `cpu_us`. */
static void perfect_run(PerfTally *t, unsigned frames, unsigned cpu_us)
{
    perf_tally_reset(t);
    for (unsigned i = 0; i < frames; i++) {
        perf_tally_frame(t, 1, cpu_us);
    }
}

/* ------------------------------------------------------------- the tally */

static void test_reset(void)
{
    printf("reset\n");

    PerfTally t;
    /* Deliberately dirtied first, so a reset that only zeroed `frames` would
     * be caught. */
    memset(&t, 0x5a, sizeof(t));
    perf_tally_reset(&t);

    CHECK(t.frames == 0);
    CHECK(t.on_time == 0);
    CHECK(t.late_one == 0);
    CHECK(t.late_many == 0);
    CHECK(t.same_retrace == 0);
    CHECK(t.worst_cpu_us == 0);
    for (unsigned i = 0; i < PERF_BUCKETS; i++) {
        CHECK(t.cpu_us_buckets[i] == 0);
    }

    /* A NULL tally is ignored rather than crashing: the instrument is
     * something a template switches on, and a game that forgot to reset it
     * should lose its numbers, not its frame. */
    perf_tally_reset(NULL);
    perf_tally_frame(NULL, 1, 1000);
}

static void test_retrace_classification(void)
{
    printf("retrace classification\n");

    PerfTally t;
    perf_tally_reset(&t);

    perf_tally_frame(&t, 1, 1000); /* on time */
    perf_tally_frame(&t, 2, 1000); /* one frame missed */
    perf_tally_frame(&t, 3, 1000); /* two missed */
    perf_tally_frame(&t, 9, 1000); /* eight missed */
    perf_tally_frame(&t, 0, 1000); /* two frames inside one retrace */

    CHECK(t.frames == 5);
    CHECK(t.on_time == 1);
    CHECK_MSG(t.late_one == 1, "a delta of 2 is exactly one dropped frame");
    CHECK_MSG(t.late_many == 2, "deltas of 3 and 9 are both 'two or more'");

    /*
     * A delta of ZERO gets its own number. It means two frames were submitted
     * inside one retrace -- a second flip call, or a frame that did nothing --
     * which is neither a dropped frame nor a good one. Folding it into on_time
     * would make a game that had stopped waiting for vsync report a perfect
     * frame rate.
     */
    CHECK_MSG(t.same_retrace == 1,
              "a delta of 0 is not a good frame and not a dropped one");
    CHECK(t.on_time + t.late_one + t.late_many + t.same_retrace == t.frames);
}

/* ------------------------------------------------------- the headline number
 */

static void test_held_sixty(void)
{
    printf("held sixty\n");

    PerfTally t;

    perfect_run(&t, 3600, 11000);
    CHECK_MSG(perf_held_sixty(&t), "3600 frames all on time is 60fps held");

    /*
     * ONE DROPPED FRAME IN A LONG RUN MUST SAY FALSE.
     *
     * This is the assertion that stops the module being a rubber stamp. A
     * predicate with a threshold in it -- 99%, 99.9% -- would pass the perfect
     * run above and this one too, and the thing it would be certifying is a
     * stutter on somebody's television. The permille number exists for the
     * judgement about how much is tolerable; this one exists for the claim.
     */
    perfect_run(&t, 60000, 11000);
    perf_tally_frame(&t, 2, 11000);
    CHECK_MSG(!perf_held_sixty(&t),
              "one dropped frame in 60001 is not 60fps held");

    /* A delta of 0 is not "on time" either, so it also breaks the claim. */
    perfect_run(&t, 100, 11000);
    perf_tally_frame(&t, 0, 11000);
    CHECK(!perf_held_sixty(&t));

    /*
     * A run that never started has not held anything. False rather than
     * vacuously true, because a capture that recorded nothing would otherwise
     * report success -- which is the single worst answer this function could
     * give, since it is the answer somebody would paste into a pull request.
     */
    perf_tally_reset(&t);
    CHECK_MSG(!perf_held_sixty(&t), "an empty capture has not held 60fps");
    CHECK(!perf_held_sixty(NULL));
}

static void test_permille(void)
{
    printf("on-time permille\n");

    PerfTally t;

    perfect_run(&t, 1000, 11000);
    CHECK(perf_on_time_permille(&t) == 1000);

    /* 997 of 1000 on time is 997 permille, i.e. 99.7%. */
    perfect_run(&t, 997, 11000);
    for (unsigned i = 0; i < 3; i++) {
        perf_tally_frame(&t, 2, 11000);
    }
    CHECK(t.frames == 1000);
    CHECK(perf_on_time_permille(&t) == 997);

    /*
     * The multiply happens BEFORE the divide. Written the other way round,
     * integer division gives 0 for every input below half and this would read
     * 0 permille for a run that dropped two frames in three.
     */
    perf_tally_reset(&t);
    perf_tally_frame(&t, 1, 11000);
    perf_tally_frame(&t, 2, 11000);
    perf_tally_frame(&t, 2, 11000);
    CHECK_MSG(perf_on_time_permille(&t) == 333,
              "1 of 3 is 333 permille, not 0");

    /* An empty tally returns 0 rather than dividing by it. */
    perf_tally_reset(&t);
    CHECK(perf_on_time_permille(&t) == 0);
    CHECK(perf_on_time_permille(NULL) == 0);
}

/* ------------------------------------------------------------- CPU buckets */

static void test_buckets(void)
{
    printf("cpu buckets\n");

    PerfTally t;
    perf_tally_reset(&t);

    perf_tally_frame(&t, 1, 0);                  /* bucket 0 */
    perf_tally_frame(&t, 1, PERF_BUCKET_US - 1); /* bucket 0, top edge */
    perf_tally_frame(&t, 1, PERF_BUCKET_US);     /* bucket 1, bottom edge */
    perf_tally_frame(&t, 1, PERF_BUCKET_US * 3); /* bucket 3 */

    CHECK(t.cpu_us_buckets[0] == 2);
    CHECK(t.cpu_us_buckets[1] == 1);
    CHECK(t.cpu_us_buckets[3] == 1);

    /*
     * A frame far past the last bucket is CLAMPED INTO IT, never dropped. It
     * is the most interesting frame in the run, and not counting it would make
     * the histogram look better the worse things got -- so the bucket counts
     * would stop summing to the frame count, which is asserted below.
     */
    perf_tally_frame(&t, 4, 400000);
    CHECK_MSG(t.cpu_us_buckets[PERF_BUCKETS - 1] == 1,
              "a 400ms frame belongs in the last bucket, not nowhere");

    unsigned counted = 0;
    for (unsigned i = 0; i < PERF_BUCKETS; i++) {
        counted += t.cpu_us_buckets[i];
    }
    CHECK_MSG(counted == t.frames, "every frame is in exactly one bucket");

    /* The worst is the real microsecond value, not a bucket midpoint -- the
     * histogram is lossy and this number is not. */
    CHECK(t.worst_cpu_us == 400000);
}

static void test_mean(void)
{
    printf("mean cpu\n");

    PerfTally t;

    /* Every frame in the same bucket: the mean is that bucket's midpoint. */
    perfect_run(&t, 100, PERF_BUCKET_US * 2 + 10);
    CHECK(perf_mean_cpu_us(&t) == PERF_BUCKET_US * 2 + PERF_BUCKET_US / 2);

    /* Half in bucket 0, half in bucket 4: the mean is between them. */
    perf_tally_reset(&t);
    for (unsigned i = 0; i < 50; i++) {
        perf_tally_frame(&t, 1, 0);
        perf_tally_frame(&t, 1, PERF_BUCKET_US * 4);
    }
    const unsigned expected =
        (PERF_BUCKET_US / 2 + PERF_BUCKET_US * 4 + PERF_BUCKET_US / 2) / 2;
    CHECK(perf_mean_cpu_us(&t) == expected);

    /*
     * A LONG run does not overflow. There is no running sum of microseconds in
     * the module -- the mean comes out of the histogram -- precisely because a
     * total would pass 32 bits after four hours, and `long` being 32 bits on
     * powerpc-eabi and 64 here means that overflow would happen ONLY on the
     * console, where make test cannot reach it.
     *
     * 216,000 frames is an hour at 60fps, with every frame at the top of the
     * budget: the worst case this instrument is meant to survive.
     */
    perfect_run(&t, 216000, 16000);
    CHECK(t.frames == 216000);
    CHECK_MSG(perf_mean_cpu_us(&t) == PERF_BUCKET_US * 15 + PERF_BUCKET_US / 2,
              "an hour of worst-case frames must not overflow the mean");

    perf_tally_reset(&t);
    CHECK(perf_mean_cpu_us(&t) == 0);
    CHECK(perf_mean_cpu_us(NULL) == 0);
}

static void test_p99(void)
{
    printf("p99 cpu\n");

    PerfTally t;

    /* All identical: the percentile is that bucket. */
    perfect_run(&t, 100, PERF_BUCKET_US * 2);
    CHECK(perf_p99_cpu_us(&t) == PERF_BUCKET_US * 2 + PERF_BUCKET_US / 2);

    /*
     * ONE BAD FRAME IN A HUNDRED DOES NOT MOVE THE p99, AND THAT IS CORRECT.
     *
     * The first draft of this test expected the opposite, and it was wrong
     * about what a percentile is: with 99 cheap frames and one expensive one,
     * 99% of the run IS cheap, so the 99th percentile is the cheap value. The
     * expensive frame is the hundredth percentile -- the maximum -- and
     * `worst_cpu_us` already reports it exactly and unbucketed.
     *
     * Keeping the two statistics distinct is the point. A "p99" that was
     * really the maximum would be a second name for a number the struct
     * already has, and somebody reading a capture would have no way to tell a
     * run with one stutter from a run that was uniformly slow.
     */
    perf_tally_reset(&t);
    for (unsigned i = 0; i < 99; i++) {
        perf_tally_frame(&t, 1, PERF_BUCKET_US);
    }
    perf_tally_frame(&t, 2, PERF_BUCKET_US * 10);
    CHECK_MSG(perf_p99_cpu_us(&t) == PERF_BUCKET_US + PERF_BUCKET_US / 2,
              "99 of 100 frames are cheap, so the 99th percentile is cheap");
    CHECK_MSG(t.worst_cpu_us == PERF_BUCKET_US * 10,
              "the outlier lives in worst_cpu_us, exactly and unbucketed");

    /*
     * TWO bad frames in a hundred DO move it, which is where the boundary
     * actually is. Without this pair the check above would pass an
     * implementation that had stopped looking past the first bucket
     * altogether.
     */
    perf_tally_reset(&t);
    for (unsigned i = 0; i < 98; i++) {
        perf_tally_frame(&t, 1, PERF_BUCKET_US);
    }
    perf_tally_frame(&t, 2, PERF_BUCKET_US * 10);
    perf_tally_frame(&t, 2, PERF_BUCKET_US * 10);
    CHECK_MSG(perf_p99_cpu_us(&t) == PERF_BUCKET_US * 10 + PERF_BUCKET_US / 2,
              "2 of 100 is more than 1%, so the p99 is the expensive bucket");

    /*
     * THE THRESHOLD IS A CEILING, NOT A FLOOR, and this is the case that tells
     * them apart. In a ten-frame run, 99% of 10 is 9.9 -- flooring gives 9,
     * which lands on the ninth frame and misses the tenth. So a short run with
     * one terrible frame would report its MEDIAN as a p99, which reads as a
     * well-behaved frame time for a run that stuttered.
     */
    perf_tally_reset(&t);
    for (unsigned i = 0; i < 9; i++) {
        perf_tally_frame(&t, 1, PERF_BUCKET_US);
    }
    perf_tally_frame(&t, 3, PERF_BUCKET_US * 12);
    CHECK_MSG(perf_p99_cpu_us(&t) == PERF_BUCKET_US * 12 + PERF_BUCKET_US / 2,
              "1 of 10 is inside the 99th percentile; flooring would miss it");

    perf_tally_reset(&t);
    CHECK(perf_p99_cpu_us(&t) == 0);
    CHECK(perf_p99_cpu_us(NULL) == 0);
}

/* ------------------------------------------------------------------ the CSV */

static void test_csv_content(void)
{
    printf("csv content\n");

    char buf[PERF_CSV_MAX];
    PerfTally t;

    perfect_run(&t, 100, PERF_BUCKET_US * 11);
    perf_tally_frame(&t, 2, PERF_BUCKET_US * 20);

    const int needed =
        perf_render_csv(buf, (int) sizeof(buf), &t, "lamplight-m3");
    CHECK_MSG(needed > 0 && needed < (int) sizeof(buf),
              "a complete render must fit in PERF_CSV_MAX");

    CHECK(strstr(buf, "label,lamplight-m3\n") != NULL);
    CHECK(strstr(buf, "frames,101\n") != NULL);
    CHECK(strstr(buf, "on_time,100\n") != NULL);
    CHECK(strstr(buf, "late_one,1\n") != NULL);

    /*
     * held_sixty is 0, and that is the assertion that matters: the run above
     * is 100 good frames and one bad one, which is exactly the shape somebody
     * would be tempted to call 60fps.
     */
    CHECK_MSG(strstr(buf, "held_sixty,0\n") != NULL,
              "100 good frames and one dropped is not 60fps held");
    CHECK(strstr(buf, "on_time_permille,990\n") != NULL);

    /* The real worst, not a bucket midpoint. */
    char expected[64];
    snprintf(expected, sizeof(expected), "worst_cpu_us,%u\n",
             PERF_BUCKET_US * 20);
    CHECK(strstr(buf, expected) != NULL);

    /* Every bucket is present, so a reader can do better than the estimates. */
    for (unsigned i = 0; i < PERF_BUCKETS; i++) {
        snprintf(expected, sizeof(expected), "cpu_us_%u,", i * PERF_BUCKET_US);
        CHECK(strstr(buf, expected) != NULL);
    }
}

static void test_csv_held_sixty_true(void)
{
    printf("csv for a clean run\n");

    char buf[PERF_CSV_MAX];
    PerfTally t;

    /* The positive control. Without it the held_sixty,0 check above would pass
     * a render that hard-coded a zero. */
    perfect_run(&t, 3600, PERF_BUCKET_US * 10);
    perf_render_csv(buf, (int) sizeof(buf), &t, "clean");
    CHECK(strstr(buf, "held_sixty,1\n") != NULL);
    CHECK(strstr(buf, "on_time_permille,1000\n") != NULL);
}

static void test_csv_label_is_sanitised(void)
{
    printf("csv label\n");

    char buf[PERF_CSV_MAX];
    PerfTally t;
    perfect_run(&t, 10, 1000);

    /*
     * A comma or a newline in the label turns one row into two columns or two
     * rows, and the file STILL PARSES -- as a different shape, with every
     * number in the wrong field. The same class of problem forge/log.js solves
     * for markdown fences.
     */
    perf_render_csv(buf, (int) sizeof(buf), &t, "a,label\nwith breaks\r");
    CHECK(strstr(buf, "label,a label with breaks \n") != NULL);
    CHECK_MSG(strstr(buf, "label,a,label") == NULL,
              "the comma must not survive");

    /* And the row count is unchanged by a hostile label, which is the property
     * the sanitising exists for. */
    unsigned newlines = 0;
    for (const char *p = buf; *p != '\0'; p++) {
        if (*p == '\n') {
            newlines++;
        }
    }
    perf_render_csv(buf, (int) sizeof(buf), &t, "plain");
    unsigned plain_newlines = 0;
    for (const char *p = buf; *p != '\0'; p++) {
        if (*p == '\n') {
            plain_newlines++;
        }
    }
    CHECK(newlines == plain_newlines);
}

static void test_csv_truncation_is_visible(void)
{
    printf("csv truncation\n");

    char small[32];
    PerfTally t;
    perfect_run(&t, 10, 1000);

    /*
     * A buffer too small gets a truncated, NUL-terminated string and a return
     * value LARGER than the buffer -- the only shape a caller cannot mistake
     * for success. The buckets are at the end of the file, so what truncation
     * loses is exactly the detail somebody came for.
     */
    const int needed = perf_render_csv(small, (int) sizeof(small), &t, "x");
    CHECK_MSG(needed >= (int) sizeof(small),
              "a truncated render must report the size it wanted");
    CHECK(small[sizeof(small) - 1] == '\0');
}

static void test_csv_null_tally(void)
{
    printf("csv with no tally\n");

    char buf[PERF_CSV_MAX];

    /*
     * A zeroed render rather than an error. "frames,0" and "held_sixty,0" is a
     * true and useful statement -- this capture recorded nothing -- where an
     * empty file would be indistinguishable from a card that was not writable.
     */
    const int needed = perf_render_csv(buf, (int) sizeof(buf), NULL, "nothing");
    CHECK(needed > 0 && needed < (int) sizeof(buf));
    CHECK(strstr(buf, "frames,0\n") != NULL);
    CHECK(strstr(buf, "held_sixty,0\n") != NULL);
}

int main(void)
{
    printf("test_perf\n");
    test_reset();
    test_retrace_classification();
    test_held_sixty();
    test_permille();
    test_buckets();
    test_mean();
    test_p99();
    test_csv_content();
    test_csv_held_sixty_true();
    test_csv_label_is_sanitised();
    test_csv_truncation_is_visible();
    test_csv_null_tally();
    return test_report("perf");
}
