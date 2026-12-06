/*
 * scripts/verify.sh -- that its nine arms are the nine consoles.
 *
 * A SOURCE SCAN, because that is the only thing that can see the rule, and
 * the rule is the one this repo keeps paying for: a console added to one
 * list and not another. `TARGETS` lives in forge/game-json.js and is
 * deliberately copied into three published places that cannot import it
 * (cli/args.js, mcp/catalog.js, public/install.js), each pinned by a test.
 * verify.sh's `case` is a FOURTH copy, in bash, and bash has no import.
 *
 * WHAT GOES WRONG WITHOUT THIS. verify.sh's default arm refuses an unknown
 * target by name, so a tenth console would be refused rather than silently
 * mis-verified -- loud, which is the right direction. The dangerous half is
 * the other one: an arm for a target that no longer exists, or a target
 * whose arm names the wrong oracle, which would verify one console's
 * artifact with another console's parser. check-dol.py on a .gba does not
 * crash, it reports a bad header, and the forge would mark a perfectly good
 * game failed.
 *
 * It reads the script rather than running it: running all nine arms needs
 * nine built artifacts, five emulator images and about ninety seconds, which
 * is smoke.sh's job and not a unit test's.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { TARGETS } from '../../forge/game-json.js';

const SCRIPT = fileURLToPath(new URL('../../scripts/verify.sh', import.meta.url));
const source = readFileSync(SCRIPT, 'utf8');

/*
 * The arms of the oracle `case`, which is the one that decides which parser
 * reads which file. Matched as `target|target)` through to the `artifact=`
 * assignment, so a comment mentioning a console cannot register as an arm --
 * this file's own header names several.
 */
function oracleArms(text) {
    const block = text.slice(
        text.indexOf('case "$target" in'),
        text.indexOf('[[ -f "$artifact" ]]'),
    );
    const arms = new Map();
    for (const line of block.split('\n')) {
        const match = /^\s{4}([a-z0-9|]+)\)\s+oracle="([^"]+)";\s+artifact="([^"]+)"/.exec(line);
        if (!match) {
            continue;
        }
        for (const target of match[1].split('|')) {
            arms.set(target, { oracle: match[2], artifact: match[3] });
        }
    }
    return arms;
}

test('verify.sh has an oracle arm for every console, and no others', () => {
    const arms = oracleArms(source);

    assert.ok(arms.size >= 5,
        `only parsed ${arms.size} arms out of verify.sh -- the scan is broken, `
        + 'which looks exactly like a script with no arms');
    assert.deepEqual([...arms.keys()].sort(), [...TARGETS].sort());
});

test('every arm names a checker that exists', () => {
    /*
     * The failure this catches is a renamed script: scripts/check-psx.py was
     * nearly called check-ps1.py, and forge/import.js's ORACLES map carries
     * the same pairing under the same risk. A missing checker fails at the
     * moment a forge tries to verify, twenty minutes in.
     */
    const arms = oracleArms(source);
    let checked = 0;

    for (const [target, { oracle }] of arms) {
        const path = fileURLToPath(new URL(`../../${oracle}`, import.meta.url));
        assert.doesNotThrow(() => readFileSync(path),
            `${target}: verify.sh names ${oracle}, which does not exist`);
        checked += 1;
    }

    assert.equal(checked, TARGETS.length);
});

test('the two devkitPPC consoles share a parser and nothing else does', () => {
    /*
     * wii and gc are one toolchain, one libogc and one .dol container, so
     * check-dol.py genuinely serves both -- CLAUDE.md's first table says so.
     * Every other console has its own container format, so a shared oracle
     * anywhere else would mean one of them is being parsed by the wrong
     * thing. Asserted as a COUNT per oracle rather than by naming the pair,
     * so a tenth console sharing a parser has to be a deliberate edit here.
     */
    const arms = oracleArms(source);
    const perOracle = new Map();
    for (const [target, { oracle }] of arms) {
        perOracle.set(oracle, [...(perOracle.get(oracle) ?? []), target]);
    }

    const shared = [...perOracle].filter(([, targets]) => targets.length > 1);
    assert.deepEqual(shared.map(([oracle, targets]) => [oracle, targets.sort()]),
        [['scripts/check-dol.py', ['gc', 'wii']]]);
});

