/*
 * ledger.js -- what the agent sessions that are NOT forges have cost.
 *
 * THE GAP THIS FILLS. `spentThisMonthCents` in server/queue.js walks
 * `games/<slug>/game.json` and nothing else, so the monthly spend cap and
 * `/api/admin/spend` can both only see forges. A `task`, an `import` or a
 * studio session records its cost in a `.task-log.md` and in a pull request
 * body, and neither of those is a number anything adds up. Before Prompt 34
 * that was a small hole; a months-long studio project is precisely the
 * workload the cap was written for, so it stops being small.
 *
 * AND WHY IT IS NOT WIRED INTO THE CAP. Making studio spend count toward
 * `monthlySpendCapUsdCents` would let one operator's own long project PAUSE
 * FORGING FOR EVERY STRANGER on the instance -- the cap pauses the whole
 * instance by design, which is right for runaway free-tier spend and wrong as
 * a side effect of work somebody is doing deliberately in their own
 * repository. That is a product decision, not a bookkeeping one, and this
 * prompt was not asked to make it. So server/queue.js and server/admin.js are
 * untouched, this file records the number, and `forge studio` prints the
 * month's total at the end of every run.
 *
 * What that buys even unwired: the question "what has this instance spent on
 * studio this month" currently has no answer at all, and an unanswerable
 * question is how a bill becomes a surprise.
 *
 * JSONL, APPENDED. One line per session, so a run killed by a timeout has
 * still recorded the lines before it -- the reason forge/log.js flushes per
 * call. A JSON array would need the whole file rewritten to add an entry, and
 * a rewrite interrupted halfway loses the month.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { ForgeError } from './errors.js';

export class LedgerError extends ForgeError {}

/*
 * Under state/, beside the encrypted connection records, because both are
 * instance bookkeeping that is gitignored and belongs to the operator rather
 * than to a game. The directory is created 0700 for the same reason
 * server/github-tokens.js creates its own that way: nothing here is a secret,
 * but a directory that holds secrets should not have a sibling with looser
 * permissions inviting the question.
 */
export const LEDGER_DIR = join('state', 'sessions');

/*
 * 4 MB a month. At the ~200 bytes a line costs that is twenty thousand
 * sessions, which no instance will reach -- the cap is so that a file that has
 * become something else fails with a sentence instead of being parsed.
 */
export const LEDGER_MAX_BYTES = 4 * 1024 * 1024;

/** The month a timestamp falls in, which is also the file's name. */
export function monthOf(when) {
    const iso = when instanceof Date ? when.toISOString() : String(when);
    const match = /^(\d{4}-\d{2})/.exec(iso);
    if (!match) {
        throw new LedgerError(`"${iso}" is not a timestamp a ledger month can be read from`);
    }
    return match[1];
}

/** `<root>/state/sessions/2026-11.jsonl`. */
export function ledgerPathFor({ repoRoot, when }) {
    if (typeof repoRoot !== 'string' || repoRoot.trim() === '') {
        throw new LedgerError('a ledger needs the repository root it lives under');
    }
    return join(repoRoot, LEDGER_DIR, `${monthOf(when)}.jsonl`);
}

/*
 * The fields, in order, and an ALLOWLIST rather than a shape -- the same
 * bargain forge/game-json.js's GAME_JSON_KEYS strikes. A caller that passes
 * something not on this list has it dropped rather than written, so the file
 * cannot grow a field nothing reads and everything has to keep parsing.
 */
export const LEDGER_FIELDS = [
    'at', 'kind', 'owner', 'repo', 'plan', 'milestone',
    'costUsd', 'tokens', 'turns', 'pullRequest', 'outcome',
    /*
     * ADDED IN PROMPT 44 for `kind: 'local'`, where the agent ran on the
     * user's own machine and the only thing this server did was hand over a
     * scaffold and compile what came back. A local run has a slug and a
     * console and no repository, plan, milestone or pull request -- so those
     * four are null for it, exactly as these two are null for a studio
     * session.
     *
     * Additive, and that is why the list is read rather than the line: every
     * line written before this reads back with both fields null, which is the
     * truth about them.
     */
    'slug', 'target',
];

