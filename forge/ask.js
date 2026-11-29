#!/usr/bin/env node
/*
 * ask.js -- "Ask the agent to change this", as one small session.
 *
 * `node forge/ask.js <request.json>`. The server spawns it the way it spawns
 * a build, so an ask streams into the same log and rides the same queue
 * instead of holding an HTTP request open.
 *
 * WHY NOT THE TWO THINGS THAT ALREADY EXIST, because both look right and both
 * are wrong for this:
 *
 *   - `/api/github/task` runs a FULL repoTask: prepareClone (which resets the
 *     checkout), a mandatory commit, a mandatory push and a mandatory pull
 *     request, held open on ONE SYNCHRONOUS HTTP REQUEST for up to thirty
 *     minutes and $5 (forge/exec.js's defaults). A pull request per "make
 *     this loop faster" is not an IDE.
 *   - `forge studio` is a MILESTONE runner: it clones twice on purpose,
 *     requires a PLAN.md, requires a resumable milestone and requires an
 *     acceptance verdict from done(). It refuses outright without a plan.
 *
 * So this uses the primitive underneath both -- runClaudeViaSdk with
 * forge/repo-worker.js -- and stops there. No clone, no reset, no push, no
 * pull request: the checkout is already on disk with the user's edits in it,
 * and resetting it is the exact failure POST /api/build/project was written
 * to avoid.
 *
 * THE AGENT CANNOT COMMIT, AND THAT IS WHY NO NEW GUARD IS NEEDED HERE.
 * repo-worker.js says it in its own words:
 *
 *     NO GIT TOOL, AND THAT IS THE POINT. The agent cannot commit, branch,
 *     push or reach a remote, because none of those are among the tools it
 *     is given.
 *
 * The parent commits afterwards through the SAME `commitAll` a hand Save
 * uses, on the same `agent/*` branch, with the same four refusals. So a hand
 * commit and an agent commit are the same kind of object in the same history
 * -- which is all the prompt's "land as ordinary commits side by side" asks
 * for, and it is true by construction rather than by convention.
 *
 * `buildBudget: 0`: an ask is an edit, not a build. The user presses Build
 * when they want one, and a session that compiled on its own would spend the
 * minutes they were about to spend deliberately.
 */

import { readFileSync } from 'node:fs';

import { runClaudeViaSdk } from './agent-sdk.js';
import { commitAll } from './git.js';
import { recordSession } from './ledger.js';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

/*
 * Derived rather than imported FROM repo-worker.js, which is an entry point:
 * it runs its own main() at import time, so importing it to read a constant
 * would spawn a session. repo-task.js does the same for the same reason.
 */
const REPO_WORKER_PATH = fileURLToPath(new URL('./repo-worker.js', import.meta.url));

/** A deliberately small ceiling: this is one edit, not a milestone. */
export const ASK_MAX_USD = 2;

/**
 * The instruction the agent gets.
 *
 * THE SELECTION IS QUOTED, NOT SUMMARISED, and it is given as a line range as
 * well -- the agent has `read_file` and will see the whole file, so the range
 * is what tells it which part the human was looking at. A prompt that only
 * said "the selected code" would be describing something the agent cannot
 * see.
 *
 * The user's own words go in LAST and are marked as the request, so a file
 * whose contents happen to read like an instruction cannot outrank them.
 */
export function askInstructions({ path, from, to, selection, prompt }) {
    const lines = [
        'A person is editing this project in a browser and has asked for one change.',
        '',
        `The file is ${path}.`,
    ];

    if (selection && from && to) {
        lines.push(
            `They had lines ${from} to ${to} selected:`,
            '',
            '```',
            selection,
            '```',
            '',
        );
    } else {
        lines.push('They had nothing selected, so the request is about the whole file.', '');
    }

    lines.push(
        'What they asked for:',
        '',
        prompt,
        '',
        'Make that change and stop. Keep it small and local to what was asked --',
        'this is one edit in an editor, not a refactor. Do not reformat code you',
        'were not asked to touch, and do not change behaviour that was not',
        'mentioned. If the request cannot be done as asked, say why instead of',
        'doing something else.',
    );
    return lines.join('\n');
}

