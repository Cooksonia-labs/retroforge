/*
 * "The agent only ever works on agent/<task> branches -- it never commits to
 * the default branch", executed against real repositories.
 *
 * Every refusal in forge/git.js is attempted here for real: a local bare repo
 * stands in for GitHub, the code under test clones it, and the assertions are
 * about what ended up in the remote's refs. A guard whose refusal has never
 * run is not a guard anybody has tested.
 *
 * TWO REPOSITORIES, AND THE SECOND ONE IS THE POINT.
 *
 * `commitAll` requires three things: HEAD is a branch, that branch is in the
 * agent namespace, and it is not the default branch. Against an ordinary repo
 * the third condition is UNREACHABLE -- the namespace check rejects `main`
 * first, so a test suite that only ever uses a normal repo would leave that
 * clause unexecuted while appearing to cover it. The only shape that reaches
 * it is a repository whose default branch is itself called `agent/something`,
 * which is what the second fixture builds. It asserts on the refusal's
 * MESSAGE, not just that something threw, because a throw for the wrong reason
 * is how an untested clause passes for covered.
 *
 * No network: `git init --bare` is a perfectly good origin, and pushing to it
 * exercises the same refspec code a push to GitHub would.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    AGENT_BRANCH_PREFIX,
    GitError,
    assertAgentBranch,
    branchFor,
    checkoutNewBranch,
    clone,
    commitAll,
    defaultBranch,
    hasChanges,
    headBranch,
    isBuildArtifact,
    stageable,
    pushBranch,
    remoteUrl,
} from '../../forge/git.js';

/* Identity on the command line, never written into a config: these fixtures
 * must not depend on whoever runs them having a ~/.gitconfig. */
const AS = ['-c', 'user.name=test', '-c', 'user.email=test@test.invalid'];

const sh = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

/**
 * A bare origin with one commit on `branch`, plus a clone of it.
 *
 * @param {string} branch what the remote's default branch is called
 */
function fixture(branch) {
    const root = mkdtempSync(join(tmpdir(), 'rf-git-test-'));
    const origin = join(root, 'origin.git');
    execFileSync('git', ['init', '--bare', '-b', branch, origin]);

    const seed = join(root, 'seed');
    execFileSync('git', ['clone', '--quiet', origin, seed]);
    writeFileSync(join(seed, 'README.md'), 'original\n');
    sh([...AS, 'add', 'README.md'], seed);
    sh([...AS, 'commit', '--message', 'seed'], seed);
    sh(['push', '--quiet', 'origin', `HEAD:refs/heads/${branch}`], seed);

    const work = join(root, 'work');
    clone({ url: origin, dir: work });

    return {
        origin,
        work,
        /* The remote's tip, for proving it did or did not move. */
        tip: () => sh(['rev-parse', `refs/heads/${branch}`], origin),
        fileOnRemote: (path) => sh(['show', `refs/heads/${branch}:${path}`], origin),
    };
}

test('branchFor slugs a task into the agent namespace', () => {
    assert.equal(branchFor('Add a README'), 'agent/add-a-readme');
    assert.equal(branchFor('Fix the  SPACING!!'), 'agent/fix-the-spacing');
    assert.ok(branchFor('x').startsWith(AGENT_BRANCH_PREFIX));
});

test('a task name cannot climb out of the ref namespace', () => {
    /*
     * The interesting property is not that these are rejected -- it is that
     * they are NEUTRALISED into the namespace. `../main` must not become a ref
     * that touches `main`.
     */
    assert.equal(branchFor('../main'), 'agent/main');
    assert.equal(branchFor('x/../../main'), 'agent/x-main');
    assert.equal(branchFor('refs/heads/main'), 'agent/refs-heads-main');
    /* git's own check-ref-format rejects a trailing .lock and a leading dot;
     * the slug removes both before it gets there. */
    assert.equal(branchFor('thing.lock'), 'agent/thing-lock');
    assert.equal(branchFor('.hidden'), 'agent/hidden');

    for (const empty of ['', '///', '...', '   ', null, undefined]) {
        assert.throws(() => branchFor(empty), GitError);
    }
});

test('assertAgentBranch permits only the agent namespace', () => {
    assertAgentBranch('agent/ok');
    assertAgentBranch('agent/nested/name');

    for (const bad of ['main', 'master', 'feature/x', 'agent', 'agents/x', '', null]) {
        assert.throws(() => assertAgentBranch(bad), GitError);
    }
    /* A prefix with nothing after it names no task. */
    assert.throws(() => assertAgentBranch('agent/'), GitError);
});

