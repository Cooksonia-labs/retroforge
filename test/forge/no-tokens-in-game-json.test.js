/*
 * "store tokens server-side encrypted, NEVER IN game.json" -- the second half,
 * as an assertion rather than an assumption.
 *
 * It is already structurally true and that is exactly why it needs a test. The
 * record is written through `JSON.stringify(record, GAME_JSON_REPLACER, 2)`, whose
 * second argument is a key ALLOWLIST -- so an unlisted field is not rejected
 * at runtime, it is silently unrepresentable. Nothing anywhere says so, and the
 * next person to add a field to that array has no way to know they are also
 * widening the only thing standing between a credential and a committed file.
 *
 * The array replacer has a second property worth pinning: it applies
 * RECURSIVELY, to nested objects as well as the top level. So a token tucked
 * inside an existing permitted key is dropped too -- which is the shape this
 * would actually take if it ever happened, since nobody adds `accessToken` to a
 * game record on purpose.
 *
 * And a repo-wide sweep, because a guard on the writer says nothing about what
 * is already on disk.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    GAME_JSON_KEYS, GAME_JSON_REPLACER, readGameJson, writeGameJson,
} from '../../forge/game-json.js';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/* The prefixes GitHub uses for the tokens this project can hold: OAuth app
 * user tokens (gho_), personal access tokens (ghp_), user-to-server (ghu_),
 * server-to-server (ghs_) and refresh (ghr_). */
const TOKEN_PREFIXES = ['gho_', 'ghp_', 'ghu_', 'ghs_', 'ghr_'];

test('the key allowlist is exactly these fifteen fields', () => {
    /*
     * Pinned by VALUE, not by a regex over the names. The first version of
     * this test screened for /token/ and failed on `tokens` -- which is the
     * model's token COUNT for the run, a perfectly good field. A guess about
     * what a credential looks like would keep mis-firing on honest names and,
     * worse, would pass a dishonest one spelled slightly differently.
     *
     * An exact list makes widening the allowlist a deliberate act with a
     * failing test in front of it, which is the point: this array is the only
     * thing standing between a credential and a committed file, and adding to
     * it is otherwise a one-line edit nobody reviews.
     *
     * `hardwareTested` joined in Prompt 43. The count was RECOUNTED off the
     * list rather than incremented.
     */
    assert.deepEqual(GAME_JSON_KEYS, [
        'slug', 'title', 'prompt', 'template', 'targets', 'parent', 'createdAt',
        'status', 'remixCount', 'owner', 'visibility', 'costUsd', 'tokens',
        'keySource', 'hardwareTested',
    ]);
});

test('the REPLACER is pinned too -- it is the list that reaches the file', () => {
    /*
     * ADDED IN PROMPT 43 BECAUSE THAT PROMPT MOVED THE SECURITY BOUNDARY, and
     * the test above would not have noticed.
     *
     * `hardwareTested` holds an object, and `JSON.stringify`'s array replacer
     * filters nested names at every depth -- so game-json.js grew a second
     * constant, GAME_JSON_REPLACER, which is what the write actually passes.
     * GAME_JSON_KEYS is now the SCHEMA; the replacer is the allowlist.
     *
     * The test above pins the schema. Had it stayed the only one, the list
     * that genuinely decides what bytes land in a committed file would have
     * been unpinned: a one-line `GAME_JSON_REPLACER` edit adding a nested
     * `githubToken` would reach game.json with every test in this file still
     * green, which is precisely the one-line-nobody-reviews hole the
     * assertion above exists to close.
     *
     * So both lists are pinned, and their DIFFERENCE is pinned, so a new
     * nested name cannot be slipped in as a schema change either.
     */
    assert.deepEqual(GAME_JSON_REPLACER, [
        'slug', 'title', 'prompt', 'template', 'targets', 'parent', 'createdAt',
        'status', 'remixCount', 'owner', 'visibility', 'costUsd', 'tokens',
        'keySource', 'hardwareTested',
        // The only nested names the record has, both from hardwareTested.
        'device', 'date',
    ]);
    assert.deepEqual(
        GAME_JSON_REPLACER.filter((k) => !GAME_JSON_KEYS.includes(k)),
        ['device', 'date'],
        'the replacer may exceed the schema only by hardwareTested\'s nested names',
    );
});

test('a token handed to writeGameJson never reaches the file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rf-gj-'));
    const slug = 'a-game';
    const token = 'gho_fakepretendtokenvalue0123456';

    mkdirSync(join(dir, slug), { recursive: true });
    writeGameJson({
        dir: join(dir, slug),
        slug,
        title: 'A GAME',
        prompt: 'a game',
        template: 'top-down',
        parent: null,
        createdAt: '2026-11-01T00:00:00.000Z',
        status: 'ok',

        /* Three shapes, because the replacer is recursive and only one of them
         * is the obvious one. */
        accessToken: token,
        githubToken: token,
        connection: { accessToken: token, login: 'octocat' },
    });

    const onDisk = readFileSync(join(dir, slug, 'game.json'), 'utf8');
    assert.ok(!onDisk.includes(token), 'the token must not be in the record');
    assert.ok(!onDisk.includes('accessToken'), 'nor the field name');
    assert.ok(!onDisk.includes('githubToken'));
    /* Nested too: the array replacer applies at every depth. */
    assert.ok(!onDisk.includes('connection'));

    /* And the record still round-trips, so this is not passing because the
     * write failed -- which it would also do if writeGameJson had thrown and
     * left no file at all. readGameJson returns {record, error}. */
    const { record, error } = readGameJson(join(dir, slug));
    assert.equal(error, null);
    assert.equal(record.slug, slug);
    assert.equal(record.status, 'ok');
    assert.equal(record.accessToken, undefined, 'and the field did not survive');
});

