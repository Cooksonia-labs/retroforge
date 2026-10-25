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
 * EVERY CASE HERE IS A REFUSAL, which is what keeps this file fast and inert:
 * parseArgs throws before anything is scaffolded, so no case reaches an agent,
 * a Docker build, the filesystem, or -- the one that mattered -- Dolphin. See
 * the note at the foot of this file.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { VISIBILITY_LEVELS } from '../../forge/game-json.js';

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

/*
 * THE DEFAULT IS ASSERTED IN scripts/forge-smoke.sh, NOT HERE, and that is a
 * correction rather than a preference.
 *
 * This file briefly drove a real `node forge/cli.js` run to prove the CLI
 * stamps null for both fields. It worked, and it had a side effect nobody
 * would predict from reading it: a finished run calls finish.js:169 ->
 * scripts/preview.sh, which launches Dolphin -- and on this machine Dolphin
 * READS THE DOL AND NEVER EXITS (CLAUDE.md: "the process stays alive and
 * sleeping with its CPU decaying to ~1%"). So every `make test` left a GUI
 * process behind, and scripts/mutate.py runs `make test` once per mutation:
 * a 50-mutation run opened fifty Dolphins.
 *
 * A unit suite must not be able to do that. The assertion lives in
 * forge-smoke.sh, which is the stage built for Docker-dependent end-to-end
 * checks and already asserts both fields are null on a CLI forge:
 *
 *     [[ "$(read_field "$game_json" owner)" = "None" ]] || die ...
 *     [[ "$(read_field "$game_json" visibility)" = "None" ]] || die ...
 *
 * The cost is honest: the mutation "the CLI invents a default visibility" is
 * caught by an opt-in stage (SMOKE_DEEP=1) rather than by `make test`. That
 * is the same bargain forge-smoke.sh already strikes for every other
 * end-to-end property, and it beats a test suite that spawns windows.
 */