test('only the Wii keeps the bare dist path, and it is spelled build.sh\'s way', () => {
    /*
     * toolchain/build.sh: "The Wii keeps dist/<game>/boot.dol -- the default
     * target's path is the one that does not move." verify.sh mirrors that
     * rather than re-deriving it, and a mirror that drifts reports a missing
     * artifact for a build that succeeded -- the most confusing failure
     * available, because the build said it wrote the file.
     */
    assert.match(source, /if \[\[ "\$target" == wii \]\]; then\s*\n\s*out_rel="dist\/\$game_name"/,
        'verify.sh no longer special-cases the Wii path the way build.sh does');
    assert.match(source, /out_rel="dist\/\$game_name\/\$target"/,
        'verify.sh no longer puts the other consoles in a subdirectory');
});

test('every console that can be run has a boot arm, and the rest say so', () => {
    /*
     * The tiers are the point of this script, so they are pinned. Four
     * consoles can be RUN, the N64 can only be LOADED, and four have no
     * emulator at all -- not a gap in the list but a measured finding, which
     * is why verify.sh prints a sentence for them rather than nothing.
     *
     * Pinned here because the tier is what stops a `wii` pass being read as
     * "it booted", and a mis-tiered arm is a silent overclaim.
     */
    const RUNNABLE = ['gba', 'psp', 'genesis', 'nds'];
    const LOAD_ONLY = ['n64'];
    const NO_EMULATOR = ['wii', 'gc', 'ps1', 'dreamcast'];

    assert.deepEqual(
        [...RUNNABLE, ...LOAD_ONLY, ...NO_EMULATOR].sort(),
        [...TARGETS].sort(),
        'the three tiers must together be exactly the nine consoles',
    );

    for (const target of RUNNABLE) {
        assert.match(source, new RegExp(`scripts/check-${target === 'psp' ? 'psp' : target}-boot\\.sh`),
            `${target} is runnable but verify.sh names no boot check for it`);
    }
    assert.match(source, /scripts\/check-n64-boot\.sh/);
    /* The N64 arm must be tiered `load`, not `boot`: its own checker says
     * "THIS IS A LOAD GATE, NOT A BOOT GATE, AND THE FILENAME OVERSTATES
     * IT", and copying the filename's optimism into the tier would undo the
     * only thing that keeps it honest. */
    assert.match(source, /tier="load"/,
        'no arm claims the load tier, so the N64 is being reported as booted');

    const armed = source.slice(source.indexOf('wii|gc|ps1|dreamcast)'));
    for (const target of NO_EMULATOR) {
        assert.ok(armed.includes(target) || source.includes(`${target}|`),
            `${target} has no emulator and verify.sh does not say so`);
    }
});

/* ---------------------------------------------------------------------------
 * RETROFORGE_REQUIRE_TIER -- the floor Prompt 42 needs, and the one assertion
 * in this file that is about WHERE a line sits rather than what it says.
 * ------------------------------------------------------------------------ */

test('the tier ranking covers exactly the tiers verify.sh can print', () => {
    /*
     * Two lists in one file, and they are allowed to drift silently: a tier
     * missing from `tier_rank` ranks 0, which is also what an invalid value
     * ranks -- so the day a fourth tier is added (Prompt 41's screenshot
     * evidence is the obvious one) and only the printing `case` learns about
     * it, EVERY run naming that tier would be refused as a typo.
     *
     * Parsed out of both rather than hand-listed here, so this test cannot be
     * the third copy of the same fact.
     */
    const ranked = [...source.matchAll(/^\s{8}(\w+)\)\s+printf '\d'/gm)].map((m) => m[1]);
    const printed = [...source.matchAll(/^\s{4}(\w+)\)\s+evidence=/gm)].map((m) => m[1]);

    assert.ok(printed.length >= 3,
        `only parsed ${printed.length} tiers out of the evidence case -- the scan `
        + 'is broken, which looks exactly like a script with no tiers');
    assert.deepEqual(ranked.sort(), printed.sort());
});

test('the ranking orders bytes < load < boot, so the floor is a floor', () => {
    /*
     * The direction is the whole semantic. Reversed, `REQUIRE_TIER=bytes`
     * would refuse a run that booted -- the strongest evidence available
     * rejected for being too strong -- and every golden game on a developer
     * machine with every image built would fail.
     */
    const ranks = Object.fromEntries(
        [...source.matchAll(/^\s{8}(\w+)\)\s+printf '(\d)'/gm)].map((m) => [m[1], Number(m[2])]),
    );
    assert.ok(ranks.bytes < ranks.load, 'load must outrank bytes');
    assert.ok(ranks.load < ranks.boot, 'boot must outrank load');
    /*
     * And picture above boot: a frame that is not blank and that an
     * injected input changed is strictly more than liveness. Ranked
     * below boot it would mean `REQUIRE_TIER=picture` was satisfied by a
     * run that saw nothing, which is the overclaim the tiers exist to
     * prevent.
     */
    assert.ok(ranks.boot < ranks.picture, 'picture must outrank boot');
});

