/*
 * server/manifest.js -- turning an uploaded source tree into files on disk.
 *
 * This is the file that decides whether `forge build` can be made to write
 * outside the directory it was given, so the refusals are the subject and the
 * ACCEPTANCES are the control. A validator that refused everything would pass
 * every traversal test in here and be useless, which is why each group ends
 * with an ordinary two-file game going through.
 *
 * No express, no network: unskipped on bare Node, which is what CI runs.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import {
    existsSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    MAX_BODY_BYTES,
    MAX_DECODED_BYTES,
    MAX_FILES,
    MAX_FILE_BYTES,
    REFUSED_DIRS,
    ManifestError,
    inflateManifest,
    modeOf,
    parseManifest,
    safePath,
    writeManifest,
} from '../../server/manifest.js';
import { buildArgv } from '../../server/build-jobs.js';
import { TARGETS } from '../../forge/game-json.js';

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-manifest-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

const file = (path, text, mode) => ({
    path,
    ...(mode === undefined ? {} : { mode }),
    base64: Buffer.from(text).toString('base64'),
});

/** An ordinary little project: the positive control for everything. */
const ORDINARY = {
    files: [
        file('Makefile', 'all:\n\t$(CC) -o game source/main.c\n'),
        file('source/main.c', 'int main(void) { return 0; }\n'),
    ],
};

const gz = (document) => gzipSync(Buffer.from(JSON.stringify(document)));

/* ------------------------------------------------------------------ paths */

test('a real source tree\'s paths all survive -- including upper case and dots', () => {
    /*
     * THE CONTROL FOR EVERY REFUSAL BELOW. forge/toolchain-detect.js reads
     * `Makefile`, `GNUmakefile` and `CMakeLists.txt` by name, PSPSDK's output
     * is `EBOOT.PBP`, and .clang-format is committed in this very repo -- so a
     * validator that only allowed lowercase would refuse every project it
     * exists to build.
     */
    for (const path of [
        'Makefile', 'GNUmakefile', 'makefile', 'CMakeLists.txt',
        'source/main.c', 'source/config.h', 'assets/sprite_01.png',
        '.clang-format', '.editorconfig', 'EBOOT.PBP', 'README.md',
        'a/b/c/d/e/f.h', 'name-with-hyphens.c', 'name_with_underscores.c',
        'libc++.a', 'v1.2.3.txt',
    ]) {
        assert.equal(safePath(path), path.split('/').join(require$sep()), path);
    }
});

/* node:path's separator, without importing it twice. */
function require$sep() {
    return process.platform === 'win32' ? '\\' : '/';
}

test('every shape of traversal is refused', () => {
    for (const path of [
        '..', '.', '../etc/passwd', 'a/../../b', 'a/./b/../../../c',
        '/etc/passwd', '//etc/passwd', 'C:/Windows', 'c:x',
        'a\\..\\b', 'a\\b',
    ]) {
        assert.equal(safePath(path), null, JSON.stringify(path));
    }
});

test('a NUL byte cannot truncate a path', () => {
    /* The classic: a filesystem call written in C stops at the NUL, so
     * "safe.txt\0../../etc/passwd" validates as one thing and writes
     * another. Refused outright rather than stripped. */
    assert.equal(safePath('safe.txt\0../../etc/passwd'), null);
    assert.equal(safePath('a\0b'), null);
});

test('the directories that are never uploaded are refused at any depth', () => {
    for (const refused of REFUSED_DIRS) {
        assert.equal(safePath(`${refused}/x`), null, refused);
        assert.equal(safePath(`a/${refused}/x`), null, refused);
        assert.equal(safePath(`a/b/${refused}`), null, refused);
    }
    /*
     * `.git` is the one that matters most: it carries every version of every
     * file, and on a repository cloned with a token in its config it carries
     * that too.
     */
    assert.equal(safePath('.git/config'), null);
    /* And the control: a file whose name merely CONTAINS one of them is fine. */
    assert.equal(safePath('distribution.md'), 'distribution.md');
    assert.equal(safePath('rebuild.sh'), 'rebuild.sh');
});

test('a path that is too long, too deep or has a segment too long is refused', () => {
    assert.equal(safePath(`${'a/'.repeat(12)}b.c`), null, 'thirteen deep');
    assert.equal(safePath(`${'a/'.repeat(11)}b.c`) !== null, true, 'twelve is the limit');
    assert.equal(safePath(`${'a'.repeat(101)}.c`), null);
    assert.equal(safePath(`${'a/'.repeat(5)}${'b'.repeat(250)}`), null);
});

