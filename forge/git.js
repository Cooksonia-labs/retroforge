/*
 * git.js -- every git command Prompt 32 runs, and the two rules it enforces.
 *
 * Split from repo-task.js because these are the operations that touch a
 * CREDENTIAL and a REF NAMESPACE, and both deserve to be reviewable in one
 * place rather than scattered through a pipeline.
 *
 * ------------------------------------------------------------------ rule 1
 * THE TOKEN NEVER REACHES argv OR .git/config.
 *
 * The obvious way to clone a private repo is
 * `git clone https://<token>@github.com/o/r.git`, and it is wrong twice over.
 * That URL is written into .git/config as `remote.origin.url` and stays there
 * for the life of the clone -- so the token outlives the request, survives a
 * disconnect that only revokes the record, and lands in any tarball of the
 * workspace. And it is an argv, so it is visible in `ps` to every process on
 * the box for as long as the clone runs.
 *
 * So: the remote URL is stored credential-free, and the credential arrives
 * through GIT_ASKPASS -- a three-line helper script that reads the token from
 * its own environment. `credential.helper=` is forced empty on every
 * invocation as well, because on macOS the default helper is osxkeychain,
 * which would quietly copy the token into the operator's login keychain where
 * nothing in this repo could ever revoke it.
 *
 * GIT_TERMINAL_PROMPT=0 is what turns a missing credential into an error
 * instead of a process that hangs forever waiting for a tty that is not there.
 *
 * ------------------------------------------------------------------ rule 2
 * THE AGENT ONLY EVER WORKS ON agent/<task>, AND THIS FILE CANNOT BE TALKED
 * OUT OF IT.
 *
 * The prompt's words are "it never commits to the default branch". The first
 * and most important enforcement is not here at all -- it is that the agent
 * has no git tool, so it cannot commit anything anywhere; forge's own code
 * does every commit. What is here is the backstop for forge's own code:
 *
 *   - branchFor() runs the task name through git's OWN `check-ref-format`
 *     rather than a hand-written regex, so a task called `../main` or
 *     `x/../../main` is refused by the same parser git uses.
 *   - commitAll() refuses unless HEAD is a branch, that branch starts with
 *     `agent/`, and it is not the default branch -- all three, every time.
 *   - pushBranch() writes an explicit `HEAD:refs/heads/agent/<task>` refspec.
 *     A bare `git push` would obey the remote's push.default and could update
 *     a branch nobody named.
 *
 * Each of those refusals is executed in test/forge/git.test.js, because a
 * guard whose refusal has never run is a guard nobody has tested.
 */

import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export class GitError extends Error {}

/** The one branch namespace an agent may ever write to. */
export const AGENT_BRANCH_PREFIX = 'agent/';

/*
 * Git asks for a username and then a password, calling GIT_ASKPASS once for
 * each with the prompt as argv[1]. "x-access-token" is the username GitHub
 * documents for token auth; the password is the token.
 *
 * Written fresh per run into a 0700 directory rather than kept in the repo: a
 * committed script that reads a token from the environment is a confusing
 * thing to find, and a per-run temp file cannot be left behind pointing at a
 * stale credential.
 */
function writeAskpass() {
    const dir = mkdtempSync(join(tmpdir(), 'rf-git-'));
    const script = join(dir, 'askpass.sh');
    writeFileSync(script, '#!/bin/sh\n'
        + '# Written by forge/git.js. Reads the token from its own environment;\n'
        + '# the token is never an argument to this script or to git.\n'
        + 'case "$1" in\n'
        + "  Username*) printf '%s' \"x-access-token\" ;;\n"
        + '  *) printf \'%s\' "$RF_GIT_TOKEN" ;;\n'
        + 'esac\n');
    chmodSync(script, 0o700);
    return script;
}

/**
 * Runs git. Returns {ok, stdout, stderr, status}; never throws for a non-zero
 * exit, so callers decide what a failure means.
 *
 * `token` is passed through the environment only. Anything that comes back
 * from git is scrubbed of it before it can reach a log or an error message --
 * git echoes URLs in its errors, and a token in an error string ends up in
 * forge-log.md, which is committed.
 */
