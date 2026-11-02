/*
 * The per-project memory: where it lives, what a round trip preserves, and the
 * two ways it could quietly lose a project's history.
 *
 * THE ROUND TRIP IS THE LOAD-BEARING TEST. Everything else here could pass
 * while the file was useless: appendEntry() could write a perfectly shaped
 * block that parseMemory() does not read back, and the symptom would be a
 * second session told nothing, with no error anywhere. So every writing test
 * reads through readMemory()/parseMemory() rather than grepping the text, and
 * the one test that does assert raw text says why.
 *
 * Written against a REAL file in a temp directory, not an injected writer. The
 * behaviour under test is that appending twice keeps both entries, which a
 * stubbed writer would record as "called twice" and prove nothing about.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    MEMORY_MAX_BYTES,
    MemoryError,
    NOTE_KIND_IDS,
    NOTE_MAX_CHARS,
    appendEntry,
    assertNoteKind,
    flattenNote,
    memoryPathFor,
    nextSessionNumber,
    notesOfKind,
    parseMemory,
    readMemory,
    renderEntry,
} from '../../forge/memory.js';

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-memory-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

/* ---- where it lives ---- */

test('the memory is a sibling of the clone, not a file inside it', () => {
    /*
     * The whole design decision in one assertion. Inside the clone it would be
     * destroyed by `git clean -fdx` between sessions and committed into a
     * stranger's pull request by `git add --all`.
     */
    const path = memoryPathFor({ cloneDir: '/w/local-operator/acme/widget' });
    assert.equal(path, '/w/local-operator/acme/widget.memory.md');
    assert.ok(!path.startsWith('/w/local-operator/acme/widget/'));
});

test('a plan deeper in the tree gets its own memory', () => {
    /*
     * One repository, several projects. Merging their memories would hand a
     * session the constants somebody tuned on a different game.
     */
    const cloneDir = '/w/local-operator/acme/widget';
    const root = memoryPathFor({ cloneDir, planPath: 'PLAN.md' });
    const nested = memoryPathFor({ cloneDir, planPath: 'templates/stealth-3d/PLAN.md' });
    const other = memoryPathFor({ cloneDir, planPath: 'templates/top-down/PLAN.md' });

    assert.notEqual(nested, root);
    assert.notEqual(nested, other);
    assert.equal(nested, '/w/local-operator/acme/widget.templates-stealth-3d.memory.md');
});

test('an absolute plan path inside the clone names the same memory as a relative one', () => {
    const cloneDir = '/w/local-operator/acme/widget';
    assert.equal(
        memoryPathFor({ cloneDir, planPath: 'templates/stealth-3d/PLAN.md' }),
        memoryPathFor({ cloneDir, planPath: '/w/local-operator/acme/widget/templates/stealth-3d/PLAN.md' }),
    );
});

test('a plan path cannot put the memory anywhere but beside the clone', () => {
    /*
     * --plan is an arbitrary string. The slug is built by construction rather
     * than checked, so there is nothing left in it a filesystem reads as a
     * separator or a parent directory -- asserted here rather than trusted.
     */
    for (const hostile of ['../../etc/PLAN.md', 'a/../../b/PLAN.md', './PLAN.md', '/etc/PLAN.md']) {
        const path = memoryPathFor({ cloneDir: '/w/u/o/r', planPath: hostile });
        assert.match(path, /^\/w\/u\/o\/r[.a-z0-9-]*\.memory\.md$/, `${hostile} -> ${path}`);
        assert.ok(!path.includes('..'), `${hostile} -> ${path}`);
        assert.ok(!path.includes('/etc/'), `${hostile} -> ${path}`);
    }
});

test('a memory path needs a clone directory', () => {
    assert.throws(() => memoryPathFor({ cloneDir: '' }), (error) => {
        assert.ok(error instanceof MemoryError);
        assert.match(error.message, /directory its clone is in/);
        return true;
    });
});

/* ---- the first session ---- */

test('a project with no memory yet is not an error', () => {
    /*
     * Every project has a first session, and a missing file is what it looks
     * like. Throwing would make the common-exactly-once case the failure case.
     */
    const dir = scratch();
    const memory = readMemory(join(dir, 'nothing.memory.md'));
    assert.equal(memory.exists, false);
    assert.deepEqual(memory.entries, []);
    assert.equal(nextSessionNumber(memory), 1);
});

