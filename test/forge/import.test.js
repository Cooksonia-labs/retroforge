/*
 * Importing somebody else's project: what gets built, and what gets asked.
 *
 * The build itself is `toolchain/build.sh` in Docker and is exercised for real
 * by the done-when and by smoke.sh. Here the builder, the detector and the
 * oracle are all injected, so these tests run in milliseconds and can cover
 * the cases a real build cannot easily produce -- an oracle that fails on a
 * file `make` was happy with, a repository whose plan has already been
 * proposed, a transport failure between the push and the pull request.
 *
 * TWO ASSERTIONS HERE EXIST BECAUSE THEY COST MONEY WHEN WRONG.
 *
 * A repository whose PLAN.md proposal is already open must NOT run the agent
 * again -- that is a ninety-second paid session producing a second opinion
 * nobody asked for, which could not be opened as a pull request anyway.
 *
 * And a repository that cannot be built must be refused BEFORE the agent runs,
 * for the same reason Prompt 32 checks push access first: the alternative is
 * spending the session and then discovering there was never an artefact.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ForgeError } from '../../forge/errors.js';
import {
    ORACLES, PLAN_BRANCH, PLAN_FILE, PLAN_TASK, UnknownToolchainError,
    buildImported, classifySource, importProject, planInstructions,
} from '../../forge/import.js';
import { TARGETS, detectToolchain } from '../../forge/toolchain-detect.js';
import { branchFor } from '../../forge/git.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(HERE, '..', '..');
const FIXTURES = join(HERE, '..', 'fixtures', 'toolchains');

/** A directory that looks like a checkout, optionally with a PLAN.md. */
function scratchProject({ plan = false, marker = 'include $(DEVKITARM)/gba_rules' } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'rf-import-'));
    writeFileSync(join(dir, 'Makefile'), `${marker}\nTARGET := thing\n`);
    mkdirSync(join(dir, 'source'), { recursive: true });
    writeFileSync(join(dir, 'source', 'main.c'), 'int main(void){return 0;}\n');
    if (plan) {
        writeFileSync(join(dir, PLAN_FILE), '# thing\n');
    }
    return dir;
}

/** A builder that succeeds, and records what it was asked to build. */
function fakeBuilder(artifactPath = 'dist/thing/gba/thing.gba') {
    const calls = [];
    const build = (args) => {
        calls.push(args);
        return { ok: true, output: 'built', artifactPath };
    };
    build.calls = calls;
    return build;
}

const okScript = () => ({ ok: true, output: 'GBA check OK: thing.gba - 2532 bytes' });

/* --------------------------------------------------------- classifySource */

test('an existing directory wins over the owner/repo shape', () => {
    /*
     * `templates/top-down` and `owner/repo` are the same shape of string, and
     * only one of them is sitting on the disk. Getting this backwards would
     * send a local path to GitHub and report "connect an account" for a
     * directory that is right there.
     */
    const result = classifySource('templates/top-down', { cwd: REPO_ROOT });
    assert.equal(result.kind, 'path');
    assert.match(result.dir, /templates[/\\]top-down$/);
});

test('owner/repo is a repository when no such directory exists', () => {
    const result = classifySource('Linc138/night-courier', { cwd: REPO_ROOT });
    assert.equal(result.kind, 'repo');
    assert.equal(result.fullName, 'Linc138/night-courier');
});

test('a relative path with a leading ./ is a path', () => {
    const result = classifySource('./wii-starter', { cwd: REPO_ROOT });
    assert.equal(result.kind, 'path');
    assert.match(result.dir, /wii-starter$/);
});

test('something that is neither is refused naming both readings', () => {
    for (const bad of ['', '   ', null, undefined]) {
        assert.throws(() => classifySource(bad, { cwd: REPO_ROOT }), ForgeError);
    }
    assert.throws(
        () => classifySource('not-a-repo-and-not-a-dir', { cwd: REPO_ROOT }),
        (error) => {
            assert.ok(error instanceof ForgeError);
            assert.match(error.message, /neither a directory/);
            assert.match(error.message, /owner\/repo/);
            return true;
        },
    );
});

