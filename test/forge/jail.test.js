/*
 * The jail -- the security boundary of the Agent SDK path.
 *
 * Every case here is the guard being made to FAIL. A path check that has only
 * ever been shown to allow the paths it should allow is not evidence of
 * anything: the whole value is in what it refuses, and the refusals are the
 * cases nobody exercises by accident.
 *
 * The symlink case is the one that matters most. `path.resolve` alone defeats
 * `..` and absolute paths, which is exactly where it is tempting to stop --
 * and it sails straight past a symlink inside the root pointing out of it.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { JailError, resolveInside } from '../../forge/jail.js';

/* realpath the scratch root: macOS hands out /var/folders/... which is itself
 * a symlink to /private/var/folders/..., so an un-resolved root would make
 * every comparison in here a false negative. */
function scratch() {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'retroforge-jail-')));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

function gameDir() {
    const root = scratch();
    const game = join(root, 'games', 'a-game');
    mkdirSync(join(game, 'source'), { recursive: true });
    writeFileSync(join(game, 'source', 'main.c'), 'int main(void){return 0;}\n');
    return { root, game };
}

test('an ordinary relative path inside the root resolves', () => {
    /* The positive control. Without it every refusal below would also pass
     * against a resolveInside() that refused everything. */
    const { game } = gameDir();
    assert.equal(resolveInside(game, 'source/main.c'), join(game, 'source', 'main.c'));
    assert.equal(resolveInside(game, './source/main.c'), join(game, 'source', 'main.c'));
    assert.equal(resolveInside(game, 'source'), join(game, 'source'));
});

test('a path that does not exist yet resolves -- the write_file case', () => {
    /*
     * realpathSync throws ENOENT on a missing path, and creating a new file is
     * the normal case for write_file. A jail that only worked on existing
     * paths would refuse every new file the agent writes.
     */
    const { game } = gameDir();
    assert.equal(resolveInside(game, 'source/shark.c'), join(game, 'source', 'shark.c'));
    assert.equal(
        resolveInside(game, 'source/deeply/nested/new.c'),
        join(game, 'source', 'deeply', 'nested', 'new.c'),
    );
});

test('`..` traversal is refused', () => {
    const { game } = gameDir();
    for (const bad of [
        '../other-game/source/main.c',
        '../../templates/common/sprite.c',
        'source/../../../etc/passwd',
        './source/../../escape.c',
        '..',
        '../',
    ]) {
        assert.throws(() => resolveInside(game, bad), JailError, `should refuse ${bad}`);
    }
});

test('an absolute path outside the root is refused, and one inside is allowed', () => {
    /*
     * Checked on where it LANDS rather than on how it is spelled. The tool
     * descriptions ask for relative paths, but an absolute path that genuinely
     * resolves inside the game directory is not an escape and refusing it
     * would just cost a turn.
     */
    const { root, game } = gameDir();
    assert.throws(() => resolveInside(game, '/etc/passwd'), JailError);
    assert.throws(() => resolveInside(game, join(root, 'templates', 'common', 'sprite.c')), JailError);
    assert.equal(resolveInside(game, join(game, 'source', 'main.c')), join(game, 'source', 'main.c'));
});

test('a SYMLINK inside the root pointing out of it is refused', () => {
    /*
     * THE case lexical normalisation misses. `path.resolve` on
     * "escape/passwd" yields a string comfortably under the game directory --
     * it has no idea `escape` is a link to somewhere else, and the write lands
     * outside. Only canonicalising through symlinks catches it.
     */
    const { root, game } = gameDir();
    const outside = join(root, 'outside');
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, 'secret.txt'), 'not yours\n');

    symlinkSync(outside, join(game, 'escape'));

    assert.throws(() => resolveInside(game, 'escape/secret.txt'), JailError,
        'a symlinked directory let the agent read outside the jail');
    assert.throws(() => resolveInside(game, 'escape/new-file.txt'), JailError,
        'a symlinked directory let the agent WRITE outside the jail');
    assert.throws(() => resolveInside(game, 'escape'), JailError);

    /* And prove the naive check really would have passed it, so the test is
     * about canonicalisation rather than about this one fixture. */
    const naive = join(game, 'escape', 'secret.txt');
    assert.ok(naive.startsWith(game), 'premise: the lexical form looks safe');
});

test('a symlink to a file inside the root is still allowed', () => {
    /* Canonicalising must not refuse legitimate internal links -- otherwise
     * the fix for the case above would break ordinary use. */
    const { game } = gameDir();
    symlinkSync(join(game, 'source'), join(game, 'src-alias'));
    assert.equal(
        resolveInside(game, 'src-alias/main.c'),
        join(game, 'source', 'main.c'),
    );
});

