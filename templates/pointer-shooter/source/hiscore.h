/*
 * hiscore.h -- the high score, and getting it onto the SD card.
 *
 * The REAL-GAME BAR asks for a score that survives power-off through the
 * console's native save path. On the Wii that is the SD card, reached
 * through libfat.
 *
 *     hiscore_mount();                     // once, at startup
 *     int best = hiscore_load();           // 0 if there is nothing yet
 *     hiscore_save(score, wave);           // when a run ends
 *
 * The file is one line of text rather than a struct dumped to disk: it can
 * be read on a laptop, it cannot be invalidated by a compiler changing its
 * mind about padding, and a game built for a different console reads the
 * same file.
 *
 *     RETROFORGE-HISCORE 1 <score> <wave> <checksum>
 *
 * The format and parse halves are plain C and are covered by `make test`.
 * Only the four functions that touch a filesystem need libfat, and they sit
 * behind #ifdef GEKKO -- the same split sprite.c and target.c use.
 */

#ifndef POINTER_SHOOTER_HISCORE_H
#define POINTER_SHOOTER_HISCORE_H

#include <stdbool.h>

#define HISCORE_MAGIC "RETROFORGE-HISCORE"
#define HISCORE_VERSION 1

/* Longest line the format can produce, plus the newline and the NUL. Any
 * buffer at least this big is always enough. */
#define HISCORE_TEXT_MAX 64

/*
 * The checksum the format puts at the end of the line.
 *
 * Public because it is part of the file format, and because it is the only
 * way to test the rest of the parser honestly: every other guard in here
 * can only be shown to work by handing the parser a line that is wrong in
 * exactly one way and otherwise perfect, checksum included. Without that,
 * a test suite full of rejected garbage proves nothing beyond "the checksum
 * works" -- which is how eight deliberate breakages of this file survived
 * the first version of test_hiscore.c.
 */
unsigned hiscore_checksum(int score, int wave);

/*
 * Writes the save line into `buf`. Returns the number of characters written,
 * or -1 if the buffer is too small or the values are outside what the format
 * accepts (see HISCORE_MAX and WAVE_COUNT in config.h). Never writes a
 * partial line: on -1, `buf` is left as a single NUL.
 */
int hiscore_format(char *buf, int size, int score, int wave);

/*
 * Reads a save line. Returns false -- leaving *score and *wave untouched --
 * for anything it does not recognise completely: wrong magic, a version it
 * was not built for, a truncated line, trailing rubbish, a value out of
 * range, or a checksum that does not match.
 *
 * Strict on purpose. A lenient parser turns a half-written file into a
 * plausible-looking high score, and the player's real one is gone.
 */
bool hiscore_parse(const char *text, int *score, int *wave);

#ifdef GEKKO

/*
 * Brings up libfat and finds somewhere writable from config.h's SAVE_ROOTS,
 * creating the directory if it has to. Returns false when nothing will take
 * a write -- no SD card inserted, or a read-only one -- in which case the
 * game still plays and the HUD says the score will not be kept.
 */
bool hiscore_mount(void);

/* The file the score will be written to, or NULL before a successful mount.
 * Shown on the pause screen so "where did my score go" has an answer. */
const char *hiscore_path(void);

/* The saved score, or 0 if there is no save, it cannot be read, or it does
 * not parse. A corrupt file reads as "no score yet", never as garbage. */
int hiscore_load(void);

/* The wave reached when that score was set; 0 if there is no save. */
int hiscore_load_wave(void);

/* Writes the score out. Returns false if it could not be stored. */
bool hiscore_save(int score, int wave);

#endif /* GEKKO */

#endif /* POINTER_SHOOTER_HISCORE_H */
