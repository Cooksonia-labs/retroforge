/*
 * The session ledger: what the agent sessions that are not forges have cost.
 *
 * TWO PROPERTIES CARRY THE FILE, and both are about not lying.
 *
 *   A session whose cost was never measured contributes nothing to the total
 *   and is NOT free. forge/usage.js returns null rather than zero when nothing
 *   was measured, so a ledger that summed null as 0 would report a month of
 *   unmeasured sessions as costing nothing -- the exact shape of the blind
 *   spot server/queue.js names for a null costUsd in a game record. The count
 *   of unmeasured sessions therefore travels with the total.
 *
 *   A line that will not parse is skipped and COUNTED. This file is appended
 *   to by a process that can be killed mid-write, so a truncated last line is
 *   a thing that happens; losing a month's reporting to it would be worse than
 *   reporting the month with one line missing and saying so.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    LEDGER_DIR,
    LEDGER_FIELDS,
    LedgerError,
    describeMonth,
    ledgerPathFor,
    monthOf,
    monthToDate,
    readMonth,
    recordSession,
} from '../../forge/ledger.js';

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-ledger-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

const entry = (over = {}) => ({
    at: '2026-11-06T18:00:00.000Z',
    kind: 'studio',
    owner: 'local:operator',
    repo: 'octocat/depot',
    plan: 'PLAN.md',
    milestone: 'M3',
    costUsd: 2.5,
    tokens: 40_000,
    turns: 11,
    pullRequest: 'https://example.invalid/pull/1',
    outcome: 'opened',
    ...over,
});

/* ---- where it lives ---- */

test('a month is one file, named for the month', () => {
    const root = scratch();
    assert.equal(
        ledgerPathFor({ repoRoot: root, when: '2026-11-06T18:00:00Z' }),
        join(root, LEDGER_DIR, '2026-11.jsonl'),
    );
    assert.equal(monthOf(new Date('2026-01-31T23:59:59Z')), '2026-01');
});

test('a timestamp that is not one is refused', () => {
    for (const bad of ['yesterday', '', '26-11-06']) {
        assert.throws(() => monthOf(bad), (error) => {
            assert.ok(error instanceof LedgerError);
            assert.match(error.message, /not a timestamp/);
            return true;
        }, `${bad} should be refused`);
    }
});

test('the directory is created 0700, beside the connection records', () => {
    /*
     * Nothing here is a secret, but a directory that holds secrets should not
     * have a sibling with looser permissions inviting the question.
     */
    const root = scratch();
    const { path } = recordSession({ repoRoot: root, entry: entry() });
    const mode = statSync(join(root, LEDGER_DIR)).mode & 0o777;
    assert.equal(mode, 0o700, `mode was ${mode.toString(8)}`);
    assert.match(path, /2026-11\.jsonl$/);
});

/* ---- writing ---- */

test('a session is one appended line, and earlier lines survive', () => {
    const root = scratch();
    recordSession({ repoRoot: root, entry: entry({ milestone: 'M1' }) });
    const after1 = readFileSync(ledgerPathFor({ repoRoot: root, when: entry().at }), 'utf8');
    recordSession({ repoRoot: root, entry: entry({ milestone: 'M2' }) });
    const after2 = readFileSync(ledgerPathFor({ repoRoot: root, when: entry().at }), 'utf8');

    assert.ok(after2.startsWith(after1), 'the earlier line must be a prefix of the later file');
    assert.equal(readMonth({ repoRoot: root, when: entry().at }).sessions.length, 2);
});

test('the fields are an allowlist, so an unknown one is dropped not written', () => {
    /*
     * The bargain game-json.js's GAME_JSON_KEYS strikes. A file that can grow
     * a field nothing reads is a file everything has to keep parsing.
     */
    const root = scratch();
    recordSession({
        repoRoot: root,
        entry: entry({ secretToken: 'ghp_shouldneverland', somethingNew: 1 }),
    });

    const text = readFileSync(ledgerPathFor({ repoRoot: root, when: entry().at }), 'utf8');
    assert.ok(!text.includes('ghp_shouldneverland'), 'an unlisted field reached the file');
    assert.ok(!text.includes('somethingNew'));

    const [line] = readMonth({ repoRoot: root, when: entry().at }).sessions;
    assert.deepEqual(Object.keys(line), LEDGER_FIELDS);
});

test('an entry with no time is refused rather than filed under today', () => {
    const root = scratch();
    assert.throws(() => recordSession({ repoRoot: root, entry: entry({ at: null }) }), (error) => {
        assert.match(error.message, /needs `at`/);
        return true;
    });
    assert.throws(() => recordSession({ repoRoot: root, entry: null }), (error) => {
        assert.match(error.message, /an object/);
        return true;
    });
});

/* ---- reading, and the two numbers ---- */

test('a month with no file is empty rather than an error', () => {
    const root = scratch();
    const month = readMonth({ repoRoot: root, when: '2026-11-06T18:00:00Z' });
    assert.equal(month.exists, false);
    assert.deepEqual(month.sessions, []);
    assert.deepEqual(monthToDate({ repoRoot: root, when: '2026-11-06T18:00:00Z' }), {
        cents: 0, sessions: 0, unmeasured: 0, unreadable: 0,
    });
});

