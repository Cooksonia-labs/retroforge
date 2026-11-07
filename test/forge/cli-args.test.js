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
 *
 * PROMPT 29 TESTED THAT RULE BY BREAKING IT. A case asserting that --target
 * ACCEPTS wii and gc was added here with --dry-run, on the assumption that a
 * dry run stops before anything expensive. It does not: run.js calls
 * gateOrThrow() BEFORE the dryRun short-circuit, so each of the two cases made
 * a real content-gate model call. The pair took 58 seconds and spent money,
 * and in CI -- which has no credential -- it would simply fail. The positive
 * case now lives in scripts/forge-smoke.sh with the rest of the end-to-end
 * assertions, exactly as the footnote below already prescribes for the
 * visibility default.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { TARGETS, VISIBILITY_LEVELS } from '../../forge/game-json.js';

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
    for (const flag of ['--visibility', '--owner', '--target']) {
        const { code, out } = cli('a game', flag, '--dry-run');
        assert.equal(code, 1, out);
        assert.match(out, new RegExp(`${flag} needs a`), flag);
    }

    /* And at the end of the line, with nothing after it at all. */
    for (const flag of ['--visibility', '--owner', '--target']) {
        const { code, out } = cli('a game', flag);
        assert.equal(code, 1, out);
        assert.match(out, new RegExp(`${flag} needs a`), flag);
    }
});

test('--target refuses a console that is not one of the two', () => {
    /*
     * The same shape as --visibility above, and here for a sharper reason: a
     * target that got past the parser would reach toolchain/build.sh, which
     * refuses it again, and then a template Makefile, which refuses it a third
     * time. Three refusals sounds like belt and braces until you notice what
     * the failure looks like without the first one -- a Docker container
     * starting up to tell you that you typed "gamecube".
     *
     * "wii " with a trailing space is in the list on purpose: the Makefile
     * $(strip)s its copy, so that one WOULD build, and the CLI being stricter
     * than the thing it drives is the right way round.
     */
    for (const bad of ['gamecube', 'GC', 'Wii', 'gc2', 'wii ', 'PS1', 'psx', '']) {
        const { code, out } = cli('a game', '--target', bad, '--dry-run');
        assert.equal(code, 1, `${JSON.stringify(bad)}: ${out}`);
        assert.match(out, /--target (must be one of wii, gc, ps1|needs a console)/,
            JSON.stringify(bad));
    }
});

test('the refusal message names ps1, so the parser really took the new target', () => {
    /*
     * 'ps1' MOVED SIDES IN PROMPT 30, and it moved in three files at once:
     * the must-be-refused list above, and the equivalent lists in
     * test/public/install.test.js and test/server/queue.test.js, plus two
     * pinned "must be one of wii, gc" messages. Fixing the first one and
     * running the suite looks exactly like fixing them all, because the other
     * two are in files the first change does not touch. So the new target
     * gets a positive assertion rather than only an absence from a list.
     *
     * THE ASSERTION IS THE REFUSAL MESSAGE, NOT A SUCCESSFUL FORGE, AND THAT
     * IS DELIBERATE. The obvious version of this test --
     *
     *     cli('a game', '--target', 'ps1', '--dry-run')
     *
     * was written first and is wrong twice over. run.js calls the content
     * gate BEFORE the --dry-run short-circuit, so it is not a free call: it
     * took 9.3 seconds, spent real money on a model request, and then failed
     * on the gate's verdict rather than on anything about the target. In CI,
     * which has no credential, it could only ever fail.
     *
     * The message is built from TARGETS, so if 'ps1' were not in that list it
     * could not appear here -- which is the thing worth checking, at the cost
     * of one process and no API call. scripts/forge-smoke.sh owns the
     * end-to-end case where a ps1 forge actually runs; see the note at its
     * --target block.
     */
    const { code, out } = cli('a game', '--target', 'psx', '--dry-run');

    assert.equal(code, 1, out);
    assert.match(out, /\bps1\b/, out);

    /*
     * And the same positive assertion for every target added since, for the
     * same reason: a console that is in TARGETS but missing from the refusal
     * message is a console the parser accepts and nothing advertises.
     *
     * 'genesis' is Prompt 40's, and it is the one most likely to be spelled
     * some other way -- the console has two names, so `megadrive` and `md`
     * are both plausible guesses at the flag. The message naming the real one
     * is what turns a wrong guess into a one-line correction.
     *
     * 'n64' arrived in the same prompt and has the same problem from the other
     * direction: `nintendo64`, `64` and `nintendo-64` are all plausible, and
     * the ROM extension is `.z64`, which invites a `--target z64` as well.
     */
    for (const target of ['gba', 'psp', 'genesis', 'n64', 'nds', 'dreamcast']) {
        assert.match(out, new RegExp(`\\b${target}\\b`), `${target}: ${out}`);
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
    assert.match(out, /--target <t>/);
    for (const level of VISIBILITY_LEVELS) {
        assert.match(out, new RegExp(level), level);
    }
    for (const target of TARGETS) {
        assert.match(out, new RegExp(`\\b${target}\\b`), target);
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
