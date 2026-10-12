/*
 * test_hiscore.c -- the save-file format, on the host.
 *
 *     make test
 *
 * The thing that goes wrong with a save file is not that it fails to write.
 * It is that a half-written or hand-edited one still parses, and the
 * player's real high score is quietly replaced by nonsense. So most of this
 * file is rejection cases: every way a line can be wrong has to come back
 * false and leave the caller's values untouched.
 *
 * The round trip is checked too, at the edges of the range rather than in
 * the middle of it.
 */

#include "hiscore.h"
#include "test_util.h"

#include <string.h>

/*
 * The stage limit this suite works within. hiscore is shared, so it has no
 * game's wave or level count to read -- it enforces 1..HISCORE_STAGE_MAX by
 * default and a game narrows it with hiscore_set_stage_limit(). main() sets
 * this one before the suites run.
 */
#define TEST_STAGE_LIMIT 20

/* A stage valid under both the default limit and TEST_STAGE_LIMIT, so the
 * cases below do not change meaning when the limit does. The earlier version
 * of this file derived these two from a game's TEST_STAGE_LIMIT and they
 * drifted apart -- the value said one thing and the text another, so forge()
 * built lines whose stage field and checksum disagreed. Literals that are valid
 * either way remove the whole failure mode. */
#define A_VALID_STAGE 7
#define A_VALID_STAGE_TEXT "7"
typedef char assert_valid_stage_is_in_range
    [(A_VALID_STAGE >= 1 && A_VALID_STAGE <= TEST_STAGE_LIMIT) ? 1 : -1];

static bool rejects(const char *text)
{
    int score = -12345, stage = -12345;
    const bool ok = hiscore_parse(text, &score, &stage);

    if (!ok) {
        /* A rejected line must not have touched anything. A parser that
         * writes a field before noticing the checksum is wrong leaves the
         * caller holding half a high score. */
        CHECK_MSG(score == -12345 && stage == -12345,
                  "a rejected line must leave the outputs untouched");
    }
    return !ok;
}

/*
 * Builds a line that is wrong in exactly ONE way: every field is laid out
 * as the format demands and the checksum is the real one for the values the
 * parser will read, so the only thing that can refuse it is the specific
 * guard under test.
 *
 * This matters more than it looks. The first version of this file tested
 * each guard with a line that also had a nonsense checksum, so the checksum
 * check refused everything and the other nine guards were never exercised
 * at all -- mutation testing deleted the magic check, the version check,
 * the sign check, the empty-field check and the digit cap one at a time and
 * the suite stayed green through all of them.
 */
static void forge(char *out, size_t size, const char *magic, int version,
                  const char *score_field, const char *stage_field,
                  const char *separator, int checksum_for_score,
                  int checksum_for_wave)
{
    snprintf(out, size, "%s%s%d%s%s%s%s%s%u\n", magic, separator, version,
             separator, score_field, separator, stage_field, separator,
             hiscore_checksum(checksum_for_score, checksum_for_wave));
}

static void test_round_trip(void)
{
    const int scores[] = {0, 1, 7, 1234, 999999, HISCORE_SCORE_MAX};
    const int stages[] = {1, 2, 5, TEST_STAGE_LIMIT};

    for (unsigned si = 0; si < sizeof(scores) / sizeof(*scores); si++) {
        for (unsigned wi = 0; wi < sizeof(stages) / sizeof(*stages); wi++) {
            char buf[HISCORE_TEXT_MAX];
            const int written =
                hiscore_format(buf, (int) sizeof(buf), scores[si], stages[wi]);

            CHECK(written > 0);
            CHECK((int) strlen(buf) == written);

            int score = 0, stage = 0;
            CHECK_MSG(hiscore_parse(buf, &score, &stage),
                      "what format writes, parse must accept");
            CHECK(score == scores[si]);
            CHECK(stage == stages[wi]);
        }
    }
}

static void test_format_is_the_documented_line(void)
{
    char buf[HISCORE_TEXT_MAX];

    CHECK(hiscore_format(buf, (int) sizeof(buf), 4200, A_VALID_STAGE) > 0);

    /* The header is part of the contract: a file from another game, or from
     * a future version, has to be recognisably not ours. */
    char expected[HISCORE_TEXT_MAX];
    snprintf(expected, sizeof(expected), "%s 1 4200 %d ", HISCORE_MAGIC,
             A_VALID_STAGE);
    CHECK(strncmp(buf, expected, strlen(expected)) == 0);
    CHECK_MSG(buf[strlen(buf) - 1] == '\n',
              "the line ends with a newline, so the file is cat-able");
}

