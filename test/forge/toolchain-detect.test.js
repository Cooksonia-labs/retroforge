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
 * THE REAL PROJECTS IN THIS REPOSITORY prove the markers are still true. Seven
 * directories here are real console projects, and detection must agree with
 * every one of them. That assertion is what catches a marker drifting out of
 * date: if somebody changes how templates-psp includes build.mak, or adds a
 * sixth template, this fails rather than silently routing it to devkitPPC. A
 * marker table nobody checks against reality is a table that rots.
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
    MARKERS, TARGETS, declaredTarget, detectToolchain, stripComments,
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

test('every marker routes to its own target', () => {
    for (const [name, target, file] of [
        ['wii-only', 'wii', 'Makefile'],
        ['gc-only', 'gc', 'Makefile'],
        ['gba-only', 'gba', 'Makefile'],
        ['psp-only', 'psp', 'Makefile'],
        ['ps1-only', 'ps1', 'CMakeLists.txt'],
    ]) {
        const result = detectToolchain(fixture(name));
        assert.equal(result.ok, true, `${name}: ${result.reason ?? ''}`);
        assert.equal(result.target, target);
        assert.equal(result.file, file);
        assert.equal(result.declared, false, 'no fixture here declares a target');
    }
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
    /* The message has to say what IS supported, or the user has no next move. */
    assert.match(result.reason, /devkitPro|PSPSDK|PSn00bSDK/);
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
    ]) {
        const result = detectToolchain(join(REPO_ROOT, dir));
        assert.equal(result.ok, true, `${dir}: ${result.reason ?? ''}`);
        assert.equal(result.target, target, `${dir} should be ${target}`);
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
    for (const [name, pattern] of [
        ['wii-only', /wii_rules/],
        ['gc-only', /gamecube_rules/],
        ['gba-only', /gba_rules/],
        ['psp-only', /build\.mak/],
    ]) {
        const dir = copyOf(name);
        const path = join(dir, 'Makefile');
        const before = detectToolchain(dir);
        assert.equal(before.ok, true);

        const gutted = readFileSync(path, 'utf8')
            .split('\n')
            .filter((line) => !pattern.test(line))
            .join('\n');
        writeFileSync(path, gutted);

        const after = detectToolchain(dir);
        assert.equal(after.ok, false, `${name} still detected after removing its marker`);
        assert.match(after.reason, /none of the toolchain markers/);
    }

    /* And the CMake one, whose marker lives in a different file. */
    const ps1 = copyOf('ps1-only');
    const cmake = join(ps1, 'CMakeLists.txt');
    writeFileSync(cmake, readFileSync(cmake, 'utf8')
        .split('\n').filter((line) => !/psn00bsdk_add/.test(line)).join('\n'));
    assert.equal(detectToolchain(ps1).ok, false);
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
