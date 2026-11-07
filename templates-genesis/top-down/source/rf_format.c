/*
 * rf_format.c -- the three C-library functions SGDK does not have.
 *
 * ---------------------------------------------------------------------------
 * WHY THIS FILE EXISTS, AND WHY IT IS NOT newlib.
 *
 * makefile.gen links with -nostdlib and names two libraries: SGDK's libmd and
 * libgcc. libmd's string half is a Mega Drive string library rather than a C
 * one -- measured with nm, it defines memcpy, sprintf, strcmp, strlen and
 * vsprintf, and that is all. Three things the game needs are missing:
 *
 *     snprintf    templates/common/hiscore.c, and hud.c here
 *     vsnprintf   text.c here
 *     strncmp     templates/common/hiscore.c
 *
 * The shared half cannot be asked to stop using them: it compiles on five
 * other consoles where the C library is simply present.
 *
 * LINKING newlib's libc WAS TRIED FIRST AND IS WHY THIS FILE IS HERE. Adding
 * -lc after libmd does resolve all three, and then the link fails with ten
 * undefined references of its own:
 *
 *     sbrkr.c: undefined reference to `sbrk'
 *     writer.c: undefined reference to `write'
 *     abort.c: undefined reference to `_exit'
 *     ... close, lseek, read, kill, getpid, fstat, isatty
 *
 * because newlib's snprintf reaches it through the reentrant stdio layer,
 * which wants a heap and a file system. The usual bare-metal answer is ten
 * stub functions that cannot work; on a cartridge, `write` and `sbrk` are not
 * things that exist. It would also put newlib's full printf -- twenty-odd
 * kilobytes of conversion machinery, most of it for floating point -- into a
 * 128 KB ROM to format "SCORE %d".
 *
 * So the three are written here instead. The formatter is a SUBSET, and the
 * subset is measured rather than guessed: every format string in the shared
 * game logic and in this template uses %d, %s or %u and nothing else.
 * Flags, widths and %c, %x and %% are supported as well because a forged game
 * will reach for them, and anything genuinely unsupported is emitted
 * literally so it is VISIBLE on screen rather than silently dropped.
 *
 * It is bounded by construction -- there is no scratch buffer to overflow,
 * because every character goes through put() which checks the caller's size
 * -- and it returns the length the output WOULD have had, which is what C
 * requires and what hud.c's right-aligned clock depends on.
 * ---------------------------------------------------------------------------
 */

#include <stdarg.h>
#include <stddef.h>

/* ----------------------------------------------------------------- strncmp */

int strncmp(const char *a, const char *b, size_t n)
{
    for (size_t i = 0; i < n; i++) {
        const unsigned char ca = (unsigned char) a[i];
        const unsigned char cb = (unsigned char) b[i];

        if (ca != cb) {
            return (ca < cb) ? -1 : 1;
        }
        if (ca == '\0') {
            return 0;
        }
    }
    return 0;
}

/* --------------------------------------------------------------- the writer */

typedef struct {
    char *buf;
    size_t size;  /* the caller's buffer size, NUL included */
    size_t count; /* characters that would have been written */
} Sink;

/*
 * One character. Counted always, stored only if it fits.
 *
 * `size - 1` because the terminator is written separately at the end and must
 * always have room: a snprintf that filled the last byte with payload and
 * then had nowhere to terminate would hand back an unterminated string, which
 * is the bug this function exists to make impossible.
 */
static void put(Sink *s, char c)
{
    if (s->buf != NULL && s->size > 0 && s->count < s->size - 1) {
        s->buf[s->count] = c;
    }
    s->count++;
}

static void put_str(Sink *s, const char *text)
{
    if (text == NULL) {
        text = "(null)";
    }
    while (*text != '\0') {
        put(s, *text++);
    }
}