static void test_format_refuses_out_of_range(void)
{
    char buf[HISCORE_TEXT_MAX];

    CHECK(hiscore_format(buf, (int) sizeof(buf), -1, 1) == -1);
    CHECK(hiscore_format(buf, (int) sizeof(buf), HISCORE_SCORE_MAX + 1, 1) ==
          -1);
    CHECK(hiscore_format(buf, (int) sizeof(buf), 100, 0) == -1);
    CHECK(hiscore_format(buf, (int) sizeof(buf), 100, TEST_STAGE_LIMIT + 1) ==
          -1);
    CHECK(hiscore_format(buf, (int) sizeof(buf), 100, -5) == -1);

    /* And on refusal the buffer is empty, not half-written: the caller may
     * ignore the return value and write whatever is in there to the card. */
    CHECK_MSG(buf[0] == '\0', "a refused format leaves no partial line");
}

static void test_format_refuses_a_small_buffer(void)
{
    char tiny[8];

    CHECK(hiscore_format(tiny, (int) sizeof(tiny), 1234567, TEST_STAGE_LIMIT) ==
          -1);
    CHECK_MSG(tiny[0] == '\0', "a truncated save is worse than no save");

    /* Zero and negative sizes are caller bugs, not crashes. */
    CHECK(hiscore_format(tiny, 0, 100, 1) == -1);
    CHECK(hiscore_format(tiny, -1, 100, 1) == -1);
    CHECK(hiscore_format(NULL, 64, 100, 1) == -1);

    /* HISCORE_TEXT_MAX has to actually be enough for the longest line the
     * format can produce, or the save would fail only at a high score --
     * the exact moment it matters. */
    char buf[HISCORE_TEXT_MAX];
    CHECK_MSG(hiscore_format(buf, HISCORE_TEXT_MAX, HISCORE_SCORE_MAX,
                             TEST_STAGE_LIMIT) > 0,
              "HISCORE_TEXT_MAX must fit the biggest possible score");
}

static void test_parse_rejects_bad_lines(void)
{
    /* A good line, for reference: the checksum below is the real one. */
    char good[HISCORE_TEXT_MAX];
    CHECK(hiscore_format(good, (int) sizeof(good), 4200, A_VALID_STAGE) > 0);

    int score = 0, stage = 0;
    CHECK(hiscore_parse(good, &score, &stage));
    CHECK(score == 4200 && stage == A_VALID_STAGE);

    /* Nothing at all. */
    CHECK(rejects(""));
    CHECK(rejects("\n"));
    CHECK(!hiscore_parse(NULL, &score, &stage));

    /* Another file entirely. */
    CHECK(rejects("hello world"));
    CHECK(rejects("RETROFORGE-SAVEGAME 1 4200 7 20451"));
    CHECK(rejects("RETROFORGE-HISCOR 1 4200 7 20451"));

    /* A version this build does not know. Refusing is the point: a future
     * format might mean something different by the same numbers. */
    CHECK(rejects(HISCORE_MAGIC " 2 4200 7 20451"));
    CHECK(rejects(HISCORE_MAGIC " 0 4200 7 20451"));

    /* Truncated mid-line -- the console switched off during the write. */
    CHECK(rejects(HISCORE_MAGIC));
    CHECK(rejects(HISCORE_MAGIC " "));
    CHECK(rejects(HISCORE_MAGIC " 1"));
    CHECK(rejects(HISCORE_MAGIC " 1 4200"));
    CHECK(rejects(HISCORE_MAGIC " 1 4200 7"));
    CHECK(rejects(HISCORE_MAGIC " 1 4200 7 "));

    /* Not numbers. */
    CHECK(rejects(HISCORE_MAGIC " 1 lots 7 20451"));
    CHECK(rejects(HISCORE_MAGIC " 1 4200 x 20451"));
    CHECK(rejects(HISCORE_MAGIC " 1 4e3 7 20451"));

    /* Signed. "-1" must not become a score of -1 or of 1. */
    CHECK(rejects(HISCORE_MAGIC " 1 -1 7 20451"));
    CHECK(rejects(HISCORE_MAGIC " 1 +4200 7 20451"));

    /* Separators are exactly one space each. */
    CHECK(rejects(HISCORE_MAGIC "  1 4200 7 20451"));
    CHECK(rejects(HISCORE_MAGIC "\t1 4200 7 20451"));
    CHECK(rejects(HISCORE_MAGIC " 1  4200 7 20451"));

    /* Trailing rubbish after a valid line. */
    char tampered[HISCORE_TEXT_MAX * 2];
    snprintf(tampered, sizeof(tampered), "%s and then some", good);
    CHECK(rejects(tampered));

    /* A number too long to be a number. */
    CHECK(rejects(HISCORE_MAGIC " 1 12345678901234567890 7 20451"));
}

/*
 * Each case below is a perfectly-formed line carrying the correct checksum
 * for the values the parser will read out of it. One guard, and only that
 * guard, stands between each of them and being accepted.
 */
