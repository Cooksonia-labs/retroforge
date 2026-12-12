/*
 * studio.js -- one studio session: resume a milestone, end in a pull request.
 *
 *     node forge/cli.js studio <owner/repo> --milestone M3
 *
 * The sequence, and the three places it differs from a Prompt 32 repository
 * task:
 *
 *   1. clone, and READ THE PLAN. The milestone is in the repository, so the
 *      repository has to be there before the session can even be described.
 *   2. read the project memory, which is NOT in the repository, and build the
 *      instructions from both.
 *   3. run the agent (forge/repo-task.js does the git dance around it).
 *   4. mark the milestone in PLAN.md from the agent's own verdict, inside the
 *      commit, so the status the next session reads arrives in the same pull
 *      request as the work it describes.
 *   5. append one entry to the project memory: the paragraph, the notes, the
 *      pull request and what it cost.
 *
 * THE CLONE HAPPENS TWICE AND THAT IS DELIBERATE. prepareClone runs here to
 * get the plan, and again inside repoTask to put the branch on a clean tree.
 * The second is a fetch and a reset over a checkout that already exists, which
 * is cheap and is exactly what makes a re-run safe; the alternative was to
 * hand repoTask a tree this file had already modified, and then neither of us
 * would own the state the agent starts from.
 *
 * STEP 5 HAPPENS WHATEVER HAPPENED. A session that failed, or finished without
 * changing a file, still recorded notes and still cost money -- and "we tried
 * M3 and the agent changed nothing" is precisely what the next session needs to
 * be told. So the agent's session object is captured through the runAgent seam
 * rather than read off repoTask's return value, which a thrown session never
 * produces.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { runClaudeViaSdk } from './agent-sdk.js';
import { ForgeError } from './errors.js';
import { STUDIO_PROMPT_PATH } from './exec.js';
import { hasChanges } from './git.js';
import { describeMonth, monthOf, monthToDate, recordSession } from './ledger.js';
import { PLAN_FILE, classifySource } from './import.js';
import {
    appendEntry,
    displayPath,
    memoryPathFor,
    nextSessionNumber,
    readMemory,
} from './memory.js';
import {
    assertResumable,
    markMilestoneStatus,
    milestoneById,
    nextOpenMilestone,
    parsePlan,
    planWarnings,
} from './plan.js';
import { cloneDirFor, oneLine, prepareClone, repoTask } from './repo-task.js';
import { buildStudioInstructions } from './studio-instructions.js';
import { hardwareNotes, milestonePullBody, summaryFor } from './studio-report.js';

export class StudioError extends ForgeError {}

/*
 * $14 and ninety minutes, where a forge gets $5 and thirty.
 *
 * Not picked: a measured reskin cost $5.17 over 47 turns and died on the $5
 * cap, and a milestone is a larger unit of work than a reskin by design --
 * "three to six milestones" over a project the plan describes in months. Turns
 * are uncapped on both agent paths by explicit choice, so these two numbers are
 * the only things bounding a session, and the lower pair would stop one in the
 * middle often enough to make long-project mode useless.
 *
 * FORGE_STUDIO_MAX_USD and FORGE_STUDIO_TIMEOUT_MS override them. They are
 * separate from FORGE_MAX_USD on purpose: somebody who lowered the forge's cap
 * to keep a public instance cheap has said nothing about what their own
 * milestone may spend.
 */
export const DEFAULT_STUDIO_MAX_USD = 14;
export const DEFAULT_STUDIO_TIMEOUT_MS = 90 * 60 * 1000;

/*
 * SIX BUILDS, where a repository task gets ZERO and a forge gets four.
 *
 * Zero is right for a Prompt 32 task -- "change this one thing in my repo" is
 * an edit, and the parent builds afterwards. It is wrong here: a studio session
 * writes a module of console C against a cross compiler it cannot see the
 * output of any other way, and CLAUDE.md's "never let a session end with a
 * broken build" is unmeetable by an agent that cannot compile.
 *
 * Six rather than the forge's MAX_REPAIR_ATTEMPTS + 1 = 4, because the forge's
 * four are for repairing a reskin of a template that already compiled, and a
 * milestone starts from source it is adding to. It is a judgement rather than a
 * measurement, and the knob is FORGE_STUDIO_BUILDS.
 */
