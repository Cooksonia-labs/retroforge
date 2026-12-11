/*
 * forge/perf.js -- reading a frame capture off a memory card, and believing it.
 *
 * THE FIXTURES ARE COMPILED, NOT WRITTEN. Every capture below comes out of the
 * REAL templates/common/perf.c, built for the host and run -- because this
 * parser's whole job is to read what that file writes, and a hand-written CSV
 * would be a fixture of my idea of the format rather than of the format. The
 * two drifting apart is the exact failure that would make a hardware finding
 * unreadable, and it is the one a hand-rolled fixture cannot see.
 *
 * It is skipped when the host toolchain is not available, loudly and with a
 * reason -- a gate that quietly does nothing is worse than one that is absent.
 *
 * THE REFUSALS ARE WHAT MATTER MOST HERE, because this writes into a project's
 * PERMANENT record. A capture of zero frames must not be filed: that is what a
 * run which never started produces, and recording it would read as a
 * measurement that FAILED rather than one that never happened. And the file's
 * own summary is recomputed rather than trusted, so a hand-edited
 * `held_sixty,1` cannot become a hardware finding the hardware never reported.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    CAPTURE_MAX_BYTES,
    PerfError,
    REQUIRED_FIELDS,
    describeCapture,
    parseCapture,
    readCapture,
} from '../../forge/perf.js';

const REPO = fileURLToPath(new URL('../../', import.meta.url));

/*
 * A capture generator, compiled from the real perf.c.
 *
 * BUILT AT MODULE SCOPE, AND THE CLEANUP REGISTERED THERE TOO. The first draft
 * built it lazily inside the first test that needed it and called
 * `test.after()` from in there -- which registers on THAT TEST rather than on
 * the file, so the temp directory was deleted after the first test and every
 * later one failed with ENOENT on a binary that had existed a moment earlier.
 * A hook's scope is wherever it was registered, not wherever the thing it
 * cleans up came from.
 */
const SCRATCH = mkdtempSync(join(tmpdir(), 'retroforge-perf-'));
test.after(() => rmSync(SCRATCH, { recursive: true, force: true }));

let generator = null;
let generatorError = null;

function captureTool() {
    if (generator !== null || generatorError !== null) {
        return generator;
    }
    const dir = SCRATCH;

    const source = join(dir, 'mkcap.c');
    writeFileSync(source, `
#include "perf.h"
#include <stdio.h>
#include <stdlib.h>
int main(int argc, char **argv) {
    PerfTally t;
    char buf[PERF_CSV_MAX];
    int frames = argc > 1 ? atoi(argv[1]) : 600;
    int dropped = argc > 2 ? atoi(argv[2]) : 0;
    int doubled = argc > 3 ? atoi(argv[3]) : 0;
    const char *label = argc > 4 ? argv[4] : "LAMPLIGHT";
    perf_tally_reset(&t);
    for (int i = 0; i < frames - dropped - doubled; i++) perf_tally_frame(&t, 1, 11000);
    for (int i = 0; i < dropped; i++) perf_tally_frame(&t, 2, 15000);
    for (int i = 0; i < doubled; i++) perf_tally_frame(&t, 0, 900);
    perf_render_csv(buf, (int) sizeof buf, &t, label);
    fputs(buf, stdout);
    return 0;
}
`);
    const binary = join(dir, 'mkcap');
    const built = spawnSync(process.env.CC || 'cc', [
        '-std=c99', '-O1', `-I${join(REPO, 'templates', 'common')}`,
        source, join(REPO, 'templates', 'common', 'perf.c'), '-o', binary,
    ], { encoding: 'utf8' });

    if (built.status !== 0) {
        generatorError = `${built.stderr ?? ''}${built.error?.message ?? ''}`;
        return null;
    }
    generator = { dir, binary };
    return generator;
}