/*
 * An unsigned value in base 10 or 16, with an optional minimum width.
 *
 * Built backwards into a local buffer because the digits come out that way.
 * 11 bytes holds 4,294,967,295 and its terminator, which is the widest a
 * 32-bit value can be in base 10; `long` is 32 bits on m68k-elf and this is
 * the one place that matters, so the size is derived from the type rather
 * than assumed -- CLAUDE.md's rule about widths.
 */
static void put_unsigned(Sink *s, unsigned long value, unsigned base, int width,
                         char pad)
{
    char digits[(sizeof(unsigned long) * 3) + 2];
    int n = 0;

    do {
        const unsigned long digit = value % base;

        digits[n++] =
            (char) ((digit < 10) ? ('0' + digit) : ('A' + digit - 10));
        value /= base;
    } while (value != 0 && n < (int) sizeof(digits));

    for (int i = n; i < width; i++) {
        put(s, pad);
    }
    while (n > 0) {
        put(s, digits[--n]);
    }
}

static void put_signed(Sink *s, long value, int width, char pad)
{
    if (value < 0) {
        put(s, '-');
        /*
         * Negated as an UNSIGNED value, not as a long.
         *
         * -value overflows for LONG_MIN, which is undefined behaviour and on
         * this compiler at -O3 is the kind of thing that disappears. Casting
         * first and negating in unsigned arithmetic is well defined for every
         * input, including the one that would otherwise print nothing.
         */
        put_unsigned(s, -(unsigned long) value, 10, (width > 0) ? width - 1 : 0,
                     pad);
        return;
    }
    put_unsigned(s, (unsigned long) value, 10, width, pad);
}

/* ---------------------------------------------------------------- vsnprintf */

int vsnprintf(char *buf, size_t size, const char *fmt, va_list ap)
{
    Sink sink = {buf, size, 0};

    for (const char *p = fmt; *p != '\0'; p++) {
        if (*p != '%') {
            put(&sink, *p);
            continue;
        }

        p++;
        if (*p == '\0') {
            /* A trailing '%' is a malformed format. Emitted rather than
             * swallowed, so it shows up on screen. */
            put(&sink, '%');
            break;
        }

        char pad = ' ';
        int width = 0;

        if (*p == '0') {
            pad = '0';
            p++;
        }
        while (*p >= '0' && *p <= '9') {
            width = (width * 10) + (*p - '0');
            p++;
        }

        switch (*p) {
        case 'd':
        case 'i':
            put_signed(&sink, va_arg(ap, int), width, pad);
            break;
        case 'u':
            put_unsigned(&sink, va_arg(ap, unsigned int), 10, width, pad);
            break;
        case 'x':
        case 'X':
            put_unsigned(&sink, va_arg(ap, unsigned int), 16, width, pad);
            break;
        case 'c':
            put(&sink, (char) va_arg(ap, int));
            break;
        case 's':
            put_str(&sink, va_arg(ap, const char *));
            break;
        case '%':
            put(&sink, '%');
            break;
        default:
            /*
             * Unsupported, and shown as written.
             *
             * The alternative -- dropping it -- makes a conversion this file
             * does not implement look like a formatting bug somewhere else.
             * Printing "%f" where a number should be is unmistakable, and it
             * is also the honest report: this formatter has no floating point
             * and the game has no need of one.
             *
             * No va_arg is consumed, because there is no way to know the
             * argument's size. Everything after it in the same call will be
             * wrong, which is the loud failure that gets it fixed.
             */
            put(&sink, '%');
            put(&sink, *p);
            break;
        }
    }

    if (buf != NULL && size > 0) {
        const size_t end = (sink.count < size - 1) ? sink.count : size - 1;

        buf[end] = '\0';
    }
    return (int) sink.count;
}

int snprintf(char *buf, size_t size, const char *fmt, ...)
{
    va_list ap;
    int written;

    va_start(ap, fmt);
    written = vsnprintf(buf, size, fmt, ap);
    va_end(ap);

    return written;
}