/**
 * Appends one session.
 *
 * `costUsd` and `tokens` are null, never zero, when nothing was measured --
 * the invariant forge/usage.js keeps and the one this file would otherwise
 * quietly break by summing an unmeasured session as free.
 *
 * @returns {{path: string, month: string}}
 */
export function recordSession({ repoRoot, entry }) {
    if (!entry || typeof entry !== 'object') {
        throw new LedgerError('a ledger entry needs to be an object');
    }
    const at = entry.at ?? null;
    if (!at) {
        throw new LedgerError('a ledger entry needs `at`, the time the session started');
    }

    const path = ledgerPathFor({ repoRoot, when: at });
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });

    const line = {};
    for (const field of LEDGER_FIELDS) {
        line[field] = entry[field] ?? null;
    }
    appendFileSync(path, `${JSON.stringify(line)}\n`, 'utf8');
    return { path, month: monthOf(at) };
}

/**
 * Reads one month.
 *
 * A LINE THAT WILL NOT PARSE IS SKIPPED AND COUNTED, not thrown on. This file
 * is appended to by a process that can be killed mid-write, so a truncated
 * last line is a thing that happens -- and losing a month's reporting to it
 * would be a worse answer than reporting the month with one line missing and
 * saying so.
 *
 * @returns {{path: string, exists: boolean, sessions: object[], unreadable: number}}
 */
export function readMonth({ repoRoot, when }) {
    const path = ledgerPathFor({ repoRoot, when });
    if (!existsSync(path)) {
        return { path, exists: false, sessions: [], unreadable: 0 };
    }

    const text = readFileSync(path, 'utf8');
    if (Buffer.byteLength(text, 'utf8') > LEDGER_MAX_BYTES) {
        throw new LedgerError(`${path} is larger than a month of sessions should ever be`);
    }

    const sessions = [];
    let unreadable = 0;
    for (const line of text.split('\n')) {
        if (line.trim() === '') {
            continue;
        }
        try {
            sessions.push(JSON.parse(line));
        } catch {
            unreadable += 1;
        }
    }
    return { path, exists: true, sessions, unreadable };
}

/**
 * What a month cost, in cents, and how much of it is unknown.
 *
 * TWO NUMBERS, because one would be a lie. A session whose cost was never
 * measured contributes nothing to the total and is not free -- so the count of
 * unmeasured sessions travels with the total, and the caller that prints it
 * says both. The same blind spot server/queue.js names for a null `costUsd` in
 * a game record, reported here rather than left implicit.
 *
 * @returns {{cents: number, sessions: number, unmeasured: number, unreadable: number}}
 */
export function monthToDate({ repoRoot, when, kind = null }) {
    const { sessions, unreadable } = readMonth({ repoRoot, when });
    const mine = kind === null ? sessions : sessions.filter((s) => s.kind === kind);

    let cents = 0;
    let unmeasured = 0;
    for (const session of mine) {
        if (typeof session.costUsd === 'number' && Number.isFinite(session.costUsd)) {
            cents += Math.round(session.costUsd * 100);
        } else {
            unmeasured += 1;
        }
    }
    return { cents, sessions: mine.length, unmeasured, unreadable };
}

/** One line an operator reads, with both numbers in it. */
export function describeMonth({ month, cents, sessions, unmeasured, unreadable }) {
    const money = `$${(cents / 100).toFixed(2)}`;
    const parts = [`${month}: ${money} over ${sessions} studio session(s)`];
    if (unmeasured > 0) {
        parts.push(`${unmeasured} of them with no cost measured, so the total is a floor`);
    }
    if (unreadable > 0) {
        parts.push(`${unreadable} ledger line(s) could not be read`);
    }
    return parts.join('; ');
}