/** A capture written by the real renderer. */
function capture({ frames = 600, dropped = 0, doubled = 0, label = 'LAMPLIGHT' } = {}) {
    const tool = captureTool();
    if (tool === null) {
        return null;
    }
    const text = execFileSync(
        tool.binary,
        [String(frames), String(dropped), String(doubled), label],
        { encoding: 'utf8' },
    );
    const path = join(tool.dir, `cap-${frames}-${dropped}-${doubled}-${label}.csv`);
    writeFileSync(path, text);
    return { text, path };
}

/*
 * A guard that SKIPS LOUDLY rather than passing -- and in CI does not skip
 * at all.
 *
 * A skip is still a green run. The December 2026 audit found these twelve
 * tests skipping on a Mac whose Command Line Tools shipped an SDK its own
 * linker could not read: every frame-capture and renderer assertion went
 * quiet and `make test` still said nothing was wrong. Locally a broken
 * compiler is the machine's problem, so it stays a skip -- but the message
 * now names the fix. In CI the compiler is part of the environment we own,
 * so an unusable one fails the run instead of hiding twelve tests.
 */
function needTool(t) {
    if (captureTool() === null) {
        const first = generatorError?.split('\n').find((line) => line.trim() !== '') ?? '';
        if (process.env.CI) {
            assert.fail(`the host C toolchain is not usable in CI: ${first}`);
        }
        const hint = /tapi|unknown architecture|libSystem/.test(generatorError ?? '')
            ? ' -- macOS SDK and linker do not match; see docs/BUILDING.md, '
              + '"macOS: every link fails"'
            : '';
        t.skip(`the host C toolchain is not usable here: ${first}${hint}`);
        return false;
    }
    return true;
}

/* ------------------------------------------------- the real format, read */

test('a clean capture from the real renderer parses and says it held', (t) => {
    if (!needTool(t)) {
        return;
    }
    const { text } = capture({ frames: 3600 });
    const parsed = parseCapture(text);

    assert.equal(parsed.label, 'LAMPLIGHT');
    assert.equal(parsed.frames, 3600);
    assert.equal(parsed.onTime, 3600);
    assert.equal(parsed.lateOne, 0);
    assert.equal(parsed.lateMany, 0);
    assert.equal(parsed.onTimePermille, 1000);
    assert.equal(parsed.heldSixty, true);
    assert.ok(parsed.buckets.length > 0, 'the CPU buckets should be present');
});

test('ONE dropped frame in 3600 means it did NOT hold', (t) => {
    if (!needTool(t)) {
        return;
    }
    /*
     * The assertion that stops this being a rubber stamp, and the same one
     * perf.c's own suite makes from the other side. 3599 of 3600 is 999
     * permille -- which rounds to "100%" in any sane display -- and it is not
     * 60fps held. A parser with a threshold in it would be deciding how much
     * stutter is acceptable on somebody's television.
     */
    const { text } = capture({ frames: 3600, dropped: 1 });
    const parsed = parseCapture(text);

    assert.equal(parsed.frames, 3600);
    assert.equal(parsed.lateOne, 1);
    assert.equal(parsed.heldSixty, false);
    assert.equal(parsed.onTimePermille, 999);
});

test('frames that shared a retrace are read, and mentioned', (t) => {
    if (!needTool(t)) {
        return;
    }
    /*
     * A delta of zero means two frames were submitted inside one vsync, which
     * is neither a good frame nor a dropped one -- perf.c counts it separately
     * for that reason, and a note that did not mention it would describe a run
     * as 99% on time without saying that the other 1% was the game not waiting
     * for the display at all.
     */
    const { text } = capture({ frames: 600, doubled: 5 });
    const parsed = parseCapture(text);

    assert.equal(parsed.sameRetrace, 5);
    assert.equal(parsed.heldSixty, false);
    assert.match(describeCapture(parsed), /shared a retrace/);
});

/* ------------------------------------------------------------- the refusals */

