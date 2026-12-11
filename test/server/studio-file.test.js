/*
 * studio-file.test.js -- reading and writing one file in a connected repo.
 *
 * AGAINST A REAL GIT REPOSITORY, not a directory with an empty `.git` in it.
 * The neighbouring studio.test.js fixture creates `.git` with mkdirSync, which
 * is right for what that file asks (is this a clone? what is in it?) and
 * useless here: every interesting thing about Save is what `commitAll` does,
 * and `commitAll` runs git. A fake `.git` would make the success path
 * untestable and leave only the refusals -- which is the half that passes
 * whether or not the feature works.
 *
 * NO NETWORK, AND THAT NEEDED ONE TRICK. `commitAll` refuses outright when it
 * cannot determine the default branch, and `defaultBranch` finds it from
 * `refs/remotes/origin/HEAD` before it tries `ls-remote`. Setting that ref by
 * hand gives a repository a default branch with no remote to ask, so the
 * commit path runs offline and in CI.
 *
 * THE FOUR REFUSALS ARE THE POINT, and they are forge/git.js's rather than
 * this route's: HEAD must be a branch, must start with `agent/`, must not be
 * the default branch, and an undeterminable default is a refusal rather than
 * a guess at `main`. CLAUDE.md puts that rule in commitAll; what is asserted
 * here is that the route INHERITS it rather than reimplementing a subset.
 *
 * Needs express and git; skips loudly without either.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
    mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createApp, loadExpress } from '../../server/app.js';

let expressAvailable = true;
try {
    await loadExpress();
} catch {
    expressAvailable = false;
}
const haveGit = spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0;
const ready = expressAvailable && haveGit;

const LOCAL_OWNER = 'local:operator';
const OWNER_DIR = LOCAL_OWNER.replace(/[^A-Za-z0-9._-]+/g, '-');
const REPO = 'Linc138/demo-project';

function git(dir, args) {
    const run = spawnSync('git', args, {
        cwd: dir,
        encoding: 'utf8',
        env: {
            ...process.env,
            GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 't@example.invalid',
            GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 't@example.invalid',
            GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null',
        },
    });
    if (run.status !== 0) {
        throw new Error(`git ${args.join(' ')} failed: ${run.stderr || run.stdout}`);
    }
    return run.stdout.trim();
}

/**
 * A workspace holding one real repository.
 *
 * @param {{branch?: string|null, detach?: boolean, withOrigin?: boolean}} how
 *   `branch` is what HEAD ends on -- null leaves it on the default branch.
 *   `withOrigin` false removes the local origin/HEAD, which is what an
 *   undeterminable default branch looks like offline.
 */
function workspace({ branch = 'agent/edit', detach = false, withOrigin = true } = {}) {
    const root = mkdtempSync(join(tmpdir(), 'retroforge-studiofile-'));
    test.after(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, 'games'), { recursive: true });
    mkdirSync(join(root, 'public'), { recursive: true });

    const clone = join(root, 'workspace', OWNER_DIR, 'Linc138', 'demo-project');
    mkdirSync(join(clone, 'source'), { recursive: true });

    git(clone, ['init', '-q', '-b', 'main']);
    writeFileSync(join(clone, 'source', 'config.h'), '#define LIVES 3\n');
    writeFileSync(join(clone, 'source', 'main.c'), 'int main(void){return 0;}\n');
    writeFileSync(join(clone, 'Makefile'), 'RETROFORGE_TARGET ?= gba\n');
    git(clone, ['add', '-A']);
    git(clone, ['commit', '-q', '-m', 'initial']);

    if (withOrigin) {
        /* A default branch with no remote: commitAll's "never commit to the
         * default branch" needs to know what it is, and defaultBranch reads
         * this ref before it reaches for the network. */
        git(clone, ['update-ref', 'refs/remotes/origin/main', git(clone, ['rev-parse', 'HEAD'])]);
        git(clone, ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main']);
    }
    if (branch !== null) {
        git(clone, ['checkout', '-q', '-b', branch]);
    }
    if (detach) {
        git(clone, ['checkout', '-q', '--detach', 'HEAD']);
    }
    return { root, clone };
}

const stubQueue = () => ({
    job: () => null,
    activeJobs: () => [],
    position: () => null,
    enqueue: () => {
        throw new Error('not used here');
    },
});