test('characters that are shell hazards or platform differences are refused', () => {
    for (const path of [
        'a b.c', 'a;rm -rf /', '$(whoami)', '`id`', 'a|b', 'a>b', 'a&b',
        "a'b", 'a"b', 'a*b', 'a?b', 'a:b', 'a\nb', 'a\tb', 'café.c', 'e\u0301.c',
    ]) {
        assert.equal(safePath(path), null, JSON.stringify(path));
    }
});

/*
 * THE "REBUILT, NOT PASSED THROUGH" CLAIM, pinned.
 *
 * Added because a mutation found it untested: replacing
 * `segments.join(sep)` with `return raw` passed every test in this file.
 * Every REFUSED input is refused before that line, and every input the first
 * test accepts happens to equal its own rejoin -- so the reassembly was
 * asserted nowhere. These are the inputs where the two differ.
 */
test('a path is REBUILT from its segments, not handed back as it arrived', () => {
    const sep = require$sep();
    /* Repeated and trailing separators collapse, because the segments are
     * what is kept and empty ones are dropped. */
    assert.equal(safePath('a//b'), ['a', 'b'].join(sep));
    assert.equal(safePath('a///b//c'), ['a', 'b', 'c'].join(sep));
    assert.equal(safePath('a/b/'), ['a', 'b'].join(sep));
    assert.equal(safePath('source//main.c'), ['source', 'main.c'].join(sep));
    /* And the result uses the HOST separator, so it is ready to join onto a
     * root rather than being a URL path that happens to work on unix. */
    assert.equal(safePath('a/b').includes(sep), true);
});

test('safePath is total', () => {
    for (const bad of [null, undefined, 42, {}, [], '']) {
        assert.equal(safePath(bad), null, JSON.stringify(bad));
    }
});

/* -------------------------------------------------------------- inflation */

test('gzipped JSON comes back as text', () => {
    assert.equal(inflateManifest(gz({ files: [] })), '{"files":[]}');
});

test('a body that is not gzip is named as such', () => {
    assert.throws(() => inflateManifest(Buffer.from('{"files":[]}')),
        /could not be decompressed/);
    assert.throws(() => inflateManifest(Buffer.from('{"files":[]}')),
        /application\/gzip/);
});

test('an empty body is an empty body, not a decompression failure', () => {
    assert.throws(() => inflateManifest(Buffer.alloc(0)), /the upload was empty/);
    assert.throws(() => inflateManifest('not a buffer'), /the upload was empty/);
});

test('a body over the compressed limit is refused with a 413', () => {
    const big = Buffer.alloc(MAX_BODY_BYTES + 1);
    assert.throws(() => inflateManifest(big), (error) => {
        assert.ok(error instanceof ManifestError);
        assert.equal(error.status, 413);
        return true;
    });
});

/*
 * THE ONE THAT IS EASY TO LEAVE OUT.
 */
test('a gzip BOMB is refused, and said to be a bomb rather than a client bug', () => {
    /*
     * 40 MB of zeros gzips to about 40 KB, so without maxOutputLength a
     * well-under-the-limit upload turns into a heap. Node reports the cap as
     * ERR_BUFFER_TOO_LARGE, which is a different fact from "this is not
     * gzip" and gets a different sentence -- otherwise a deliberate bomb
     * reads as somebody's broken client.
     */
    const bomb = gzipSync(Buffer.alloc(40 * 1024 * 1024));
    assert.ok(bomb.length < MAX_BODY_BYTES,
        `the bomb must be small enough to accept: ${bomb.length} bytes`);

    assert.throws(() => inflateManifest(bomb), (error) => {
        assert.equal(error.status, 413);
        assert.match(error.message, /expands to more than this server will read/);
        return true;
    });
});

/* ---------------------------------------------------------------- parsing */

test('an ordinary project parses, which is the control for everything else', () => {
    const { target, files } = parseManifest(JSON.stringify(ORDINARY), { targets: TARGETS });
    assert.equal(target, null, 'no target asked for means detect it');
    assert.deepEqual(files.map((f) => f.path),
        ['Makefile', join('source', 'main.c')]);
    assert.equal(files[1].bytes.toString(), 'int main(void) { return 0; }\n');
});

test('a target is validated against the server\'s list', () => {
    assert.equal(
        parseManifest(JSON.stringify({ ...ORDINARY, target: 'nds' }),
            { targets: TARGETS }).target,
        'nds');
    assert.throws(() => parseManifest(
        JSON.stringify({ ...ORDINARY, target: 'snes' }), { targets: TARGETS },
    ), /target must be one of/);
    assert.throws(() => parseManifest(
        JSON.stringify({ ...ORDINARY, target: 7 }), { targets: TARGETS },
    ), /target must be one of/);
});