/* ----------------------------------------------------------- buildImported */

test('the target is detected, and handed to the builder', () => {
    const dir = join(FIXTURES, 'gba-only');
    const build = fakeBuilder();
    const said = [];

    const result = buildImported({
        repoRoot: REPO_ROOT,
        dir,
        deps: { build, runScript: okScript },
        say: (line) => said.push(line),
    });

    assert.equal(result.target, 'gba');
    assert.equal(build.calls.length, 1);
    assert.equal(build.calls[0].target, 'gba', 'build.sh is told the DETECTED target');
    assert.equal(build.calls[0].gameDir, dir);
    assert.ok(said.some((line) => /detected gba/.test(line)));
});

test('an explicit --target skips detection entirely', () => {
    /*
     * The escape hatch for an ambiguous project. It must not consult the
     * detector at all -- a project that cannot be detected is exactly the one
     * somebody passes --target for.
     */
    const dir = join(FIXTURES, 'bare-makefile');
    const build = fakeBuilder();
    let detected = 0;

    const result = buildImported({
        repoRoot: REPO_ROOT,
        dir,
        target: 'wii',
        deps: {
            build,
            runScript: okScript,
            detect: () => { detected += 1; return { ok: false, reason: 'should not be asked' }; },
        },
    });

    assert.equal(result.target, 'wii');
    assert.equal(detected, 0, 'detection must not run when a target was given');
    assert.equal(build.calls[0].target, 'wii');
});

test('an undetectable project is an UnknownToolchainError, exit code 2', () => {
    const build = fakeBuilder();

    assert.throws(
        () => buildImported({
            repoRoot: REPO_ROOT,
            dir: join(FIXTURES, 'bare-makefile'),
            deps: { build, runScript: okScript },
        }),
        (error) => {
            assert.ok(error instanceof UnknownToolchainError);
            assert.ok(error instanceof ForgeError, 'so cli.js prints it without a stack');
            /* 2, not 1: "we cannot build this" is a different answer from "it
             * did not compile", and a script should not parse prose to tell
             * them apart. */
            assert.equal(error.exitCode, 2);
            /* The detector's own named reason is carried through verbatim. */
            assert.match(error.message, /none of the toolchain markers/);
            return true;
        },
    );
    assert.equal(build.calls.length, 0, 'and nothing was built');
});

test('a failed build is an error carrying the compiler output', () => {
    assert.throws(
        () => buildImported({
            repoRoot: REPO_ROOT,
            dir: join(FIXTURES, 'gba-only'),
            deps: {
                build: () => ({ ok: false, output: 'main.c:4: error: no', artifactPath: null }),
                runScript: okScript,
            },
        }),
        (error) => {
            assert.ok(error instanceof ForgeError);
            assert.ok(!(error instanceof UnknownToolchainError), 'this one IS exit 1');
            assert.match(error.message, /main\.c:4/);
            return true;
        },
    );
});

test('an artefact that fails its oracle is NOT a green import', () => {
    /*
     * `make` exiting 0 is not proof. PSPSDK writes a bare ELF and exits 0 when
     * a Makefile forgets EXTRA_TARGETS; check-gba.py exists because gbafix is
     * a separate step. An import that reported green on a file no console
     * could load would be the same class of lie.
     */
    let ran = 0;
    assert.throws(
        () => buildImported({
            repoRoot: REPO_ROOT,
            dir: join(FIXTURES, 'gba-only'),
            deps: {
                build: fakeBuilder(),
                runScript: () => { ran += 1; return { ok: false, output: 'GBA check FAILED: bad complement' }; },
            },
        }),
        (error) => {
            assert.match(error.message, /did not pass scripts\/check-gba\.py/);
            assert.match(error.message, /bad complement/);
            return true;
        },
    );
    assert.equal(ran, 1);
});

