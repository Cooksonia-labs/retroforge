/*
 * forge/cli.js's flags, driven as a real process.
 *
 * WHY A SUBPROCESS AND NOT AN IMPORT. cli.js calls main() at module scope --
 * forge/list.js exists as a separate module purely because of it, since "a
 * test that imported it to check the table would execute the CLI". So
 * parseArgs cannot be imported, and the only honest way to test the flags is
 * to run the thing and read what it says.
 *
 * WHY THIS FILE EXISTS AT ALL. Two Prompt 26 breakages survived a
 * 50-mutation run over a green suite:
 *
 *     SURVIVED  the CLI invents a default visibility
 *     SURVIVED  the CLI accepts any --visibility value
 *
 * Nothing tested the CLI's argument handling. `--template` had been
 * unguarded the same way since Prompt 16; it is pinned here too, because the
 * reason those two survived is the absence of this file rather than anything
 * specific to the new flags.
 *
 * `--dry-run` keeps every case free: it scaffolds and assembles instructions,
 * then stops before the first agent call. No credential, no Docker, no spend.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

import { VISIBILITY_LEVELS } from '../../forge/game-json.js';
import { slugify } from '../../forge/slug.js';

/*
 * The real-run test below needs Docker, and `make test` must not. Every route
 * test in test/server/ skips the same way when express is absent, for the
 * reason app.test.js states: "CI runs `make test` with no install step -- and
 * the rest of this suite must still run there". The probe is a real command
 * rather than an env var, so it cannot silently hide a broken path on a
 * machine that does have Docker.
 */
const dockerAvailable = spawnSync('docker', ['info'], { stdio: 'ignore' }).status === 0;

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** `node forge/cli.js ...` in the real checkout. */
function cli(...args) {
    const result = spawnSync(process.execPath, ['forge/cli.js', ...args], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        env: { ...process.env, FORGE_HEADLESS: '1' },
    });
    return {
        code: result.status,
        out: `${result.stdout ?? ''}${result.stderr ?? ''}`,
    };
}

test('--visibility refuses a level that is not one of the three', () => {
    /*
     * MUTATION SURVIVOR. Refused at the CLI as well as at the queue because
     * this is the layer a script or a person reaches directly, and the
     * refusal further down -- writeGameJson's -- is swallowed by design:
     * run.js calls that write from a `finally` and downgrades its throw to a
     * warning, so a bad level there produces a run with NO record, reported
     * as `interrupted`. That is a terrible answer to "friends is not a
     * visibility".
     */
    for (const bad of ['friends', 'PUBLIC', 'Private', 'unlist']) {
        const { code, out } = cli('a game', '--visibility', bad, '--dry-run');
        assert.equal(code, 1, `${bad}: ${out}`);
        assert.match(out, /--visibility must be one of private, unlisted, public/, bad);
    }
});

test('--visibility and --owner refuse a missing value rather than eating the next flag', () => {
    /*
     * `--visibility --dry-run` must not read "--dry-run" as the level. The
     * `startsWith('-')` guard is what stops it, and without a test the flag
     * would silently consume the flag after it -- turning a typo into a run
     * with a visibility of "--dry-run" and no dry run.
     */
    for (const flag of ['--visibility', '--owner']) {
        const { code, out } = cli('a game', flag, '--dry-run');
        assert.equal(code, 1, out);
        assert.match(out, new RegExp(`${flag} needs a`), flag);
    }

    /* And at the end of the line, with nothing after it at all. */
    for (const flag of ['--visibility', '--owner']) {
        const { code, out } = cli('a game', flag);
        assert.equal(code, 1, out);
        assert.match(out, new RegExp(`${flag} needs a`), flag);
    }
});

test('an unknown flag is refused rather than taken as the prompt', () => {
    /* A typo like --forse would otherwise become the name of a game. */
    const { code, out } = cli('a game', '--visibilty', 'private');
    assert.equal(code, 1);
    assert.match(out, /unknown option --visibilty/);
});

