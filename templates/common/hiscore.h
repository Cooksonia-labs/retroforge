/*
 * hiscore.h -- the high score, and getting it onto the SD card.
 *
 * The REAL-GAME BAR asks for a score that survives power-off through the
 * console's native save path. On the Wii that is the SD card, reached
 * through libfat. Every template needs it, so it lives here rather than in
 * any one game.
 *
 *     hiscore_set_stage_limit(WAVE_COUNT);   // optional, narrows validation
 *     hiscore_mount("pointer-shooter");      // once, at startup
 *     int best = hiscore_load();             // 0 if there is nothing yet
 *     hiscore_save(score, stage);            // when a run ends
 *
 * The file is one line of text rather than a struct dumped to disk: it can
 * be read on a laptop, it cannot be invalidated by a compiler changing its
 * mind about padding, and a game built for a different console reads the
 * same file.
 *
 *     RETROFORGE-HISCORE 1 <score> <stage> <checksum>
 *
 * "stage" is whatever unit of progress the game counts -- a wave, a level, a
 * depth. The format does not care, which is why this module can be shared.
 *
 * The format and parse halves are plain C and are covered by `make test`.
 * Only the functions that touch a filesystem need libfat, and they sit
 * behind #ifdef GEKKO -- the same split sprite.c uses.
 */

#ifndef RETROFORGE_HISCORE_H
#define RETROFORGE_HISCORE_H

#include <stdbool.h>

#define HISCORE_MAGIC "RETROFORGE-HISCORE"
#define HISCORE_VERSION 1

/* Longest line the format can produce, plus the newline and the NUL. Any
 * buffer at least this big is always enough. */
#define HISCORE_TEXT_MAX 64

/* Largest score the file will carry. Games clamp their own score to this so
 * that a save can never be refused for being too big -- which would fail at
 * exactly the moment it was worth saving. */
#define HISCORE_SCORE_MAX 9999999

/* Hard ceiling on the stage field. A game with fewer stages than this should
 * call hiscore_set_stage_limit() so its own limit is the one enforced. */
#define HISCORE_STAGE_MAX 999

/*
 * Narrows the stage range this module will accept, for both format and
 * parse. Without it the only check is 1..HISCORE_STAGE_MAX, which would let
 * a save claiming level 400 of a seven-level game load cleanly.
 *
 * Values outside 1..HISCORE_STAGE_MAX are ignored rather than obeyed: a
 * limit of 0 would make every save invalid, including the ones this module
 * had just written.
 */
void hiscore_set_stage_limit(int limit);

int hiscore_stage_limit(void);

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
unsigned hiscore_checksum(int score, int stage);

/*
 * Writes the save line into `buf`. Returns the number of characters written,
 * or -1 if the buffer is too small or the values are outside what the format
 * accepts. Never writes a partial line: on -1, `buf` is left as a single NUL.
 */
int hiscore_format(char *buf, int size, int score, int stage);

/*
 * Reads a save line. Returns false -- leaving *score and *stage untouched --
 * for anything it does not recognise completely: wrong magic, a version it
 * was not built for, a truncated line, trailing rubbish, a value out of
 * range, or a checksum that does not match.
 *
 * Strict on purpose. A lenient parser turns a half-written file into a
 * plausible-looking high score, and the player's real one is gone.
 */
bool hiscore_parse(const char *text, int *score, int *stage);

#ifdef GEKKO

/*
 * Brings up libfat and finds somewhere writable, creating the directory if
 * it has to. `game_name` names the save file, so two templates on one card
 * keep separate scores -- pass the same string the game is packaged under.
 *
 * Returns false when nothing will take a write -- no SD card inserted, or a
 * read-only one -- in which case the game still plays and should say that
 * the score will not be kept.
 */
bool hiscore_mount(const char *game_name);

/* The file the score will be written to, or NULL before a successful mount.
 * Worth showing on a pause screen so "where did my score go" has an answer. */
const char *hiscore_path(void);

/* The saved score, or 0 if there is no save, it cannot be read, or it does
 * not parse. A corrupt file reads as "no score yet", never as garbage. */
int hiscore_load(void);

/* The stage reached when that score was set; 0 if there is no save. */
int hiscore_load_stage(void);

/* Writes the score out. Returns false if it could not be stored. */
bool hiscore_save(int score, int stage);

#endif /* GEKKO */

#endif /* RETROFORGE_HISCORE_H */