static void test_each_guard_is_the_sole_reason_for_refusal(void)
{
    char line[HISCORE_TEXT_MAX * 2];
    char stage_text[16];

    /* The control: forge() with nothing wrong must be ACCEPTED. Without
     * this, a typo in forge() would make every case below pass for the
     * wrong reason -- the suite would be refusing malformed lines again. */
    forge(line, sizeof(line), HISCORE_MAGIC, HISCORE_VERSION, "4200",
          A_VALID_STAGE_TEXT, " ", 4200, A_VALID_STAGE);
    int score = 0, stage = 0;
    CHECK_MSG(hiscore_parse(line, &score, &stage),
              "the forged control line must parse, or the cases below prove "
              "nothing");
    CHECK(score == 4200 && stage == A_VALID_STAGE);

    /* The magic, same length so the field offsets are untouched: only the
     * magic comparison can tell these apart. */
    forge(line, sizeof(line), "RETROFORGE-HISCOXE", HISCORE_VERSION, "4200",
          A_VALID_STAGE_TEXT, " ", 4200, A_VALID_STAGE);
    CHECK_MSG(rejects(line), "the magic must be checked, not just skipped");

    /* A version this build was not written for. */
    forge(line, sizeof(line), HISCORE_MAGIC, HISCORE_VERSION + 1, "4200",
          A_VALID_STAGE_TEXT, " ", 4200, A_VALID_STAGE);
    CHECK_MSG(rejects(line), "a future version must be refused");
    forge(line, sizeof(line), HISCORE_MAGIC, 0, "4200", A_VALID_STAGE_TEXT, " ",
          4200, A_VALID_STAGE);
    CHECK(rejects(line));

    /* A signed field whose magnitude would checksum correctly. */
    forge(line, sizeof(line), HISCORE_MAGIC, HISCORE_VERSION, "+4200",
          A_VALID_STAGE_TEXT, " ", 4200, A_VALID_STAGE);
    CHECK_MSG(rejects(line), "the format has no signs in it");
    forge(line, sizeof(line), HISCORE_MAGIC, HISCORE_VERSION, "-4200",
          A_VALID_STAGE_TEXT, " ", 4200, A_VALID_STAGE);
    CHECK(rejects(line));

    /* An empty score field, checksummed as the zero the parser would read
     * from it. */
    forge(line, sizeof(line), HISCORE_MAGIC, HISCORE_VERSION, "",
          A_VALID_STAGE_TEXT, " ", 0, A_VALID_STAGE);
    CHECK_MSG(rejects(line), "an empty field is not a zero");

    /* A tab instead of a space. */
    forge(line, sizeof(line), HISCORE_MAGIC, HISCORE_VERSION, "4200",
          A_VALID_STAGE_TEXT, "\t", 4200, A_VALID_STAGE);
    CHECK_MSG(rejects(line), "the separator is one space, exactly");

    /* Zero-padded past the digit cap. Numerically 4200 and in range, so
     * nothing but the cap can refuse it -- and the cap is what keeps a
     * twenty-digit field from overflowing the accumulator. */
    forge(line, sizeof(line), HISCORE_MAGIC, HISCORE_VERSION, "0000004200",
          A_VALID_STAGE_TEXT, " ", 4200, A_VALID_STAGE);
    CHECK_MSG(rejects(line), "ten digits is past the cap, zero-padded or not");

    /* Out of range with the matching checksum -- what someone editing the
     * file and recomputing the checksum would produce. */
    snprintf(stage_text, sizeof(stage_text), "%d", TEST_STAGE_LIMIT + 1);
    forge(line, sizeof(line), HISCORE_MAGIC, HISCORE_VERSION, "4200",
          stage_text, " ", 4200, TEST_STAGE_LIMIT + 1);
    CHECK_MSG(rejects(line), "a stage past the end of the game is not a stage");

    forge(line, sizeof(line), HISCORE_MAGIC, HISCORE_VERSION, "4200", "0", " ",
          4200, 0);
    CHECK(rejects(line));

    forge(line, sizeof(line), HISCORE_MAGIC, HISCORE_VERSION, "99999999",
          A_VALID_STAGE_TEXT, " ", 99999999, A_VALID_STAGE);
    CHECK_MSG(rejects(line), "a score past HISCORE_SCORE_MAX is not a score");
}