test('the floor is enforced AFTER every downgrade that can lower the tier', () => {
    /*
     * THE LOAD-BEARING ONE, and it is a position check because the defect is
     * positional. `tier="bytes"` is assigned by the two skip branches -- no
     * docker, and an unbuilt image -- and those are the entire reason the
     * floor exists. A floor compared before them reads the tier the `case`
     * OPTIMISTICALLY set and passes every time, which is indistinguishable
     * from no floor at all and would be invisible on a machine where the
     * images are present.
     *
     * Asserted as "the last downgrade comes before the comparison" rather
     * than by line number, which drifts with every edit of the header.
     */
    const lastDowngrade = source.lastIndexOf('tier="bytes"');
    const comparison = source.indexOf('tier_rank "$tier"');

    assert.ok(lastDowngrade > 0, 'no tier downgrade found -- has the skip branch changed?');
    assert.ok(comparison > 0, 'the floor comparison is gone');
    assert.ok(comparison > lastDowngrade,
        'the RETROFORGE_REQUIRE_TIER comparison runs BEFORE a skip can lower the '
        + 'tier, so it would pass a downgraded run -- which is the hole it exists to close');
});

test('`auto` resolves BEFORE a skip can lower the tier', () => {
    /*
     * THE WHOLE POINT OF `auto`, and positional for the same reason the floor
     * comparison is.
     *
     * `auto` means "the best tier this console can reach", which this script
     * already knows -- its emulator `case` assigns boot/load/bytes. Resolved
     * one line too late, after the two `tier="bytes"` downgrades, it would
     * require only what the run happened to achieve. That is not a weaker
     * floor, it is NO floor: every run would satisfy it, and every caller
     * passing `auto` would believe it had one.
     *
     * Asserted as "best_tier is captured before the last downgrade", so the
     * line order is what the test reads rather than a paraphrase of it.
     */
    /*
     * `best_tier="$can_reach"` since Prompt 41, not `best_tier="$tier"`.
     * `--picture` raises what a console CAN reach without raising what it has
     * earned, so the two had to become separate variables: the reported tier
     * opens at `boot` and is promoted only after a frame has been judged,
     * while `auto` must demand the picture or a capture that silently did not
     * run would pass. Matched on the assignment rather than the right-hand
     * side so the positional claim survives the next rename.
     */
    const capture = source.search(/^best_tier=/m);
    const resolve = source.indexOf('require_tier="$best_tier"');
    const lastDowngrade = source.lastIndexOf('tier="bytes"');

    assert.ok(capture > 0, 'best_tier is not captured at all, so `auto` has no table to read');
    assert.ok(resolve > capture, '`auto` is resolved before the best tier is known');
    assert.ok(resolve < lastDowngrade,
        '`auto` resolves AFTER a skip can lower the tier, so it requires only what '
        + 'the run achieved -- which is no floor at all, for every caller that uses it');
});

test('`auto` is the form callers use, so it must not read as a typo', () => {
    /*
     * `auto` exists so that no caller carries a copy of the nine-console tier
     * table -- there are already four per-console lists in this repository and
     * the one place that should not need a fifth is the script that owns the
     * tiers. If the validator refused it, every one of those callers would die
     * on a message about an invalid value.
     *
     * Run rather than scanned, and paired with the refusal of a real typo so
     * that a validator which accepted everything could not satisfy it.
     */
    const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
    const run = (tier) => spawnSync('./scripts/verify.sh', ['templates', 'wii'], {
        cwd: repoRoot,
        encoding: 'utf8',
        env: { ...process.env, RETROFORGE_REQUIRE_TIER: tier },
    });

    /* `auto` gets PAST validation and dies on the artifact, like an unset
     * floor does -- which is how you can tell it was accepted. */
    assert.match(run('auto').stderr, /nothing to verify/);

    /* And the control. */
    const bad = run('autmo');
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /must be auto, bytes, load, boot or picture, got "autmo"/);
});