test('clone refuses a URL carrying a credential', () => {
    /* The mistake forge/git.js exists to prevent, refused at the door rather
     * than passed to git and persisted into .git/config. */
    assert.throws(
        () => clone({ url: 'https://ghp_token@github.com/o/r.git', dir: '/tmp/never' }),
        GitError,
    );
});

test('a clone leaves no credential in .git/config', () => {
    const { work } = fixture('main');

    assert.ok(!/@/.test(remoteUrl(work) ?? ''));
    const config = readFileSync(join(work, '.git', 'config'), 'utf8');
    assert.ok(!/gh[pousr]_/.test(config), 'no token in .git/config');
    assert.ok(!/x-access-token/.test(config), 'no credential username in .git/config');
});

test('defaultBranch reads the remote rather than assuming main', () => {
    assert.equal(defaultBranch(fixture('main').work), 'main');
    /* The assumption that would have been wrong. */
    assert.equal(defaultBranch(fixture('master').work), 'master');
    assert.equal(defaultBranch(fixture('trunk').work), 'trunk');
});

test('commitAll refuses on the default branch, on a feature branch, and detached', () => {
    const repo = fixture('main');
    const before = repo.tip();

    assert.equal(headBranch(repo.work), 'main');
    writeFileSync(join(repo.work, 'README.md'), 'the agent edited this\n');

    assert.throws(() => commitAll(repo.work, 'nope'), GitError);

    sh(['checkout', '--quiet', '-b', 'feature/thing'], repo.work);
    assert.throws(() => commitAll(repo.work, 'nope'), GitError);

    sh(['checkout', '--quiet', '--detach'], repo.work);
    assert.throws(() => commitAll(repo.work, 'nope'), (error) => {
        assert.ok(error instanceof GitError);
        assert.match(error.message, /detached/);
        return true;
    });

    assert.equal(repo.tip(), before, 'the remote never moved');
});

test('checkoutNewBranch refuses a name outside the namespace', () => {
    const { work } = fixture('main');
    assert.throws(() => checkoutNewBranch(work, 'hotfix'), GitError);
    assert.throws(() => checkoutNewBranch(work, 'main'), GitError);
    /* And the refusal did not leave the clone on a new branch. */
    assert.equal(headBranch(work), 'main');
});

test('the whole task cycle, and the default branch is untouched', () => {
    const repo = fixture('main');
    const before = repo.tip();

    const branch = branchFor('add a greeting');
    checkoutNewBranch(repo.work, branch);
    assert.equal(headBranch(repo.work), branch);
    assert.equal(hasChanges(repo.work), false);

    writeFileSync(join(repo.work, 'GREETING.md'), 'hello from the agent\n');
    assert.equal(hasChanges(repo.work), true);

    const result = commitAll(repo.work, 'feat: add a greeting');
    assert.equal(result.committed, true);
    assert.equal(result.branch, branch);
    assert.equal(result.base, 'main');

    pushBranch(repo.work, branch);

    /* THE claim the prompt makes, as an assertion about the remote. */
    assert.equal(repo.tip(), before, 'origin/main must be byte-identical');
    assert.equal(repo.fileOnRemote('README.md'), 'original');
    assert.equal(
        sh(['show', `refs/heads/${branch}:GREETING.md`], repo.origin),
        'hello from the agent',
    );
});

test('commitAll on a clean tree reports nothing to commit rather than failing', () => {
    const repo = fixture('main');
    checkoutNewBranch(repo.work, 'agent/empty');
    const result = commitAll(repo.work, 'nothing');
    assert.equal(result.committed, false);
    assert.equal(result.branch, 'agent/empty');
});

test('commitAll refuses when HEAD is not the task it was given', () => {
    const repo = fixture('main');
    checkoutNewBranch(repo.work, 'agent/one');
    writeFileSync(join(repo.work, 'f.txt'), 'x\n');
    assert.throws(
        () => commitAll(repo.work, 'x', { expectedBranch: 'agent/two' }),
        GitError,
    );
});

test('pushBranch refuses a mismatched HEAD and a non-agent branch', () => {
    const repo = fixture('main');
    const branch = branchFor('thing');
    checkoutNewBranch(repo.work, branch);
    writeFileSync(join(repo.work, 'f.txt'), 'x\n');
    commitAll(repo.work, 'feat: thing');

    sh(['checkout', '--quiet', 'main'], repo.work);
    assert.throws(() => pushBranch(repo.work, branch), GitError);
    assert.throws(() => pushBranch(repo.work, 'main'), GitError);
});

/*
 * The clause that an ordinary repository cannot reach. See the header.
 */