test('a document of the wrong shape is named, not guessed at', () => {
    assert.throws(() => parseManifest('not json'), /not valid JSON/);
    assert.throws(() => parseManifest('[]'), /must be a JSON object/);
    assert.throws(() => parseManifest('null'), /must be a JSON object/);
    assert.throws(() => parseManifest('{}'), /must carry a `files` array/);
    assert.throws(() => parseManifest('{"files":"nope"}'), /must carry a `files` array/);
    assert.throws(() => parseManifest('{"files":[null]}'), /files\[0\] is not an object/);
});

test('an EMPTY upload asks whether this is the right directory', () => {
    /* The likeliest cause by a distance, and the one a bare "no files" would
     * not help with. */
    assert.throws(() => parseManifest('{"files":[]}'),
        /is it the right one\?/);
});

test('a bad path is refused with the path in the message', () => {
    assert.throws(() => parseManifest(JSON.stringify({
        files: [file('../../etc/passwd', 'x')],
    })), (error) => {
        assert.match(error.message, /\.\.\/\.\.\/etc\/passwd/);
        assert.match(error.message, /\.git, node_modules, dist, build/);
        return true;
    });
});

test('a duplicate path is refused rather than letting the last one win', () => {
    /* Two entries for one path mean the client is confused, and silently
     * picking one would build something the person did not send. */
    assert.throws(() => parseManifest(JSON.stringify({
        files: [file('Makefile', 'one'), file('Makefile', 'two')],
    })), /"Makefile" appears twice/);
});

test('base64 that is not base64 is refused, despite Buffer.from being forgiving', () => {
    /*
     * THE SUBTLE ONE. Buffer.from(x, 'base64') stops at the first character
     * it cannot read and returns what it had, so garbage decodes to a SHORT
     * BUFFER rather than throwing -- which would silently write a truncated
     * source file and fail the compile with a confusing error. Re-encoding
     * and comparing is what turns that into a refusal.
     */
    assert.throws(() => parseManifest(JSON.stringify({
        files: [{ path: 'Makefile', base64: 'this is not base64 !!!' }],
    })), /not valid base64/);

    /* And the controls: real base64, with and without padding, both pass. */
    assert.doesNotThrow(() => parseManifest(JSON.stringify({
        files: [{ path: 'a.c', base64: Buffer.from('abcd').toString('base64') }],
    })));
    assert.doesNotThrow(() => parseManifest(JSON.stringify({
        files: [{ path: 'a.c', base64: Buffer.from('abc').toString('base64') }],
    })));
    assert.doesNotThrow(() => parseManifest(JSON.stringify({
        files: [{ path: 'empty.c', base64: '' }],
    })), 'an empty file is a legitimate file');
});

test('a file with no contents at all is refused', () => {
    assert.throws(() => parseManifest(JSON.stringify({
        files: [{ path: 'Makefile' }],
    })), /has no contents/);
    assert.throws(() => parseManifest(JSON.stringify({
        files: [{ path: 'Makefile', base64: 42 }],
    })), /has no contents/);
});

test('each ceiling is enforced, and each says which one it was', () => {
    /* Too many files. */
    const many = {
        files: Array.from({ length: MAX_FILES + 1 },
            (unused, n) => file(`f${n}.c`, 'x')),
    };
    assert.throws(() => parseManifest(JSON.stringify(many)), (error) => {
        assert.equal(error.status, 413);
        assert.match(error.message, new RegExp(`${MAX_FILES}-file limit`));
        return true;
    });

    /* One file too big. */
    assert.throws(() => parseManifest(JSON.stringify({
        files: [file('big.c', 'x'.repeat(MAX_FILE_BYTES + 1))],
    })), (error) => {
        assert.equal(error.status, 413);
        assert.match(error.message, /limit for one file/);
        return true;
    });

    /* Under every per-file cap, over the total. */
    const chunk = 'x'.repeat(MAX_FILE_BYTES);
    const total = {
        files: Array.from({ length: 5 },
            (unused, n) => file(`f${n}.c`, chunk)),
    };
    assert.throws(() => parseManifest(JSON.stringify(total)), (error) => {
        assert.equal(error.status, 413);
        assert.match(error.message, new RegExp(`${MAX_DECODED_BYTES} bytes of source`));
        return true;
    });

    /* AND THE CONTROL: exactly at the file count is accepted, so the ceiling
     * is a ceiling and not an off-by-one refusal. */
    assert.doesNotThrow(() => parseManifest(JSON.stringify({
        files: Array.from({ length: MAX_FILES }, (unused, n) => file(`f${n}.c`, 'x')),
    })));
});

