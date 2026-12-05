/*
 * `forge verify --hardware <slug>` -- the interactive walk, driven without a
 * terminal.
 *
 * Every dependency of verifyHardware is injectable for exactly this reason:
 * the thing worth testing is a conversation, and a conversation that can only
 * be exercised by a person typing is a conversation nothing checks. So the
 * streams are fakes, the clock is passed in, and `isTty` is forced.
 *
 * WHAT THESE TESTS ARE ABOUT is the two ways a hardware badge can lie:
 *
 *   - it can appear when nobody watched anything. Hence the non-TTY refusal,
 *     the absence of a `--yes` flag, and the assertion that a single "no"
 *     writes NOTHING rather than recording a partial pass -- the gallery's
 *     badge has no gradations, so a stored "four of six" would be displayed
 *     as a full verification.
 *   - it can go missing, or name the wrong machine. Hence the device and date
 *     assertions, and the replacement case.
 *
 * The pure halves -- readAnswer and verdictFor -- are tested directly, so the
 * decision is pinned separately from the typing.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';

import { STATUS_OK, readGameJson, writeGameJson } from '../../forge/game-json.js';
import {
    CHECKLIST, readAnswer, stampGame, verdictFor, verifyHardware,
} from '../../forge/hardware-verify.js';

const SLUG = 'shark-pong';

/** A repo root with one real game record in it. */
function repoWithGame(extra = {}) {
    const root = mkdtempSync(join(tmpdir(), 'rf-hv-'));
    const dir = join(root, 'games', SLUG);
    mkdirSync(dir, { recursive: true });
    writeGameJson({
        dir,
        slug: SLUG,
        title: 'SHARK PONG',
        prompt: 'pong but the paddles are sharks',
        template: 'top-down',
        parent: null,
        createdAt: new Date(Date.UTC(2026, 9, 17, 9, 30, 0)),
        status: STATUS_OK,
        ...extra,
    });
    return root;
}

/*
 * Answers fed in order; whatever was printed comes back as one string.
 *
 * AN `asker`, NOT A PAIR OF STREAMS, and the first version of this file did
 * the latter. readline drains its input eagerly, so a finite fixture stream
 * closes the interface once the buffered lines are delivered -- and the walk
 * asks a seventh question (the device) after the six, which then threw
 * ERR_USE_AFTER_CLOSE. Five tests red, for a reason that was entirely about
 * the test harness.
 *
 * `questions()` is returned as well as `said()` because two assertions are
 * about what was ASKED rather than what was printed -- that an unknown slug
 * asks nothing at all, and that a re-ask happens after an unparseable answer.
 */
function conversation(lines) {
    const written = [];
    const asked = [];
    const queue = [...lines];
    const output = new Writable({
        write(chunk, _enc, done) { written.push(chunk.toString()); done(); },
    });
    const asker = {
        ask: async (question) => {
            asked.push(question);
            if (queue.length === 0) {
                throw new Error(`the walk asked more questions than the fixture answers: ${question}`);
            }
            return queue.shift();
        },
        close: () => {},
    };
    return {
        asker,
        output,
        said: () => written.join(''),
        questions: () => asked,
        unused: () => queue.length,
    };
}

const SIX_YES = ['yes', 'yes', 'yes', 'yes', 'yes', 'yes'];
const NOW = new Date(Date.UTC(2026, 11, 5, 1, 30, 0));

test('the checklist is the six points, with stable ids', () => {
    assert.equal(CHECKLIST.length, 6);
    assert.deepEqual(
        CHECKLIST.map((p) => p.id),
        ['boots', 'title-readable', 'input', 'audio', 'ten-minutes', 'power-off'],
    );
    /* Frozen, because docs/HARDWARE.md is held against these titles and a
     * caller mutating the array at runtime would desynchronise the two. */
    assert.ok(Object.isFrozen(CHECKLIST));
    CHECKLIST.forEach((p) => assert.ok(Object.isFrozen(p), `${p.id} is not frozen`));
});

test('readAnswer takes yes/no and nothing else', () => {
    for (const yes of ['yes', 'y', 'YES', '  Yes  ']) assert.equal(readAnswer(yes), true, yes);
    for (const no of ['no', 'n', 'NO', ' No ']) assert.equal(readAnswer(no), false, no);
    /* null, not false -- "unparseable" and "no" must not be the same thing,
     * or a stray keystroke would fail a point that actually passed. */
    for (const other of ['', 'maybe', 'sort of', 'ok', '1']) {
        assert.equal(readAnswer(other), null, JSON.stringify(other));
    }
});

test('verdictFor needs all six, and a MISSING answer is not a pass', () => {
    const allYes = Object.fromEntries(CHECKLIST.map((p) => [p.id, true]));
    assert.deepEqual(verdictFor(allYes), { passed: true, failed: [] });

    assert.deepEqual(
        verdictFor({ ...allYes, audio: false }),
        { passed: false, failed: ['audio'] },
    );

    /*
     * The case that matters: an absent answer. Defaulting it to a pass is how
     * a badge appears for a question nobody was asked.
     */
    const { audio, ...missingAudio } = allYes;
    assert.deepEqual(verdictFor(missingAudio), { passed: false, failed: ['audio'] });
    assert.deepEqual(verdictFor({}).failed.length, 6);

    /* Failures come back in checklist order, not answer order. */
    assert.deepEqual(
        verdictFor({ ...allYes, 'power-off': false, boots: false }).failed,
        ['boots', 'power-off'],
    );
});