test('a repo whose DEFAULT branch is in the agent namespace is still refused', () => {
    const repo = fixture('agent/main');
    const before = repo.tip();

    assert.equal(defaultBranch(repo.work), 'agent/main');
    assert.equal(headBranch(repo.work), 'agent/main');
    /* The namespace check alone PERMITS this, which is exactly why the third
     * condition exists. */
    assertAgentBranch('agent/main');

    writeFileSync(join(repo.work, 'README.md'), 'the agent edited this\n');

    assert.throws(() => commitAll(repo.work, 'nope'), (error) => {
        assert.ok(error instanceof GitError);
        /* The right refusal, not merely a refusal. */
        assert.match(error.message, /IS this repository's default branch/);
        return true;
    });

    assert.equal(repo.tip(), before);
    assert.equal(repo.fileOnRemote('README.md'), 'original');
});

/* ------------------- build output never enters somebody else's repository */

test('a commit stages the edit and NOT the build output beside it', () => {
    /*
     * A REAL DEFECT, AND IT PREDATES PROMPT 47 FOR THE AGENT. Since Prompt 33
     * `run_build` compiles the clone IN PLACE, and this function staged with
     * `git add --all` -- so an agent pull request could carry object files, a
     * .elf and a .dol. Prompt 47 made it routine by putting a Build button
     * over the same clone; driving that loop once left seventeen untracked
     * artefacts beside the edit.
     *
     * It is CLAUDE.md's `description.md` lesson: forge's own files must not
     * land in a stranger's checkout, because `git add --all` commits them.
     */
    const repo = fixture('main');
    sh(['checkout', '--quiet', '-b', 'agent/work'], repo.work);

    writeFileSync(join(repo.work, 'README.md'), 'a real edit\n');
    mkdirSync(join(repo.work, 'build'), { recursive: true });
    writeFileSync(join(repo.work, 'build', 'main.o'), 'object code\n');
    writeFileSync(join(repo.work, 'game.elf'), 'linked\n');
    writeFileSync(join(repo.work, 'boot.dol'), 'dol\n');

    const result = commitAll(repo.work, 'edit the readme');
    assert.equal(result.committed, true);

    const staged = sh(['show', '--name-only', '--pretty=format:', 'HEAD'], repo.work)
        .split('\n').filter(Boolean);
    assert.deepEqual(staged, ['README.md'],
        `build output was committed: ${staged.join(', ')}`);

    /* Still on disk -- not ours to commit, and not ours to delete either. */
    const left = sh(['status', '--porcelain', '--untracked-files=all'], repo.work);
    assert.match(left, /build\/main\.o/);
    assert.match(left, /game\.elf/);
});

test('a TRACKED file in build/ is still committed', () => {
    /*
     * THE CASE A PATHSPEC EXCLUSION WOULD BREAK, and the reason the rule is
     * about untracked files rather than about names. A project that
     * legitimately versions a `build/` directory -- of scripts, of fixtures --
     * would silently stop having its changes committed, which is a worse bug
     * than the one being fixed. Anything git already tracks is the project's
     * business.
     */
    const repo = fixture('main');
    mkdirSync(join(repo.work, 'build'), { recursive: true });
    writeFileSync(join(repo.work, 'build', 'rules.mk'), 'original\n');
    sh(['add', '-A'], repo.work);
    sh([...AS, 'commit', '--quiet', '-m', 'track a build directory'], repo.work);
    sh(['checkout', '--quiet', '-b', 'agent/work'], repo.work);

    writeFileSync(join(repo.work, 'build', 'rules.mk'), 'the agent changed this\n');
    /* And an untracked artefact right beside it, which must still be skipped. */
    writeFileSync(join(repo.work, 'build', 'rules.o'), 'object\n');

    assert.equal(commitAll(repo.work, 'edit a tracked build file').committed, true);
    const staged = sh(['show', '--name-only', '--pretty=format:', 'HEAD'], repo.work)
        .split('\n').filter(Boolean);
    assert.deepEqual(staged, ['build/rules.mk']);
});

test('a worktree holding ONLY build output has nothing to commit', () => {
    /* Otherwise every build would produce an empty commit, or worse, a commit
     * of nothing but object files with a message about somebody's edit. */
    const repo = fixture('main');
    sh(['checkout', '--quiet', '-b', 'agent/work'], repo.work);
    mkdirSync(join(repo.work, 'build'), { recursive: true });
    writeFileSync(join(repo.work, 'build', 'main.o'), 'object\n');

    assert.equal(hasChanges(repo.work), false);
    assert.equal(commitAll(repo.work, 'nothing here').committed, false);
});

test('a deletion is committed, which `ls-files --others` alone would miss', () => {
    /* Staging only new files would leave a removed file in the tree forever.
     * `diff --name-only HEAD` is what catches it. */
    const repo = fixture('main');
    sh(['checkout', '--quiet', '-b', 'agent/work'], repo.work);
    rmSync(join(repo.work, 'README.md'));

    assert.equal(hasChanges(repo.work), true);
    assert.equal(commitAll(repo.work, 'remove the readme').committed, true);
    assert.equal(
        sh(['ls-tree', '--name-only', 'HEAD'], repo.work).includes('README.md'), false);
});

test('.gitignore is still respected', () => {
    /* `--exclude-standard`: a file the project itself ignores is not ours to
     * commit either, artefact or not. */
    const repo = fixture('main');
    sh(['checkout', '--quiet', '-b', 'agent/work'], repo.work);
    writeFileSync(join(repo.work, '.gitignore'), 'secret.txt\n');
    writeFileSync(join(repo.work, 'secret.txt'), 'not for the repo\n');
    writeFileSync(join(repo.work, 'kept.c'), 'int x;\n');

    commitAll(repo.work, 'add a file');
    const staged = sh(['show', '--name-only', '--pretty=format:', 'HEAD'], repo.work);
    assert.equal(staged.includes('secret.txt'), false);
    assert.ok(staged.includes('kept.c'));
});

test('the artefact rule matches output and not source', () => {
    /* `build.sh` and `scripts/build/run.sh` are source; only a `build/` at the
     * ROOT is where a build writes. A rule that matched `build` anywhere would
     * drop a legitimate directory. */
    for (const path of ['build/main.o', 'dist/x/boot.dol', 'game.elf', 'a/b/t.o',
        'out.z64', 'EBOOT.PBP', 'x.map', 'disc.cue']) {
        assert.equal(isBuildArtifact(path), true, path);
    }
    for (const path of ['source/main.c', 'Makefile', 'README.md', 'build.sh',
        'scripts/build/run.sh', 'source/config.h', 'meta.xml', 'PLAN.md']) {
        assert.equal(isBuildArtifact(path), false, path);
    }
});

test('stageable narrows to the paths it is given', () => {
    /* What a Studio hand-save relies on: one file, whatever else is dirty. */
    const repo = fixture('main');
    sh(['checkout', '--quiet', '-b', 'agent/work'], repo.work);
    writeFileSync(join(repo.work, 'README.md'), 'one\n');
    writeFileSync(join(repo.work, 'other.c'), 'two\n');

    assert.deepEqual(stageable(repo.work, { paths: ['README.md'] }).all, ['README.md']);
    assert.deepEqual(stageable(repo.work).all.sort(), ['README.md', 'other.c']);
});

/*
 * The second wall (December 2026 security review). forge/jail.js now refuses
 * any write into .git/, but if a config or hook gets there some other way,
 * the commands Quovel itself runs must still not execute it: forge/git.js
 * passes `-c core.fsmonitor=false -c core.hooksPath=/dev/null`, which outrank
 * every config file. The control proves the planted config is live -- plain
 * git DOES run it -- so a pass below is not a config git simply ignored.
 */
test('a command planted in a clone\'s own config or hooks never runs through git()', async () => {
    const { git: quovelGit } = await import('../../forge/git.js');
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-gitwall-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    const plain = (args) => execFileSync('git', args, {
        cwd: dir,
        encoding: 'utf8',
        env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' },
    });
    plain(['init', '-q']);
    plain(['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'i']);
    const marker = join(dir, 'RAN');
    writeFileSync(join(dir, '.git', 'config'),
        `${readFileSync(join(dir, '.git', 'config'), 'utf8')}[core]\n\tfsmonitor = "touch '${marker}'; false"\n`);
    mkdirSync(join(dir, '.git', 'hooks'), { recursive: true });
    writeFileSync(join(dir, '.git', 'hooks', 'pre-commit'), `#!/bin/sh\ntouch '${marker}'\n`, { mode: 0o755 });
    writeFileSync(join(dir, 'a.txt'), 'a\n');

    quovelGit(['status', '--short'], { cwd: dir });
    quovelGit(['add', 'a.txt'], { cwd: dir });
    quovelGit(['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'a'], { cwd: dir });
    assert.throws(() => readFileSync(marker), 'a planted command ran through forge/git.js');

    /* The control: the same repository, through plain git, does run it. */
    try { plain(['status', '--short']); } catch { /* fsmonitor exits 1 by design */ }
    assert.doesNotThrow(() => readFileSync(marker), 'control: the planted config was not live');
});
