/*
 * repo-task.js -- one agent task in somebody else's repository.
 *
 * Clone, branch, run the agent, commit, push, open a pull request. The order
 * matters and so does what happens between the steps, which is what this file
 * is: forge/git.js holds the git operations and the branch rule,
 * server/github-api.js holds the API calls, and this decides the sequence and
 * what counts as a reason to stop.
 *
 * NOT A BRANCH INSIDE run.js. That file is 620 lines of game: match a
 * template, scaffold it, build for a console, draw an icon, package a zip.
 * A repository task shares none of it and all of the agent plumbing. Folding
 * this in would push run.js past the repo's 500-line limit in order to express
 * a pipeline it does not have.
 *
 * ------------------------------------------------------------- what it refuses
 *
 * The failures here are other people's repositories, so each one stops the task
 * rather than warning and continuing:
 *
 *   - a repo the token cannot push to. Checked BEFORE the agent runs, because
 *     the alternative is spending a few dollars of model time and then failing
 *     at the push, a long way from the click that caused it.
 *   - a default branch the remote will not name. forge/git.js refuses to
 *     commit when it cannot tell, rather than guessing "main".
 *   - an agent session that changed nothing. There is no pull request to open,
 *     and opening an empty one would be noise in somebody's repository. Said
 *     plainly in the result instead.
 *
 * -------------------------------------------------- the log, and the PR body
 *
 * The prompt asks for the session log in the pull request description. Two
 * things follow that are easy to get wrong.
 *
 * The log is markdown, rendered by GitHub, and it quotes the user's own task
 * prompt. forge/log.js records the bug this causes: a prompt containing a
 * newline followed by `# text` ends an inline code span at the first line
 * break and leaves the rest at column zero, rendering a real HEADING inside
 * what was supposed to be quoted text. Backticks alone are not enough --
 * newlines have to be collapsed. That lesson is reused here even though the
 * code is not, because this body goes somewhere more public than a file in
 * games/.
 *
 * And it is written OUTSIDE the clone. Putting forge's bookkeeping inside
 * somebody's checkout means committing it into their repository without being
 * asked, and `git add --all` would do exactly that.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ForgeError } from './errors.js';
import { resolveInside } from './jail.js';
import {
    branchFor, checkoutNewBranch, clone, commitAll, defaultBranch, git,
    gitOrThrow, headBranch, pushBranch,
} from './git.js';
import { runClaudeViaSdk } from './agent-sdk.js';

/*
 * Derived rather than imported FROM repo-worker.js, which is an entry point:
 * it runs its own main() at import time, so importing it to read a constant
 * would spawn a session. agent-sdk.js derives WORKER_PATH the same way.
 */
const REPO_WORKER_PATH = fileURLToPath(new URL('./repo-worker.js', import.meta.url));

/*
 * Defensive truncation for the pull request body.
 *
 * 60k against GitHub's practical 65,536, leaving room for the header this file
 * adds. server/github-api.js ALSO retries on the 422, because this number is
 * from experience rather than from the API reference -- the two together mean
 * a long session costs a truncated description instead of a lost task.
 */
const MAX_PR_BODY = 60_000;

/**
 * Collapses a user string into something safe to put in one markdown line.
 *
 * See the header. This is the forge/log.js lesson, applied to a more public
 * destination.
 */
