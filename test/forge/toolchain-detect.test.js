/*
 * Which build box does this repository need?
 *
 * Two halves, and the second is the one that keeps working.
 *
 * FIXTURES prove the branches -- every marker, every refusal, the
 * comment-stripping, the declaration beating a dual-rules Makefile. They are
 * minimal files on disk rather than strings passed to a parser, because the
 * thing under test reads a directory and "it found the Makefile" is half of
 * what can go wrong.
 *
 * THE REAL PROJECTS IN THIS REPOSITORY prove the markers are still true. Eleven
 * directories here are real console projects, and detection must agree with
 * every one of them. That assertion is what catches a marker drifting out of
 * date: if somebody changes how templates-psp includes build.mak, or adds a
 * tenth template, this fails rather than silently routing it to devkitPPC. A
 * marker table nobody checks against reality is a table that rots.
 *
 * THAT CLAIM WAS FALSE FOR FOUR OF NINE MARKERS UNTIL THE PROMPT 32-33 AUDIT,
 * and it is worth knowing how, because the shape of the mistake is reusable.
 * Prompt 40 added nds, n64, genesis and dreamcast. It updated the test that
 * counts the targets -- which only checks that each marker's `target` STRING
 * is a member of TARGETS -- and left the three tables below at five. So three
 * tests named "every marker", "every real console project" and "every one of
 * them" enumerated 5, 7 and 4, and the genesis marker matched nothing at all
 * while every one of them stayed green. A universally-named test over a
 * hand-written table is only as universal as the day somebody last extended
 * it; the tables below are now checked against MARKERS itself, so the next
 * console cannot be added without them.
 *
 * And then MUTATIONS, because a detector that answered `wii` for everything
 * would still pass a careless suite. Each marker is deleted from a copy of its
 * own fixture and the answer has to change.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    CONSOLE_NAMES, MARKERS, TARGETS, declaredTarget, detectToolchain,
    stripComments, supportedSummary,
} from '../../forge/toolchain-detect.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(HERE, '..', '..');
const FIXTURES = join(HERE, '..', 'fixtures', 'toolchains');

const fixture = (name) => join(FIXTURES, name);

/** A writable copy of a fixture, for mutating. */
function copyOf(name) {
    const dir = join(mkdtempSync(join(tmpdir(), 'rf-detect-')), name);
    cpSync(fixture(name), dir, { recursive: true });
    return dir;
}

/**
 * One single-console fixture per marker: where it lives, which build file
 * carries the marker, and what to delete to take it away again.
 *
 * ONE TABLE FEEDING BOTH THE ROUTING AND THE MUTATION TEST, keyed by target,
 * with a completeness assertion against MARKERS below. Two hand-written lists
 * are how four markers ended up unproven: each looked like it covered
 * everything, and neither named what it was missing. Keyed by target means a
 * new console shows up as a missing key rather than as silence.
 *
 * `erase` is matched per LINE, so it must appear on the marker's own line and
 * nowhere load-bearing else in the fixture.
 */
const PER_MARKER_FIXTURE = {
    wii: { dir: 'wii-only', file: 'Makefile', erase: /wii_rules/ },
    gc: { dir: 'gc-only', file: 'Makefile', erase: /gamecube_rules/ },
    gba: { dir: 'gba-only', file: 'Makefile', erase: /gba_rules/ },
    psp: { dir: 'psp-only', file: 'Makefile', erase: /build\.mak/ },
    ps1: { dir: 'ps1-only', file: 'CMakeLists.txt', erase: /psn00bsdk_add/ },
    nds: { dir: 'nds-only', file: 'Makefile', erase: /ds_rules/ },
    n64: { dir: 'n64-only', file: 'Makefile', erase: /n64\.mk/ },
    genesis: { dir: 'genesis-only', file: 'Makefile', erase: /makefile\.gen/ },
    dreamcast: { dir: 'dreamcast-only', file: 'Makefile', erase: /kos-cc/ },
};

test('every marker has a single-console fixture', () => {
    /*
     * The assertion that makes the two tests below honest. Without it they
     * iterate whatever the table happens to contain and report success for
     * the markers nobody added.
     */
    for (const { target } of MARKERS) {
        assert.ok(
            PER_MARKER_FIXTURE[target],
            `${target} has a marker but no fixture in PER_MARKER_FIXTURE`);
    }
    for (const target of Object.keys(PER_MARKER_FIXTURE)) {
        assert.ok(
            MARKERS.some((m) => m.target === target),
            `${target} has a fixture but no marker`);
    }
});

