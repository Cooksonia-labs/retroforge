/*
 * mcp/download.js -- the only place this package writes to somebody's disk.
 *
 * SO EVERY CASE HERE IS A REFUSAL OR A BOUNDARY, which is what keeps the
 * file fast and inert: resolveDest creates nothing, so a refused
 * destination leaves no trace and the test needs no cleanup beyond its own
 * temp directory.
 *
 * THE SYMLINK CASE IS THE ONE THIS FILE EXISTS FOR. `resolve()` is
 * perfectly happy with `./out/x.zip` when `./out` is a symlink to
 * somewhere else entirely, so a containment check written as
 * `resolved.startsWith(cwd)` passes while writing outside the directory it
 * claims to be confined to -- a guard that reports success is worse than
 * no guard, because the next person reads the code and believes it. The
 * real path of the PARENT is what is checked, and the test below builds an
 * actual symlink rather than asserting the implementation calls realpath.
 *
 * AND THE NON-ESCAPING CASES ARE ASSERTED TOO. A containment check that
 * refused everything would pass every refusal test in this file; the
 * positive controls are what stop this being a module that never writes.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    realpathSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { McpServerError } from '../../mcp/errors.js';
import { packageFileName, resolveDest, rootToPath, writeStream } from '../../mcp/download.js';

function scratch(prefix = 'dl') {
    /* realpath because macOS hands out /var/folders/... which IS a symlink
     * to /private/var/folders/..., and every assertion below compares real
     * paths. Without this the whole file fails on this machine for a
     * reason that has nothing to do with the code. */
    const dir = realpathSync(mkdtempSync(join(tmpdir(), `retroforge-mcp-${prefix}-`)));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

/* ----------------------------------------------------------- the filename */

test('a package name is accepted, and anything else is not', () => {
    assert.equal(packageFileName('/downloads/a-game-sd.zip', 'a-game'), 'a-game-sd.zip');
    assert.equal(packageFileName('/downloads/a-game-ps1.zip', 'a-game'), 'a-game-ps1.zip');
    assert.equal(packageFileName('/downloads/a-game-disc.iso', 'a-game'), 'a-game-disc.iso');
});

test('a traversal in the download field writes nothing', () => {
    /*
     * The server is not an attacker and this is still the repo's idiom --
     * server/games.js and server/files.js both validate and reassemble.
     * It costs one regex and removes a whole class: a record carrying
     * `download: "/downloads/../../../.ssh/authorized_keys"` must produce
     * no name at all.
     */
    for (const bad of [
        '/downloads/../../../etc/passwd',
        '/downloads/..%2f..%2fetc',
        '/downloads/.hidden',
        '/downloads/',
        '',
        null,
    ]) {
        assert.equal(packageFileName(bad, 'a-game'), null, String(bad));
    }
});

test('a package must belong to the game that was asked for', () => {
    /* Without this, a mis-routed response could overwrite a different
     * game's package sitting in the same directory. */
    assert.equal(packageFileName('/downloads/other-game-sd.zip', 'a-game'), null);
    assert.equal(packageFileName('/downloads/a-game-sd.zip', 'a-game'), 'a-game-sd.zip');
});

/* --------------------------------------------------------- the destination */

test('the default destination is the package name in the working directory', () => {
    const cwd = scratch();
    assert.equal(
        resolveDest({ dest: null, filename: 'a-game-sd.zip', cwd }),
        join(cwd, 'a-game-sd.zip'),
    );
});

test('a relative path inside the working directory is allowed', () => {
    const cwd = scratch();
    mkdirSync(join(cwd, 'out'));

    assert.equal(
        resolveDest({ dest: 'out/mine.zip', filename: 'a-game-sd.zip', cwd }),
        join(cwd, 'out', 'mine.zip'),
    );
});

test('an existing directory means "write into it"', () => {
    const cwd = scratch();
    mkdirSync(join(cwd, 'out'));

    assert.equal(
        resolveDest({ dest: 'out', filename: 'a-game-sd.zip', cwd }),
        join(cwd, 'out', 'a-game-sd.zip'),
    );
});

test('a directory that does not exist yet is allowed, and is not created', () => {
    /* The caller makes it, so a refused destination leaves no trace. */
    const cwd = scratch();
    const target = resolveDest({ dest: 'deep/not/there/x.zip', filename: 'a-game-sd.zip', cwd });

    assert.equal(target, join(cwd, 'deep', 'not', 'there', 'x.zip'));
    assert.throws(() => realpathSync(dirname(target)), /ENOENT/,
        'resolveDest must not have created the directory');
});

test('a path that climbs out of the working directory is refused', () => {
    const cwd = scratch();
    for (const dest of ['../escaped.zip', '../../escaped.zip', 'out/../../escaped.zip']) {
        assert.throws(() => resolveDest({ dest, filename: 'a-game-sd.zip', cwd }),
            (error) => {
                assert.ok(error instanceof McpServerError);
                assert.match(error.message, /outside/);
                return true;
            }, dest);
    }
});

test('an absolute path outside the working directory is refused', () => {
    const cwd = scratch();
    const elsewhere = scratch('elsewhere');

    assert.throws(
        () => resolveDest({ dest: join(elsewhere, 'x.zip'), filename: 'a-game-sd.zip', cwd }),
        /outside/,
    );
});