export function oneLine(text) {
    return String(text ?? '')
        .replace(/`/g, "'")
        .replace(/\s*\n\s*/g, ' ')
        .trim();
}

/**
 * Where a user's clone lives.
 *
 * `workspace/<user>/<org>/<repo>`, nested rather than flattened. The prompt
 * says `workspace/<user>/<repo>/`, and a repo is identified by `org/name` --
 * flattening that to `org-name` would let `a/b-c` and `a-b/c` collide on one
 * directory. Nested keeps them distinct and still reads as the prompt's shape.
 *
 * Every component is validated and the result is pushed through the jail, so a
 * crafted repository name cannot escape the workspace.
 */
export function cloneDirFor({ workspaceRoot, owner, fullName }) {
    if (!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(String(fullName ?? ''))) {
        throw new ForgeError(
            `"${fullName}" is not a repository name of the form owner/repo`,
        );
    }
    /* A path component, not a filename: `github:1234` carries a colon. */
    const user = String(owner ?? '').replace(/[^A-Za-z0-9._-]+/g, '-');
    if (user === '' || user === '-') {
        throw new ForgeError('that owner id has no usable characters');
    }
    const [org, name] = fullName.split('/');
    /* `.` and `..` pass the character class above but are not names. */
    for (const part of [user, org, name]) {
        if (part === '.' || part === '..') {
            throw new ForgeError(`"${part}" is not a usable directory name`);
        }
    }
    return resolveInside(
        workspaceRoot,
        join(user, org, name),
        { what: 'the clone directory' },
    );
}

/** The pull request description: what was asked, what happened, the log. */
export function pullRequestBody({ task, fullName, branch, log, cost = null, turns = null }) {
    const header = [
        `**Task:** \`${oneLine(task)}\``,
        '',
        `Opened by [Retro Forge](https://github.com/Clarke-inc/retroforge)'s agent on `
        + `\`${branch}\` in \`${fullName}\`.`,
        cost !== null || turns !== null
            ? `Session: ${turns ?? '?'} turn(s)${cost !== null ? `, $${cost.toFixed(2)}` : ''}.`
            : null,
        '',
        '**Nothing here has been reviewed by a human.** The agent was given the '
        + 'task above and write access to a checkout; it has no git tools, so '
        + 'every commit on this branch was made by Retro Forge after the session '
        + 'ended, and it never touches the default branch.',
        '',
        '---',
        '',
        '## Session log',
        '',
    ].filter((line) => line !== null).join('\n');

    const room = MAX_PR_BODY - header.length;
    if (log.length <= room) {
        return `${header}${log}`;
    }
    /* Keep the END of the log: the last turns are what explain the diff. The
     * marker says what happened so a reader is not left wondering why it
     * starts mid-sentence. */
    const note = '_The beginning of this log was trimmed to fit a pull request '
        + 'description._\n\n';
    return `${header}${note}${log.slice(-(room - note.length))}`;
}

/**
 * A checkout of `fullName` in the workspace, at the remote's default branch.
 *
 * Shared by repoTask and forge/import.js rather than written twice, because
 * the reset half below is a decision with consequences and two copies of it
 * would drift. Returns the directory and the base branch.
 *
 * @param {{workspaceRoot: string, owner: string, fullName: string,
 *          cloneUrl: string, token?: string|null, say?: Function,
 *          staleBranch?: string|null}} options
 * @returns {{dir: string, base: string}}
 */
export function prepareClone({
    workspaceRoot, owner, fullName, cloneUrl,
    token = null, say = () => {}, staleBranch = null,
}) {
    if (!cloneUrl) {
        throw new ForgeError(`GitHub did not give a clone URL for ${fullName}`);
    }
    const dir = cloneDirFor({ workspaceRoot, owner, fullName });

    if (!existsSync(join(dir, '.git'))) {
        mkdirSync(dir, { recursive: true });
        say(`cloning ${fullName}`);
        clone({ url: cloneUrl, dir, token });
    } else {
        /*
         * REUSED CLONES ARE RESET, not merely pulled.
         *
         * A previous task left this checkout on an agent branch with its
         * changes committed. Starting the next one from there would stack one
         * task's edits onto another's and attribute both to the second pull
         * request. So: fetch, then hard-reset onto the remote's default branch.
         *
         * Safe to be destructive here in a way it would never be elsewhere --
         * this directory is forge's own clone inside workspace/, not the user's
         * working copy, and everything in it came from the remote or from a
         * task that has already been pushed.
         */
        say('resetting the existing clone');
        gitOrThrow(['fetch', '--prune', 'origin'], { cwd: dir, token });
        const existing = defaultBranch(dir, { token });
        if (existing === null) {
            throw new ForgeError(
                `could not determine the default branch of ${fullName}, so the clone `
                + 'cannot be reset to a known state',
            );
        }
        gitOrThrow(['checkout', '--quiet', '--detach', `origin/${existing}`], { cwd: dir });
        gitOrThrow(['reset', '--hard', `origin/${existing}`], { cwd: dir });
        gitOrThrow(['clean', '-fdx'], { cwd: dir });
        if (staleBranch) {
            /* A stale local branch of the same name would make checkout -b fail. */
            git(['branch', '--delete', '--force', staleBranch], { cwd: dir });
        }
    }

    const base = defaultBranch(dir, { token });
    if (base === null) {
        throw new ForgeError(
            `could not determine the default branch of ${fullName}`,
        );
    }
    return { dir, base };
}

/**
 * The whole task.
 *
 * @param {object} options
 * @param {object} options.api         a server/github-api.js instance
 * @param {object} [options.deps]      injection seam for tests
 */
