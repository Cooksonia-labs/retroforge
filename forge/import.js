/*
 * import.js -- make somebody else's homebrew project buildable.
 *
 * Prompt 32 could clone a repository and edit files in it; it could not build
 * what it cloned, and its `run_build` said so in as many words. This is the
 * piece that removes that refusal: detect the toolchain, hand the right target
 * to the one build entry point, run the repo's own make, and check the artefact
 * with the oracle that console already has.
 *
 * Almost none of this is new machinery. `toolchain/build.sh` already maps five
 * targets to five images, already mounts a directory from outside this repo,
 * and already finds the produced artefact without being told its name.
 * `forge/toolchain-detect.js` supplies the one argument it cannot guess. What
 * is left for this file is the SEQUENCE, and the two places where the sequence
 * has to make a judgement.
 *
 * -------------------------------------------------- judgement 1: what is this?
 *
 * `forge import <thing>` takes a GitHub repository OR a local path, and
 * `owner/repo` and `templates/top-down` are the same shape of string. So the
 * order is: if it EXISTS on disk it is a path; otherwise, if it looks like
 * `owner/repo`, it is a repository; otherwise it is refused naming both
 * readings. An existing path wins because that is the answer that cannot be
 * wrong -- a directory that is really there is not a coincidence.
 *
 * A path import is the reading that makes `wii-starter` work, and that matters
 * more than it looks. Its Makefile says `SOURCES := source ../templates/common`
 * and its main.c includes `game_state.h`, `sound.h` and `text.h` from there, so
 * CLONED ON ITS OWN IT DOES NOT COMPILE. Imported by path it builds green,
 * because build.sh's in-repo mount makes `../templates/common` resolve exactly
 * as it does for a local devkitPro install. Vendoring the shared engine into a
 * standalone copy would be "zero manual config" with the manual config moved
 * somewhere a reader cannot see it.
 *
 * ------------------------------------------- judgement 2: what if there is no
 *                                             PLAN.md?
 *
 * The prompt asks the agent to read the codebase and propose one as its first
 * PR. That needs a REMOTE to open a pull request against, which a path import
 * does not have -- so a path import reports the absence and says why it cannot
 * propose, rather than failing or silently skipping. Same information, no
 * pretence.
 */

import { existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { ForgeError } from './errors.js';
import { buildGame, runScript } from './exec.js';
import { detectToolchain } from './toolchain-detect.js';
import { prepareClone } from './repo-task.js';

/**
 * "We cannot build this", which is a different answer from "it does not
 * compile" and gets its own exit code.
 *
 * The prompt asks that unknown toolchains "fail with a named reason, not a
 * crash". A named reason on stderr is half of it; the other half is that a
 * script driving `forge import` should not have to parse prose to tell a repo
 * we do not support from a repo that is broken. 2 is unsupported, 1 is a
 * failed build.
 */
export class UnknownToolchainError extends ForgeError {
    constructor(message) {
        super(message);
        this.exitCode = 2;
    }
}

/** `owner/repo`: one slash, and no path-ish characters around it. */
const REPO_SPEC = /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*$/;

/**
 * The byte-level oracle for each console's artefact.
 *
 * Reused rather than reimplemented: these are the same checkers smoke.sh runs
 * over the repo's own builds, so an imported project is held to the standard a
 * forged one is. ps1's takes the .cue, which is what build.sh reports as the
 * artefact.
 *
 * DREAMCAST IS THE ONE THAT DOES NOT FIT THIS SHAPE, and it is worth knowing
 * before trusting its result here. Every other console has one artefact;
 * that one has two -- an .elf an emulator loads and a scrambled 1ST_READ.BIN
 * a console runs -- and its oracle's real work is proving the two are the same
 * program. The call below passes ONE path, so check-dreamcast.py runs in its
 * reduced single-argument mode: it validates the ELF and says in its own
 * output that the cross-check was skipped. That is weaker than what smoke.sh
 * gets, and it is honest about being weaker rather than silently checking
 * less.
 */
export const ORACLES = {
    wii: 'scripts/check-dol.py',
    gc: 'scripts/check-dol.py',
    gba: 'scripts/check-gba.py',
    psp: 'scripts/check-pbp.py',
    ps1: 'scripts/check-psx.py',
    genesis: 'scripts/check-genesis.py',
    n64: 'scripts/check-n64.py',
    nds: 'scripts/check-nds.py',
    dreamcast: 'scripts/check-dreamcast.py',
};

/** The PLAN.md skeleton's headings. Prompt 34 addresses milestones by id. */
export const PLAN_FILE = 'PLAN.md';

/*
 * The task name, and therefore the branch.
 *
 * Fixed rather than generated, so a re-run lands on the same branch and can
 * recognise its own previous attempt. forge/git.js's branchFor() turns
 * "propose plan" into "agent/propose-plan"; both constants are here so the
 * pair cannot drift.
 */
export const PLAN_TASK = 'propose plan';
export const PLAN_BRANCH = 'agent/propose-plan';

/**
 * Is this a repository spec or a path?
 *
 * @returns {{kind: 'path', dir: string} | {kind: 'repo', fullName: string}}
 */
export function classifySource(source, { cwd = process.cwd() } = {}) {
    if (typeof source !== 'string' || source.trim() === '') {
        throw new ForgeError('import needs a repository (owner/repo) or a directory');
    }
    const raw = source.trim();

    /* An existing directory wins. See judgement 1 in the header: `owner/repo`
     * and `templates/top-down` are the same shape, and only one of them is
     * sitting on the disk. */
    const asPath = resolve(cwd, raw);
    if (existsSync(asPath) && statSync(asPath).isDirectory()) {
        return { kind: 'path', dir: asPath };
    }

    if (REPO_SPEC.test(raw)) {
        return { kind: 'repo', fullName: raw };
    }

    throw new ForgeError(
        `"${raw}" is neither a directory that exists nor a repository name of the `
        + 'form owner/repo. If you meant a local project, check the path; if you '
        + 'meant a GitHub repository, give it as owner/repo.',
    );
}

/**
 * Builds an imported project and checks its artefact.
 *
 * @returns {{target: string, marker: string, file: string, dir: string,
 *            artifactPath: string|null, oracle: {ran: boolean, ok: boolean,
 *            output: string}|null, output: string}}
 */
export function buildImported({
    repoRoot, dir, target = null, deps = {}, say = () => {},
}) {
    const detect = deps.detect ?? detectToolchain;
    const build = deps.build ?? buildGame;
    const script = deps.runScript ?? runScript;

    let chosen = target;
    let marker = `--target ${target}`;
    let file = null;
    let buildDir = dir;

    if (chosen === null) {
        const detected = detect(dir);
        if (!detected.ok) {
            /*
             * The named reason the prompt asks for, carried verbatim from the
             * detector. ForgeError, so cli.js prints one line and no stack --
             * "unknown toolchain" is an answer, not a bug in this program.
             */
            throw new UnknownToolchainError(
                `cannot tell which console ${dir} builds for.\n${detected.reason}`,
            );
        }
        ({ target: chosen, marker, file, buildDir } = detected);
        say(`detected ${chosen} from ${file} (${marker})`);
    } else {
        say(`using --target ${chosen} without detecting`);
    }

    const result = build({ gameDir: buildDir, repoRoot, target: chosen });
    if (!result.ok) {
        throw new ForgeError(
            `the build failed for ${dir} (${chosen}).\n${(result.output ?? '').trim()}`,
        );
    }

    /*
     * The artefact, checked with its own console's oracle.
     *
     * `make` exiting 0 is not proof: Prompt 39 established that PSPSDK happily
     * writes a bare ELF and exits 0 when a Makefile forgets EXTRA_TARGETS, and
     * check-gba.py exists because gbafix is a separate step. An import that
     * reported green on a file no console could load would be the same class
     * of lie.
     */
    let oracle = null;
    const oraclePath = ORACLES[chosen];
    if (oraclePath && result.artifactPath) {
        const run = script({
            command: 'python3',
            args: [oraclePath, result.artifactPath],
            cwd: repoRoot,
        });
        oracle = { ran: true, ok: run.ok, output: (run.output ?? '').trim() };
        if (!run.ok) {
            throw new ForgeError(
                `${dir} built, but its artefact did not pass ${oraclePath}:\n`
                + `${oracle.output}`,
            );
        }
        say(oracle.output.split('\n')[0] ?? 'artefact checked');
    }

    return {
        target: chosen,
        marker,
        file,
        dir,
        buildDir,
        artifactPath: result.artifactPath,
        oracle,
        output: result.output ?? '',
    };
}

/**
 * The instruction for the PLAN.md proposal.
 *
 * Exported so a test can assert the headings rather than re-describing them,
 * and so Prompt 34's `--milestone M3` has one place to read the contract from.
 * The agent writes the content; this only fixes the SHAPE, because a milestone
 * nobody can address by id is not resumable.
 */
export function planInstructions({ fullName, target }) {
    return [
        `This repository (${fullName}) has no ${PLAN_FILE}, and your task is to propose one.`,
        '',
        `It is a ${target} homebrew project. Read enough of the codebase to say`,
        'something true about it -- what it is, what state it is in, what the obvious',
        'next steps are. Do not guess at features that are not there.',
        '',
        `Write ${PLAN_FILE} with exactly these headings:`,
        '',
        '    # <project name>',
        '    ## Goal',
        '    ## Milestones',
        '    ### M1 — <short title>',
        '    ### M2 — <short title>',
        '    ## Constraints',
        '    ## Open questions',
        '',
        'Rules that matter:',
        '',
        '- Every milestone is `### M<n> — <title>` and carries an **Acceptance:**',
        '  line saying how somebody would know it is done. Later tooling resumes a',
        '  project by milestone id, so the ids have to be there and be in order.',
        '- Three to six milestones. Fewer is not a plan; more is a wish list.',
        '- Constraints are things the code or the hardware already imposes -- the',
        '  toolchain, the screen, the input device -- not aspirations.',
        '- Open questions are for what you genuinely could not determine by reading.',
        '  An empty section is better than an invented answer.',
        '- Change nothing else. This pull request adds one file.',
        '',
        `Call done() with a sentence or two describing the plan you wrote.`,
    ].join('\n');
}

/**
 * Import a project: resolve it, build it, and propose a PLAN.md if it has none.
 *
 * @param {object} options
 * @param {string} options.source      `owner/repo` or a directory
 * @param {object|null} options.api    a server/github-api.js instance, for a repo import
 * @param {Function|null} options.runTask  forge/repo-task.js's repoTask, for the PLAN.md PR
 */
export async function importProject({
    repoRoot,
    workspaceRoot,
    source,
    owner,
    token = null,
    api = null,
    target = null,
    proposePlan = true,
    deps = {},
    say = () => {},
}) {
    const classified = deps.classify
        ? deps.classify(source)
        : classifySource(source, { cwd: repoRoot });

    let dir;
    let fullName = null;

    if (classified.kind === 'path') {
        dir = classified.dir;
        say(`importing the directory ${dir}`);
    } else {
        fullName = classified.fullName;
        if (!api) {
            throw new ForgeError(
                `importing ${fullName} needs a connected GitHub account. Connect one, `
                + 'or import a local directory by path.',
            );
        }
        const repo = await api.getRepo(fullName);
        /* Injectable for the same reason the builder is: these tests must not
         * reach a network, and the clone-or-reset logic has its own coverage
         * in test/forge/repo-task.test.js against a real local remote. */
        const makeClone = deps.prepareClone ?? prepareClone;
        ({ dir } = makeClone({
            workspaceRoot, owner, fullName, cloneUrl: repo.cloneUrl, token, say,
        }));
    }

    const built = buildImported({ repoRoot, dir, target, deps, say });

    /* ------------------------------------------------------------- PLAN.md */

    const hasPlan = existsSync(join(dir, PLAN_FILE));
    let plan = { present: hasPlan, pullRequest: null, skipped: null };

    if (hasPlan) {
        say(`${PLAN_FILE} is already there`);
    } else if (!proposePlan) {
        plan.skipped = `${PLAN_FILE} is missing; not proposing one because --no-plan was given`;
    } else if (classified.kind === 'path') {
        /*
         * Honest rather than silent. A pull request needs a remote, and a
         * directory on this disk has none -- so say what is missing and why it
         * cannot be proposed, instead of skipping without a word or failing an
         * import that otherwise worked.
         */
        plan.skipped = `${PLAN_FILE} is missing. Proposing one arrives as a pull `
            + 'request, which needs a GitHub remote -- import this as owner/repo to '
            + 'get the proposal.';
        /* Not said here as well: cli.js prints `plan.skipped` in its summary,
         * and saying it twice reads like two different findings. */
    } else {
        const runTask = deps.runTask;
        if (!runTask) {
            plan.skipped = `${PLAN_FILE} is missing, and this build was run without the `
                + 'task runner, so no proposal was made.';
        } else {
            /*
             * IS THE PROPOSAL ALREADY OPEN, OR IS THIS DEBRIS?
             *
             * `forge import` is re-runnable, and a repository task always puts
             * the same work on the same branch -- `propose plan` is always
             * `agent/propose-plan`. So the second run meets one of two states
             * on the remote, and they need opposite responses:
             *
             *   an open pull request  -> the proposal exists. Report it and do
             *                            NOT run the agent again. Re-proposing
             *                            would spend money to produce a second
             *                            opinion nobody asked for, and could
             *                            not open a pull request for it anyway.
             *
             *   a branch, no PR       -> debris. Something pushed it and then
             *                            failed before opening the pull
             *                            request, which is exactly what
             *                            happened the first time this ran: the
             *                            push succeeded and createPull hit a
             *                            network error. Without this the next
             *                            run dies on `! [rejected]
             *                            (non-fast-forward)` with a raw git
             *                            hint and no way forward.
             *
             * Checked through the API rather than by reading the clone, because
             * the clone was just hard-reset and knows nothing about it.
             */
            const branch = PLAN_BRANCH;
            let existing = null;
            try {
                existing = await api.findPullByHead({ fullName, branch });
            } catch (cause) {
                /* Not fatal: worst case we try to push and the force below
                 * handles it. Worth saying, though -- silently guessing "no
                 * pull request" is how the money gets spent twice. */
                say(`could not check for an existing ${branch} pull request: ${cause.message}`);
            }

            if (existing) {
                plan.pullRequest = existing;
                plan.alreadyOpen = true;
                say(`${PLAN_FILE} has already been proposed: ${existing.url}`);
            } else {
                say(`${PLAN_FILE} is missing -- asking the agent to propose one`);
                const outcome = await runTask({
                    repoRoot,
                    workspaceRoot,
                    owner,
                    fullName,
                    task: PLAN_TASK,
                    token,
                    api,
                    instructions: planInstructions({ fullName, target: built.target }),
                    /* Replace our own abandoned branch if there is one. See
                     * above; --force-with-lease still refuses a remote that
                     * moved somewhere we have not fetched. */
                    force: true,
                });
                plan.pullRequest = outcome.pullRequest;
                plan.changed = outcome.changed;
                plan.message = outcome.message;
            }
        }
    }

    return { ...built, source, kind: classified.kind, fullName, plan };
}