test('a non-TTY is REFUSED and nothing is written', async () => {
    const root = repoWithGame();
    const { asker, output } = conversation(SIX_YES);

    await assert.rejects(
        () => verifyHardware({ repoRoot: root, slug: SLUG, asker, output, isTty: false, now: NOW }),
        /interactive terminal/,
    );

    const { record } = readGameJson(join(root, 'games', SLUG));
    assert.equal(record.hardwareTested, null, 'a refused walk must not stamp');
});

test('an unknown slug fails BEFORE asking anything', async () => {
    const root = repoWithGame();
    const { asker, output, said } = conversation(SIX_YES);

    await assert.rejects(
        () => verifyHardware({
            repoRoot: root, slug: 'no-such-game', asker, output, isTty: true, now: NOW,
        }),
        /no such game/,
    );

    /*
     * The point of the assertion: walking somebody through six questions
     * about a television and THEN telling them the slug was wrong is the kind
     * of thing that happens once before they stop using the command.
     */
    assert.equal(said(), '', 'not a single question should have been printed');
});

test('six passes stamp the record with the device and the date', async () => {
    const root = repoWithGame();
    const { asker, output, said } = conversation([...SIX_YES, 'Wii RVL-001, softmodded']);

    const result = await verifyHardware({
        repoRoot: root, slug: SLUG, asker, output, isTty: true, now: NOW,
    });

    assert.equal(result.stamped, true);
    const { record } = readGameJson(join(root, 'games', SLUG));
    assert.deepEqual(record.hardwareTested, {
        device: 'Wii RVL-001, softmodded',
        /* Date only: a hardware test is an evening, not an instant. */
        date: '2026-12-05',
    });
    assert.match(said(), /STAMPED/);

    /* And it reached the file, not just the returned object. */
    const raw = readFileSync(join(root, 'games', SLUG, 'game.json'), 'utf8');
    assert.match(raw, /"device": "Wii RVL-001, softmodded"/);
});

test('ONE no writes nothing, and says which point failed', async () => {
    const root = repoWithGame();
    /* Audio is point 4. The device is never asked for. */
    const { asker, output, said } = conversation(['yes', 'yes', 'yes', 'no', 'yes', 'yes']);

    const result = await verifyHardware({
        repoRoot: root, slug: SLUG, asker, output, isTty: true, now: NOW,
    });

    assert.equal(result.stamped, false);
    assert.deepEqual(result.failed, ['audio']);

    const { record } = readGameJson(join(root, 'games', SLUG));
    assert.equal(
        record.hardwareTested,
        null,
        'a partial pass must not be stored: the badge has no gradations, so the '
        + 'gallery would show it as a full verification',
    );
    assert.match(said(), /NOT STAMPED/);
    assert.match(said(), /Audio plays/, 'it must name the point in words, not just an id');
    assert.match(said(), /followups/, 'and say where to record the finding');
});

test('an unparseable answer asks again rather than counting as no', async () => {
    const root = repoWithGame();
    const { asker, output, said } = conversation([
        'maybe', 'sort of', 'yes', 'yes', 'yes', 'yes', 'yes', 'yes', 'a GameCube DOL-001',
    ]);

    const result = await verifyHardware({
        repoRoot: root, slug: SLUG, asker, output, isTty: true, now: NOW,
    });

    assert.equal(result.stamped, true, 'two stray keystrokes must not fail point one');
    assert.match(said(), /yes or no, please/);
});

test('a blank device is asked for again', async () => {
    const root = repoWithGame();
    const { asker, output, said } = conversation([...SIX_YES, '', '   ', 'PSP-1000 on 6.61 CFW']);

    const result = await verifyHardware({
        repoRoot: root, slug: SLUG, asker, output, isTty: true, now: NOW,
    });

    assert.equal(result.record.hardwareTested.device, 'PSP-1000 on 6.61 CFW');
    assert.match(said(), /cannot say what was tested/);
});

test('re-answering REPLACES an existing stamp, and says so first', async () => {
    const root = repoWithGame({
        hardwareTested: { device: 'an older Wii', date: '2026-11-01' },
    });
    const { asker, output, said } = conversation([...SIX_YES, 'Wii RVL-101']);

    assert.match(said(), /^$/, 'nothing printed before the call');

    const result = await verifyHardware({
        repoRoot: root, slug: SLUG, asker, output, isTty: true, now: NOW,
    });

    assert.match(said(), /already stamped: an older Wii on 2026-11-01/);
    assert.match(said(), /replaces it/);
    assert.deepEqual(result.record.hardwareTested, {
        device: 'Wii RVL-101',
        date: '2026-12-05',
    });
});

test('stamping preserves every other field of the record', async () => {
    /*
     * stampGame spreads the whole record back through writeGameJson, so this
     * is the same hazard forge/lineage.js's reconcile has: a rewrite that
     * forgot a field would destroy it. A stamp that cost somebody their
     * game's recorded spend would be a worse bug than the one it fixes.
     */
    const root = repoWithGame({
        owner: 'github:583231', visibility: 'unlisted', costUsd: 1.2345, tokens: 38930,
        remixCount: 3,
    });
    const before = readGameJson(join(root, 'games', SLUG)).record;

    stampGame({ repoRoot: root, slug: SLUG, device: 'Dreamcast HKT-3020', now: NOW });

    const after = readGameJson(join(root, 'games', SLUG)).record;
    assert.deepEqual(after, {
        ...before,
        hardwareTested: { device: 'Dreamcast HKT-3020', date: '2026-12-05' },
    });
});

test('stampGame refuses a game with no record rather than creating one', () => {
    const root = mkdtempSync(join(tmpdir(), 'rf-hv-'));
    mkdirSync(join(root, 'games', 'ghost'), { recursive: true });
    assert.throws(
        () => stampGame({ repoRoot: root, slug: 'ghost', device: 'a Wii', now: NOW }),
        /no such game/,
    );
});