test('a capture of zero frames is REFUSED, not filed', (t) => {
    if (!needTool(t)) {
        return;
    }
    /*
     * THE MOST IMPORTANT REFUSAL IN THE FILE. Zero frames is what a capture
     * written before the run started looks like, and its held_sixty is 0 -- so
     * filing it would put "0 frames, 0% on time" into a project's permanent
     * record as a hardware finding. That reads as a measurement that FAILED
     * rather than one that never happened, and those are different facts.
     */
    const { text } = capture({ frames: 0 });
    assert.throws(() => parseCapture(text), (error) => {
        assert.ok(error instanceof PerfError);
        assert.match(error.message, /recorded 0 frames/);
        assert.match(error.message, /press the capture button/);
        return true;
    });
});

test('a hand-edited summary is refused, because the counts are recomputed', (t) => {
    if (!needTool(t)) {
        return;
    }
    /*
     * The file carries on_time_permille and held_sixty as well as the raw
     * counts. Trusting them would let somebody turn a stutter into a clean run
     * by editing one character -- and would let a future perf.c with a
     * different definition file a finding this does not understand.
     */
    const { text } = capture({ frames: 600, dropped: 6 });

    const lied = text.replace('held_sixty,0', 'held_sixty,1');
    assert.notEqual(lied, text, 'the fixture should have held_sixty,0');
    assert.throws(() => parseCapture(lied), (error) => {
        assert.match(error.message, /claims held_sixty=1/);
        assert.match(error.message, /summary and the data disagree/);
        return true;
    });

    const wrongPermille = text.replace(/on_time_permille,\d+/, 'on_time_permille,1000');
    assert.throws(() => parseCapture(wrongPermille), (error) => {
        assert.match(error.message, /claims 1000 permille/);
        return true;
    });
});

test('a capture whose counts do not add up is refused', (t) => {
    if (!needTool(t)) {
        return;
    }
    /* Every frame is on time, one late, several late, or inside the same
     * retrace -- perf.c classifies into exactly those four, so a file where
     * they do not sum to the frame count has been edited. */
    const { text } = capture({ frames: 600 });
    const broken = text.replace('on_time,600', 'on_time,500');
    assert.throws(() => parseCapture(broken), (error) => {
        assert.match(error.message, /classifies 500/);
        return true;
    });
});

test('a TRUNCATED capture is refused, and that is what losing a card mid-write gives', (t) => {
    if (!needTool(t)) {
        return;
    }
    /*
     * The buckets are at the END of the file, so a card pulled mid-write loses
     * them first -- and the summary rows above them would still parse
     * perfectly. The bucket total is checked against the frame count for
     * exactly this.
     */
    const { text } = capture({ frames: 600 });
    const lines = text.split('\n');
    const truncated = lines.slice(0, lines.findIndex((l) => l.startsWith('cpu_us_'))).join('\n');

    assert.throws(() => parseCapture(truncated), (error) => {
        assert.match(error.message, /no cpu_us_\* buckets/);
        assert.match(error.message, /truncated by a card pulled mid-write/);
        return true;
    });

    /*
     * And a bucket list that parses but does not TOTAL.
     *
     * The NON-EMPTY bucket is the one removed, which the first draft of this
     * got wrong: it dropped every other bucket line, and since almost all the
     * frames of a steady run land in a single bucket, the one that mattered
     * survived and the total still matched. A mutation that does not change
     * the thing being checked is not a test.
     */
    const nonEmpty = lines.find((l) => /^cpu_us_\d+,[1-9]/.test(l));
    assert.ok(nonEmpty, 'the fixture should have a bucket with frames in it');
    const missingBucket = lines.filter((l) => l !== nonEmpty).join('\n');
    assert.throws(() => parseCapture(missingBucket), (error) => {
        assert.match(error.message, /CPU buckets hold/);
        return true;
    });
});

test('a file that is not a capture at all is refused by name', () => {
    assert.throws(() => parseCapture('hello\nworld\n'), (error) => {
        assert.match(error.message, /no "label" row/);
        assert.match(error.message, /check the path/);
        return true;
    });
    assert.throws(() => parseCapture(''), (error) => {
        assert.match(error.message, /is empty/);
        return true;
    });
});