test('every marker routes to its own target', () => {
    for (const [target, { dir, file }] of Object.entries(PER_MARKER_FIXTURE)) {
        const result = detectToolchain(fixture(dir));
        assert.equal(result.ok, true, `${dir}: ${result.reason ?? ''}`);
        assert.equal(result.target, target);
        assert.equal(result.file, file);
        assert.equal(result.declared, false, 'no fixture here declares a target');
    }
});

test('devkitARM\'s two consoles do not route to each other', () => {
    /*
     * The misroute that would be hardest to see. devkitARM serves the GBA and
     * the DS, and toolchain/build.sh maps `gba|nds)` to ONE image -- so
     * confusing them picks the right container, compiles, and writes the wrong
     * console's artifact with the wrong extension past the wrong oracle. The
     * two fixtures differ only in their rules file, which is the whole
     * distinction, so this is the pair that has to be asserted BOTH ways.
     */
    assert.equal(detectToolchain(fixture('gba-only')).target, 'gba');
    assert.equal(detectToolchain(fixture('nds-only')).target, 'nds');
    assert.notEqual(detectToolchain(fixture('nds-only')).target, 'gba');
    assert.notEqual(detectToolchain(fixture('gba-only')).target, 'nds');
});

test('a marker that appears only in a COMMENT does not route', () => {
    /*
     * The fixture's comments mention gba_rules, psn00bsdk_add_executable( and
     * build.mak; its code includes wii_rules. Without comment stripping this
     * would be ambiguous at best and GBA at worst -- and the case is real:
     * templates-ps1/top-down/CMakeLists.txt names psn00bsdk_add_executable in
     * a comment on line 224 as well as calling it on 250.
     */
    const result = detectToolchain(fixture('comment-only-marker'));
    assert.equal(result.ok, true, result.reason ?? '');
    assert.equal(result.target, 'wii');
});

test('stripComments removes to end of line and keeps the rest', () => {
    assert.equal(stripComments('include $(DEVKITPPC)/wii_rules # the real one'),
        'include $(DEVKITPPC)/wii_rules ');
    assert.equal(stripComments('# all of it'), '');
    assert.equal(stripComments('a\n# b\nc'), 'a\n\nc');
    assert.equal(stripComments(null), '');
});

test('a declared RETROFORGE_TARGET settles a dual-rules Makefile', () => {
    /*
     * This is the shape of our own templates: both wii_rules and
     * gamecube_rules present, chosen with ifeq. Markers alone make it two
     * targets; the declaration makes it one.
     */
    const result = detectToolchain(fixture('declared-wins'));
    assert.equal(result.ok, true, result.reason ?? '');
    assert.equal(result.target, 'gc', 'the declaration wins, not the first marker');
    assert.equal(result.declared, true);
    assert.match(result.marker, /RETROFORGE_TARGET/);
});

test('declaredTarget reads the three assignment forms, and rejects nonsense', () => {
    assert.equal(declaredTarget('RETROFORGE_TARGET ?= gba'), 'gba');
    assert.equal(declaredTarget('RETROFORGE_TARGET := psp'), 'psp');
    assert.equal(declaredTarget('RETROFORGE_TARGET = ps1'), 'ps1');
    assert.equal(declaredTarget('  RETROFORGE_TARGET ?= wii  '), 'wii');
    /*
     * A value that is not one of the nine is not a target; falling through to
     * the markers is better than returning a string build.sh will refuse.
     *
     * THIS CASE USED TO BE 'dreamcast', AND PROMPT 40 MADE IT REAL. That is
     * the hazard with picking a not-yet-supported console as the negative
     * example: the assertion inverts silently the day somebody adds it, and
     * it inverts into "accepts nonsense" rather than into a failure.
     * 'gamecube' is the better choice because it can never become valid --
     * that console's slug is `gc`, so the long form stays exactly the
     * plausible mistake this line should reject.
     */
    assert.equal(declaredTarget('RETROFORGE_TARGET ?= gamecube'), null);
    assert.equal(declaredTarget('OTHER_TARGET ?= wii'), null);
    assert.equal(declaredTarget(''), null);
});

