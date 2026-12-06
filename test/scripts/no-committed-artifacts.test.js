/*
 * No console artifact is committed, for any of the nine consoles.
 *
 * CLAUDE.md's conventions say it in one line -- "`dist/` and `build/` are
 * gitignored. Nothing generated is ever committed: no `.dol`, no `.elf`, no
 * `.map`, no object files" -- and nothing enforced it. Two ROMs had been in
 * the history for a month:
 *
 *     templates-n64/top-down/top-down.z64     147,456 bytes   (e725833)
 *     templates-nds/top-down/top-down.nds     225,280 bytes   (55d0394)
 *
 * `.gitignore` covers `.dol`, `.elf`, `.map`, `.gba`, `.gen`, `.o`,
 * `EBOOT.PBP`, `PARAM.SFO` and `1ST_READ.BIN`, each added by the prompt that
 * added the console that produces it -- so it is a list that grows one entry
 * late, and the Nintendo 64 and the Nintendo DS are the two entries that never
 * arrived. libdragon's n64.mk and devkitPro's ds_rules both write their ROM
 * beside the Makefile, `git add` took them, and neither is ever read: every
 * reference in the repo, in both checkers, both CUSTOMIZING.md files and
 * smoke.sh, is to `dist/top-down/<target>/...`.
 *
 * WHY A TEST AND NOT JUST TWO MORE GITIGNORE LINES. A gitignore rule is added
 * by whoever remembers; this is the thing that notices when nobody did. It
 * also bounds the damage differently -- a rule stops the NEXT accident, and
 * this one finds the one that already happened, which is how both of those
 * files were found at all.
 *
 * THE EXTENSION LIST IS DERIVED, from the artifact alternation in
 * forge/exec.js's buildGame -- the one place in this repository that already
 * has to know every console's output extension, with a long comment about the
 * three times getting it wrong cost real time. A tenth console that adds an
 * extension there is covered here for free; a hand-written list here would be
 * the sixth copy of that table and would go stale the same way .gitignore did.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const execSource = readFileSync(new URL('../../forge/exec.js', import.meta.url), 'utf8');

/*
 * The alternation out of buildGame's `-> dist/...` match. Parsed rather than
 * imported because it lives inside a regex literal, which is the right place
 * for it: that is the code that reads build.sh's output.
 */
function artifactExtensions() {
    const match = /\(\?:((?:[a-zA-Z0-9]+\|)+[a-zA-Z0-9]+)\)\)\//.exec(execSource);
    assert.ok(match,
        'could not parse the artifact extension alternation out of forge/exec.js -- '
        + 'the scan is broken, which looks exactly like a repository with no '
        + 'committed artifacts');
    return match[1].split('|');
}

test('the extension list covers every console, which is why it is derived', () => {
    /*
     * A floor on the parse. An alternation that came out as one entry would
     * make every assertion below pass over almost nothing, and the message
     * would say so rather than reporting a clean repository.
     *
     * Eight rather than nine because the Wii and the GameCube share `.dol`.
     */
    const exts = artifactExtensions();
    assert.ok(exts.length >= 8,
        `parsed only ${exts.length} artifact extensions (${exts.join(', ')})`);
    for (const required of ['dol', 'z64', 'nds', 'gba', 'gen', 'cue', 'elf', 'PBP']) {
        assert.ok(exts.includes(required),
            `${required} is missing from forge/exec.js's artifact alternation`);
    }
});