export async function repoTask({
    repoRoot,
    workspaceRoot,
    owner,
    fullName,
    task,
    token,
    api,
    /*
     * The agent's instructions, when the caller has something more specific to
     * say than "do this task in this repo".
     *
     * forge/import.js uses it for the PLAN.md proposal, which needs an exact
     * set of headings so that Prompt 34 can resume a project by milestone id.
     * Defaulting to taskInstructions() keeps every existing caller unchanged,
     * and the override is asserted in a test -- an option accepted and never
     * forwarded would mean the agent silently got the generic prompt and wrote
     * a PLAN.md in whatever shape it liked.
     */
    instructions = null,
    /*
     * FOUR SEAMS FOR A CALLER THAT NEEDS MORE THAN A DIFFERENT PROMPT, added
     * in Prompt 34 and all defaulting to exactly what this function did
     * before.
     *
     * A studio session is this sequence with four sentences changed: its
     * instructions cannot be written until the clone exists, because they
     * quote the repository's own PLAN.md; it has one file of its own to add to
     * the tree before the commit; and its commit subject and pull request
     * should name a milestone rather than a task.
     *
     * The alternative was for forge/studio.js to compose prepareClone,
     * checkoutNewBranch, commitAll, pushBranch and createPull itself. That
     * would have duplicated the parts worth not duplicating -- the canPush
     * refusal BEFORE any spend, and `changed: false` as a real outcome rather
     * than an error -- and the second copy is the one that would miss the next
     * fix. Four defaulted parameters leave this path byte-identical for every
     * caller that does not pass them.
     */
    beforeCommit = null,
    commitSubject = null,
    pullTitle = null,
    pullBody = null,
    /*
     * Replace this task's own remote branch if it is already there.
     *
     * Off by default. On for a re-run that has established the branch is
     * DEBRIS -- pushed by an earlier attempt that then failed before opening a
     * pull request, which is a real sequence: the push succeeded and
     * createPull hit a network error, leaving a branch nobody can advance. The
     * push uses --force-with-lease, so it still refuses if the remote moved
     * somewhere we have not seen.
     */
    force = false,
    now = () => new Date(),
    deps = {},
}) {
    const runAgent = deps.runAgent ?? defaultRunAgent;
    const say = deps.say ?? (() => {});

    if (typeof task !== 'string' || task.trim() === '') {
        throw new ForgeError('a task needs a description of what to change');
    }

    /* ---------------------------------------------------- 1. is this possible */

    const repo = await api.getRepo(fullName);
    if (!repo.canPush) {
        /*
         * Before any spend. The push is the last step of a task that costs
         * real money, and "you cannot write to that repository" is knowable
         * now.
         */
        throw new ForgeError(
            `the connected account cannot push to ${fullName}, so a pull request `
            + 'branch could not be created. Connect an account with write access, '
            + 'or pick a repository you can push to.',
        );
    }
    if (!repo.cloneUrl) {
        throw new ForgeError(`GitHub did not give a clone URL for ${fullName}`);
    }

    const branch = branchFor(task);

    /* ------------------------------------------------------ 2. a clean clone */

    const { dir, base } = prepareClone({
        workspaceRoot, owner, fullName, cloneUrl: repo.cloneUrl,
        token, say, staleBranch: branch,
    });

    checkoutNewBranch(dir, branch);
    say(`on ${branch}, from ${base}`);

    /* ------------------------------------------------------- 3. run the agent */

    const logPath = `${dir}.task-log.md`;
    const started = now();

    /*
     * A FUNCTION when the instructions depend on the checkout. A studio
     * session's prompt quotes the repository's PLAN.md, which does not exist
     * until prepareClone has run -- so a string could not carry it.
     */
    const resolvedInstructions = typeof instructions === 'function'
        ? instructions({ dir, base, branch })
        : instructions ?? taskInstructions({ task, fullName, base, branch });

    const session = await runAgent({
        cwd: dir,
        repoRoot,
        instructions: resolvedInstructions,
        task,
    });

    /*
     * The log lives beside the clone, never inside it. See the header: `git
     * add --all` would otherwise commit forge's own bookkeeping into
     * somebody's repository.
     */
    writeFileSync(logPath, sessionLog({
        task, fullName, branch, base, started, finished: now(), session,
    }));

    if (session.isError) {
        throw new ForgeError(
            `the agent session failed: ${oneLine(session.output ?? 'no output')}`,
        );
    }

    /* -------------------------------------------- 4. commit, push, pull request */

    /*
     * The caller's own last edit, INSIDE the tree and before the commit, which
     * is the only point at which a file of forge's can legitimately be added
     * to somebody's branch. A studio session marks its milestone in PLAN.md
     * here, so the status the next session reads arrives in the same pull
     * request as the work it describes -- not as a second commit nobody
     * reviewed.
     *
     * Deliberately not a place to write forge's bookkeeping: the session log
     * and the project memory both live beside the clone, for the `git add
     * --all` reason the header gives.
     */
    if (beforeCommit) {
        beforeCommit({ dir, base, branch, session });
    }

    const committed = commitAll(dir, commitSubject ?? commitMessage({ task }), {
        expectedBranch: branch,
        token,
    });

    if (!committed.committed) {
        /*
         * A real outcome, not an error. The agent read the repository and
         * concluded there was nothing to change, or it failed to make the edit
         * it intended. Either way there is no diff, and a pull request with no
         * commits cannot be opened (GitHub answers 422) -- nor should it be.
         */
        return {
            ok: false,
            changed: false,
            branch,
            base,
            logPath,
            pullRequest: null,
            message: 'The agent finished without changing any files, so there is '
                + 'nothing to open a pull request for.',
        };
    }

    pushBranch(dir, branch, { token, force });
    say(`pushed ${branch}`);

    const log = readFileSync(logPath, 'utf8');
    const pullRequest = await api.createPull({
        fullName,
        title: oneLine(pullTitle ?? task).slice(0, 72),
        head: branch,
        base,
        body: pullBody
            ? pullBody({ fullName, branch, base, log, session })
            : pullRequestBody({
                task,
                fullName,
                branch,
                log,
                cost: typeof session.costUsd === 'number' ? session.costUsd : null,
                turns: typeof session.turns === 'number' ? session.turns : null,
            }),
    });

    return {
        ok: true,
        changed: true,
        branch,
        base,
        sha: committed.sha,
        logPath,
        pullRequest,
        message: `Opened ${pullRequest.url}`,
    };
}

