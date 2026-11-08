#include "perf.h"

#include <stdio.h>
#include <string.h>

#ifdef GEKKO
#include <gccore.h>
#include <ogc/lwp_watchdog.h> /* gettime(), ticks_to_microsecs() */
#endif

/* ------------------------------------------------------------- the tally */

void perf_tally_reset(PerfTally *t)
{
    if (t == NULL) {
        return;
    }
    memset(t, 0, sizeof(*t));
}

static unsigned bucket_for(unsigned cpu_us)
{
    const unsigned index = cpu_us / PERF_BUCKET_US;
    /* Clamped into the last bucket rather than dropped. A frame that took
     * 40 ms is the most interesting frame in the run, and silently not
     * counting it would make the histogram look better the worse things got. */
    return index >= PERF_BUCKETS ? (unsigned) (PERF_BUCKETS - 1) : index;
}

void perf_tally_frame(PerfTally *t, unsigned retrace_delta, unsigned cpu_us)
{
    if (t == NULL) {
        return;
    }

    t->frames++;

    if (retrace_delta == 0) {
        t->same_retrace++;
    } else if (retrace_delta == 1) {
        t->on_time++;
    } else if (retrace_delta == 2) {
        t->late_one++;
    } else {
        t->late_many++;
    }

    t->cpu_us_buckets[bucket_for(cpu_us)]++;
    if (cpu_us > t->worst_cpu_us) {
        t->worst_cpu_us = cpu_us;
    }
}

/* ---------------------------------------------------------- the statistics */

unsigned perf_on_time_permille(const PerfTally *t)
{
    if (t == NULL || t->frames == 0) {
        return 0;
    }

    /*
     * Multiplied FIRST, then divided, because integer division the other way
     * round gives 0 for every input below half. And the multiply is bounded:
     * on_time is at most frames, and a run long enough for frames * 1000 to
     * overflow 32 bits would be 49 days at 60fps.
     */
    return (t->on_time * 1000u) / t->frames;
}

bool perf_held_sixty(const PerfTally *t)
{
    /*
     * EVERY frame, not "almost every". The acceptance bar is 60fps, and a
     * threshold here -- 99%, say -- would be this file deciding how much
     * stutter is acceptable on somebody's television. The permille number is
     * there for the judgement; this is there for the claim.
     *
     * A run with no frames has not held anything, so it is false rather than
     * vacuously true. That matters: a capture that never started would
     * otherwise report success.
     */
    if (t == NULL || t->frames == 0) {
        return false;
    }
    return t->on_time == t->frames;
}

/* The microsecond value a bucket stands for: its midpoint. */
static unsigned bucket_midpoint_us(unsigned index)
{
    return index * PERF_BUCKET_US + PERF_BUCKET_US / 2;
}

unsigned perf_mean_cpu_us(const PerfTally *t)
{
    if (t == NULL || t->frames == 0) {
        return 0;
    }

    /*
     * From the HISTOGRAM, never from a running sum -- see the header. Each
     * bucket contributes (count * midpoint), and the accumulator is bounded by
     * frames * 17408, so it needs the same 49 days to overflow that the frame
     * counter does.
     */
    unsigned weighted = 0;
    unsigned counted = 0;
    for (unsigned i = 0; i < PERF_BUCKETS; i++) {
        weighted += t->cpu_us_buckets[i] * bucket_midpoint_us(i);
        counted += t->cpu_us_buckets[i];
    }
    if (counted == 0) {
        return 0;
    }
    return weighted / counted;
}

unsigned perf_p99_cpu_us(const PerfTally *t)
{
    if (t == NULL || t->frames == 0) {
        return 0;
    }

    unsigned counted = 0;
    for (unsigned i = 0; i < PERF_BUCKETS; i++) {
        counted += t->cpu_us_buckets[i];
    }
    if (counted == 0) {
        return 0;
    }

    /*
     * The first bucket at or past the 99th percentile, walking from the
     * cheap end.
     *
     * CEILING, not floor: the threshold is the smallest frame count that is at
     * least 99% of the run, so a 100-frame run needs 99 frames and a 10-frame
     * run needs 10. Flooring would make a short run's p99 the same as its
     * median, which reads as a well-behaved frame time for a run that had one
     * terrible frame in it.
     */
    const unsigned threshold = (counted * 99u + 99u) / 100u;
    unsigned seen = 0;
    for (unsigned i = 0; i < PERF_BUCKETS; i++) {
        seen += t->cpu_us_buckets[i];
        if (seen >= threshold) {
            return bucket_midpoint_us(i);
        }
    }
    /* Unreachable: `seen` ends at `counted`, which is >= threshold. Returned
     * anyway rather than falling off the end. */
    return bucket_midpoint_us(PERF_BUCKETS - 1);
}

/* ----------------------------------------------------------------- the CSV */

/*
 * A comma or a newline in the label would turn one CSV row into two columns or
 * two rows, and the file would still parse -- as a different shape, with the
 * numbers in the wrong fields. The same class of problem forge/log.js solves
 * for markdown fences and repo-task.js's oneLine() for a heading: text from
 * somewhere else, rendered into a format with structure.
 */