test('a Makefile one directory down is found, and reported as such', () => {
    const result = detectToolchain(fixture('nested-src'));
    assert.equal(result.ok, true, result.reason ?? '');
    assert.equal(result.target, 'gba');
    assert.equal(result.file, join('src', 'Makefile'));
    /* build.sh is handed the directory holding the build file, which here is
     * NOT the directory that was imported. */
    assert.match(result.buildDir, /src$/);
});

/* ------------------------------------------------------------ the refusals */

test('no build file at all is a named refusal', () => {
    const result = detectToolchain(fixture('no-build-files'));
    assert.equal(result.ok, false);
    assert.match(result.reason, /no Makefile and no CMakeLists\.txt/);
    /*
     * The message has to say what IS supported, or the user has no next move.
     *
     * EVERY console, checked against CONSOLE_NAMES rather than against a few
     * names spelled here. This assertion used to be
     * `/devkitPro|PSPSDK|PSn00bSDK/`, which an alternation makes satisfiable
     * by any ONE of three words -- so when Prompt 40 added four consoles and
     * the sentence went on naming five, it passed. A Mega Drive owner was
     * told their console was unsupported and no test could tell.
     */
    for (const name of Object.values(CONSOLE_NAMES)) {
        assert.ok(
            result.reason.includes(name),
            `the refusal does not name the ${name}: ${result.reason}`);
    }
});

test('the supported-consoles sentence is derived from the marker table', () => {
    /*
     * Encodes the RULE, not the defect. Checking the wording would just move
     * the staleness into the test; what matters is that every marker reaches
     * the sentence through a name, so a tenth console cannot be added to the
     * detector and left out of the only message that tells a user it exists.
     */
    const sentence = supportedSummary();
    for (const { target } of MARKERS) {
        assert.ok(
            CONSOLE_NAMES[target],
            `${target} has a marker but no entry in CONSOLE_NAMES`);
        assert.ok(
            sentence.includes(CONSOLE_NAMES[target]),
            `${CONSOLE_NAMES[target]} never reaches the sentence: ${sentence}`);
    }
    /* Both build systems are named, since the refusal mentions both files. */
    assert.match(sentence, /make projects/);
    assert.match(sentence, /CMake projects/);
});

test('an ordinary host Makefile is a named refusal that names the file', () => {
    const result = detectToolchain(fixture('bare-makefile'));
    assert.equal(result.ok, false);
    assert.match(result.reason, /Makefile/);
    assert.match(result.reason, /none of the toolchain markers/);
    /* And it lists what was looked for, so "unknown toolchain" is actionable
     * rather than a dead end. */
    assert.match(result.reason, /wii_rules/);
    assert.ok(result.looked.length >= MARKERS.length);
});

test('two consoles and no declaration is refused, not guessed', () => {
    const result = detectToolchain(fixture('ambiguous-ppc'));
    assert.equal(result.ok, false);
    assert.match(result.reason, /more than one console/);
    assert.match(result.reason, /gc and wii|wii and gc/);
    /* Both remedies offered: the flag, or a declaration in the Makefile. */
    assert.match(result.reason, /--target/);
    assert.match(result.reason, /RETROFORGE_TARGET/);
});

test('two subprojects for different consoles is refused rather than half-built', () => {
    /*
     * A repo with no root Makefile but two subdirectories that each build for
     * a different console. Picking one would report a green import having
     * built something the importer never asked for.
     */
    const result = detectToolchain(fixture('two-subprojects'));
    assert.equal(result.ok, false);
    assert.match(result.reason, /more than one console/);
});

test('a missing or empty directory is refused without throwing', () => {
    for (const bad of ['', null, undefined, '/definitely/not/here']) {
        const result = detectToolchain(bad);
        assert.equal(result.ok, false);
        assert.ok(result.reason, 'every refusal carries a reason');
        assert.ok(Array.isArray(result.looked));
    }
});

/* ------------------------------------------------- the markers are still true */

