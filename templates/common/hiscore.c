#include "hiscore.h"

#include <stdio.h>
#include <string.h>

#ifdef GEKKO
#include <sys/stat.h>

#include <fat.h>
#endif

/*
 * Where a save goes. A platform fact rather than a per-game setting: the
 * first root that accepts a write wins, and the module remembers it.
 *
 * THE DEVICE NAMES ARE PER-CONSOLE, because libfat's are. fatInitDefault()
 * mounts whatever it finds under the names the target's own libfat knows, and
 * those sets barely overlap -- checked by listing the io interfaces each
 * libfat.a actually references:
 *
 *     Wii       sd:   (__io_wiisd)  usb:  (__io_usbstorage)  carda:  cardb:
 *     GameCube  carda:  cardb:  (__io_gcsda / __io_gcsdb)
 *
 * So "sd:" IS NOT A GAMECUBE PATH -- __io_wiisd does not exist in
 * libogc/lib/cube at all, and a GameCube build using it would mount nothing,
 * fail every write probe, and tell the player their save is unavailable while
 * a perfectly good card sat in the slot.
 *
 * carda:/cardb: are the memory card slots, which is where a GameCube's
 * storage lives: an SD Gecko (or an SD2SP2 in the serial port) puts an SD
 * card there, and that is the same card Swiss loads the .dol from.
 *
 * The bare relative path is last on both, and works when libfat has already
 * put us in the launching device's app directory -- so a game started from
 * USB, or sent over wiiload, still saves.
 */
#ifdef HW_RVL
#define SAVE_ROOTS {"sd:/retroforge", "retroforge"}
#else /* HW_DOL -- GameCube */
#define SAVE_ROOTS {"carda:/retroforge", "cardb:/retroforge", "retroforge"}
#endif

static int stage_limit = HISCORE_STAGE_MAX;

void hiscore_set_stage_limit(int limit)
{
    /* A limit of zero would make every save invalid, including ones this
     * module had just written, so a nonsense value is ignored rather than
     * obeyed. */
    if (limit >= 1 && limit <= HISCORE_STAGE_MAX) {
        stage_limit = limit;
    }
}

int hiscore_stage_limit(void)
{
    return stage_limit;
}

/*
 * A checksum, not a signature: it is here so that a file truncated by a
 * console switched off mid-write reads as "no high score" instead of as a
 * plausible one. Anybody who wants to edit their save with a text editor is
 * welcome to work it out.
 */
unsigned hiscore_checksum(int score, int stage)
{
    unsigned sum = (unsigned) HISCORE_VERSION * 7919u;

    sum += (unsigned) score * 31u;
    sum += (unsigned) stage * 131u;

    return sum % 100000u;
}

static bool in_range(int score, int stage)
{
    return score >= 0 && score <= HISCORE_SCORE_MAX && stage >= 1 &&
           stage <= stage_limit;
}

int hiscore_format(char *buf, int size, int score, int stage)
{
    if (buf == NULL || size <= 0) {
        return -1;
    }

    buf[0] = '\0';

    if (!in_range(score, stage)) {
        return -1;
    }

    const int written =
        snprintf(buf, (size_t) size, "%s %d %d %d %u\n", HISCORE_MAGIC,
                 HISCORE_VERSION, score, stage, hiscore_checksum(score, stage));

    /* snprintf reports what it *would* have written, so a return at or past
     * the buffer size means the line was cut short. A truncated save is
     * worse than no save, so refuse it and leave the buffer empty. */
    if (written < 0 || written >= size) {
        buf[0] = '\0';
        return -1;
    }

    return written;
}

/*
 * Reads one unsigned decimal field. Advances *p past it. Returns false on no
 * digits at all, on more digits than could fit, or on a sign -- the format
 * has no negative numbers in it, and accepting "-1" here is how a score of
 * -1 ends up on the board.
 */
static bool take_uint(const char **p, long *out)
{
    const char *s = *p;
    long value = 0;
    int digits = 0;

    while (*s >= '0' && *s <= '9') {
        if (++digits > 9) {
            return false; /* long is at least 32 bits; 9 digits always fit */
        }
        value = value * 10 + (*s - '0');
        s++;
    }

    if (digits == 0) {
        return false;
    }

    *p = s;
    *out = value;
    return true;
}

/* Exactly one space. Not "any run of whitespace": the format is fixed, and
 * being relaxed about separators is how a mangled line still parses. */
static bool take_space(const char **p)
{
    if (**p != ' ') {
        return false;
    }
    (*p)++;
    return true;
}

