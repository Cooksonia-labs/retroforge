/*
 * perf.h -- measuring 60fps, rather than assuming it.
 *
 * THE ACCEPTANCE BAR THIS EXISTS FOR. templates/stealth-3d has to hold 60fps
 * on real hardware, "measured, not assumed" -- and before this file there was
 * no apparatus for that anywhere in the repository. The only frame-rate number
 * that existed was a one-second counter drawn on a pause screen, on a console
 * nobody here can watch, with no way to get it back off the machine.
 *
 * A DROPPED FRAME IS A RETRACE DELTA GREATER THAN ONE, and that is the whole
 * measurement. GRRLIB_Render() flips the framebuffer AND waits for vsync -- it
 * is the frame boundary, and the templates' main.c files warn in so many words
 * against adding a second VIDEO_WaitVSync() because the extra wait halves the
 * frame rate. So at 60 Hz, a retrace delta of exactly 1 on every frame IS
 * 60fps sustained, and a delta of 2 is one frame missed. Counting retraces
 * needs no emulator, no screenshot and no screen-recording permission, which
 * is what makes it the one honest frame-rate measurement available here.
 *
 * Compare the alternative: timing the frame with gettime() alone says how long
 * the work took, not whether the display kept up. A frame that computes in
 * 15 ms and then waits two retraces because the GPU was still busy reads as
 * comfortably inside budget and is a stutter on the television.
 *
 * SPLIT SO THAT THE ARITHMETIC IS HOST-TESTABLE. Everything above the GEKKO
 * guard is pure C99 over unsigned ints: the tally, the statistics and the CSV.
 * Only the sampling -- the retrace callback and gettime() -- needs a console.
 * `make test` therefore checks the thing that could be silently wrong (the
 * numbers) and leaves only the thing that cannot be checked here anyway (the
 * clock) to hardware.
 *
 * NO RUNNING SUM OF MICROSECONDS, DELIBERATELY. A total would be
 * 16,667 us * 60 * 3600 = 3.6e9 after an hour, which is inside a 32-bit
 * unsigned and outside it after four -- and `long` is 32 bits on powerpc-eabi
 * and 64 on the dev machine, so a wider accumulator would overflow ONLY on the
 * console, where `make test` cannot reach it. CLAUDE.md's rule is to prefer
 * forms correct at any width, so the mean and the percentile come out of the
 * HISTOGRAM instead. Nothing here can overflow before the frame counter does,
 * and that takes two years at 60fps.
 */

#ifndef RETROFORGE_PERF_H
#define RETROFORGE_PERF_H

#include <stdbool.h>

/*
 * 1024 microseconds a bucket, which is a shift rather than a divide on a
 * 486 MHz Gekko, and 17 buckets.
 *
 * 16 * 1024 = 16,384 us, a hair under the 16,667 us a 60 Hz frame has. So
 * bucket 16 -- the last one -- is "a frame that used its whole budget", which
 * on this measurement is already a frame at risk. The resolution is about a
 * millisecond, which is the right coarseness for the question being asked:
 * "are we at 11 ms of 16.7, or at 16?" rather than "was it 11.3 or 11.4".
 */
#define PERF_BUCKET_US 1024
#define PERF_BUCKETS 17

/*
 * One run's frame record.
 *
 * `unsigned` and not u32: this struct is compiled for the host as well, where
 * libogc's types do not exist. `unsigned int` is 32 bits on powerpc-eabi and
 * on the dev machine, so it is one of the few widths that is not a guess.
 */
typedef struct {
    unsigned frames;

    /* The retrace histogram, which IS the frame-rate measurement. */
    unsigned on_time;   /* delta == 1: the display kept up */
    unsigned late_one;  /* delta == 2: one frame missed */
    unsigned late_many; /* delta >= 3: two or more missed */

    /* Supporting detail: how long the CPU spent, bucketed. */
    unsigned cpu_us_buckets[PERF_BUCKETS];
    unsigned worst_cpu_us;

    /*
     * Counted, not ignored. A delta of 0 means two frames were submitted
     * inside one retrace, which is what happens when the game is not actually
     * waiting for vsync -- a second flip call, or a frame that did nothing. It
     * is not a dropped frame and it is not a good frame, so it gets its own
     * number rather than being folded into either.
     */
    unsigned same_retrace;
} PerfTally;