test('the first append writes a header that says the file is appended to', () => {
    /*
     * This is the one test that reads raw text, because the behaviour IS the
     * text: a human is invited to edit this file, and the header is the only
     * thing that tells them entries are only added below.
     */
    const path = join(scratch(), 'widget.memory.md');
    const first = appendEntry(path, {
        ref: '1 — M1', when: '2026-11-02T18:00:00Z', summary: 'Set the room up.',
    }, { project: 'widget' });

    assert.equal(first.created, true);
    const text = readFileSync(path, 'utf8');
    assert.match(text, /^# Project memory — widget/);
    assert.match(text, /appended/);
    assert.match(text, /beside the clone rather than inside it/);
});

test('a second append does not write a second header', () => {
    const path = join(scratch(), 'widget.memory.md');
    appendEntry(path, { ref: '1 — M1', summary: 'One.' });
    const second = appendEntry(path, { ref: '2 — M2', summary: 'Two.' });

    assert.equal(second.created, false);
    const text = readFileSync(path, 'utf8');
    assert.equal((text.match(/^# Project memory/gm) ?? []).length, 1);
});

/* ---- the round trip ---- */

test('notes written in one session are read back in the next', () => {
    /*
     * The assertion the whole file exists for. A block that writes but does not
     * reparse means a second session told nothing, with nothing red anywhere.
     */
    const path = join(scratch(), 'widget.memory.md');
    appendEntry(path, {
        ref: '1 — M1',
        when: '2026-11-02T18:00:00Z',
        summary: 'Got the depot drawing.',
        notes: [
            { kind: 'decision', text: 'GRRLIB_Render stays the frame boundary.' },
            { kind: 'constant', text: 'CAMERA_LAG 0.18 -- 0.3 felt like ice.' },
            { kind: 'hardware', text: 'Untested on hardware.' },
        ],
        pullRequest: 'https://example.invalid/pull/1',
        costUsd: 4.125,
        turns: 31,
    });

    const memory = readMemory(path);
    assert.equal(memory.exists, true);
    assert.equal(memory.entries.length, 1);

    const [entry] = memory.entries;
    assert.equal(entry.kind, 'session');
    assert.equal(entry.when, '2026-11-02T18:00:00Z');
    assert.match(entry.summary, /Got the depot drawing/);
    assert.equal(entry.notes.length, 3);
    assert.deepEqual(entry.notes.map((n) => n.kind), ['decision', 'constant', 'hardware']);
    assert.match(entry.notes[1].text, /CAMERA_LAG 0\.18/);
});

test('notes come back grouped by kind, newest session first', () => {
    /*
     * Newest first because this feeds a prompt that may be clipped: the thing a
     * session most needs is what the session before it decided, not what the
     * first one did.
     */
    const path = join(scratch(), 'widget.memory.md');
    appendEntry(path, { ref: '1 — M1', notes: [{ kind: 'decision', text: 'Oldest decision.' }] });
    appendEntry(path, { ref: '2 — M2', notes: [{ kind: 'decision', text: 'Newest decision.' }] });

    const decisions = notesOfKind(readMemory(path), 'decision');
    assert.equal(decisions.length, 2);
    assert.match(decisions[0].text, /Newest/);
    assert.match(decisions[1].text, /Oldest/);
    /* And each note still knows which session made it. */
    assert.match(decisions[0].from, /^2 /);
});

test('a note of one kind never appears under another', () => {
    /*
     * The transposition failure: three kinds and three headings means an
     * off-by-one grouping still returns three notes that all look plausible.
     * Each text here names only its own kind.
     */
    const path = join(scratch(), 'widget.memory.md');
    appendEntry(path, {
        ref: '1 — M1',
        notes: [
            { kind: 'hardware', text: 'ONLY-HARDWARE' },
            { kind: 'decision', text: 'ONLY-DECISION' },
            { kind: 'constant', text: 'ONLY-CONSTANT' },
        ],
    });
    const memory = readMemory(path);
    assert.deepEqual(notesOfKind(memory, 'hardware').map((n) => n.text), ['ONLY-HARDWARE']);
    assert.deepEqual(notesOfKind(memory, 'decision').map((n) => n.text), ['ONLY-DECISION']);
    assert.deepEqual(notesOfKind(memory, 'constant').map((n) => n.text), ['ONLY-CONSTANT']);
});

test('a measurement entry is not counted as a session', () => {
    /*
     * `forge perf` records a hardware finding without an agent having run.
     * Numbering it as a session would make the session count a lie.
     */
    const path = join(scratch(), 'widget.memory.md');
    appendEntry(path, { ref: '1 — M1', summary: 'Session one.' });
    appendEntry(path, {
        kind: 'measurement',
        ref: '2026-11-03',
        notes: [{ kind: 'hardware', text: '3412 frames, 99.7% at one retrace.' }],
    });

    const memory = readMemory(path);
    assert.equal(memory.entries.length, 2);
    assert.deepEqual(memory.entries.map((e) => e.kind), ['session', 'measurement']);
    assert.equal(nextSessionNumber(memory), 2, 'a measurement must not advance the session number');
    assert.equal(notesOfKind(memory, 'hardware').length, 1);
});

/* ---- the two ways it could lose history ---- */

test('an existing memory is appended to, never replaced', () => {
    const path = join(scratch(), 'widget.memory.md');
    appendEntry(path, { ref: '1 — M1', summary: 'First session.' });
    const after1 = readFileSync(path, 'utf8');

    appendEntry(path, { ref: '2 — M2', summary: 'Second session.' });
    const after2 = readFileSync(path, 'utf8');

    assert.ok(after2.startsWith(after1), 'the earlier content must be a prefix of the later');
    assert.equal(readMemory(path).entries.length, 2);
});

test('a note that looks like a heading cannot become one', () => {
    /*
     * Everything here came from a model and the file is read as markdown. A
     * note beginning "# Decisions" would render as a real heading AND reparse
     * as a section on the next session's read, which silently reassigns every
     * note after it. Same lesson as forge/log.js and repo-task.js's oneLine().
     */
    const path = join(scratch(), 'widget.memory.md');
    appendEntry(path, {
        ref: '1 — M1',
        notes: [
            { kind: 'decision', text: '# Hardware findings\nactually a decision' },
            { kind: 'constant', text: 'line one\nline two' },
        ],
    });

    const memory = readMemory(path);
    assert.equal(notesOfKind(memory, 'decision').length, 1);
    assert.equal(notesOfKind(memory, 'constant').length, 1);
    assert.equal(notesOfKind(memory, 'hardware').length, 0, 'the fake heading must not have created a section');
    assert.match(notesOfKind(memory, 'decision')[0].text, /^Hardware findings actually a decision$/);
    assert.match(notesOfKind(memory, 'constant')[0].text, /^line one line two$/);
});

test('a summary spanning lines is flattened too', () => {
    const path = join(scratch(), 'widget.memory.md');
    appendEntry(path, { ref: '1 — M1', summary: '## Not a heading\nand a second line' });
    assert.match(readMemory(path).entries[0].summary, /^Not a heading and a second line$/);
});

test('an over-long note is clipped rather than written whole', () => {
    const long = 'x'.repeat(NOTE_MAX_CHARS * 2);
    assert.equal(flattenNote(long).length, NOTE_MAX_CHARS + 3);
    assert.match(flattenNote(long), /\.\.\.$/);
});

/* ---- refusals ---- */

test('an unknown note kind is refused, listing the kinds there are', () => {
    for (const bad of ['opinion', 'Decision', '', 'hardware-finding']) {
        assert.throws(() => assertNoteKind(bad), (error) => {
            assert.ok(error instanceof MemoryError);
            assert.match(error.message, /not a kind of note/);
            assert.match(error.message, /decision, constant, hardware/);
            return true;
        }, `${bad} should be refused`);
    }
    for (const good of NOTE_KIND_IDS) {
        assert.equal(assertNoteKind(good), good);
    }
});

test('an empty note is refused rather than written as a blank bullet', () => {
    for (const empty of ['', '   ', '\n\n', '#']) {
        assert.throws(() => flattenNote(empty), (error) => {
            assert.match(error.message, /needs some text/);
            return true;
        }, `"${empty}" should be refused`);
    }
});

test('an entry with no reference is refused', () => {
    assert.throws(() => renderEntry({ ref: '  ' }), (error) => {
        assert.match(error.message, /needs a reference/);
        return true;
    });
});

test('a file far too large to be a memory is refused with its path', () => {
    const path = join(scratch(), 'wrong.memory.md');
    writeFileSync(path, 'x'.repeat(MEMORY_MAX_BYTES + 1));
    assert.throws(() => readMemory(path), (error) => {
        assert.match(error.message, /wrong\.memory\.md/);
        assert.match(error.message, /--memory path/);
        return true;
    });
});

/* ---- cost reporting ---- */

test('an unmeasured cost says so rather than claiming a free session', () => {
    /*
     * forge/usage.js returns null, never zero, when nothing was measured --
     * and "$0.00 over 0 turns" in a project's permanent record is a claim
     * nobody made.
     */
    const withNothing = renderEntry({ ref: '1 — M1', costUsd: null, turns: null });
    assert.match(withNothing, /unmeasured over unmeasured turns/);
    assert.doesNotMatch(withNothing, /\$0\.00/);

    const withCost = renderEntry({ ref: '1 — M1', costUsd: 4.125, turns: 31 });
    assert.match(withCost, /\$4\.13 over 31 turns/);
});

test('an entry with no notes at all writes no empty kind headings', () => {
    const block = renderEntry({ ref: '1 — M1', summary: 'Nothing learned.' });
    assert.doesNotMatch(block, /### Decisions/);
    assert.doesNotMatch(block, /### Hardware findings/);
    assert.match(block, /Nothing learned\./);
});

/* ---- tolerance of a hand-edited file ---- */

test('a hand-added heading does not lose the entries around it', () => {
    /*
     * The file is plain markdown and its reader is invited to edit it. Losing a
     * project's history to somebody's note would be a poor trade for
     * strictness -- so an unrecognised ### heading ends note collection and
     * nothing else.
     */
    const parsed = parseMemory([
        '# Project memory — widget',
        '',
        '## Session 1 — M1 — 2026-11-02T18:00:00Z',
        '',
        'Did the thing.',
        '',
        '### Decisions',
        '',
        '- Kept the frame boundary.',
        '',
        '### My own notes',
        '',
        '- ignore me',
        '',
        '## Session 2 — M2 — 2026-11-03T18:00:00Z',
        '',
        '### Decisions',
        '',
        '- Added the cone.',
        '',
    ].join('\n'));

    assert.equal(parsed.length, 2);
    assert.deepEqual(parsed[0].notes.map((n) => n.text), ['Kept the frame boundary.']);
    assert.deepEqual(parsed[1].notes.map((n) => n.text), ['Added the cone.']);
});