export function git(args, { cwd = process.cwd(), token = null, timeoutMs = 120_000 } = {}) {
    const askpass = token ? writeAskpass() : null;

    const result = spawnSync('git', [
        /*
         * Forced empty, not merely unset: an operator's ~/.gitconfig may name
         * a helper, and inheriting it would store the token outside this
         * repo's control. See rule 1.
         */
        '-c', 'credential.helper=',
        /*
         * And no command the REPOSITORY'S OWN config names. A clone here is a
         * stranger's checkout, and `core.fsmonitor` or a hook in it runs on
         * the next ordinary git call -- the December 2026 review turned that
         * into code execution through a Studio save into .git/config. The
         * jail now refuses that write (forge/jail.js); these two flags are
         * the second wall, for any other way a config or hook gets there.
         * Command-line -c outranks every config file.
         */
        '-c', 'core.fsmonitor=false',
        '-c', 'core.hooksPath=/dev/null',
        ...args,
    ], {
        cwd,
        encoding: 'utf8',
        timeout: timeoutMs,
        env: {
            ...process.env,
            GIT_TERMINAL_PROMPT: '0',
            ...(askpass ? { GIT_ASKPASS: askpass, RF_GIT_TOKEN: token } : {}),
        },
    });

    const scrub = (text) => {
        const s = String(text ?? '');
        return token ? s.split(token).join('***') : s;
    };

    return {
        ok: result.status === 0,
        status: result.status,
        stdout: scrub(result.stdout).trim(),
        stderr: scrub(result.stderr).trim(),
    };
}

/** Runs git and throws a scrubbed GitError if it fails. */
export function gitOrThrow(args, options = {}) {
    const result = git(args, options);
    if (!result.ok) {
        throw new GitError(
            `git ${args.filter((a) => a !== '-c' && !a.startsWith('credential.')).join(' ')} `
            + `failed (${result.status}): ${result.stderr || result.stdout || 'no output'}`,
        );
    }
    return result;
}

/**
 * The branch name for a task, validated by git itself.
 *
 * Slugging first and validating after is deliberate belt and braces: the slug
 * removes the characters that make a ref name awkward, and
 * `check-ref-format` is the authority on whether what is left is legal. A
 * hand-written regex here would be a second, worse implementation of a parser
 * git already ships -- and the thing being defended against is precisely the
 * input a naive regex mishandles (`..`, a trailing `.lock`, a leading dash).
 */
