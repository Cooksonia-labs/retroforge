/*
 * studio-projects.js -- what this owner has worked on, and when.
 *
 * SPLIT OUT OF studio.js, which was at 476 lines against the repo's ~500
 * guideline before Prompt 47 added file reading and writing to it. This half
 * is the natural seam: it answers two questions about the WORKSPACE -- which
 * clones exist and which sessions have run -- and knows nothing about routes,
 * requests or authentication. studio.js keeps the HTTP.
 *
 * Nothing here is new. The functions are moved verbatim; their callers and
 * their tests are unchanged.
 */

import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { ledgerPathFor, readMonth } from '../forge/ledger.js';
import { cloneDirFor } from '../forge/repo-task.js';

/*
 * How many month files back to read when answering "this project's sessions".
 * The ledger is one file per calendar month, so a project worked on across a
 * year has twelve. Twelve is read rather than all of them because the panel
 * shows recent history and an instance running for years should not re-read
 * every file to draw one strip -- and `truncated` says when that bit.
 */
export const SESSION_MONTHS = 12;

/**
 * Every clone this owner has, newest first.
 *
 * THE ONLY WAY TO FIND A PROJECT WITHOUT A TOKEN. /api/github/repos lists what
 * a GitHub token can push to, which needs the connection this deliberately
 * does not. A clone on disk is the other half of the same question -- what has
 * actually been worked on here -- and it is the half that still answers when
 * nothing is configured.
 */
export function listStudioProjects({ repoRoot, owner }) {
    const root = join(repoRoot, 'workspace');
    let ownerDir;
    try {
        ownerDir = cloneDirFor({ workspaceRoot: root, owner, fullName: 'x/y' })
            .replace(/\/x\/y$/, '');
    } catch {
        return [];
    }
    if (!existsSync(ownerDir)) {
        return [];
    }

    const found = [];
    for (const org of readdirSync(ownerDir, { withFileTypes: true })) {
        if (!org.isDirectory()) {
            continue;
        }
        const orgDir = join(ownerDir, org.name);
        for (const name of readdirSync(orgDir, { withFileTypes: true })) {
            /*
             * Directories only. The siblings of a clone -- `<repo>.memory.md`
             * and `<repo>.task-log.md` -- live in this same folder by design,
             * and listing them as projects would offer somebody a repository
             * called "night-courier.memory.md".
             */
            if (!name.isDirectory()) {
                continue;
            }
            const dir = join(orgDir, name.name);
            found.push({
                repo: `${org.name}/${name.name}`,
                /* A clone is a git checkout; a bare directory that happens to
                 * be here is not, and saying so beats pretending. */
                cloned: existsSync(join(dir, '.git')),
                updatedAt: safeMtime(dir),
            });
        }
    }

    return found.sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')));
}

export function safeMtime(path) {
    try {
        return statSync(path).mtime.toISOString();
    } catch {
        return null;
    }
}

/**
 * The ledger rows for one repository, newest first.
 *
 * Filtered on `owner` as well as `repo`. The ledger is one file per month for
 * the whole instance, so two operators' sessions share it, and a panel keyed
 * only on the repository name would show one account's costs and pull requests
 * to another.
 */
export function studioSessions({ repoRoot, owner, repo, now = () => new Date() }) {
    const dir = dirname(ledgerPathFor({ repoRoot, when: now().toISOString() }));
    if (!existsSync(dir)) {
        return { sessions: [], unreadable: 0, months: 0, truncated: false };
    }

    const months = readdirSync(dir)
        .filter((name) => name.endsWith('.jsonl'))
        .sort()
        .reverse();

    const sessions = [];
    let unreadable = 0;
    for (const month of months.slice(0, SESSION_MONTHS)) {
        /* readMonth takes a date, not a filename, and skips-and-counts a line
         * that will not parse -- which is the right behaviour for a file an
         * appending process can be killed in the middle of. */
        const when = `${month.replace(/\.jsonl$/, '')}-01T00:00:00.000Z`;
        const read = readMonth({ repoRoot, when });
        unreadable += read.unreadable;
        for (const row of read.sessions) {
            if (row?.repo === repo && row?.owner === owner) {
                sessions.push(row);
            }
        }
    }

    sessions.sort((a, b) => String(b?.at ?? '').localeCompare(String(a?.at ?? '')));
    return {
        sessions,
        unreadable,
        months: Math.min(months.length, SESSION_MONTHS),
        truncated: months.length > SESSION_MONTHS,
    };
}