/* ------------------------------------------------------------------ modes */

test('only the owner executable bit survives from an uploaded mode', () => {
    /*
     * An uploaded mode is attacker-controlled and the only thing a build
     * genuinely needs from it is whether ./configure can be run. Nothing a
     * manifest says can make a file world-writable or setuid.
     */
    assert.equal(modeOf(0o755), 0o700);
    assert.equal(modeOf(0o700), 0o700);
    assert.equal(modeOf(0o644), 0o600);
    assert.equal(modeOf(undefined), 0o600);
    assert.equal(modeOf(null), 0o600);
    assert.equal(modeOf('0755'), 0o600, 'a string is not a mode');
    /* The ones that matter: nothing gets through. */
    assert.equal(modeOf(0o4755) & 0o4000, 0, 'setuid');
    assert.equal(modeOf(0o2755) & 0o2000, 0, 'setgid');
    assert.equal(modeOf(0o777) & 0o077, 0, 'group and other');
});

/* ----------------------------------------------------------------- writing */

test('a parsed manifest lands on disk, owner-only, in the right shape', () => {
    const dir = join(scratch(), 'source-tree');
    const { files } = parseManifest(JSON.stringify({
        files: [
            file('Makefile', 'all:\n'),
            file('source/main.c', 'int main(void){return 0;}\n'),
            file('scripts/run.sh', '#!/bin/sh\n', 0o755),
        ],
    }));

    assert.equal(writeManifest({ files, dir }), 3);

    assert.equal(readFileSync(join(dir, 'Makefile'), 'utf8'), 'all:\n');
    assert.equal(readFileSync(join(dir, 'source', 'main.c'), 'utf8'),
        'int main(void){return 0;}\n');

    if (process.platform !== 'win32') {
        assert.equal(statSync(dir).mode & 0o777, 0o700);
        assert.equal(statSync(join(dir, 'Makefile')).mode & 0o777, 0o600);
        assert.equal(statSync(join(dir, 'scripts', 'run.sh')).mode & 0o777, 0o700,
            'the executable bit is the one thing carried over');
    }
});

/*
 * THE END-TO-END SAFETY CLAIM, and the only test that proves it as a fact
 * about the filesystem rather than about a regex.
 */
test('nothing a manifest can say writes outside the directory it was given', () => {
    const root = scratch();
    const dir = join(root, 'inside');
    const canary = join(root, 'OUTSIDE');

    for (const path of [
        '../OUTSIDE', '../../OUTSIDE', 'a/../../OUTSIDE', '/tmp/OUTSIDE',
        '..\\OUTSIDE', 'a/./../../OUTSIDE',
    ]) {
        assert.throws(
            () => parseManifest(JSON.stringify({ files: [file(path, 'got out')] })),
            ManifestError,
            path,
        );
    }

    /* Write the ordinary one into the same root, so the directory genuinely
     * exists and a traversal would have had somewhere to land. */
    writeManifest({
        files: parseManifest(JSON.stringify(ORDINARY)).files,
        dir,
    });

    assert.equal(existsSync(canary), false, 'something escaped');
    assert.deepEqual(readdirSync(root).sort(), ['inside']);
});

/* ------------------------------------------- a project in a subdirectory */

test('ABSENT `project` MEANS THE ROOT, exactly as before', () => {
    /*
     * The positive control for the whole feature, and the compatibility
     * claim: every upload that existed before this field reads identically.
     */
    const parsed = parseManifest(JSON.stringify(ORDINARY));
    assert.equal(parsed.project, null);
    /* And explicitly null, which is what a client that always sends the field
     * will send for a flat tree. */
    assert.equal(parseManifest(JSON.stringify({ ...ORDINARY, project: null })).project, null);
    assert.equal(
        parseManifest(JSON.stringify({ ...ORDINARY, project: undefined })).project, null,
    );
});