test('a SYMLINK out of the working directory is refused, which resolve() alone allows', () => {
    /*
     * THE CASE THIS FILE EXISTS FOR, and the one a containment check
     * written as `resolve(cwd, dest).startsWith(cwd)` gets wrong: that
     * expression is TRUE here, because the string `<cwd>/out/x.zip` does
     * start with `<cwd>`. The bytes would land in `elsewhere`.
     */
    const cwd = scratch();
    const elsewhere = scratch('elsewhere');
    symlinkSync(elsewhere, join(cwd, 'out'));

    /* The positive control for the trap: the naive check passes. */
    assert.ok(join(cwd, 'out', 'x.zip').startsWith(cwd),
        'the naive check must pass here, or this test is not testing the trap');

    assert.throws(() => resolveDest({ dest: 'out/x.zip', filename: 'a-game-sd.zip', cwd }),
        /outside/);
});

test('a symlink that stays INSIDE the working directory is fine', async () => {
    /*
     * The reverse control. A check that refused every symlink would pass
     * the test above while breaking an ordinary convenience link.
     *
     * Note WHICH path comes back: the one that was asked for, not the
     * resolved one. realpath is used to decide whether the write is
     * allowed, never to rewrite where it goes -- reporting
     * `<cwd>/real/x.zip` to somebody who asked for `link/x.zip` would be
     * answering a question they did not ask, and the kernel resolves the
     * link on open anyway.
     */
    const cwd = scratch();
    mkdirSync(join(cwd, 'real'));
    symlinkSync(join(cwd, 'real'), join(cwd, 'link'));

    const target = resolveDest({ dest: 'link/x.zip', filename: 'a-game-sd.zip', cwd });
    assert.equal(target, join(cwd, 'link', 'x.zip'));

    /* And the bytes really do land through it, which is the claim that
     * matters and which asserting on the string alone would not make. */
    await writeStream({ response: bodyOf('through the link'), target });
    assert.equal(
        realpathSync(target),
        join(cwd, 'real', 'x.zip'),
        'the file must exist on the other side of the link',
    );
});

test('client-declared roots replace the working directory as the bound', () => {
    /*
     * When the host says which directories the user approved, those are
     * authoritative -- including when they do NOT contain cwd. Both
     * directions are asserted: the approved one is allowed and cwd itself
     * stops being allowed, because a roots list that merely ADDED to cwd
     * would be a widening nobody consented to.
     */
    const cwd = scratch();
    const approved = scratch('approved');

    assert.equal(
        resolveDest({ dest: join(approved, 'x.zip'), filename: 'a.zip', cwd, roots: [approved] }),
        join(approved, 'x.zip'),
    );
    assert.throws(
        () => resolveDest({ dest: join(cwd, 'x.zip'), filename: 'a.zip', cwd, roots: [approved] }),
        /outside/,
    );
});

test('an empty roots list falls back to the working directory', () => {
    /* A client that advertised the capability and returned nothing has
     * told us nothing, not "no directories are allowed". */
    const cwd = scratch();
    assert.equal(
        resolveDest({ dest: null, filename: 'a.zip', cwd, roots: [] }),
        join(cwd, 'a.zip'),
    );
});

test('a filename that is not a bare name is refused before any path work', () => {
    const cwd = scratch();
    for (const filename of ['../x.zip', 'a/b.zip', '', null]) {
        assert.throws(() => resolveDest({ dest: null, filename, cwd }),
            McpServerError, String(filename));
    }
});

/* ------------------------------------------------------------- the writing */

/** A Response-alike carrying bytes, which is all writeStream reads. */
function bodyOf(text) {
    return {
        body: new ReadableStream({
            start(controller) {
                controller.enqueue(new TextEncoder().encode(text));
                controller.close();
            },
        }),
    };
}

test('bytes land on disk and the byte count is the file\'s, not the stream\'s', async () => {
    const cwd = scratch();
    const target = join(cwd, 'a-game-sd.zip');

    const written = await writeStream({ response: bodyOf('PK not really a zip'), target });

    assert.equal(written.path, target);
    /* Read back with statSync inside writeStream rather than counted while
     * writing: the question is what is ON DISK, and a count kept in memory
     * would report success for a write that was buffered and lost. */
    assert.equal(written.bytes, 'PK not really a zip'.length);
});

test('an existing file is NEVER overwritten by default', async () => {
    /*
     * A model retrying a tool call is the normal response to any ambiguous
     * result, so repeating a call must not be able to destroy a file. The
     * ORIGINAL CONTENTS are asserted afterwards, not just the rejection --
     * a guard that threw after truncating would pass a rejection-only test.
     */
    const cwd = scratch();
    const target = join(cwd, 'a-game-sd.zip');
    writeFileSync(target, 'ORIGINAL');

    await assert.rejects(
        () => writeStream({ response: bodyOf('REPLACEMENT'), target }),
        /already exists/,
    );
    assert.equal(
        readFileSync(target, 'utf8'),
        'ORIGINAL',
        'the existing file must be untouched, not truncated and then refused',
    );
});

test('overwrite: true replaces it', async () => {
    const cwd = scratch();
    const target = join(cwd, 'a-game-sd.zip');
    writeFileSync(target, 'ORIGINAL');

    const written = await writeStream({
        response: bodyOf('REPLACEMENT'), target, overwrite: true,
    });
    assert.equal(written.bytes, 'REPLACEMENT'.length);
});

test('a missing parent directory is created', async () => {
    const cwd = scratch();
    const target = join(cwd, 'deep', 'nested', 'a-game-sd.zip');

    const written = await writeStream({ response: bodyOf('bytes'), target });
    assert.equal(written.path, target);
});

/* ----------------------------------------------------------------- roots */

test('a file:// root becomes a path, and anything else becomes null', () => {
    assert.equal(rootToPath('file:///home/user/project'), '/home/user/project');
    /* Percent-encoding, because a real project path can contain a space. */
    assert.equal(rootToPath('file:///home/user/my%20project'), '/home/user/my project');

    for (const bad of ['https://example.com/x', 'not a uri', '', null, undefined]) {
        assert.equal(rootToPath(bad), null, String(bad));
    }
});
