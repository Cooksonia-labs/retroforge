/*
 * problems.test.js -- the Problems panel's parser, against real output.
 *
 * THE FIXTURE IS READ OFF DISK, NOT TRANSCRIBED. The failing build it parses
 * is test/fixtures/failed-wii-build-forge-log.md -- the real forge log of
 * games/pong-but-the-paddles-are-sharks, kept byte for byte when that game
 * left the repository -- so the test cannot drift from the format the
 * toolchain actually prints. A parser verified against a copy of the output that was
 * pasted into the test is verified against the author's memory of it.
 *
 * AND THERE IS A NEGATIVE CONTROL, because the easiest way to write this
 * parser wrong is to match too much: a regex that accepted any line with a
 * colon and a number would score 100% on the failing log and fill the panel
 * with narration on a clean one. So a successful build's output must yield
 * ZERO problems, and that assertion is as load-bearing as the positive one.
 *
 * Pure, so it runs on CI's no-install push.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
    byFile, locate, parseProblems, stripContainerPath,
} from '../../public/problems.js';

const REAL_LOG = readFileSync(fileURLToPath(new URL(
    '../fixtures/failed-wii-build-forge-log.md', import.meta.url,
)), 'utf8');

/* ------------------------------------------------ against the real build */

test('the real failed build yields the errors it actually printed', () => {
    /*
     * Not a count pulled from thin air: the log holds these eight distinct
     * diagnostics, printed twice because it records two build attempts.
     * Asserted by content rather than only by number, so a parser that found
     * eight of something else would fail.
     */
    const { problems, errors, first } = parseProblems(REAL_LOG);
    assert.ok(errors >= 8, `expected the cascade, got ${errors}`);

    const keys = problems.map((p) => `${p.file}:${p.line}:${p.col} ${p.severity}`);
    assert.ok(keys.includes('games/pong-but-the-paddles-are-sharks/source/run.h:31:19 error'),
        `run.h:31:19 is missing from ${JSON.stringify(keys.slice(0, 12))}`);
    assert.ok(keys.includes('games/pong-but-the-paddles-are-sharks/source/hud.c:19:42 error'));

    /* THE FIRST ERROR IS THE ONE TO FIX -- the undeclared constant in the
     * header that the other seven are consequences of. */
    assert.equal(first.file, 'games/pong-but-the-paddles-are-sharks/source/run.h');
    assert.equal(first.line, 31);
    assert.match(first.message, /MAX_ENEMY_SLOTS/);
});

test('the /work prefix is gone, because no reader has that path', () => {
    const { problems } = parseProblems(REAL_LOG);
    assert.ok(problems.length > 0);
    for (const problem of problems) {
        assert.equal(problem.file.startsWith('/work/'), false, problem.file);
        assert.equal(problem.file.startsWith('/'), false, problem.file);
    }
});

test('a note is not listed as an error', () => {
    /*
     * The real log has "note: each undeclared identifier is reported only
     * once for each function it appears in" immediately after an error, at
     * the SAME file and column. Counting it as an error makes the tally wrong
     * and sends somebody to a line that is fine.
     */
    const { problems, errors } = parseProblems(REAL_LOG);
    const notes = problems.filter((p) => p.severity === 'note');
    assert.ok(notes.length > 0, 'the fixture must contain a note for this to mean anything');
    assert.equal(notes.some((n) => n.severity === 'error'), false);
    assert.equal(errors, problems.filter((p) => p.severity === 'error').length);
});

test('the same diagnostic printed twice is one problem', () => {
    /*
     * The log records two build attempts with identical output. Eight
     * problems listed sixteen times is a panel nobody can read, and "16
     * errors" is a false statement about the build.
     */
    const { problems } = parseProblems(REAL_LOG);
    const keys = problems.map((p) => `${p.file}:${p.line}:${p.col}:${p.message}`);
    assert.equal(new Set(keys).size, keys.length, 'duplicates survived');
});

/* --------------------------------------------- the control: a clean build */

test('a SUCCESSFUL build yields no problems at all', () => {
    /*
     * THE NEGATIVE CONTROL. Every assertion above would also pass for a
     * parser that matched far too much -- and that parser would fill the
     * panel on every green build. This is the transcript of a real passing
     * build, including the lines most likely to be mistaken for diagnostics:
     * make's own output, a path with a colon in it, and a summary line.
     */
    const clean = [
        'build.sh: compiling pong-but-the-paddles-are-sharks for wii in retroforge/toolchain:dev',
        'main.c',
        'run.c',
        'sprite.c',
        'linking ... pong-but-the-paddles-are-sharks.elf',
        'output ... pong-but-the-paddles-are-sharks.dol',
        'build.sh: pong-but-the-paddles-are-sharks.dol -> dist/pong/boot.dol (1571664 bytes)',
        'make[1]: Entering directory /work/games/pong/build',
        'DOL check OK: dist/pong/boot.dol - 1571664 bytes, entry point 0x80003F00',
        '',
    ].join('\n');
    const { problems, errors, warnings, first } = parseProblems(clean);
    assert.deepEqual(problems, [], `a clean build produced ${JSON.stringify(problems)}`);
    assert.equal(errors, 0);
    assert.equal(warnings, 0);
    assert.equal(first, null);
});