export const DEFAULT_STUDIO_BUILDS = 6;
/*
 * Prompt 57: play-tests per session. More than builds, because a play-test of
 * a stealth game is seconds and the loop it serves -- change, play, read, fix
 * -- needs several turns to converge; still capped, because nothing else
 * stops an agent that cannot fix a failure from playing forever.
 */
export const DEFAULT_STUDIO_PLAYTESTS = 8;

const STUDIO_WORKER_PATH = fileURLToPath(new URL('./studio-worker.js', import.meta.url));

/** `done` when the agent met its acceptance line, and the honest word when not. */
export const STATUS_DONE = 'done';
export const STATUS_IN_PROGRESS = 'in progress';

function numberOr(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : fallback;
}

/**
 * The branch, and the task name it comes from.
 *
 * FIXED FOR A MILESTONE, so a re-run lands on the same branch and can
 * recognise its own previous attempt -- the same reasoning forge/import.js
 * gives for pinning `propose plan` rather than generating it. The title is in
 * there because `agent/m3` tells a reviewer nothing, and it is slugified by
 * forge/git.js's branchFor() through git's own check-ref-format.
 */
export function taskNameFor(milestone) {
    return oneLine(`${milestone.id} ${milestone.title}`).trim() || milestone.id;
}

/**
 * Reads the plan out of a checkout and picks the milestone to work on.
 *
 * Separated from the session so it can be tested against a directory with no
 * network, no agent and no credential -- which is where every refusal in it
 * lives.
 *
 * @returns {{plan: object, milestone: object, planPath: string, warnings: string[]}}
 */
export function resolveMilestone({ dir, planPath = PLAN_FILE, milestone = null }) {
    const abs = join(dir, planPath);
    if (!existsSync(abs)) {
        throw new StudioError(
            `${planPath} is not in this repository, so there is no milestone to resume. `
            + '`forge import <owner/repo>` asks the agent to propose one as a pull request.',
        );
    }

    const plan = parsePlan(readFileSync(abs, 'utf8'), { source: planPath });
    const warnings = planWarnings(plan);

    const chosen = milestone === null
        ? nextOpenMilestone(plan)
        : milestoneById(plan, milestone);

    if (!chosen) {
        /*
         * Every milestone is marked done. A refusal rather than a guess:
         * picking one to redo would be this program deciding the project is not
         * finished when its plan says it is.
         */
        throw new StudioError(
            `every milestone in ${planPath} is marked done (`
            + `${plan.milestones.map((m) => m.id).join(', ')}). Add a milestone, or `
            + 'name one with --milestone to reopen it.',
        );
    }

    assertResumable(chosen, { source: planPath });
    return { plan, milestone: chosen, planPath, warnings };
}

/* -------------------------------------------------------------- the session */

/**
 * One studio session, end to end.
 *
 * @param {object} options
 * @param {object} options.api   a server/github-api.js instance
 * @param {object} [options.deps] injection seam for tests
 */