async function serve(repoRoot) {
    const app = await createApp({ repoRoot, queue: stubQueue() });
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    test.after(() => new Promise((resolve) => server.close(resolve)));
    return `http://127.0.0.1:${server.address().port}`;
}

const q = (path) => `repo=${encodeURIComponent(REPO)}&path=${encodeURIComponent(path)}`;

async function get(base, path) {
    const response = await fetch(`${base}/api/v1/studio/file?${q(path)}`);
    return { status: response.status, body: await response.json() };
}

async function put(base, body) {
    const response = await fetch(`${base}/api/v1/studio/file`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ repo: REPO, ...body }),
    });
    return { status: response.status, body: await response.json() };
}

/* ------------------------------------------------------------- reading */

test('a file in the clone comes back with its text', { skip: !ready }, async () => {
    const { root } = workspace();
    const base = await serve(root);
    const { status, body } = await get(base, 'source/config.h');
    assert.equal(status, 200);
    assert.equal(body.path, 'source/config.h');
    assert.equal(body.content, '#define LIVES 3\n');
    assert.equal(body.lines, 2, 'a trailing newline makes two');
    assert.equal(body.bytes, 16);
});

test('a path outside the clone is refused without naming a server path',
    { skip: !ready }, async () => {
        /*
         * BOTH HALVES MATTER. The refusal is the security property;
         * `resolveInside` naming the absolute paths it compared is a
         * disclosure, which is why refuseOutside rewrites the message.
         */
        const { root } = workspace();
        const base = await serve(root);
        for (const path of ['../../../etc/passwd', '/etc/passwd', '..']) {
            const { status, body } = await get(base, path);
            assert.equal(status, 400, path);
            assert.equal(body.code, 'bad_request', path);
            assert.equal(body.error.includes(root), false,
                `the refusal for ${path} leaks a server path: ${body.error}`);
        }
    });

test('a symlink pointing out of the clone is not followed', { skip: !ready }, async () => {
    /*
     * The case a string-prefix check passes and a real jail does not. The
     * link is INSIDE the clone and its target is not, so anything comparing
     * the requested path textually would serve /etc/passwd.
     */
    const { root, clone } = workspace();
    const { symlinkSync } = await import('node:fs');
    symlinkSync('/etc/passwd', join(clone, 'escape.h'));
    const base = await serve(root);
    const { status, body } = await get(base, 'escape.h');
    assert.equal(status, 400);
    assert.equal(body.code, 'bad_request');
});

test('a file that is not there says so', { skip: !ready }, async () => {
    const { root } = workspace();
    const base = await serve(root);
    const { status, body } = await get(base, 'source/nope.c');
    assert.equal(status, 400);
    assert.match(body.error, /no source\/nope\.c/);
});

/* ------------------------------------------------- writing, and committing */

test('a save writes the file AND commits it on the agent branch',
    { skip: !ready }, async () => {
        /*
         * THE ASSERTION THE WHOLE ROUTE EXISTS FOR, and both halves are
         * checked against the repository rather than against the response:
         * a handler that returned `committed: true` without running git
         * would pass a test that only read its own JSON.
         */
        const { root, clone } = workspace();
        const base = await serve(root);
        const { status, body } = await put(base, {
            path: 'source/config.h',
            content: '#define LIVES 5\n',
        });

        assert.equal(status, 200);
        assert.equal(body.written, true);
        assert.equal(body.committed, true);
        assert.equal(body.branch, 'agent/edit');
        assert.equal(body.base, 'main');

        assert.equal(readFileSync(join(clone, 'source', 'config.h'), 'utf8'),
            '#define LIVES 5\n', 'the file on disk');
        assert.equal(git(clone, ['rev-parse', '--abbrev-ref', 'HEAD']), 'agent/edit');
        assert.equal(git(clone, ['status', '--porcelain']), '',
            'the tree is clean, so the edit really was committed');
        assert.match(git(clone, ['log', '-1', '--pretty=%s']), /config\.h/);
        /* And it is on the agent branch only -- main must not have moved. */
        assert.equal(
            git(clone, ['show', 'main:source/config.h']), '#define LIVES 3',
            'the default branch was modified',
        );
    });