test('an unset floor changes nothing, and an unknown one is refused', () => {
    /*
     * Run rather than scanned, because this is the one branch reachable with
     * no artifact and no emulator image: the validation sits above the
     * artifact check on purpose, so a typo is reported as a typo instead of
     * as a missing file for a game that was never the problem.
     *
     * `templates` is passed only because the script needs an existing
     * directory to get that far; nothing in it is read.
     */
    const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
    const run = (tier) => spawnSync('./scripts/verify.sh', ['templates', 'wii'], {
        cwd: repoRoot,
        encoding: 'utf8',
        env: { ...process.env, RETROFORGE_REQUIRE_TIER: tier },
    });

    const bad = run('screenshot');
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /must be auto, bytes, load, boot or picture, got "screenshot"/);

    /*
     * And the control: with the variable empty the script gets PAST that
     * check and dies on the artifact instead. Without this half, a validator
     * that refused everything would look identical.
     */
    const unset = run('');
    assert.equal(unset.status, 1);
    assert.match(unset.stderr, /nothing to verify/);
});

/* ---------------------------------------------------------------------------
 * --picture -- Prompt 41's frame evidence, layered onto Prompt 42's floor.
 *
 * TWO BRANCHES FOUND THE SAME HOLE AND FIXED IT TWICE. Prompt 42 added
 * RETROFORGE_REQUIRE_TIER after measuring that verify.sh "exits 0 after
 * silently degrading its own evidence"; Prompt 41 had added a per-console
 * table of the tier each console OWES, compared for EQUALITY. Only one
 * survived, and it was not the table: a floor is what a caller needs, and
 * Prompt 42's argument against equality is correct -- "an exact match would
 * also fail the day a console gains an emulator, turning good news into a red
 * gate", which is exactly what the GBA gaining a picture would have done.
 *
 * So the table is gone and `picture` is simply the fourth rank. These tests
 * cover the part that is genuinely new: that asking for a frame raises what
 * `auto` demands, and that the tier is not claimed before one is taken.
 * ------------------------------------------------------------------------ */

test('--picture raises what the console can reach, and only where it can', () => {
    const armed = [...source.matchAll(/^\s+can_reach="([a-z]+)"/gm)].map((m) => m[1]);
    assert.ok(
        armed.includes('picture'),
        'no arm can reach the picture tier, so --picture is a flag that does '
        + 'nothing and the capture machinery is dead code',
    );

    /*
     * The raise must be CONDITIONAL on the flag. Unconditional, every caller
     * of this script would be held to a frame -- including
     * scripts/check-golden.sh's eleven pinned games and forge/run.js on every
     * forge, which is the cost the flag exists to avoid.
     */
    const raise = source.search(/^\s+can_reach="picture"/m);
    const guard = source.search(/^\s+if \[\[ "\$want_picture" -eq 1 \]\]; then/m);
    assert.ok(guard !== -1, 'nothing tests want_picture, so the flag is ignored');
    assert.ok(
        guard < raise,
        'can_reach is raised to picture outside the want_picture guard, so '
        + 'every caller now owes a frame whether it asked for one or not',
    );
});

test('a frame is never claimed before one has been taken', () => {
    /*
     * FOUND BY PROBE, NOT BY READING. The first version set tier="picture" in
     * the arm, so clearing boot_shots left the final line reporting a frame
     * nobody had captured. The tier now opens at `boot` and is promoted after
     * the boot check returns -- which under `set -e` means it passed.
     */
    const invocation = source.search(/"\.\/\$boot_check"\s+--shot-dir/);
    assert.ok(
        invocation !== -1,
        'verify.sh never INVOKES the boot check with --shot-dir. A comment '
        + 'naming the flag is not a call -- a mutation removing the real one '
        + 'survived this test until it required the call shape',
    );

    const promotion = source.search(/^\s+tier="picture"/m);
    assert.ok(promotion !== -1, 'nothing promotes the tier, so a capture is never credited');
    assert.ok(
        promotion > invocation,
        'the picture tier is claimed before the capture is invoked, so a run '
        + 'that took no frame would still report one',
    );
});

test('frames land under build/, which is gitignored', () => {
    const dirs = [...source.matchAll(/^\s+boot_shots="([^"]+)"/gm)].map((m) => m[1]);
    assert.ok(dirs.length > 0, 'no arm sets boot_shots, so no frame has anywhere to go');
    for (const dir of dirs) {
        assert.match(
            dir, /^build\//,
            `boot_shots is "${dir}"; captured frames are generated evidence and `
            + 'belong under build/ -- CLAUDE.md: "nothing generated is ever '
            + 'committed"',
        );
    }
});