export async function studioSession({
    repoRoot,
    workspaceRoot,
    owner,
    source,
    token = null,
    api = null,
    planPath = PLAN_FILE,
    memoryPath = null,
    milestone = null,
    conduct,
    headless = false,
    env = process.env,
    now = () => new Date(),
    deps = {},
    say = () => {},
    /*
     * Prompt 35: where the CHILD writes a live, tailable log of this session.
     * Null by default, so the CLI is unchanged; the server passes one so a
     * browser can watch. It goes to the worker through request.json because
     * runClaudeViaSdk uses spawnSync -- this process is asleep for the whole
     * session and cannot report a single tool call itself.
     */
    sessionLogPath = null,
}) {
    const classified = deps.classify
        ? deps.classify(source)
        : classifySource(source, { cwd: repoRoot });

    if (classified.kind === 'path') {
        /*
         * Honest rather than silent, and the same shape forge/import.js uses
         * for the same situation. A studio session ends in a pull request by
         * definition -- that is what "a PR you review, never merging itself"
         * means -- and a directory on this disk has no remote to open one on.
         */
        throw new StudioError(
            'a studio session ends in a pull request, which needs a GitHub remote. '
            + `${source} is a directory on this disk. Push it and run `
            + '`forge studio <owner/repo>`, or use `forge import <path>` to build it '
            + 'where it is.',
        );
    }

    const { fullName } = classified;
    if (!api) {
        throw new StudioError(
            `a studio session on ${fullName} needs a connected GitHub account. Connect `
            + 'one with `/github/connect`, or set RETROFORGE_TOKEN_KEY and connect from '
            + 'the command line.',
        );
    }

    /* ------------------------------------------- 1. the clone, and the plan */

    const repo = await api.getRepo(fullName);
    const makeClone = deps.prepareClone ?? prepareClone;
    const { dir } = makeClone({
        workspaceRoot, owner, fullName, cloneUrl: repo.cloneUrl, token, say,
    });

    const resolved = (deps.resolveMilestone ?? resolveMilestone)({
        dir, planPath, milestone,
    });
    const { plan, milestone: chosen, warnings } = resolved;

    say(`${planPath}: resuming ${chosen.id} -- ${chosen.title}`);
    for (const warning of warnings) {
        /* Said, never thrown. See planWarnings: none of these stops one
         * milestone from being workable. */
        say(`note: ${warning}`);
    }

    /* ---------------------------------------------------- 2. the memory file */

    const resolvedMemoryPath = memoryPath
        ?? memoryPathFor({ cloneDir: cloneDirFor({ workspaceRoot, owner, fullName }), planPath });
    const memory = readMemory(resolvedMemoryPath);

    say(memory.exists
        ? `memory: ${memory.entries.length} earlier entr${memory.entries.length === 1 ? 'y' : 'ies'}`
            + ` in ${displayPath(resolvedMemoryPath, repoRoot)}`
        : `memory: none yet; this is session 1. It will be written to `
            + `${displayPath(resolvedMemoryPath, repoRoot)}`);

    const sessionNumber = nextSessionNumber(memory);

    /* ------------------------------------- 3. the session, around which repoTask */

    /*
     * THE STUDIO WORKER, AND THE CAPTURE, in one place.
     *
     * forge/repo-task.js's own runAgent points at repo-worker.js, which has no
     * record_note -- so a studio session run through it would finish, open a
     * pull request, and record nothing. Supplying the worker here is not an
     * optimisation; it is the whole pipeline.
     *
     * And the session object is kept in a closure rather than read off
     * repoTask's return value, because repoTask THROWS on a failed session and
     * a thrown session has no return value -- while still having recorded notes
     * and still having cost money. Step 5 has to run for it.
     */
    let captured = null;
    const maxUsd = numberOr(env.FORGE_STUDIO_MAX_USD, DEFAULT_STUDIO_MAX_USD);
    const timeoutMs = numberOr(env.FORGE_STUDIO_TIMEOUT_MS, DEFAULT_STUDIO_TIMEOUT_MS);
    const buildBudget = numberOr(env.FORGE_STUDIO_BUILDS, DEFAULT_STUDIO_BUILDS);
    const playtestBudget = numberOr(env.FORGE_STUDIO_PLAYTESTS, DEFAULT_STUDIO_PLAYTESTS);

    const driveAgent = deps.runAgent ?? (({ cwd, repoRoot: root, instructions }) =>
        runClaudeViaSdk({
            cwd,
            instructions,
            repoRoot: root,
            /* No read roots: a session in a user's repository has no business
             * reading Quovel's own templates -- and on a studio session in
             * THIS repository, the templates are already in the checkout. */
            readRoots: [],
            buildBudget,
            playtestBudget,
            workerPath: STUDIO_WORKER_PATH,
            /* The studio prompt, not the game one. See STUDIO_PROMPT_PATH in
             * forge/exec.js for why they are separate files. */
            systemPromptPath: STUDIO_PROMPT_PATH,
            maxUsd,
            timeoutMs,
            env,
            sessionLogPath,
        }));

    /*
     * WRAPPED, so the capture happens for an injected runAgent too. Capturing
     * only inside the default meant a failed session recorded nothing in every
     * test -- and tests are the only place the default is not used, which is
     * exactly the shape of bug that ships.
     */
    const runAgent = async (args) => {
        const result = await driveAgent(args);
        captured = result;
        return result;
    };

    const task = taskNameFor(chosen);
    const started = now();
    let outcome = null;
    let failure = null;

    try {
        outcome = await repoTask({
            repoRoot,
            workspaceRoot,
            owner,
            fullName,
            task,
            token,
            api,
            force: Boolean(deps.force),
            now,
            instructions: ({ base, branch }) => buildStudioInstructions({
                fullName,
                branch,
                base,
                planPath,
                plan,
                milestone: chosen,
                memory,
                conduct,
                sessionNumber,
                headless,
            }),
            /*
             * THE MILESTONE IS MARKED FROM THE AGENT'S OWN VERDICT, inside the
             * commit. `done` only when it said the acceptance was met; the
             * honest word otherwise, and never nothing -- an absent status
             * means untouched, so a milestone somebody spent a session and real
             * money on would read as work nobody had started.
             */
            beforeCommit: ({ dir: cloneDir, session }) => {
                /*
                 * NOTHING CHANGED MEANS NOTHING TO MARK. Without this the
                 * status line is itself the diff, so a session whose agent
                 * wrote no files still commits, pushes and opens a pull
                 * request -- one that ticks a milestone off and contains no
                 * work. repoTask's `changed: false` outcome exists for exactly
                 * this case and this would hide it.
                 */
                if (!hasChanges(cloneDir)) {
                    say('the agent changed no files, so the milestone is left as it was');
                    return;
                }
                const planFile = join(cloneDir, planPath);
                if (!existsSync(planFile)) {
                    /* The agent was told not to edit PLAN.md. If it deleted it
                     * anyway, say so rather than recreating a file nobody
                     * reviewed. */
                    say(`warning: ${planPath} is gone from the branch; no status written`);
                    return;
                }
                const status = session.acceptanceMet === true
                    ? STATUS_DONE
                    : STATUS_IN_PROGRESS;
                const marked = markMilestoneStatus(
                    readFileSync(planFile, 'utf8'), chosen.id, status, { source: planPath },
                );
                if (marked.changed) {
                    writeFileSync(planFile, marked.markdown);
                    say(`${planPath}: ${chosen.id} marked ${status}`);
                }
            },
            commitSubject: `${chosen.id}: ${chosen.title}`,
            pullTitle: `${chosen.id} — ${chosen.title}`,
            pullBody: ({ base, branch, log, session }) => milestonePullBody({
                plan,
                milestone: chosen,
                fullName,
                branch,
                base,
                log,
                session,
                acceptanceMet: session.acceptanceMet,
                hardware: hardwareNotes(memory),
            }),
            deps: { runAgent, say: deps.say },
        });
    } catch (error) {
        failure = error;
    }

    /* ------------------------------------------------- 5. the memory entry */

    const session = captured ?? outcome?.session ?? null;
    const notes = session?.notes ?? [];
    const costUsd = typeof session?.costUsd === 'number' ? session.costUsd : null;
    const turns = typeof session?.turns === 'number' ? session.turns : null;

    const written = appendEntry(resolvedMemoryPath, {
        kind: 'session',
        ref: `${sessionNumber} — ${chosen.id}`,
        when: started.toISOString(),
        summary: summaryFor({ session, outcome, failure, milestone: chosen }),
        notes,
        pullRequest: outcome?.pullRequest?.url ?? null,
        costUsd,
        turns,
    }, { project: plan.title ?? fullName });

    say(`memory: session ${sessionNumber} appended to ${displayPath(written.path, repoRoot)}`);

    /*
     * THE LEDGER, and then the month's total said out loud.
     *
     * Deliberately NOT fed into server/queue.js's monthly cap -- see
     * forge/ledger.js for why that is a product decision this prompt was not
     * asked to make. What it does buy is that "what has this instance spent on
     * studio this month" has an answer at all, and an unanswerable question is
     * how a bill becomes a surprise.
     */
    recordSession({
        repoRoot,
        entry: {
            at: started.toISOString(),
            kind: 'studio',
            owner,
            repo: fullName,
            plan: planPath,
            milestone: chosen.id,
            costUsd,
            tokens: typeof session?.tokens === 'number' ? session.tokens : null,
            turns,
            pullRequest: outcome?.pullRequest?.url ?? null,
            outcome: failure ? 'failed' : (outcome?.changed === false ? 'no-change' : 'opened'),
        },
    });
    say(`spend: ${describeMonth({
        month: monthOf(started),
        ...monthToDate({ repoRoot, when: started, kind: 'studio' }),
    })}`);
    if (notes.length === 0) {
        /*
         * Worth saying. A session that recorded nothing is the one that makes
         * the next one start over, and it is invisible otherwise -- the pull
         * request looks the same either way.
         */
        say(headless
            ? 'note: the headless path has no note-taking tool, so only the paragraph carried'
            : 'note: this session recorded no notes, so the next one learns only the paragraph');
    }

    if (failure) {
        throw failure;
    }

    return {
        ...outcome,
        milestone: chosen.id,
        sessionNumber,
        memoryPath: written.path,
        acceptanceMet: session?.acceptanceMet ?? null,
        notes,
        maxUsd,
        buildBudget,
    };
}