void perf_tally_reset(PerfTally *t);

/*
 * One frame. `retrace_delta` is how many vertical retraces passed during it
 * and `cpu_us` is how long its own work took.
 *
 * A NULL tally is ignored rather than crashing: the instrument is something a
 * template switches on, and a game that forgot to reset it should lose its
 * numbers, not its frame.
 */
void perf_tally_frame(PerfTally *t, unsigned retrace_delta, unsigned cpu_us);

/*
 * Frames that held the display, in TENTHS OF A PERCENT -- 1000 is every frame
 * on time.
 *
 * Integer permille rather than a float percentage, because this number is
 * drawn on a HUD and written into a CSV by a console with no printf("%f") worth
 * using, and because "99.7%" is the precision the measurement actually
 * supports. A tally with no frames returns 0 rather than dividing.
 */
unsigned perf_on_time_permille(const PerfTally *t);

/*
 * The mean and the 99th percentile of CPU time, in microseconds, estimated
 * from the histogram.
 *
 * ESTIMATED, and the word is in the name of the problem rather than hidden: a
 * bucket is about a millisecond wide, so both numbers are the bucket's
 * midpoint and are accurate to roughly +/-512 us. That is honest for the
 * question "how much of the budget is left" and would be dishonest for
 * anything finer, so the CSV writes the whole histogram as well and lets
 * whoever reads it do better.
 */
unsigned perf_mean_cpu_us(const PerfTally *t);
unsigned perf_p99_cpu_us(const PerfTally *t);

/* True when every frame held the display. The one-line answer to the
 * acceptance bar, for a HUD with no room for a histogram. */
bool perf_held_sixty(const PerfTally *t);

/*
 * The whole tally as CSV, into a caller-supplied buffer.
 *
 * Returns the number of characters that WOULD have been written, as snprintf
 * does -- so a caller can tell a truncated render from a complete one. A
 * buffer too small gets a truncated, NUL-terminated string and a return value
 * larger than the buffer, which is the only shape that cannot be mistaken for
 * success.
 *
 * `label` names the run -- the game, the level, whatever the operator will
 * want to tell two captures apart by. It is written into the file and is NOT
 * allowed to contain a comma or a newline; perf_render_csv replaces either
 * with a space rather than producing a CSV that parses as a different shape.
 */
int perf_render_csv(char *buf, int size, const PerfTally *t, const char *label);

/* The size a complete render needs for any tally. Exported so a template can
 * size a static buffer without guessing -- there is no malloc in a frame loop
 * here, and the write happens at the end of a run. */
#define PERF_CSV_MAX 1024

#ifdef GEKKO

/*
 * Starts counting retraces. Safe to call twice: the second call does nothing.
 *
 * It CHAINS the callback that was already installed rather than replacing it.
 * VIDEO_SetPostRetraceCallback returns the previous one, and GRRLIB may own it
 * -- replacing it outright would be measuring the frame rate by breaking
 * whatever the renderer was using the retrace for. The guard against a second
 * install is not tidiness either: without it, the second call would chain this
 * callback to itself and recurse until the stack ran out, inside an interrupt
 * handler.
 */
void perf_begin(void);

/* The frame boundaries. perf_frame_begin() right at the top of the loop,
 * perf_frame_end() immediately before the flip -- so `cpu_us` covers this
 * frame's own work and not the vsync wait. */
void perf_frame_begin(void);
void perf_frame_end(PerfTally *t);

/*
 * Writes the CSV to a path on the mounted card, returning false if it could
 * not be stored.
 *
 * THE PATH COMES FROM THE CALLER, and specifically from hiscore_path(), which
 * is the one place in this engine that has worked out which device actually
 * mounted -- `sd:` on a Wii, `carda:` on a GameCube, and a bare relative path
 * when a loader left a working directory behind. A second root decision here
 * would be a second thing to get wrong on hardware nobody here can test.
 */
bool perf_write_csv(const char *path, const PerfTally *t, const char *label);

#endif /* GEKKO */

#endif /* RETROFORGE_PERF_H */