test('every required field is actually required', (t) => {
    if (!needTool(t)) {
        return;
    }
    /*
     * Each one dropped in turn, so the list is not decoration. A missing field
     * read as undefined would propagate into a note saying "NaN frames".
     */
    const { text } = capture({ frames: 600 });
    for (const field of REQUIRED_FIELDS) {
        const without = text
            .split('\n')
            .filter((l) => !l.startsWith(`${field},`))
            .join('\n');
        assert.notEqual(without, text, `the fixture should contain ${field}`);
        assert.throws(() => parseCapture(without), (error) => {
            assert.match(error.message, new RegExp(`no "${field}" row`));
            return true;
        }, `dropping ${field} should be refused`);
    }
});

test('a non-numeric field is refused rather than coerced', () => {
    const forged = [
        'label,x', 'bucket_us,1024', 'frames,ten', 'on_time,10', 'late_one,0',
        'late_many,0', 'same_retrace,0', 'on_time_permille,1000', 'held_sixty,1',
        'worst_cpu_us,0', 'mean_cpu_us,0', 'p99_cpu_us,0', 'cpu_us_0,10',
    ].join('\n');
    assert.throws(() => parseCapture(forged), (error) => {
        assert.match(error.message, /frames in the capture is "ten"/);
        return true;
    });
});

/* ----------------------------------------------------------- reading a file */

test('readCapture names the path in its errors', () => {
    assert.throws(() => readCapture('/nowhere/at/all.csv'), (error) => {
        assert.ok(error instanceof PerfError);
        assert.match(error.message, /\/nowhere\/at\/all\.csv/);
        return true;
    });
    assert.throws(() => readCapture(''), (error) => {
        assert.match(error.message, /needs a path/);
        return true;
    });
});

test('a file far too large to be a capture is refused', (t) => {
    if (!needTool(t)) {
        return;
    }
    const tool = captureTool();
    const huge = join(tool.dir, 'huge.csv');
    writeFileSync(huge, 'x'.repeat(CAPTURE_MAX_BYTES + 1));
    assert.throws(() => readCapture(huge), (error) => {
        assert.match(error.message, /Check the path/);
        return true;
    });
});

test('readCapture round-trips a real capture off disk', (t) => {
    if (!needTool(t)) {
        return;
    }
    const { path } = capture({ frames: 1200, label: 'DEPOT-RUN' });
    const parsed = readCapture(path);
    assert.equal(parsed.label, 'DEPOT-RUN');
    assert.equal(parsed.frames, 1200);
    assert.equal(readFileSync(path, 'utf8').includes('DEPOT-RUN'), true);
});

/* ----------------------------------------------------------------- the note */

test('the note leads with the verdict, and never claims 60fps wrongly', (t) => {
    if (!needTool(t)) {
        return;
    }
    /*
     * A reader scanning a project's hardware findings for "did it hold 60fps"
     * should not have to parse a number first -- so the verdict is the first
     * thing after the label, in both directions.
     */
    const clean = parseCapture(capture({ frames: 3600 }).text);
    const note = describeCapture(clean, { target: 'a Wii', when: '2026-11-07' });
    assert.match(note, /^LAMPLIGHT HELD 60fps on a Wii/);
    assert.match(note, /every one on time/);
    assert.match(note, /2026-11-07/);

    const stutter = parseCapture(capture({ frames: 3600, dropped: 7 }).text);
    const bad = describeCapture(stutter, { target: 'a GameCube' });
    assert.match(bad, /did NOT hold 60fps on a GameCube/);
    assert.match(bad, /7 dropped/);
    assert.doesNotMatch(bad, /HELD 60fps/);
});

test('the note is one line, which is what a memory note has to be', (t) => {
    if (!needTool(t)) {
        return;
    }
    /* forge/memory.js flattens anything longer and the renderer puts it in a
     * bulleted list, so a multi-line note would silently become one line
     * anyway -- better that it is written as one. */
    const parsed = parseCapture(capture({ frames: 600, dropped: 3, doubled: 2 }).text);
    const note = describeCapture(parsed);
    assert.ok(!note.includes('\n'), note);
    assert.ok(note.length < 400, `the note is ${note.length} characters`);
});