test('a log line that merely contains a colon and a number is not a problem', () => {
    const noise = [
        'Step 3:1: starting the build',
        'elapsed 4:21',
        'make: *** [all] Error 2',
        'at 12:30:01 the queue drained',
    ].join('\n');
    assert.deepEqual(parseProblems(noise).problems, []);
});

/* ------------------------------------------------------- the other shapes */

test('a RELATIVE path is parsed too', () => {
    /* test/server/log-endpoint.test.js uses this shape, and it is what an
     * out-of-repo build prints once /game/ has come off. */
    const { problems, first } = parseProblems(
        "source/main.c:1:2: error: expected ';' before '}' token\n",
    );
    assert.equal(problems.length, 1);
    assert.equal(first.file, 'source/main.c');
    assert.equal(first.line, 1);
    assert.equal(first.col, 2);
    assert.match(first.message, /expected ';'/);
});

test('the /game prefix comes off as well as /work', () => {
    /*
     * An extracted source download is built OUTSIDE the repository, which is
     * the single-mount case in toolchain/build.sh -- so /game/ is the prefix
     * the done-when actually meets. A parser that only knew /work/ would
     * leave an absolute path nothing in the tree matches.
     */
    assert.equal(stripContainerPath('/game/source/main.c'), 'source/main.c');
    assert.equal(stripContainerPath('/work/games/x/source/main.c'), 'games/x/source/main.c');
    assert.equal(stripContainerPath('source/main.c'), 'source/main.c');
    assert.equal(stripContainerPath('/elsewhere/main.c'), '/elsewhere/main.c',
        'an unknown absolute path is left alone rather than mangled');
});

test('a diagnostic with no column keeps null rather than 0', () => {
    /* 0 would read as "the start of the line", which is a different claim
     * from "this diagnostic does not say where". */
    const { problems } = parseProblems('source/main.c:12: warning: something\n');
    assert.equal(problems[0].col, null);
    assert.equal(problems[0].line, 12);
    assert.equal(problems[0].severity, 'warning');
});

test('a fatal error is an error', () => {
    const { errors, first } = parseProblems(
        "source/main.c:1:10: fatal error: nope.h: No such file or directory\n",
    );
    assert.equal(errors, 1);
    assert.equal(first.severity, 'error');
});

test('empty, null and nonsense input are empty results, not crashes', () => {
    for (const input of ['', null, undefined, 42, {}]) {
        const { problems, errors, first } = parseProblems(input);
        assert.deepEqual(problems, [], JSON.stringify(input));
        assert.equal(errors, 0);
        assert.equal(first, null);
    }
});

/* -------------------------------------------------- matching to the tree */

test('a container path is matched to the listing by suffix', () => {
    /*
     * The join that makes a problem clickable. The compiler says
     * `games/x/source/main.c` (after the prefix) and the tree says
     * `source/main.c`; they are the same file.
     */
    const paths = ['Makefile', 'source/main.c', 'source/config.h'];
    assert.equal(locate('games/x/source/main.c', paths), 'source/main.c');
    assert.equal(locate('source/config.h', paths), 'source/config.h');
    assert.equal(locate('games/x/Makefile', paths), 'Makefile');
});

test('a suffix match respects segment boundaries', () => {
    /* `notmain.c` must not satisfy `main.c`, which a bare endsWith accepts. */
    assert.equal(locate('a/notmain.c', ['main.c']), null);
    assert.equal(locate('a/main.c', ['main.c']), 'main.c');
});

test('the most specific path wins', () => {
    const paths = ['source/main.c', 'tools/source/main.c'];
    assert.equal(locate('x/tools/source/main.c', paths), 'tools/source/main.c');
});

test('a file that is not in the tree is null, not a guess', () => {
    /* A header from the toolchain's own include path appears in diagnostics
     * and is not in anybody's listing. Saying so beats linking somewhere
     * wrong. */
    assert.equal(locate('/opt/devkitpro/libogc/include/gccore.h', ['source/main.c']), null);
    assert.equal(locate('', ['source/main.c']), null);
    assert.equal(locate('source/main.c', null), null);
});

test('grouping collapses a cascade into the files it touches', () => {
    /*
     * Eight rows across two files is two problems to go and look at, not
     * eight. The real log is the fixture because that cascade is exactly what
     * one undeclared constant produced.
     */
    const { problems } = parseProblems(REAL_LOG);
    const groups = byFile(problems);
    assert.ok(groups.length < problems.length, 'grouping did nothing');
    assert.deepEqual(groups.map((g) => g.file).sort(), [
        'games/pong-but-the-paddles-are-sharks/source/hud.c',
        'games/pong-but-the-paddles-are-sharks/source/run.h',
    ]);
    for (const group of groups) {
        assert.ok(group.problems.length > 0);
    }
});

test('grouping against a listing reports whether each file is reachable', () => {
    const problems = parseProblems([
        'games/x/source/main.c:1:1: error: one',
        '/opt/devkitpro/include/gccore.h:9:1: error: two',
    ].join('\n')).problems;
    const groups = byFile(problems, ['source/main.c']);
    const mine = groups.find((g) => g.file === 'source/main.c');
    const theirs = groups.find((g) => g.inTree === false);
    assert.ok(mine, 'the game file resolved to its listing path');
    assert.equal(mine.inTree, true);
    assert.ok(theirs, 'a toolchain header is reported as outside the tree');
});