test('no tracked file is a console artifact', () => {
    /*
     * git's file set, not the filesystem's: `find` would also collect the
     * build leftovers of whatever was compiled last, so this would fail on
     * every developer machine while CI stayed green -- an assertion nobody can
     * act on gets deleted, which is worse than not having it.
     */
    const exts = artifactExtensions();
    const tracked = execFileSync('git', ['ls-files'], { cwd: repoRoot, encoding: 'utf8' })
        .split('\n').filter(Boolean);

    assert.ok(tracked.length > 100,
        `git ls-files returned ${tracked.length} paths -- not a checkout of this repo`);

    const offenders = [];
    const exempt = [];
    for (const path of tracked) {
        const hit = exts.find((ext) => path.toLowerCase().endsWith(`.${ext.toLowerCase()}`));
        if (!hit) {
            continue;
        }
        /*
         * AN EXTENSION TO A HUMAN IS A SUFFIX TO GIT, which is the trap
         * .gitignore documents at length: `*.gba` silently swallowed
         * toolchain/Dockerfile.gba, a file that has to be committed for the
         * target to build at all, and the rule needed a `!Dockerfile.gba`
         * negation. The same collision happens here, so the same exemption
         * does -- scoped to the basename, so a `foo/Dockerfile.gba` counts and
         * a `game.gba` in a directory called Dockerfile.gba does not.
         */
        if (basename(path).startsWith('Dockerfile.')) {
            exempt.push(path);
            continue;
        }
        offenders.push(path);
    }

    assert.deepEqual(offenders, [],
        'these tracked files are build output -- CLAUDE.md: "Nothing generated is '
        + 'ever committed". Delete them and add the extension to .gitignore, '
        + 'checking what else that rule catches');

    /*
     * THE EXEMPTIONS ARE COUNTED, not waved through. Exactly one Dockerfile
     * collides with a console extension today; a second has to be a deliberate
     * edit here rather than something that rides in on the exemption written
     * for the first. The same reason verify-script.test.js asserts the shared
     * oracle as a count instead of naming the pair.
     */
    assert.deepEqual(exempt, ['toolchain/Dockerfile.gba']);
});

test('.gitignore refuses a fresh artifact for every console', () => {
    /*
     * The forward half, and it asks GIT rather than reading the rules --
     * `git check-ignore` is the only thing that knows how the precedence, the
     * negations and the trailing slashes actually resolve. Reading .gitignore
     * and reasoning about it is how the `.env.*` rule came to swallow
     * `.env.example`.
     *
     * The paths are hypothetical and need not exist: check-ignore matches a
     * path, not a file. Each is placed inside its own console's tree, which is
     * where a hand-run build really leaves one.
     */
    const samples = [
        'templates/top-down/boot.dol',
        'templates-ps1/top-down/top-down.elf',
        'templates-gba/top-down/top-down.gba',
        'templates-psp/top-down/EBOOT.PBP',
        'templates-genesis/top-down/top-down.gen',
        'templates-n64/top-down/top-down.z64',
        'templates-nds/top-down/top-down.nds',
        'templates-dreamcast/top-down/1ST_READ.BIN',
        'games/a-game/a-game.z64',
        'test/golden/a-game/n64/a-game.z64',
    ];

    /*
     * spawnSync, not execFileSync: check-ignore exits 1 to mean "not ignored",
     * which is an ANSWER rather than an error, and execFileSync would throw on
     * it. An earlier version of this test did exactly that and then asserted
     * the result was not null -- which is true of every string, so it passed
     * for the only path it ever reached.
     */
    const ignored = (path) => spawnSync(
        'git', ['check-ignore', '--no-index', '-q', path],
        { cwd: repoRoot, encoding: 'utf8' },
    ).status === 0;

    let checked = 0;
    for (const path of samples) {
        assert.ok(ignored(path),
            `.gitignore does NOT refuse ${path}, so a hand-run build leaves it `
            + 'untracked and un-ignored -- one `git add -A` from the history');
        checked += 1;
    }
    assert.equal(checked, samples.length);

    /*
     * AND THE NEGATIVE CONTROL, without which a `check-ignore` that answered
     * "ignored" to everything -- a stray `*` in the file, a wrong cwd --
     * would satisfy every line above. Three files that must stay committable:
     * a source file, the Dockerfile the `*.gba` rule nearly ate, and a golden
     * game's own manifest.
     */
    for (const path of [
        'templates/common/sprite.c',
        'toolchain/Dockerfile.gba',
        'test/golden/a-game/golden.json',
    ]) {
        assert.equal(ignored(path), false,
            `.gitignore refuses ${path}, which has to be committable`);
    }
});