test('no file git tracks contains a GitHub token', () => {
    /*
     * `git ls-files`, not `find .` -- a repo-wide scan has to use git's own
     * file set or it sweeps up workspace/ and state/, which are gitignored
     * precisely because they hold other people's code and encrypted
     * credentials. Scanning those would make this test fail on a machine that
     * has run a task, for a reason that is not a problem.
     */
    const tracked = execFileSync('git', ['ls-files', '-z'], {
        cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
    }).split('\0').filter(Boolean);

    assert.ok(tracked.length > 100, `only ${tracked.length} tracked files -- is this a checkout?`);

    const offenders = [];
    for (const relative of tracked) {
        let body;
        try {
            body = readFileSync(join(REPO_ROOT, relative), 'latin1');
        } catch {
            /* A symlink or a file removed since ls-files ran. */
            continue;
        }
        for (const prefix of TOKEN_PREFIXES) {
            /*
             * The prefix plus real token characters, so the prefixes NAMED in
             * this file and in the comments that discuss them do not match
             * themselves. A GitHub token is the prefix followed by at least 16
             * of [A-Za-z0-9].
             */
            const pattern = new RegExp(`${prefix}[A-Za-z0-9]{16,}`, 'g');
            for (const [found] of body.matchAll(pattern)) {
                /*
                 * THE RULE, NOT THE EXCEPTION. The tests need token-shaped
                 * strings, and the first version of this scan duly found them
                 * and failed -- so something has to give. Excluding test/
                 * would be the easy answer and the wrong one: a REAL token
                 * pasted into a fixture is exactly the accident worth
                 * catching, and that is where it would land.
                 *
                 * So the rule is that a token-shaped literal anywhere git
                 * tracks must be visibly fake. A genuine GitHub token cannot
                 * contain the word "fake", which makes this a property of the
                 * string rather than a list of files to ignore -- and it means
                 * a new test file is covered the moment it is written, with no
                 * allowlist to remember to update.
                 */
                if (found.toLowerCase().includes('fake')) {
                    continue;
                }
                offenders.push(`${relative}: ${found.slice(0, 8)}…`);
            }
        }
    }

    assert.deepEqual(offenders, [], 'these tracked files look like they contain a token');
});

test('the scan would actually catch one', () => {
    /*
     * The negative control. The sweep above passes trivially if its regex is
     * wrong, and a repo-wide "found nothing" is exactly what looking in the
     * wrong place produces -- so the pattern is tested against a string that
     * must match and strings that must not.
     */
    const pattern = new RegExp(`${TOKEN_PREFIXES[0]}[A-Za-z0-9]{16,}`);

    /*
     * COMPOSED AT RUNTIME, and the guard is why.
     *
     * This control has to be an UNMARKED token-shaped string -- that is the
     * whole thing it proves. Written as a literal it made the sweep above
     * fail on this very file the moment the file was committed, which is the
     * guard working exactly as intended. So the prefix is joined to the body
     * here rather than sitting in the source as one token-shaped run of
     * characters.
     */
    const unmarked = TOKEN_PREFIXES[0] + '0123456789abcdefghij';
    const tooShort = TOKEN_PREFIXES[0] + 'short';

    assert.ok(pattern.test(unmarked), 'a real-shaped token must match');
    assert.ok(!pattern.test(TOKEN_PREFIXES[0]), 'the bare prefix must not');
    assert.ok(!pattern.test(tooShort), 'nor something too short to be a token');

    /*
     * And the "fake" carve-out must be narrow enough to still catch a real
     * one. It is a substring test on the MATCH, so a token that happens to
     * contain the letters is exempt -- a 1-in-millions coincidence, against
     * the certainty of either excluding test/ wholesale or maintaining an
     * allowlist that goes stale the first time somebody adds a file.
     */
    const exempt = (value) => value.toLowerCase().includes('fake');
    assert.ok(exempt('gho_fakeoauthtokenvalue0123456789'), 'a marked fixture is exempt');
    assert.ok(!exempt(unmarked), 'an unmarked token is not');
});

test('workspace/ and state/ cannot be committed, as directories OR symlinks', () => {
    /*
     * The other half of "never in game.json": the two places a token and
     * somebody else's source actually live. A gitignore rule is only worth
     * what `git check-ignore` says about it, and this repo has already been
     * caught twice by the difference -- `*.gba` silently swallowing
     * Dockerfile.gba, and `node_modules/` with a trailing slash failing to
     * match a SYMLINK to a sibling checkout.
     *
     * So both forms are checked. A second worktree commonly has one of these
     * as a symlink, and the slashed form would not match it: the directory
     * would show up untracked and un-ignored, one `git add -A` away from
     * committing an encrypted credential or a stranger's repository.
     */
    for (const path of ['workspace', 'state', 'workspace/github-1/o/r', 'state/connections/x.json']) {
        const status = spawnSync('git', ['check-ignore', '--quiet', path], { cwd: REPO_ROOT });
        assert.equal(status.status, 0, `${path} must be gitignored`);
    }

    /* The negative control: check-ignore must not simply say yes to
     * everything, or the four assertions above are vacuous. */
    const tracked = spawnSync('git', ['check-ignore', '--quiet', 'forge/git.js'], { cwd: REPO_ROOT });
    assert.equal(tracked.status, 1, 'a tracked file must NOT be reported as ignored');
});