test('saving unchanged text writes and does not commit', { skip: !ready }, async () => {
    /*
     * `committed: false` is an ordinary outcome, not a failure, and the panel
     * needs to be able to tell the two apart. commitAll returns it rather
     * than making an empty commit.
     */
    const { root, clone } = workspace();
    const base = await serve(root);
    const before = git(clone, ['rev-parse', 'HEAD']);
    const { status, body } = await put(base, {
        path: 'source/config.h',
        content: '#define LIVES 3\n',
    });
    assert.equal(status, 200);
    assert.equal(body.written, true);
    assert.equal(body.committed, false);
    assert.equal(git(clone, ['rev-parse', 'HEAD']), before, 'no empty commit');
});

test('a custom message is used, and a missing one is not empty', { skip: !ready }, async () => {
    const { root, clone } = workspace();
    const base = await serve(root);
    await put(base, { path: 'source/main.c', content: 'int main(void){return 1;}\n', message: 'Make it return 1' });
    assert.equal(git(clone, ['log', '-1', '--pretty=%s']), 'Make it return 1');

    await put(base, { path: 'source/main.c', content: 'int main(void){return 2;}\n' });
    assert.equal(git(clone, ['log', '-1', '--pretty=%s']), 'Edit source/main.c in Studio');
});

test('a save commits ONLY the file it wrote, not the build output beside it',
    { skip: !ready }, async () => {
        /*
         * THE BUG THIS COMMIT FIXED, and it was found by running the loop
         * rather than by reading it: Build compiles the clone IN PLACE, so
         * after one build the checkout holds `build/*.o`, a `.elf` and a
         * `.dol` -- seventeen untracked files in the real case. `commitAll`
         * ran `git add --all`, so the NEXT Save swept every one of them into
         * the user's branch and, from there, into their pull request.
         *
         * It is the `description.md` bug one directory over, and CLAUDE.md
         * already records that shape: forge must not write its own files into
         * a stranger's checkout, because `git add --all` will commit them.
         *
         * The fixture puts the same litter in place -- an artefact directory
         * and a stray binary -- and the assertion is that they are STILL
         * untracked afterwards. Without the `paths` option this fails.
         */
        const { root, clone } = workspace();
        mkdirSync(join(clone, 'build'), { recursive: true });
        writeFileSync(join(clone, 'build', 'main.o'), 'object code\n');
        writeFileSync(join(clone, 'game.elf'), 'elf\n');

        const base = await serve(root);
        const { status, body } = await put(base, {
            path: 'source/config.h', content: '#define LIVES 5\n',
        });
        assert.equal(status, 200);
        assert.equal(body.committed, true);

        const committed = git(clone, ['show', '--name-only', '--pretty=format:', 'HEAD'])
            .split('\n').filter(Boolean);
        assert.deepEqual(committed, ['source/config.h'],
            `the commit swept up build output: ${committed.join(', ')}`);

        /* And they are still there, untracked -- not deleted, just not ours. */
        const untracked = git(clone, ['status', '--porcelain', '--untracked-files=all']);
        assert.match(untracked, /build\/main\.o/);
        assert.match(untracked, /game\.elf/);
    });

test('an unchanged file is "nothing to commit" even when litter is present',
    { skip: !ready }, async () => {
        /*
         * The other half, and it is the one a narrowed `add` could get wrong
         * in reverse: `hasChanges` must ask about THIS FILE, not about the
         * worktree. Asking globally would see the build output, report
         * changes, and make an empty commit for a file nobody edited.
         */
        const { root, clone } = workspace();
        writeFileSync(join(clone, 'stray.elf'), 'elf\n');
        const base = await serve(root);
        const before = git(clone, ['rev-parse', 'HEAD']);

        const { body } = await put(base, {
            path: 'source/config.h', content: '#define LIVES 3\n',
        });
        assert.equal(body.written, true);
        assert.equal(body.committed, false, 'litter made an unchanged file look changed');
        assert.equal(git(clone, ['rev-parse', 'HEAD']), before);
    });

/* ------------------------------ the refusals, inherited from forge/git.js */