test('detection agrees with every real console project in this repository', () => {
    /*
     * Not fixtures -- the actual projects. This is the assertion that keeps the
     * marker table honest: a new template, or a changed include line, fails
     * here instead of being silently routed to the wrong compiler.
     */
    for (const [dir, target] of [
        ['wii-starter', 'wii'],
        ['templates/top-down', 'wii'],
        ['templates/platformer', 'wii'],
        ['templates/pointer-shooter', 'wii'],
        /* The Studio starter. It is not a forge template -- see
         * STUDIO_STARTERS in forge/catalog.js -- but it IS a real console
         * project, and `forge studio` builds it through the same detector, so
         * it belongs in this list for exactly the reason the comment above
         * gives: a changed include line should fail here. */
        ['templates/stealth-3d', 'wii'],
        ['templates-gba/top-down', 'gba'],
        ['templates-psp/top-down', 'psp'],
        ['templates-ps1/top-down', 'ps1'],
        /* Prompt 40's four, absent from this list until the Prompt 32-33
         * audit -- which is why the genesis marker could match nothing at
         * all without this test noticing. */
        ['templates-genesis/top-down', 'genesis'],
        ['templates-n64/top-down', 'n64'],
        ['templates-nds/top-down', 'nds'],
        ['templates-dreamcast/top-down', 'dreamcast'],
    ]) {
        const result = detectToolchain(join(REPO_ROOT, dir));
        assert.equal(result.ok, true, `${dir}: ${result.reason ?? ''}`);
        assert.equal(result.target, target, `${dir} should be ${target}`);
    }
});

test('every real single-console project is detected by its MARKER, not its declaration', () => {
    /*
     * THE TEST THAT WOULD HAVE CAUGHT THE GENESIS BUG, and the reason the one
     * above could not. Our own templates declare `RETROFORGE_TARGET`, and a
     * declaration short-circuits the marker scan -- so "detection agrees with
     * every real console project" agreed via the declaration and said nothing
     * about the markers. templates-genesis matched NO marker for an entire
     * prompt while that test stayed green.
     *
     * A foreign repository has no declaration, so this is also the path that
     * actually runs for the thing Prompt 33 is for. Each Makefile is copied to
     * a temp directory with the declaration stripped, because the harness must
     * never edit the tree it is checking.
     *
     * devkitPPC's trees are deliberately absent: templates/* include wii_rules
     * AND gamecube_rules and pick with `ifeq`, so without a declaration they
     * are genuinely two consoles at once and `two consoles and no declaration
     * is refused` covers them. wii-starter is the devkitPPC case that has no
     * declaration to begin with, and has its own test above.
     */
    for (const [dir, target] of [
        ['templates-gba/top-down', 'gba'],
        ['templates-psp/top-down', 'psp'],
        ['templates-ps1/top-down', 'ps1'],
        ['templates-genesis/top-down', 'genesis'],
        ['templates-n64/top-down', 'n64'],
        ['templates-nds/top-down', 'nds'],
        ['templates-dreamcast/top-down', 'dreamcast'],
    ]) {
        const source = join(REPO_ROOT, dir);
        const declared = detectToolchain(source);
        assert.equal(declared.ok, true, `${dir}: ${declared.reason ?? ''}`);

        const build = declared.file;
        const original = readFileSync(join(source, build), 'utf8');
        const stripped = original
            .split('\n')
            .filter((line) => !/^\s*RETROFORGE_TARGET\s*[?:+]?=/.test(line))
            .join('\n');

        const bare = mkdtempSync(join(tmpdir(), 'rf-marker-'));
        writeFileSync(join(bare, build), stripped);

        const result = detectToolchain(bare);
        assert.equal(
            result.ok, true,
            `${dir} is undetectable without its declaration: ${result.reason ?? ''}`);
        assert.equal(result.target, target, `${dir} should be ${target} by marker`);
        assert.equal(
            result.declared, false,
            `${dir}: the declaration survived stripping, so the marker is still untested`);
    }
});

test('wii-starter is detected WITHOUT a declaration, which is the foreign-repo path', () => {
    /*
     * Worth its own assertion: wii-starter's Makefile includes wii_rules
     * unconditionally and has no RETROFORGE_TARGET line, so it exercises the
     * same code path a stranger's homebrew project does. The templates all
     * declare, so without this the marker branch would only ever be covered by
     * fixtures.
     */
    const result = detectToolchain(join(REPO_ROOT, 'wii-starter'));
    assert.equal(result.declared, false);
    assert.equal(result.marker, 'include $(DEVKITPPC)/wii_rules');
});