test('costs are summed in cents, and only the measured ones', () => {
    const root = scratch();
    recordSession({ repoRoot: root, entry: entry({ costUsd: 2.5 }) });
    recordSession({ repoRoot: root, entry: entry({ costUsd: 6.125 }) });
    recordSession({ repoRoot: root, entry: entry({ costUsd: null }) });

    const total = monthToDate({ repoRoot: root, when: entry().at });
    assert.equal(total.cents, 250 + 613, 'rounded to the nearest cent, per session');
    assert.equal(total.sessions, 3);
    assert.equal(
        total.unmeasured, 1,
        'an unmeasured session must be counted, because it was not free',
    );
});

test('the line an operator reads says the total is a FLOOR when anything is unmeasured', () => {
    /*
     * The whole reason monthToDate returns two numbers. "$8.63 this month"
     * next to a session nobody measured is a number that reads as complete.
     */
    const withUnmeasured = describeMonth({
        month: '2026-11', cents: 863, sessions: 3, unmeasured: 1, unreadable: 0,
    });
    assert.match(withUnmeasured, /\$8\.63 over 3 studio session\(s\)/);
    assert.match(withUnmeasured, /the total is a floor/);

    const clean = describeMonth({
        month: '2026-11', cents: 863, sessions: 2, unmeasured: 0, unreadable: 0,
    });
    assert.doesNotMatch(clean, /floor/);
});

test('only the kind asked for is counted', () => {
    const root = scratch();
    recordSession({ repoRoot: root, entry: entry({ kind: 'studio', costUsd: 2 }) });
    recordSession({ repoRoot: root, entry: entry({ kind: 'task', costUsd: 100 }) });

    assert.equal(monthToDate({ repoRoot: root, when: entry().at, kind: 'studio' }).cents, 200);
    assert.equal(monthToDate({ repoRoot: root, when: entry().at }).cents, 10_200);
});

test('a truncated last line loses that session, not the month', () => {
    /*
     * The failure this file is written to survive: appendFileSync from a
     * process that gets killed. Reporting the month with one line missing and
     * SAYING SO beats reporting nothing.
     */
    const root = scratch();
    recordSession({ repoRoot: root, entry: entry({ costUsd: 2 }) });
    recordSession({ repoRoot: root, entry: entry({ costUsd: 3 }) });
    appendFileSync(ledgerPathFor({ repoRoot: root, when: entry().at }), '{"at":"2026-11-0');

    const total = monthToDate({ repoRoot: root, when: entry().at });
    assert.equal(total.cents, 500, 'the two readable sessions should still total');
    assert.equal(total.sessions, 2);
    assert.equal(total.unreadable, 1);
    assert.match(
        describeMonth({ month: '2026-11', ...total }),
        /1 ledger line\(s\) could not be read/,
    );
});

test('months do not bleed into each other', () => {
    const root = scratch();
    recordSession({ repoRoot: root, entry: entry({ at: '2026-10-31T23:59:59.000Z', costUsd: 9 }) });
    recordSession({ repoRoot: root, entry: entry({ at: '2026-11-01T00:00:01.000Z', costUsd: 1 }) });

    assert.equal(monthToDate({ repoRoot: root, when: '2026-10-15T00:00:00Z' }).cents, 900);
    assert.equal(monthToDate({ repoRoot: root, when: '2026-11-15T00:00:00Z' }).cents, 100);
});

/* ---- the deliberate omission ---- */

test('nothing here is wired into the monthly spend cap', () => {
    /*
     * Asserted so that wiring it in has to be a deliberate edit to this test
     * as well as to the server.
     *
     * Making studio spend count toward monthlySpendCapUsdCents would let one
     * operator's own long project PAUSE FORGING FOR EVERY STRANGER on the
     * instance -- the cap pauses the whole instance by design, which is right
     * for runaway free-tier spend and wrong as a side effect of work somebody
     * is doing deliberately in their own repository. That is a product
     * decision, and Prompt 34 was not asked to make it.
     */
    /*
     * Matched on the IMPORT SPECIFIER, not on the word. The first draft
     * grepped for "ledger" and failed immediately on a comment in queue.js
     * that uses the word for something else entirely -- "an in-memory ledger
     * would RESET ON RESTART". A guard that fires on prose is a guard somebody
     * disables.
     */
    const IMPORTS_LEDGER = /from\s+['"][^'"]*ledger\.js['"]|require\(\s*['"][^'"]*ledger\.js['"]/;

    const queue = readFileSync(new URL('../../server/queue.js', import.meta.url), 'utf8');
    const admin = readFileSync(new URL('../../server/admin.js', import.meta.url), 'utf8');
    for (const [name, source] of [['server/queue.js', queue], ['server/admin.js', admin]]) {
        assert.ok(
            !IMPORTS_LEDGER.test(source),
            `${name} imports the session ledger -- if that is intended, the comment in `
            + 'forge/ledger.js about pausing the instance for everybody needs revisiting '
            + 'and this test needs rewriting.',
        );
    }

    /* The anti-vacuity control: the pattern must actually match a file that
     * DOES import it, or the two assertions above pass for any regex at all. */
    const studio = readFileSync(new URL('../../forge/studio.js', import.meta.url), 'utf8');
    assert.ok(
        IMPORTS_LEDGER.test(studio),
        'the pattern does not match forge/studio.js, which does import the ledger -- '
        + 'so it would not have matched the server either',
    );
});
