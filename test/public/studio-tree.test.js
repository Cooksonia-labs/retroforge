/*
 * The Studio file tree's display model.
 *
 * The interesting cases are all absences: a directory the server never named,
 * a listing that was capped, and an ordering that must not depend on which
 * browser is rendering it.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { treeView } from '../../public/studio-tree.js';

const paths = (entries, meta) => treeView(entries, meta).rows
    .map((row) => `${'  '.repeat(row.depth)}${row.name}${row.dir ? '/' : ''}`);

test('a flat listing becomes an indented tree, directories first', () => {
    const view = treeView([
        { path: 'README.md' },
        { path: 'source/main.c' },
        { path: 'Makefile' },
        { path: 'source/config.h' },
    ]);

    assert.deepEqual(paths([
        { path: 'README.md' },
        { path: 'source/main.c' },
        { path: 'Makefile' },
        { path: 'source/config.h' },
    ]), [
        'source/',
        '  config.h',
        '  main.c',
        'Makefile',
        'README.md',
    ]);
    assert.equal(view.empty, false);
});

test('a directory the server never named is synthesised, not dropped', () => {
    /*
     * A listing that carries `source/main.c` and no `source/` entry would
     * otherwise render a file at depth 1 with nothing above it -- which looks
     * like a rendering bug and hides where the file actually lives.
     */
    const view = treeView([{ path: 'deep/nested/thing.c' }]);

    assert.deepEqual(view.rows.map((row) => [row.path, row.dir, row.depth]), [
        ['deep', true, 0],
        ['deep/nested', true, 1],
        ['deep/nested/thing.c', false, 2],
    ]);
});

test('an explicit directory entry and an implied one collapse into one row', () => {
    const view = treeView([
        { path: 'source', dir: true },
        { path: 'source/main.c' },
    ]);

    assert.equal(view.rows.filter((row) => row.path === 'source').length, 1);
    assert.equal(view.rows.find((row) => row.path === 'source').dir, true);
});

test('a later dir:false entry never downgrades a directory already known', () => {
    /*
     * THE EARLIER VERSION OF THIS TEST WAS VACUOUS and a mutation proved it.
     * It paired `{path:'x',dir:true}` with `{path:'x/y.c'}` -- but ancestor
     * synthesis always passes `true`, so that pairing can never exercise the
     * downgrade at all and passed with `existing.dir = existing.dir || dir`
     * weakened to `existing.dir = dir`.
     *
     * An explicit `dir:false` arriving after the directory is known is the
     * only input that reaches it, and both orderings must agree -- otherwise
     * the tree's shape depends on the order the server happened to walk in.
     */
    const dirFirst = treeView([{ path: 'x', dir: true }, { path: 'x', dir: false }]);
    const fileFirst = treeView([{ path: 'x', dir: false }, { path: 'x', dir: true }]);

    assert.equal(dirFirst.rows.find((row) => row.path === 'x').dir, true);
    assert.equal(fileFirst.rows.find((row) => row.path === 'x').dir, true);
});

test('ordering is case-insensitive and does not depend on the machine\'s locale', () => {
    /*
     * localeCompare's default collation is locale-dependent, so a tree sorted
     * with it reorders itself between browsers -- which reads as a bug and
     * makes any assertion here machine-specific.
     *
     * THE NAMES ARE CHOSEN SO THE TWO COLLATIONS DISAGREE, which the first
     * version of this test got wrong: Alpha/beta/zeta sorts identically
     * case-sensitively and case-insensitively, so it passed with the
     * toLowerCase removed and proved nothing. Here a code-point sort puts
     * BOTH capitals first ('A' is 65, 'Z' is 90, 'b' is 98) and only a
     * case-insensitive one interleaves them.
     */
    assert.deepEqual(paths([
        { path: 'beta.c' }, { path: 'Alpha.c' }, { path: 'Zeta.c' },
    ]), ['Alpha.c', 'beta.c', 'Zeta.c']);
});

test('sorting applies at every level, not just the top', () => {
    assert.deepEqual(paths([
        { path: 'src/z.c' }, { path: 'src/a.c' }, { path: 'src/sub/b.c' },
    ]), ['src/', '  sub/', '    b.c', '  a.c', '  z.c']);
});

test('a truncated listing says so rather than looking complete', () => {
    /*
     * The one state that can cause a wrong CONCLUSION rather than a wrong
     * display: a capped tree that does not admit it invites somebody to
     * decide the project does not contain a file it does contain.
     */
    const view = treeView([{ path: 'a.c' }], { truncated: true });

    assert.equal(view.truncated, true);
    assert.equal(view.total, 1);
});

test('an untruncated listing does not claim to be truncated', () => {
    assert.equal(treeView([{ path: 'a.c' }]).truncated, false);
});

test('a byte count is carried when given and null when not', () => {
    const view = treeView([{ path: 'a.c', bytes: 1234 }, { path: 'b.c' }]);

    assert.equal(view.rows.find((row) => row.name === 'a.c').bytes, 1234);
    assert.equal(view.rows.find((row) => row.name === 'b.c').bytes, null);
});

test('nothing listed is an empty state, not a crash', () => {
    for (const input of [[], null, undefined]) {
        const view = treeView(input);
        assert.equal(view.empty, true, `${JSON.stringify(input)} should be empty`);
        assert.deepEqual(view.rows, []);
    }
});

test('a trailing slash means a directory, with or without an explicit flag', () => {
    /*
     * FOUND BY THE TEST BELOW, AND WORTH ITS OWN NAME. The first version of
     * treeView stripped the trailing slash before deciding what the entry
     * was, so `dir/` -- where the slash is the ONLY signal -- came out as a
     * file and sorted in among them. Nothing about the row looked wrong; it
     * was simply in the wrong half of the list.
     */
    const view = treeView([{ path: 'alpha/' }, { path: 'beta.c' }]);

    assert.equal(view.rows.find((row) => row.name === 'alpha').dir, true);
    assert.deepEqual(view.rows.map((row) => row.name), ['alpha', 'beta.c'],
        'a directory sorts before a file');
});

test('a path with stray slashes is normalised rather than producing blank rows', () => {
    const view = treeView([{ path: '/source/main.c' }, { path: 'dir/' }, { path: '' }]);

    assert.deepEqual(view.rows.map((row) => row.path), ['dir', 'source', 'source/main.c']);
    assert.ok(view.rows.every((row) => row.name !== ''), 'no nameless rows');
});