test('a sibling whose name merely starts with the root name is refused', () => {
    /*
     * The prefix trap: a bare `candidate.startsWith(root)` reads
     * `games/a-game-evil` as inside `games/a-game`. It is a one-character
     * omission in the comparison and a complete escape.
     */
    const { root } = gameDir();
    const game = join(root, 'games', 'a-game');
    const evil = join(root, 'games', 'a-game-evil');
    mkdirSync(evil, { recursive: true });
    writeFileSync(join(evil, 'steal.c'), 'x\n');

    assert.throws(() => resolveInside(game, '../a-game-evil/steal.c'), JailError);
    assert.throws(() => resolveInside(game, evil), JailError);

    /* The naive comparison would have allowed it. */
    assert.ok(evil.startsWith(game), 'premise: the prefix genuinely matches');
});

test('multiple roots allow each one and nothing else', () => {
    /*
     * read_file gets the game directory plus a read-only allowlist, because
     * the system prompt tells the agent to read templates/common/*.h rather
     * than invent a libogc signature. A single-root jail would make that
     * impossible and force exactly the invented signatures CLAUDE.md calls
     * worse than a compile error.
     */
    const { root, game } = gameDir();
    const common = join(root, 'templates', 'common');
    const other = join(root, 'templates', 'platformer');
    mkdirSync(common, { recursive: true });
    mkdirSync(other, { recursive: true });
    writeFileSync(join(common, 'sprite.h'), '/* api */\n');
    writeFileSync(join(other, 'secret.c'), 'x\n');

    const roots = [game, common];
    assert.equal(resolveInside(roots, 'source/main.c'), join(game, 'source', 'main.c'));
    assert.equal(resolveInside(roots, join(common, 'sprite.h')), join(common, 'sprite.h'));
    assert.equal(resolveInside(roots, '../../templates/common/sprite.h'), join(common, 'sprite.h'),
        'the relative spelling the system prompt actually tells the agent to use');

    /* A sibling template is NOT on the allowlist. */
    assert.throws(() => resolveInside(roots, '../../templates/platformer/secret.c'), JailError);
    assert.throws(() => resolveInside(roots, '../../templates/README.md'), JailError);
});

test('an empty or non-string path is refused rather than resolving to the root', () => {
    /* join(root, '') is the root itself, so a blank argument would silently
     * read or overwrite the directory. */
    const { game } = gameDir();
    for (const bad of ['', '   ', null, undefined, 42, {}]) {
        assert.throws(() => resolveInside(game, bad), JailError,
            `should refuse ${JSON.stringify(bad)}`);
    }
});

test('the refusal says where it resolved to and what the limits are', () => {
    /* The agent reads this and has to be able to act on it. A bare "denied"
     * costs a turn and teaches it nothing. */
    const { game } = gameDir();
    try {
        resolveInside(game, '../../etc/passwd', { what: 'read_file path' });
        assert.fail('expected a refusal');
    } catch (error) {
        assert.ok(error instanceof JailError);
        assert.match(error.message, /read_file path/);
        assert.match(error.message, /outside/);
        assert.match(error.message, /relative to the game directory/);
    }
});

/* ------------------------------------------------------------- .git/ */

/*
 * December 2026 security review: a write into .git/config was code
 * execution, because the next git command runs whatever core.fsmonitor names.
 * Every spelling of "inside .git" is refused, for reads as well as writes,
 * and the ordinary neighbours of .git still resolve.
 */
test('nothing inside a .git directory resolves, however it is spelled', () => {
    const { game } = gameDir();
    mkdirSync(join(game, '.git', 'hooks'), { recursive: true });
    writeFileSync(join(game, '.git', 'config'), '[core]\n');
    mkdirSync(join(game, 'vendor', 'lib', '.git'), { recursive: true });

    for (const path of [
        '.git', '.git/config', './.git/config', 'source/../.git/config',
        '.git/hooks/pre-commit', '.GIT/config', '.Git',
        'vendor/lib/.git/config', join(game, '.git', 'config'),
    ]) {
        assert.throws(() => resolveInside(game, path), /inside a \.git directory/, path);
    }
});

test('a symlink into .git is caught after it is followed', () => {
    /* A link committed to a repository is followed by canonicalise -- so the
     * check has to look at where the path LANDS, not how it was spelled. */
    const { game } = gameDir();
    mkdirSync(join(game, '.git'), { recursive: true });
    writeFileSync(join(game, '.git', 'config'), '[core]\n');
    symlinkSync(join(game, '.git', 'config'), join(game, 'notes.txt'));
    symlinkSync(join(game, '.git'), join(game, 'meta'));
    assert.throws(() => resolveInside(game, 'notes.txt'), /inside a \.git directory/);
    assert.throws(() => resolveInside(game, 'meta/config'), /inside a \.git directory/);
});

test('names that merely start with .git still resolve', () => {
    const { game } = gameDir();
    for (const path of ['.gitignore', '.gitattributes', '.github/workflows/ci.yml', 'docs/.gitkeep', 'my.git']) {
        assert.equal(resolveInside(game, path), join(game, path), path);
    }
});