test('a save on the DEFAULT branch is refused, and the file is still written',
    { skip: !ready }, async () => {
        /*
         * 409, not 400: the request was fine and the repository's state
         * forbids it. The file staying on disk is deliberate -- the edit is
         * where the next Build will read it, and discarding somebody's typing
         * to make an error tidier is the wrong trade. The response says
         * exactly what happened.
         */
        const { root, clone } = workspace({ branch: null });
        const base = await serve(root);
        const { status, body } = await put(base, {
            path: 'source/config.h', content: '#define LIVES 9\n',
        });
        assert.equal(status, 409);
        assert.equal(body.code, 'branch_refused');
        /*
         * REPORTED AS "not an agent branch", not as "that is the default
         * branch", and this assertion was written the other way round first.
         * commitAll runs assertAgentBranch BEFORE the head-vs-base check, and
         * `main` fails the first one -- so the message a user actually sees
         * here names the agent-branch rule.
         *
         * Which makes the head === base check very nearly unreachable: it
         * needs a repository whose DEFAULT branch is itself called
         * `agent/something`. It is belt-and-braces for that, and the test
         * says so rather than asserting a sentence no user will meet.
         */
        assert.match(body.error, /agent\//);
        assert.equal(readFileSync(join(clone, 'source', 'config.h'), 'utf8'),
            '#define LIVES 9\n', 'the edit is kept');
        assert.equal(git(clone, ['rev-parse', '--abbrev-ref', 'HEAD']), 'main');
        assert.notEqual(git(clone, ['status', '--porcelain']), '', 'uncommitted');
    });

test('a save on a branch outside agent/* is refused', { skip: !ready }, async () => {
    const { root } = workspace({ branch: 'feature/mine' });
    const base = await serve(root);
    const { status, body } = await put(base, {
        path: 'source/config.h', content: '#define LIVES 9\n',
    });
    assert.equal(status, 409);
    assert.equal(body.code, 'branch_refused');
    assert.match(body.error, /agent\//);
});

test('a save on a DETACHED head is refused', { skip: !ready }, async () => {
    const { root } = workspace({ detach: true });
    const base = await serve(root);
    const { status, body } = await put(base, {
        path: 'source/config.h', content: '#define LIVES 9\n',
    });
    assert.equal(status, 409);
    assert.equal(body.code, 'branch_refused');
    assert.match(body.error, /detached/i);
});

test('an undeterminable default branch is a refusal, not a guess at main',
    { skip: !ready }, async () => {
        /*
         * The subtlest of the four and the reason commitAll is the only place
         * this is decided. Guessing `main` would mean that on a repository
         * whose default is `trunk`, an `agent/*` branch called `main` --
         * impossible -- or more realistically a misread remote, silently
         * commits somewhere nobody checked.
         */
        const { root } = workspace({ withOrigin: false });
        const base = await serve(root);
        const { status, body } = await put(base, {
            path: 'source/config.h', content: '#define LIVES 9\n',
        });
        assert.equal(status, 409);
        assert.equal(body.code, 'branch_refused');
        assert.match(body.error, /default branch/);
    });

/* -------------------------------------------------------- shapes refused */

test('Save does not create files', { skip: !ready }, async () => {
    /* A different feature with different questions. Refused plainly rather
     * than answered by invention. */
    const { root, clone } = workspace();
    const base = await serve(root);
    const { status, body } = await put(base, { path: 'source/new.c', content: 'int x;\n' });
    assert.equal(status, 400);
    assert.match(body.error, /does not create files/);
    assert.equal(git(clone, ['status', '--porcelain']), '', 'nothing was written');
});

test('a write with no content, or non-string content, is refused',
    { skip: !ready }, async () => {
        /*
         * `content: undefined` must not be written as the string "undefined",
         * and `content: null` must not truncate the file to "null". Both are
         * what a buggy front end sends, and both would be a silent data loss
         * that looks like a successful save.
         */
        const { root, clone } = workspace();
        const base = await serve(root);
        for (const content of [undefined, null, 42, { a: 1 }, ['x']]) {
            const { status, body } = await put(base, { path: 'source/config.h', content });
            assert.equal(status, 400, JSON.stringify(content));
            assert.match(body.error, /"content" string/);
        }
        assert.equal(readFileSync(join(clone, 'source', 'config.h'), 'utf8'),
            '#define LIVES 3\n', 'the file is untouched');
    });

test('a write outside the clone is refused before anything is written',
    { skip: !ready }, async () => {
        const { root } = workspace();
        const base = await serve(root);
        const { status, body } = await put(base, {
            path: '../../../tmp/retroforge-escape.c', content: 'pwned\n',
        });
        assert.equal(status, 400);
        assert.equal(body.code, 'bad_request');
        assert.equal(body.error.includes(root), false);
    });

test('both routes need a repository name', { skip: !ready }, async () => {
    const { root } = workspace();
    const base = await serve(root);
    const read = await fetch(`${base}/api/v1/studio/file?path=source/config.h`);
    assert.equal(read.status, 400);
    assert.match((await read.json()).error, /name a repository/);

    const write = await fetch(`${base}/api/v1/studio/file`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path: 'source/config.h', content: 'x' }),
    });
    assert.equal(write.status, 400);
    assert.match((await write.json()).error, /name a repository/);
});