test('A NAMED PROJECT IS THE ONLY WAY TO UPLOAD A FORGED GAME', () => {
    /*
     * Not a convenience. Every template's Makefile finds the shared engine as
     * a SIBLING -- `$(wildcard ../common ../../templates/common)` for the
     * devkitPPC trees, `$(wildcard ../../templates ../templates)` for the rest
     * -- and the Makefile's own guard fails the build when neither exists. The
     * engine is shared by every game in the repo and is not copied into one.
     *
     * `safePath` refuses `..`, correctly, so a flat manifest cannot say "the
     * engine is one level up". Naming the project says the same thing from the
     * other end, and the layout below is the one `forge new --local` produces.
     */
    const parsed = parseManifest(JSON.stringify({
        project: 'sunken-city',
        target: 'wii',
        files: [
            file('common/sprite.h', '#pragma once\nvoid sprite_draw(void);\n'),
            file('common/sprite.c', 'void sprite_draw(void) {}\n'),
            file('sunken-city/Makefile', 'COMMON := $(wildcard ../common)\n'),
            file('sunken-city/source/main.c', 'int main(void) { return 0; }\n'),
        ],
    }));

    assert.equal(parsed.project, 'sunken-city');
    assert.equal(parsed.target, 'wii');
    assert.equal(parsed.files.length, 4);

    /* And it writes out as that shape, so `../common` resolves from the
     * project directory. Asserted on the filesystem rather than on the parse,
     * because the parse is not what the Makefile reads. */
    const dir = join(scratch(), 'upload');
    writeManifest({ files: parsed.files, dir });
    assert.ok(existsSync(join(dir, 'sunken-city', 'Makefile')));
    assert.ok(existsSync(join(dir, 'common', 'sprite.h')));
    assert.ok(
        existsSync(join(dir, 'sunken-city', '..', 'common', 'sprite.h')),
        'the engine is not where the Makefile looks for it',
    );
});

test('a project directory holding NO FILES is refused', () => {
    /*
     * A misspelled `project` would otherwise build an empty directory: the
     * toolchain reports no Makefile, and the uploader goes looking for a
     * problem in their source rather than in the one field that was wrong.
     */
    assert.throws(() => parseManifest(JSON.stringify({
        project: 'sunken-citty',
        files: [file('sunken-city/Makefile', 'all:\n')],
    })), (error) => {
        assert.ok(error instanceof ManifestError);
        assert.match(error.message, /named as the project directory, and no/);
        return true;
    });

    /* A PREFIX is not a directory: `sunken` must not be satisfied by
     * `sunken-city/Makefile`, which a bare startsWith on the name would
     * accept and then build nothing. */
    assert.throws(() => parseManifest(JSON.stringify({
        project: 'sunken',
        files: [file('sunken-city/Makefile', 'all:\n')],
    })), /no\nuploaded file is inside it|no uploaded file is inside it/);
});

test('a project path gets the SAME scrutiny as a file path', () => {
    /*
     * It becomes part of one. A `project` that could traverse would place the
     * build outside the upload directory entirely.
     *
     * THE MESSAGE IS ASSERTED, NOT JUST THE THROW, and the first version of
     * this test did only the latter -- which made it pass against a build
     * where `safePath` had been removed from this field entirely. The
     * "no uploaded file is inside it" check further down threw instead, for
     * the same inputs, so the test was green and the validator was gone.
     *
     * Two refusals that both fire on the same input are worth having; a test
     * that cannot tell them apart is not. The message is also the only thing
     * that tells an uploader WHICH field is wrong.
     */
    for (const bad of [
        '../OUTSIDE', '/etc', 'a/../../OUTSIDE', '..', '.', '',
        'a\\b', 'with space', '.git', 'node_modules', 'a/.git/b',
    ]) {
        assert.throws(() => parseManifest(JSON.stringify({
            project: bad,
            files: [file('a/Makefile', 'all:\n')],
        })), (error) => {
            assert.ok(error instanceof ManifestError, JSON.stringify(bad));
            assert.match(
                error.message,
                /is not a project\s+directory this server will build/,
                `${JSON.stringify(bad)} was refused, but not as a bad path`,
            );
            return true;
        }, JSON.stringify(bad));
    }

    /* A nested project IS allowed -- `games/sunken-city` is a real shape. */
    const nested = parseManifest(JSON.stringify({
        project: 'games/sunken-city',
        files: [file('games/sunken-city/Makefile', 'all:\n')],
    }));
    assert.equal(nested.project, join('games', 'sunken-city'));
});

test('the build argv points at the PROJECT, not the upload root', () => {
    /*
     * The other half. A manifest that named a project and an argv that ignored
     * it would stage the right tree and then build the wrong directory -- and
     * the error would be "no Makefile", about a Makefile that is right there.
     */
    assert.deepEqual(buildArgv({ dir: '/w/builds/b1' }),
        ['forge/cli.js', 'import', '/w/builds/b1']);
    assert.deepEqual(buildArgv({ dir: '/w/builds/b1', project: 'sunken-city' }),
        ['forge/cli.js', 'import', join('/w/builds/b1', 'sunken-city')]);
    /* --target still rides along, since a forged game's console is known. */
    assert.deepEqual(buildArgv({ dir: '/w/b', project: 'g', target: 'wii' }),
        ['forge/cli.js', 'import', join('/w/b', 'g'), '--target', 'wii']);
});