test('every target has an oracle, and every oracle is a real script path', () => {
    /*
     * "A REAL SCRIPT PATH" USED TO MEAN "A STRING SHAPED LIKE ONE". This
     * asserted only `/^scripts\/check-.*\.py$/`, so the title was a claim the
     * test did not make: a typo, a renamed checker, or an oracle for a console
     * whose script was never written would all have passed, and the first
     * evidence would have been an import failing inside Docker with the exit
     * code of a missing file. The path is now stat'd.
     */
    for (const target of TARGETS) {
        assert.ok(ORACLES[target], `${target} has no oracle`);
        assert.match(ORACLES[target], /^scripts\/check-.*\.py$/);
        assert.ok(
            existsSync(join(REPO_ROOT, ORACLES[target])),
            `${target}'s oracle ${ORACLES[target]} does not exist`);
    }
});

/* ------------------------------------------------------------- PLAN.md */

test('a project that already has a PLAN.md is left alone', () => {
    const dir = scratchProject({ plan: true });
    let tasked = 0;

    return importProject({
        repoRoot: REPO_ROOT,
        workspaceRoot: join(dir, 'ws'),
        source: dir,
        owner: 'local:operator',
        deps: {
            build: fakeBuilder(),
            runScript: okScript,
            runTask: () => { tasked += 1; return { pullRequest: null }; },
        },
    }).then((result) => {
        assert.equal(result.plan.present, true);
        assert.equal(result.plan.pullRequest, null);
        assert.equal(tasked, 0, 'nothing to propose');
    });
});

test('a PATH import says why it cannot propose a plan, rather than skipping quietly', async () => {
    const dir = scratchProject({ plan: false });
    let tasked = 0;

    const result = await importProject({
        repoRoot: REPO_ROOT,
        workspaceRoot: join(dir, 'ws'),
        source: dir,
        owner: 'local:operator',
        deps: {
            build: fakeBuilder(),
            runScript: okScript,
            runTask: () => { tasked += 1; return { pullRequest: null }; },
        },
    });

    assert.equal(result.plan.present, false);
    assert.equal(tasked, 0, 'a pull request needs a remote');
    /* Not silence, and not a failure. The import worked; the proposal cannot
     * happen, and the reason is actionable. */
    assert.match(result.plan.skipped, /needs a GitHub remote/);
    assert.match(result.plan.skipped, /owner\/repo/);
});

test('--no-plan suppresses the proposal without pretending the file is there', async () => {
    const dir = scratchProject({ plan: false });
    const result = await importProject({
        repoRoot: REPO_ROOT,
        workspaceRoot: join(dir, 'ws'),
        source: dir,
        owner: 'local:operator',
        proposePlan: false,
        deps: { build: fakeBuilder(), runScript: okScript, runTask: () => ({}) },
    });
    assert.equal(result.plan.present, false);
    assert.match(result.plan.skipped, /--no-plan/);
});

test('an ALREADY OPEN proposal is reported, and the agent is not run again', async () => {
    /*
     * The money assertion. `forge import` is re-runnable and the plan task
     * always lands on the same branch, so the second run meets its own
     * previous pull request. Running the agent again would spend ninety
     * seconds and real dollars to produce a second opinion that could not be
     * opened anyway.
     */
    const dir = scratchProject({ plan: false });
    let tasked = 0;

    const result = await importProject({
        repoRoot: REPO_ROOT,
        workspaceRoot: join(dir, 'ws'),
        source: 'octo/thing',
        owner: 'github:1',
        api: {
            getRepo: async () => ({ cloneUrl: 'https://example.invalid/o/r.git', canPush: true }),
            findPullByHead: async ({ branch }) => {
                assert.equal(branch, PLAN_BRANCH, 'it looks for its own branch');
                return { number: 4, url: 'https://github.com/octo/thing/pull/4' };
            },
        },
        deps: {
            classify: () => ({ kind: 'repo', fullName: 'octo/thing' }),
            prepareClone: () => ({ dir, base: 'main' }),
            build: fakeBuilder(),
            runScript: okScript,
            runTask: () => { tasked += 1; return { pullRequest: null }; },
        },
    });

    assert.equal(tasked, 0, 'the agent must NOT run again');
    assert.equal(result.plan.alreadyOpen, true);
    assert.equal(result.plan.pullRequest.number, 4);
});