static void copy_label(char *out, int size, const char *label)
{
    int i = 0;
    if (size <= 0) {
        return;
    }
    if (label != NULL) {
        for (; label[i] != '\0' && i < size - 1; i++) {
            const char c = label[i];
            out[i] = (c == ',' || c == '\n' || c == '\r') ? ' ' : c;
        }
    }
    out[i] = '\0';
}

int perf_render_csv(char *buf, int size, const PerfTally *t, const char *label)
{
    char safe[64];
    PerfTally empty;
    int written = 0;

    copy_label(safe, (int) sizeof(safe), label);

    /*
     * A NULL tally renders as a zeroed one rather than returning an error. The
     * numbers then say frames=0 and held_sixty=0, which is a true and useful
     * statement -- "this capture recorded nothing" -- where an empty file would
     * be indistinguishable from a card that was not writable.
     */
    if (t == NULL) {
        perf_tally_reset(&empty);
        t = &empty;
    }

    written = snprintf(
        buf, (size_t) (size > 0 ? size : 0),
        "# retroforge frame capture\n"
        "label,%s\n"
        "bucket_us,%d\n"
        "frames,%u\n"
        "on_time,%u\n"
        "late_one,%u\n"
        "late_many,%u\n"
        "same_retrace,%u\n"
        "on_time_permille,%u\n"
        "held_sixty,%d\n"
        "worst_cpu_us,%u\n"
        "mean_cpu_us,%u\n"
        "p99_cpu_us,%u\n"
        "# one row per CPU-time bucket: lower bound in us, then frames\n",
        safe, PERF_BUCKET_US, t->frames, t->on_time, t->late_one, t->late_many,
        t->same_retrace, perf_on_time_permille(t), perf_held_sixty(t) ? 1 : 0,
        t->worst_cpu_us, perf_mean_cpu_us(t), perf_p99_cpu_us(t));

    for (unsigned i = 0; i < PERF_BUCKETS; i++) {
        const int room = size - written;
        written += snprintf(room > 0 ? buf + written : NULL,
                            (size_t) (room > 0 ? room : 0), "cpu_us_%u,%u\n",
                            i * PERF_BUCKET_US, t->cpu_us_buckets[i]);
    }

    return written;
}

/* ------------------------------------------------------- the console sampler
 */

#ifdef GEKKO

static VIRetraceCallback previous_retrace = NULL;
static bool retrace_installed = false;

/* Written in an interrupt handler, read in the frame loop. */
static volatile u32 retrace_now = 0;

static u32 retrace_at_frame_start = 0;
static u64 ticks_at_frame_start = 0;
static bool frame_open = false;

static void on_retrace(u32 count)
{
    retrace_now = count;
    /* Whatever was there before still runs. GRRLIB may own it, and measuring
     * the frame rate by breaking the renderer would be a poor trade. */
    if (previous_retrace != NULL) {
        previous_retrace(count);
    }
}

void perf_begin(void)
{
    /*
     * The guard is not tidiness. Without it a second call chains this callback
     * TO ITSELF -- VIDEO_SetPostRetraceCallback returns on_retrace the second
     * time -- and the first retrace recurses until the stack runs out, inside
     * an interrupt handler, which on hardware is a hang with no message.
     */
    if (retrace_installed) {
        return;
    }
    previous_retrace = VIDEO_SetPostRetraceCallback(on_retrace);
    retrace_installed = true;
    retrace_at_frame_start = retrace_now;
}

void perf_frame_begin(void)
{
    retrace_at_frame_start = retrace_now;
    ticks_at_frame_start = gettime();
    frame_open = true;
}

void perf_frame_end(PerfTally *t)
{
    u32 delta;
    u64 elapsed;

    /*
     * A frame that was never begun records nothing. The alternative -- timing
     * from whatever ticks_at_frame_start happened to hold -- would put one
     * enormous frame in the histogram the first time a template called these
     * out of order, and that frame would be the worst in the run.
     */
    if (!frame_open) {
        return;
    }
    frame_open = false;

    /*
     * UNSIGNED SUBTRACTION, which is correct across the counter's wrap. The
     * retrace count is a u32 at 60 Hz, so it wraps after about 828 days; the
     * subtraction is still right at the wrap, and writing it as a signed
     * compare would be the one line that broke on day 829.
     */
    delta = retrace_now - retrace_at_frame_start;
    elapsed = gettime() - ticks_at_frame_start;

    perf_tally_frame(t, (unsigned) delta,
                     (unsigned) ticks_to_microsecs(elapsed));
}

bool perf_write_csv(const char *path, const PerfTally *t, const char *label)
{
    static char text[PERF_CSV_MAX];
    FILE *f;
    int needed;
    size_t length;

    if (path == NULL) {
        return false;
    }

    needed = perf_render_csv(text, (int) sizeof(text), t, label);
    if (needed < 0 || needed >= (int) sizeof(text)) {
        /* Refused rather than written short. A truncated capture would be read
         * as a complete one -- the buckets are at the END of the file, so what
         * goes missing is the detail somebody came for. */
        return false;
    }

    f = fopen(path, "w");
    if (f == NULL) {
        return false;
    }

    length = strlen(text);
    if (fwrite(text, 1, length, f) != length) {
        fclose(f);
        return false;
    }

    /* fclose is what actually commits the bytes through libfat's cache -- the
     * same reason hiscore_save() checks it rather than fwrite alone. */
    return fclose(f) == 0;
}

#endif /* GEKKO */