test('--help lists both new flags, so the usage text cannot drift from the parser', () => {
    /*
     * cli.js carries its flag list TWICE -- once in USAGE and once in the
     * file header -- and a flag the parser accepts but --help never mentions
     * is a flag nobody discovers.
     */
    const { code, out } = cli('--help');
    assert.equal(code, 0);
    assert.match(out, /--owner <name>/);
    assert.match(out, /--visibility <l>/);
    for (const level of VISIBILITY_LEVELS) {
        assert.match(out, new RegExp(level), level);
    }
});

test('the CLI invents neither an owner nor a visibility', { skip: !dockerAvailable }, () => {
    /*
     * MUTATION SURVIVOR, and the load-bearing half of Prompt 26's legacy
     * decision. A game forged from a terminal belongs to the filesystem it is
     * on: there is no session to read an identity from, and stamping a
     * made-up one would make the record claim something untrue. Null owner
     * plus null visibility is how every pre-Prompt-26 record already reads,
     * so `node forge/cli.js "..."` behaves exactly as it did.
     *
     * Asserted through a REAL RUN rather than by reading the defaults,
     * because the defaults are three hand-offs away from the record: options
     * -> runPrepared -> the `finally` that writes game.json.
     */
    const work = mkdtempSync(join(tmpdir(), 'retroforge-cliargs-'));
    test.after(() => rmSync(work, { recursive: true, force: true }));

    /*
     * A --dry-run writes no record on purpose, so the record has to come from
     * a real run -- which needs an agent. A stub agent, handed the same argv
     * the real one gets, makes it free: the same approach scripts/smoke.sh
     * uses, for the same reason.
     */
    const agent = join(work, 'claude');
    mkdirSync(work, { recursive: true });
    const stub = [
        '#!/usr/bin/env bash',
        'set -euo pipefail',
        "printf '\\n/* cli-args test was here */\\n' >>source/main.c",
        'cat >description.md <<DESC',
        'A diver carries a lantern down a trench while the current pulls harder each',
        'round. Keep the light alive, read the drift, and do not let the dark take it.',
        'DESC',
        `printf '{"type":"result","subtype":"success","is_error":false,'`,
        `printf '"result":"ok","total_cost_usd":0,"num_turns":1,'`,
        `printf '"session_id":"cliargs","permission_denials":[]}\\n'`,
        '',
    ].join('\n');
    writeFileSync(agent, stub);
    chmodSync(agent, 0o755);

    const prompt = 'cli args test a diver carries a lantern';
    /* Derived, never typed. slugify caps at 40 characters on a WORD boundary,
     * so the answer is not something to guess -- the first version of this
     * line guessed and lost a word. */
    const slug = slugify(prompt);
    const result = spawnSync(process.execPath, ['forge/cli.js', prompt, '--force', '--headless'], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        env: { ...process.env, FORGE_HEADLESS: '1', FORGE_CLAUDE_CMD: agent },
    });
    test.after(() => {
        rmSync(join(REPO_ROOT, 'games', slug), { recursive: true, force: true });
        rmSync(join(REPO_ROOT, 'dist', slug), { recursive: true, force: true });
        rmSync(join(REPO_ROOT, 'dist', `${slug}-sd.zip`), { force: true });
    });

    assert.equal(result.status, 0, `${result.stdout}${result.stderr}`);
    const record = JSON.parse(
        readFileSync(join(REPO_ROOT, 'games', slug, 'game.json'), 'utf8'));
    assert.equal(record.owner, null, 'a terminal has no identity to stamp');
    assert.equal(record.visibility, null, 'and makes no choice on somebody\'s behalf');

    /*
     * ONE real run, not two. The other direction -- flags given, flags
     * recorded -- costs another Docker build for a claim already proved
     * twice over: scripts/forge-smoke.sh asserts the same two fields on a
     * CLI run, and the end-to-end check drives server -> argv -> cli ->
     * record and reads back owner "test:alice". What only a real CLI run can
     * show is the DEFAULT, because that is the half the legacy decision rests
     * on, so that is the half that gets the build.
     */
});