static void test_parse_rejects_a_bad_checksum(void)
{
    char buf[HISCORE_TEXT_MAX];

    CHECK(hiscore_format(buf, (int) sizeof(buf), 4200, A_VALID_STAGE) > 0);

    /* Bump the score by one and leave the checksum alone: the shape is
     * perfect, every value is in range, and only the checksum can tell. */
    char *digit = strstr(buf, "4200");
    CHECK(digit != NULL);
    if (digit != NULL) {
        digit[3] = '1'; /* 4200 -> 4201 */
        CHECK_MSG(rejects(buf), "an edited score must fail its checksum");
    }

    /* And a mangled checksum on untouched values. */
    CHECK(hiscore_format(buf, (int) sizeof(buf), 4200, A_VALID_STAGE) > 0);
    buf[strlen(buf) - 2] = (buf[strlen(buf) - 2] == '0') ? '1' : '0';
    CHECK(rejects(buf));
}

static void test_the_checksum_actually_discriminates(void)
{
    /*
     * Compare the checksums, not the lines they end up in. Two formatted
     * lines for (4200, 1) and (4200, 2) obviously differ -- the stage digit
     * is right there in the text -- so comparing the lines is a test that
     * cannot fail, and it passed happily while the checksum ignored the
     * stage entirely.
     */
    CHECK_MSG(hiscore_checksum(4200, 1) != hiscore_checksum(4200, 2),
              "the stage must change the checksum");
    CHECK_MSG(hiscore_checksum(4200, 1) != hiscore_checksum(4201, 1),
              "the score must change the checksum");

    /* The classic failure of a checksum that merely adds its inputs: the
     * fields become interchangeable, and 4 points on stage 7 validates as
     * 7 points on stage 4. */
    CHECK_MSG(hiscore_checksum(2, 1) != hiscore_checksum(1, 2),
              "the fields must not be swappable");
    CHECK(hiscore_checksum(10, 1) != hiscore_checksum(1, 10));
    CHECK(hiscore_checksum(100, 3) != hiscore_checksum(3, 100));

    /* And a swapped pair must be refused end to end, not merely hash
     * differently. */
    char line[HISCORE_TEXT_MAX * 2];
    forge(line, sizeof(line), HISCORE_MAGIC, HISCORE_VERSION, "1", "2", " ", 2,
          1);
    CHECK(rejects(line));
}

/*
 * The stage limit is the one piece of state this module carries, and it is
 * what lets a shared format still refuse a save claiming level 400 of a
 * seven-level game.
 */
static void test_stage_limit(void)
{
    /* Default before any game narrows it. */
    hiscore_set_stage_limit(HISCORE_STAGE_MAX + 1); /* ignored */
    CHECK(hiscore_stage_limit() == HISCORE_STAGE_MAX);

    char buf[HISCORE_TEXT_MAX];
    CHECK_MSG(hiscore_format(buf, (int) sizeof(buf), 100, HISCORE_STAGE_MAX) >
                  0,
              "the default limit is the format's own ceiling");
    CHECK(hiscore_format(buf, (int) sizeof(buf), 100, HISCORE_STAGE_MAX + 1) ==
          -1);

    /* A nonsense limit is ignored rather than obeyed. Obeying a 0 would make
     * every save invalid, including ones this module had just written -- the
     * player's score would vanish on the next boot with nothing to blame. */
    hiscore_set_stage_limit(0);
    CHECK(hiscore_stage_limit() == HISCORE_STAGE_MAX);
    hiscore_set_stage_limit(-5);
    CHECK(hiscore_stage_limit() == HISCORE_STAGE_MAX);

    /* Narrowed, as a game does at startup. */
    hiscore_set_stage_limit(TEST_STAGE_LIMIT);
    CHECK(hiscore_stage_limit() == TEST_STAGE_LIMIT);
    CHECK(hiscore_format(buf, (int) sizeof(buf), 100, TEST_STAGE_LIMIT) > 0);
    CHECK_MSG(
        hiscore_format(buf, (int) sizeof(buf), 100, TEST_STAGE_LIMIT + 1) == -1,
        "a narrowed limit must actually narrow");

    /* And parse honours it too, not just format -- a save file written by a
     * build with a bigger limit must not load into one with a smaller. */
    hiscore_set_stage_limit(HISCORE_STAGE_MAX);
    CHECK(hiscore_format(buf, (int) sizeof(buf), 100, 500) > 0);
    hiscore_set_stage_limit(TEST_STAGE_LIMIT);
    int score = 0, stage = 0;
    CHECK_MSG(!hiscore_parse(buf, &score, &stage),
              "a stage past the current limit must be refused on read");
}

int main(void)
{
    /* Runs first: it leaves the limit at TEST_STAGE_LIMIT, which every suite
     * below is written against. */
    test_stage_limit();

    test_round_trip();
    test_format_is_the_documented_line();
    test_format_refuses_out_of_range();
    test_format_refuses_a_small_buffer();
    test_parse_rejects_bad_lines();
    test_each_guard_is_the_sole_reason_for_refusal();
    test_parse_rejects_a_bad_checksum();
    test_the_checksum_actually_discriminates();

    return test_report("hiscore");
}