bool hiscore_parse(const char *text, int *score, int *stage)
{
    if (text == NULL || score == NULL || stage == NULL) {
        return false;
    }

    const size_t magic_len = strlen(HISCORE_MAGIC);

    if (strncmp(text, HISCORE_MAGIC, magic_len) != 0) {
        return false;
    }

    const char *p = text + magic_len;
    long version = 0, saved_score = 0, saved_stage = 0, saved_sum = 0;

    if (!take_space(&p) || !take_uint(&p, &version)) {
        return false;
    }
    if (version != HISCORE_VERSION) {
        return false;
    }
    if (!take_space(&p) || !take_uint(&p, &saved_score)) {
        return false;
    }
    if (!take_space(&p) || !take_uint(&p, &saved_stage)) {
        return false;
    }
    if (!take_space(&p) || !take_uint(&p, &saved_sum)) {
        return false;
    }

    /* Only a line ending may follow. Trailing rubbish means the file is not
     * the file we wrote. */
    while (*p == '\r' || *p == '\n') {
        p++;
    }
    if (*p != '\0') {
        return false;
    }

    if (!in_range((int) saved_score, (int) saved_stage)) {
        return false;
    }
    if ((unsigned) saved_sum !=
        hiscore_checksum((int) saved_score, (int) saved_stage)) {
        return false;
    }

    *score = (int) saved_score;
    *stage = (int) saved_stage;
    return true;
}

/* ------------------------------------------------------- the SD card side */

#ifdef GEKKO

static char path_buffer[128];
static bool mounted;
static int loaded_score;
static int loaded_stage;

const char *hiscore_path(void)
{
    return mounted ? path_buffer : NULL;
}

bool hiscore_mount(const char *game_name)
{
    if (mounted) {
        return true;
    }
    if (game_name == NULL || game_name[0] == '\0') {
        return false;
    }

    /* Mounts whatever devices are present, under this console's own device
     * names -- sd:/ and usb:/ on a Wii, carda:/ and cardb:/ on a GameCube,
     * see SAVE_ROOTS above -- and, when the game was launched from a loader
     * that says so, puts us in the app's own directory. */
    if (!fatInitDefault()) {
        return false;
    }

    static const char *const roots[] = SAVE_ROOTS;
    const int root_count = (int) (sizeof(roots) / sizeof(*roots));

    for (int i = 0; i < root_count; i++) {
        /* Already there on the second run, which is not an error. */
        mkdir(roots[i], 0777);

        if (snprintf(path_buffer, sizeof(path_buffer), "%s/%s.hi", roots[i],
                     game_name) >= (int) sizeof(path_buffer)) {
            continue;
        }

        /*
         * Prove the root is writable by writing to it, rather than by
         * checking that the directory exists: an SD card with the lock tab
         * across mounts and lists perfectly well and fails only on write,
         * and that is exactly the case where the game must say so up front
         * instead of at the end of a twenty-minute run.
         *
         * Append mode, so an existing save is not truncated by the probe.
         */
        FILE *probe = fopen(path_buffer, "a");
        if (probe != NULL) {
            fclose(probe);
            mounted = true;
            return true;
        }
    }

    path_buffer[0] = '\0';
    return false;
}

int hiscore_load(void)
{
    loaded_score = 0;
    loaded_stage = 0;

    if (!mounted) {
        return 0;
    }

    FILE *f = fopen(path_buffer, "r");
    if (f == NULL) {
        return 0;
    }

    char text[HISCORE_TEXT_MAX];
    const size_t read = fread(text, 1, sizeof(text) - 1, f);

    fclose(f);
    text[read] = '\0';

    int score = 0, stage = 0;
    if (hiscore_parse(text, &score, &stage)) {
        loaded_score = score;
        loaded_stage = stage;
    }

    return loaded_score;
}

int hiscore_load_stage(void)
{
    return loaded_stage;
}

bool hiscore_save(int score, int stage)
{
    if (!mounted) {
        return false;
    }

    char text[HISCORE_TEXT_MAX];
    const int length = hiscore_format(text, (int) sizeof(text), score, stage);

    if (length < 0) {
        return false;
    }

    FILE *f = fopen(path_buffer, "w");
    if (f == NULL) {
        return false;
    }

    const size_t written = fwrite(text, 1, (size_t) length, f);

    /* fclose is what actually commits the bytes through libfat's cache, so
     * its result is part of whether the save worked -- not an afterthought. */
    const bool closed = fclose(f) == 0;

    if (written != (size_t) length || !closed) {
        return false;
    }

    loaded_score = score;
    loaded_stage = stage;
    return true;
}

#endif /* GEKKO */