test('with no open proposal the agent runs, with the plan instructions and force', async () => {
    const dir = scratchProject({ plan: false });
    const asked = [];

    const result = await importProject({
        repoRoot: REPO_ROOT,
        workspaceRoot: join(dir, 'ws'),
        source: 'octo/thing',
        owner: 'github:1',
        api: {
            getRepo: async () => ({ cloneUrl: 'https://example.invalid/o/r.git', canPush: true }),
            findPullByHead: async () => null,
        },
        deps: {
            classify: () => ({ kind: 'repo', fullName: 'octo/thing' }),
            prepareClone: () => ({ dir, base: 'main' }),
            build: fakeBuilder(),
            runScript: okScript,
            runTask: (args) => {
                asked.push(args);
                return { pullRequest: { number: 1, url: 'u' }, changed: true, message: 'ok' };
            },
        },
    });

    assert.equal(asked.length, 1);
    assert.equal(asked[0].task, PLAN_TASK);
    /* The instructions override must actually be forwarded, or the agent gets
     * the generic "do this task" prompt and writes a PLAN.md in whatever shape
     * it likes -- with no milestone ids for Prompt 34 to resume from. */
    assert.match(asked[0].instructions, /M1/);
    assert.match(asked[0].instructions, /Acceptance/);
    /*
     * force, because a branch with no pull request is debris from a run that
     * pushed and then failed -- which is a real sequence, not a hypothetical.
     * Without it the next run dies on a non-fast-forward with a raw git hint.
     */
    assert.equal(asked[0].force, true);
    assert.equal(result.plan.pullRequest.number, 1);
});

test('a repo import with no connected account is refused before anything else', async () => {
    await assert.rejects(
        () => importProject({
            repoRoot: REPO_ROOT,
            workspaceRoot: '/tmp/ws',
            source: 'octo/thing',
            owner: 'github:1',
            api: null,
            deps: { classify: () => ({ kind: 'repo', fullName: 'octo/thing' }) },
        }),
        (error) => {
            assert.ok(error instanceof ForgeError);
            assert.match(error.message, /needs a connected GitHub account/);
            /* And it offers the path import, which needs nothing. */
            assert.match(error.message, /local directory by path/);
            return true;
        },
    );
});

/* ------------------------------------------------------ the plan contract */

test('the plan instructions fix the shape Prompt 34 will read', () => {
    const text = planInstructions({ fullName: 'octo/thing', target: 'gba' });

    /* Milestone ids have to be addressable, because `--milestone M3` is how
     * the next prompt resumes a project. */
    assert.match(text, /### M1/);
    assert.match(text, /### M2/);
    assert.match(text, /\*\*Acceptance:\*\*/);
    assert.match(text, /## Goal/);
    assert.match(text, /## Constraints/);
    assert.match(text, /## Open questions/);
    /* And the things that keep it honest. */
    assert.match(text, /Do not guess/);
    assert.match(text, /adds one file/);
    assert.match(text, /gba/);
});

test('PLAN_BRANCH is what branchFor actually produces from PLAN_TASK', () => {
    /*
     * Two constants that have to agree: the task name decides the branch, and
     * the re-run check looks the branch up by name. If they drift, every
     * re-run looks like a first run and the agent is paid to repeat itself.
     */
    assert.equal(branchFor(PLAN_TASK), PLAN_BRANCH);
});

test('detectToolchain is the real default, not something injected', () => {
    /* Guards against the deps seam quietly becoming required. */
    const result = buildImported({
        repoRoot: REPO_ROOT,
        dir: join(FIXTURES, 'psp-only'),
        deps: { build: fakeBuilder(), runScript: okScript },
    });
    assert.equal(result.target, 'psp');
    assert.equal(detectToolchain(join(FIXTURES, 'psp-only')).target, 'psp');
});