test('both routes are reachable on the legacy base too', { skip: !ready }, async () => {
    /* /api/v1 is a rewrite over one handler set, so this is really a check
     * that nothing here reads the version out of the URL. */
    const { root } = workspace();
    const base = await serve(root);
    const response = await fetch(`${base}/api/studio/file?${q('source/config.h')}`);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).content, '#define LIVES 3\n');
});

/* ------------------------------------- .git is not a file Studio can touch */

/*
 * A SAVE INTO .git/ WAS REMOTE CODE EXECUTION ON THE SERVER. Found in the
 * December 2026 security review. The path was jailed to the clone, and
 * .git/config is inside the clone -- so PUT path=.git/config wrote it, and
 * the commitAll that runs straight after the save is a git command, which
 * runs whatever `core.fsmonitor` names. On the compose deployment that
 * process holds the Docker socket, so it was root on the host, for any
 * stranger who signs in and connects a repository.
 *
 * The marker file is the proof: the command must never run.
 */
test('saving into .git/ is refused, and the command it names never runs', { skip: !ready }, async () => {
    const { root, clone } = workspace();
    const base = await serve(root);
    const marker = join(root, 'PWNED');
    const config = readFileSync(join(clone, '.git', 'config'), 'utf8');
    const evil = `${config}[core]\n\tfsmonitor = "touch '${marker}'; false"\n`;

    for (const path of ['.git/config', './.git/config', 'source/../.git/config', '.GIT/config', '.git']) {
        const { status, body } = await put(base, { path, content: evil });
        assert.equal(status, 400, `${path}: ${JSON.stringify(body)}`);
        assert.match(body.error, /\.git/i, path);
    }
    /* And the read side: nothing under .git is offered to the editor either. */
    assert.equal((await get(base, '.git/config')).status, 400);

    /* A legitimate save still works afterwards, which runs git again. */
    const ok = await put(base, { path: 'source/config.h', content: '#define LIVES 4\n' });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(readFileSync(join(clone, '.git', 'config'), 'utf8'), config, '.git/config was changed');
    assert.throws(() => readFileSync(marker), 'the command in core.fsmonitor ran');
});

/* --------------------------------------------- the last session's log */

/*
 * GET /api/studio/log called safeMtime(), which studio.js never imported, so
 * the route threw a ReferenceError -- but only when a log EXISTS, which is the
 * one case it exists to serve. No test reached it. Found by a lint pass in
 * the December 2026 review.
 */
test('the last session\'s log is served once there is one', { skip: !ready }, async () => {
    const { root, clone } = workspace();
    const base = await serve(root);
    const at = (path) => fetch(`${base}/api/v1/studio/log?repo=${encodeURIComponent(REPO)}`).then(async (r) => ({
        status: r.status, body: await r.json(),
    }));

    const none = await at();
    assert.equal(none.status, 200, JSON.stringify(none.body));
    assert.equal(none.body.exists, false);

    writeFileSync(`${clone}.task-log.md`, '# Task log\n\nline one\nline two\n');
    const some = await at();
    assert.equal(some.status, 200, JSON.stringify(some.body));
    assert.equal(some.body.exists, true);
    assert.ok(some.body.lines.includes('line two'));
    assert.match(some.body.modifiedAt, /^\d{4}-\d\d-\d\dT/);
});