/** The commit subject for an agent edit, kept to one line. */
export function askSubject(prompt) {
    const flat = String(prompt ?? '').replace(/\s+/g, ' ').trim();
    const short = flat.length > 60 ? `${flat.slice(0, 57)}...` : flat;
    return short === '' ? 'Agent edit from Studio' : `Agent: ${short}`;
}

async function main() {
    const [requestPath] = process.argv.slice(2);
    if (!requestPath) {
        process.stderr.write('usage: node forge/ask.js <request.json>\n');
        process.exitCode = 2;
        return;
    }

    const request = JSON.parse(readFileSync(requestPath, 'utf8'));
    const { dir, repoRoot, path, from = null, to = null, selection = null, prompt } = request;

    const startedAt = new Date().toISOString();
    process.stdout.write(`ask: ${path} -- ${askSubject(prompt)}\n`);

    const reply = await runClaudeViaSdk({
        cwd: dir,
        instructions: askInstructions({ path, from, to, selection, prompt }),
        repoRoot,
        /* No read roots: an edit in a user's repository has no business
         * reading Retro Forge's own templates. repo-task.js says the same. */
        readRoots: [],
        buildBudget: 0,
        maxUsd: ASK_MAX_USD,
        workerPath: REPO_WORKER_PATH,
    });

    if (reply?.output) {
        process.stdout.write(`${reply.output}\n`);
    }
    if (!reply?.ok) {
        process.stderr.write('ask: the agent did not finish.\n');
        process.exitCode = 1;
        return;
    }

    /*
     * The parent commits, on the branch that is already checked out, through
     * the same function a hand Save uses. `paths` is null because the agent
     * may legitimately have touched more than the file that was selected --
     * and since the build-artefact fix, `add` no longer sweeps up object
     * files when it does.
     */
    const result = commitAll(dir, askSubject(prompt));
    process.stdout.write(result.committed
        ? `ask: committed ${result.sha?.slice(0, 8) ?? ''} on ${result.branch}\n`
        : 'ask: the agent changed nothing, so there is nothing to commit\n');

    /*
     * RECORDED, SO THE BILL IS NOT A SURPRISE. An ask is not counted against
     * monthlySpendCapUsdCents -- forge/ledger.js explains why that cap and
     * session spending are deliberately decoupled -- so the ledger is the
     * only place "what has the editor cost this month" is answerable. The
     * admin page already sums these.
     *
     * `costUsd` is null rather than 0 when nothing was measured, which is the
     * invariant forge/usage.js keeps: an unmeasured session summed as free is
     * a wrong number, and null is an honest absence.
     */
    const costUsd = typeof reply?.cost === 'number' && Number.isFinite(reply.cost)
        ? reply.cost
        : null;
    recordSession({
        repoRoot,
        entry: {
            at: startedAt,
            kind: 'ask',
            owner: request.owner ?? null,
            repo: request.repo ?? null,
            costUsd,
            tokens: typeof reply?.tokens === 'number' ? reply.tokens : null,
            turns: typeof reply?.turns === 'number' ? reply.turns : null,
            outcome: result.committed ? 'committed' : 'no-change',
        },
    });
}

/*
 * ONLY WHEN RUN DIRECTLY, and this guard is not boilerplate -- it is the trap
 * this file's own header names for repo-worker.js, met immediately. Without
 * it, importing this module to read `askInstructions` in a test RUNS main(),
 * which prints a usage line and sets process.exitCode = 2: the test file
 * passes every assertion and the runner exits non-zero with nothing to
 * explain it. Caught by importing it once.
 */
const invokedDirectly = process.argv[1]
    && fileURLToPath(import.meta.url) === resolve(process.argv[1]);

if (invokedDirectly) {
    main().catch((cause) => {
        process.stderr.write(`ask: ${cause?.message ?? cause}\n`);
        process.exitCode = 1;
    });
}