/* ---------------------------------------------------------------- mutations */

test('removing a marker changes the answer -- every one of them', () => {
    /*
     * A detector that returned `wii` for everything would pass most of the
     * tests above by luck of fixture ordering. Deleting each marker from a
     * copy of its own fixture is what proves the marker is doing the work.
     */
    for (const [target, { dir: name, file, erase }] of Object.entries(PER_MARKER_FIXTURE)) {
        const dir = copyOf(name);
        const path = join(dir, file);
        const before = detectToolchain(dir);
        assert.equal(before.ok, true, `${name}: ${before.reason ?? ''}`);
        assert.equal(before.target, target);

        const gutted = readFileSync(path, 'utf8')
            .split('\n')
            .filter((line) => !erase.test(line))
            .join('\n');
        assert.notEqual(
            gutted, readFileSync(path, 'utf8'),
            `${name}: ${erase} deleted nothing, so this mutation proves nothing`);
        writeFileSync(path, gutted);

        const after = detectToolchain(dir);
        assert.equal(after.ok, false, `${name} still detected after removing its marker`);
        assert.match(after.reason, /none of the toolchain markers/);
    }
});

test('commenting a marker out is the same as deleting it', () => {
    /* The inverse of the comment test: a marker that gets commented out must
     * stop routing, which is the behaviour somebody disabling a line expects. */
    const dir = copyOf('gba-only');
    const path = join(dir, 'Makefile');
    writeFileSync(path, readFileSync(path, 'utf8')
        .replace('include $(DEVKITARM)/gba_rules', '# include $(DEVKITARM)/gba_rules'));
    assert.equal(detectToolchain(dir).ok, false);
});

test('every marker maps to one of build.sh\'s nine targets', () => {
    /*
     * The seam between this file and toolchain/build.sh, which validates
     * --target against exactly these nine. A marker pointing at a tenth would
     * produce a detection that build.sh then refuses -- a crash at the next
     * layer rather than a named reason here.
     *
     * The list is spelled out so a console added to one side and not the other
     * shows up as a diff here. Prompt 40 added four.
     */
    for (const marker of MARKERS) {
        assert.ok(TARGETS.includes(marker.target), `${marker.marker} -> ${marker.target}`);
        assert.ok(['make', 'cmake'].includes(marker.kind));
    }
    assert.deepEqual(TARGETS, [
        'wii', 'gc', 'ps1', 'gba', 'psp', 'genesis', 'n64', 'nds', 'dreamcast',
    ]);
});

test('build.sh spells the same nine targets this file does', () => {
    /*
     * THE SEAM THE TEST ABOVE ONLY HALF CHECKS. That one asserts TARGETS
     * against a list written in this same file, which agrees with itself by
     * construction; the nine are spelled AGAIN in bash, and nothing compared
     * the two. A console added to one side only is exactly how Prompt 40's
     * four got into the detector and not into the behavioural tests, so the
     * cross-language copy is worth an assertion rather than a comment.
     *
     * Three sites in build.sh, all checked: the validating `case` arm, which
     * is what actually refuses, and the two usage strings a user reads. A
     * correct validator under a stale usage line is still a lie, and the
     * usage lines are the kind of thing a console-adding diff forgets.
     */
    const script = readFileSync(join(REPO_ROOT, 'toolchain', 'build.sh'), 'utf8');
    const want = TARGETS.join('|');

    const arms = script.split('\n')
        .filter((line) => /^\s*[a-z0-9|]+\)\s*;;\s*$/.test(line) && line.includes('wii|'));
    assert.equal(arms.length, 1, 'expected exactly one target-validating case arm');
    assert.equal(
        arms[0].trim().replace(/\)\s*;;\s*$/, ''), want,
        'build.sh\'s --target validator disagrees with TARGETS');

    const usage = script.split('\n').filter((line) => line.includes('--target wii'));
    assert.ok(usage.length >= 2, 'expected build.sh to document --target at least twice');
    for (const line of usage) {
        assert.ok(
            line.includes(`--target ${want}`),
            `a usage line is out of date with TARGETS: ${line.trim()}`);
    }
});