export function branchFor(task) {
    const slug = String(task ?? '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60);

    if (slug === '') {
        throw new GitError(
            'that task name has no usable characters, so there is no branch to put it on',
        );
    }

    const branch = `${AGENT_BRANCH_PREFIX}${slug}`;
    const check = git(['check-ref-format', '--branch', branch]);
    if (!check.ok) {
        throw new GitError(`git will not accept "${branch}" as a branch name`);
    }
    return branch;
}

/** Clones into `dir`, leaving no credential in .git/config. */
export function clone({ url, dir, token = null, depth = 0 }) {
    if (/@/.test(String(url))) {
        /*
         * A URL with userinfo in it is the mistake this whole file exists to
         * prevent, so it is refused rather than passed through -- including
         * when a caller builds one by hand believing it is convenient.
         */
        throw new GitError(
            'refusing a clone URL containing credentials; pass the token separately',
        );
    }
    gitOrThrow([
        'clone',
        ...(depth > 0 ? ['--depth', String(depth)] : []),
        url, dir,
    ], { token, timeoutMs: 600_000 });
}

/** The branch HEAD is on, or null in detached HEAD. */
export function headBranch(dir) {
    const result = git(['symbolic-ref', '--quiet', '--short', 'HEAD'], { cwd: dir });
    return result.ok && result.stdout !== '' ? result.stdout : null;
}

/**
 * The remote's default branch, asked of the remote rather than assumed.
 *
 * `origin/HEAD` is only present if the clone set it, so this reads the remote
 * ref directly. Returns null when it genuinely cannot be determined, and
 * callers treat that as a reason to refuse rather than a reason to guess --
 * guessing "main" on a repo whose default is "master" would be a guard that
 * silently stops guarding.
 */
export function defaultBranch(dir, { token = null } = {}) {
    const shown = git(['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], { cwd: dir });
    if (shown.ok && shown.stdout.startsWith('origin/')) {
        return shown.stdout.slice('origin/'.length);
    }
    const remote = git(['ls-remote', '--symref', 'origin', 'HEAD'], { cwd: dir, token });
    if (remote.ok) {
        const match = remote.stdout.match(/^ref:\s+refs\/heads\/(\S+)\s+HEAD$/m);
        if (match) {
            return match[1];
        }
    }
    return null;
}

/** Creates and switches to `branch`, which must be in the agent namespace. */
export function checkoutNewBranch(dir, branch) {
    assertAgentBranch(branch);
    gitOrThrow(['checkout', '-b', branch], { cwd: dir });
}

/**
 * The namespace check, as its own exported function so the tests can call it
 * directly and so every caller uses the same sentence.
 */
export function assertAgentBranch(branch) {
    if (typeof branch !== 'string' || !branch.startsWith(AGENT_BRANCH_PREFIX)) {
        throw new GitError(
            `refusing to work on "${branch}": the agent only ever writes to `
            + `${AGENT_BRANCH_PREFIX}<task> branches`,
        );
    }
    if (branch === AGENT_BRANCH_PREFIX) {
        throw new GitError(`"${branch}" names no task`);
    }
    const check = git(['check-ref-format', '--branch', branch]);
    if (!check.ok) {
        throw new GitError(`git will not accept "${branch}" as a branch name`);
    }
}

/*
 * What a build leaves behind, and what must never enter somebody else's
 * repository.
 *
 * THIS IS A REAL DEFECT AND IT PREDATES PROMPT 47 FOR THE AGENT. Since
 * Prompt 33 the agent's `run_build` compiles the clone IN PLACE
 * (forge/repo-worker.js calls buildGame on the checkout), and repo-task.js
 * then commits with `git add --all` -- so an agent pull request could carry
 * object files, a .elf and a .dol. Prompt 47 made it routine by giving the
 * user a Build button over the same clone; driving that loop once left
 * seventeen untracked artefacts sitting beside the edit.
 *
 * It is the `description.md` lesson in CLAUDE.md, which says it plainly:
 * forge's own files must not land in a stranger's checkout, because
 * `git add --all` will commit them.
 *
 * MATCHED AGAINST UNTRACKED FILES ONLY, which is the part worth getting
 * right. A pathspec exclusion would also drop a TRACKED file -- a project
 * that legitimately versions a `build/` directory of scripts would silently
 * stop having its changes committed, which is a worse bug than the one being
 * fixed. Anything git already tracks is the project's business and is always
 * staged; this list only decides which NEW files are forge's litter.
 */
export const BUILD_ARTIFACT_PATTERNS = Object.freeze([
    /* Directories make.sh and build.sh write into. */
    /^build\//, /^dist\//,
    /* Intermediates, on every toolchain here. */
    /\.(o|d|a|map|lst|sym)$/,
    /* The linked outputs, one per console. */
    /\.(elf|dol|gba|nds|z64|gen|bin|cue|iso|pbp)$/i,
    /^EBOOT\.PBP$/, /^1ST_READ\.BIN$/,
]);

/** Is this untracked path something a build produced rather than the user? */
export function isBuildArtifact(path) {
    return BUILD_ARTIFACT_PATTERNS.some((pattern) => pattern.test(String(path ?? '')));
}

/**
 * The files a commit would stage: tracked changes, plus untracked files that
 * are not build output.
 *
 * `paths` narrows it to those files, which is what a hand edit needs -- a
 * Studio save commits the one file it wrote.
 */
export function stageable(dir, { paths = null } = {}) {
    const limit = paths ? ['--', ...paths] : [];

    /* Tracked modifications and deletions. Always staged, whatever they are
     * named: a tracked file is the project's business. */
    const tracked = git(['diff', '--name-only', 'HEAD', ...limit], { cwd: dir })
        .stdout.split('\n').filter(Boolean);

    /* New files, minus anything .gitignore already excludes, minus ours. */
    const untracked = git(['ls-files', '--others', '--exclude-standard', ...limit],
        { cwd: dir }).stdout
        .split('\n')
        .filter(Boolean)
        .filter((path) => !isBuildArtifact(path));

    return { tracked, untracked, all: [...tracked, ...untracked] };
}

/**
 * True if there is anything to commit.
 *
 * Asks the SAME question the staging asks, so a worktree holding nothing but
 * build output reports no changes rather than producing an empty commit.
 */
export function hasChanges(dir, { paths = null } = {}) {
    return stageable(dir, { paths }).all.length > 0;
}

/**
 * Commits everything in the worktree, refusing on the wrong branch.
 *
 * THREE conditions, all required, every call. Two of them would be enough to
 * pass a casual review and would leave a hole: checking only the prefix
 * permits a repo whose default branch is literally called `agent/main`, and
 * checking only "not the default branch" permits committing to any other
 * branch the user has, which is not what "only ever works on agent/<task>"
 * says.
 */
export function commitAll(dir, message, {
    expectedBranch = null,
    token = null,
    /*
     * WHICH FILES. Null means everything, which is what an agent session
     * wants: it may have touched any number of files and the parent cannot
     * know which.
     *
     * A HAND EDIT PASSES THE ONE FILE IT WROTE, and that is not tidiness --
     * it is the `description.md` bug one directory over. `git add --all` in
     * somebody else's checkout commits whatever is lying there, and since
     * Prompt 47 Build compiles the clone IN PLACE, what is lying there is
     * `build/*.o`, a `.elf` and a `.dol`. Found by building a real clone and
     * reading `git status`: seventeen untracked artefacts that the next Save
     * would have swept into the user's branch and then into their pull
     * request. Narrowing the add is the fix; asking the user's repository to
     * carry a .gitignore for our toolchain is not.
     */
    paths = null,
} = {}) {
    const head = headBranch(dir);
    if (head === null) {
        throw new GitError(
            'HEAD is detached, so there is no branch to commit to. Refusing.',
        );
    }
    assertAgentBranch(head);
    if (expectedBranch !== null && head !== expectedBranch) {
        throw new GitError(
            `HEAD is on "${head}" but this task is "${expectedBranch}". Refusing to commit.`,
        );
    }

    const base = defaultBranch(dir, { token });
    if (base === null) {
        throw new GitError(
            'could not determine the default branch, so "never commit to the default '
            + 'branch" cannot be checked. Refusing rather than guessing.',
        );
    }
    if (head === base) {
        throw new GitError(
            `"${head}" IS this repository's default branch. The agent never commits there.`,
        );
    }

    if (!hasChanges(dir, { paths })) {
        return { committed: false, branch: head, base };
    }

    /*
     * STAGED BY NAME rather than with `--all`, so forge's own build output
     * cannot ride along into somebody else's commit. `--` keeps a path that
     * looks like a flag or a ref a path. See BUILD_ARTIFACT_PATTERNS.
     */
    gitOrThrow(['add', '--', ...stageable(dir, { paths }).all], { cwd: dir });
    gitOrThrow([
        /* A fresh clone on a server has no user identity configured, and git
         * refuses to commit without one. Set per-invocation rather than
         * written into the clone's config. */
        '-c', 'user.name=Quovel agent',
        '-c', 'user.email=agent@retroforge.invalid',
        'commit', '--message', message,
    ], { cwd: dir });

    return { committed: true, branch: head, base, sha: git(['rev-parse', 'HEAD'], { cwd: dir }).stdout };
}

/**
 * Pushes the branch with an explicit refspec.
 *
 * `HEAD:refs/heads/<branch>` names both ends. A bare `git push` consults the
 * remote and push.default and can update a branch the caller never mentioned;
 * naming the destination ref makes "which branch does this write" a property
 * of this line rather than of the clone's configuration.
 */
export function pushBranch(dir, branch, { token = null, force = false } = {}) {
    assertAgentBranch(branch);
    const head = headBranch(dir);
    if (head !== branch) {
        throw new GitError(`HEAD is on "${head}", not "${branch}"; refusing to push`);
    }
    gitOrThrow([
        'push',
        ...(force ? ['--force-with-lease'] : []),
        'origin', `HEAD:refs/heads/${branch}`,
    ], { cwd: dir, token, timeoutMs: 300_000 });
    return branch;
}

/** The remote URL, for asserting no credential was persisted. */
export function remoteUrl(dir) {
    const result = git(['config', '--get', 'remote.origin.url'], { cwd: dir });
    return result.ok ? result.stdout : null;
}