/** What the agent is told. */
function taskInstructions({ task, fullName, base, branch }) {
    return [
        `You are working in a checkout of ${fullName}, on the branch ${branch}.`,
        '',
        'The task:',
        '',
        task,
        '',
        'How this works:',
        '',
        `- Read before you write. This is somebody's real project and ${base} is `
        + 'their default branch; a human will review your work as a pull request.',
        '- You have read_file, write_file and list_files, scoped to this checkout.',
        '- There is no build step and no git. Retro Forge commits and opens the '
        + 'pull request after you finish; you cannot and need not run git.',
        '- Make the smallest change that does the task. Do not reformat files you '
        + 'were not asked to touch, and do not add dependencies.',
        '- Call done() with a short description of what you changed when finished.',
    ].join('\n');
}

function commitMessage({ task }) {
    /*
     * The subject is the task; the body says what made the commit. No
     * Co-Authored-By trailer -- that is this repository's rule, and putting
     * one in somebody else's history on their behalf is not ours to decide.
     */
    return `${oneLine(task).slice(0, 72)}\n\n`
        + 'Made by the Retro Forge agent from the task above.\n'
        + 'Not reviewed by a human. See the pull request description for the '
        + 'session log.\n';
}

/** The markdown that becomes the pull request description. */
function sessionLog({ task, fullName, branch, base, started, finished, session }) {
    const lines = [
        `- **Repository:** \`${fullName}\``,
        `- **Branch:** \`${branch}\` onto \`${base}\``,
        `- **Started:** ${started.toISOString()}`,
        `- **Finished:** ${finished.toISOString()}`,
        session.turns !== undefined ? `- **Turns:** ${session.turns}` : null,
        typeof session.costUsd === 'number'
            ? `- **Cost:** $${session.costUsd.toFixed(4)}` : null,
        session.sessionId ? `- **Session:** \`${session.sessionId}\`` : null,
        '',
        '### What the agent did',
        '',
    ].filter((line) => line !== null);

    for (const call of session.toolCalls ?? []) {
        lines.push(`- \`${call.tool}\` ${call.ok ? '' : '**failed** '}`
            + `${call.detail ? `-- ${oneLine(call.detail)}` : ''}`.trim());
    }
    if ((session.toolCalls ?? []).length === 0) {
        lines.push('- (no tool calls recorded)');
    }

    lines.push('', '### What it said', '');
    lines.push('```');
    /* Fenced, and the fence is what makes arbitrary model output safe to
     * embed: a stray `#` inside a fence is a hash, not a heading. */
    lines.push(String(session.output ?? '(no output)').replace(/```/g, "'''"));
    lines.push('```');

    return `${lines.join('\n')}\n`;
}

/** The real agent, through the repository worker. */
function defaultRunAgent({ cwd, repoRoot, instructions }) {
    return runClaudeViaSdk({
        cwd,
        instructions,
        repoRoot,
        /* No read roots: a task in a user's repository has no business reading
         * Retro Forge's own templates. */
        readRoots: [],
        buildBudget: 0,
        workerPath: REPO_WORKER_PATH,
    });
}
