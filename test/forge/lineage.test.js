/*
 * Walking `parent`, counting children, and the pass that keeps the stored
 * count from drifting.
 *
 * The reconcile tests use a REAL games/ tree in a temp directory and the REAL
 * writeGameJson, not an injected double. That is the point of them: the field
 * they are about is written through JSON.stringify's replacer, which is an
 * allowlist, so a remixCount that is not in GAME_JSON_KEYS is dropped in
 * silence and every count reads back as undefined. A stubbed writer would
 * record that it had been asked to write 3 and prove nothing about whether 3
 * reached the disk.
 *
 * Records are written with writeFileSync rather than writeGameJson wherever a
 * test needs an INVALID one -- writeGameJson's whole job is refusing those.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    MAX_ANCESTRY_DEPTH,
    ancestry,
    childCounts,
    parentMap,
    parentPairs,
    reconcileRemixCounts,
} from '../../forge/lineage.js';
import { listGames, readGameJson, writeGameJson } from '../../forge/game-json.js';

/* ---- helpers ---- */

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-lineage-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    mkdirSync(join(dir, 'games'), { recursive: true });
    return dir;
}

/* One game on disk. `record` of null means a game with no game.json at all --
 * the committed pong game is exactly this, so it is not a hypothetical. */
function game(repoRoot, slug, record) {
    const dir = join(repoRoot, 'games', slug);
    mkdirSync(dir, { recursive: true });
    if (record !== null) {
        writeFileSync(join(dir, 'game.json'), `${JSON.stringify(record, null, 2)}\n`);
    }
    return dir;
}

function record(slug, extra = {}) {
    return {
        slug,
        title: slug.toUpperCase().slice(0, 20),
        prompt: slug.replace(/-/g, ' '),
        template: 'top-down',
        parent: null,
        createdAt: '2026-10-20T12:00:00.000Z',
        status: 'ok',
        ...extra,
    };
}

const countOf = (repoRoot, slug) => readGameJson(join(repoRoot, 'games', slug)).record?.remixCount;

/* A chain a -> b -> c, where c is the original. */
function chainOfThree() {
    const root = scratch();
    game(root, 'child', record('child', { parent: 'middle' }));
    game(root, 'middle', record('middle', { parent: 'original' }));
    game(root, 'original', record('original'));
    return root;
}

/* ---- ancestry ---- */

test('a game with no parent has no ancestors', () => {
    assert.deepEqual(ancestry('a', new Map([['a', null]])), []);
});

test('a game nobody has heard of has no ancestors', () => {
    assert.deepEqual(ancestry('ghost', new Map([['a', null]])), []);
});

test('ancestors come back nearest first', () => {
    const pointers = new Map([['child', 'middle'], ['middle', 'original'], ['original', null]]);
    assert.deepEqual(ancestry('child', pointers), ['middle', 'original']);
});

test('a parent that no longer exists is still named, and the walk stops there', () => {
    /*
     * `parent` has no referential integrity -- the directory can be deleted.
     * The child genuinely names it, so omitting it would be a tidier lie than
     * the truth. The caller knows which slugs exist and renders a missing one
     * as text instead of a link.
     */
    const pointers = new Map([['child', 'deleted']]);
    assert.deepEqual(ancestry('child', pointers), ['deleted']);
});

test('a cycle stops instead of spinning to the depth cap', () => {
    /* Two files edited by hand is all this takes. */
    const pointers = new Map([['a', 'b'], ['b', 'a']]);
    assert.deepEqual(ancestry('a', pointers), ['b']);
    assert.deepEqual(ancestry('b', pointers), ['a']);
});

test('a longer cycle stops at the repeat', () => {
    const pointers = new Map([['a', 'b'], ['b', 'c'], ['c', 'a']]);
    assert.deepEqual(ancestry('a', pointers), ['b', 'c']);
});

test('a record naming itself as its parent has no ancestors', () => {
    assert.deepEqual(ancestry('a', new Map([['a', 'a']])), []);
});

test('the depth cap holds, and is the documented one', () => {
    /* 60 hops, each pointing at the next. Without a cap this returns 59. */
    const pointers = new Map();
    for (let i = 0; i < 60; i += 1) {
        pointers.set(`g${i}`, `g${i + 1}`);
    }
    pointers.set('g60', null);

    assert.equal(ancestry('g0', pointers).length, MAX_ANCESTRY_DEPTH);
    assert.equal(MAX_ANCESTRY_DEPTH, 32);
    assert.equal(ancestry('g0', pointers, { maxDepth: 3 }).length, 3);
    assert.deepEqual(ancestry('g0', pointers, { maxDepth: 3 }), ['g1', 'g2', 'g3']);
});

test('a depth cap of zero walks nothing rather than everything', () => {
    const pointers = new Map([['a', 'b'], ['b', null]]);
    assert.deepEqual(ancestry('a', pointers, { maxDepth: 0 }), []);
});

/* ---- counting ---- */

test('childCounts counts the games that name each parent', () => {
    const counts = childCounts([
        { slug: 'a', parent: null },
        { slug: 'b', parent: 'a' },
        { slug: 'c', parent: 'a' },
        { slug: 'd', parent: 'b' },
    ]);
    assert.equal(counts.get('a'), 2);
    assert.equal(counts.get('b'), 1);
    assert.equal(counts.get('c'), undefined, 'a childless game is absent, not zero');
    assert.equal(counts.size, 2);
});

test('childCounts counts a parent that is not in the list', () => {
    /* A dangling pointer still says something was remixed FROM something. */
    const counts = childCounts([{ slug: 'b', parent: 'deleted' }]);
    assert.equal(counts.get('deleted'), 1);
});

test('childCounts ignores an empty-string parent as well as null', () => {
    const counts = childCounts([{ slug: 'a', parent: '' }, { slug: 'b', parent: null }]);
    assert.equal(counts.size, 0);
});

test('parentPairs and parentMap read through a missing record', () => {
    const rows = [
        { slug: 'a', record: { parent: 'b' } },
        { slug: 'b', record: null },
        { slug: 'c', record: {} },
    ];
    assert.deepEqual(parentPairs(rows), [
        { slug: 'a', parent: 'b' },
        { slug: 'b', parent: null },
        { slug: 'c', parent: null },
    ]);
    assert.equal(parentMap(rows).get('a'), 'b');
    assert.equal(parentMap(rows).get('b'), null);
});

/* ---- reconcile ---- */

test('reconcile stores the count on the parent, and it reaches the disk', () => {
    /* The allowlist test: if remixCount were missing from GAME_JSON_KEYS this
     * reads back undefined, not 2. */
    const root = scratch();
    game(root, 'parent', record('parent'));
    game(root, 'one', record('one', { parent: 'parent' }));
    game(root, 'two', record('two', { parent: 'parent' }));

    const { written, skipped } = reconcileRemixCounts({ repoRoot: root });

    assert.deepEqual(skipped, []);
    assert.equal(countOf(root, 'parent'), 2);
    assert.equal(countOf(root, 'one'), 0);
    assert.deepEqual(
        written.map((w) => w.slug).sort(),
        ['one', 'parent', 'two'],
        'the children get an explicit zero too, so no record is left without the field',
    );
});

test('a count that has drifted is repaired, and was genuinely wrong first', () => {
    /*
     * The before-assertion is the point. Without it this test passes whether
     * reconcile did the work or the fixture happened to be right already.
     */
    const root = scratch();
    game(root, 'parent', record('parent', { remixCount: 99 }));
    game(root, 'one', record('one', { parent: 'parent', remixCount: 0 }));

    assert.equal(countOf(root, 'parent'), 99, 'the fixture starts wrong');

    const { written } = reconcileRemixCounts({ repoRoot: root });

    assert.equal(countOf(root, 'parent'), 1);
    assert.deepEqual(written, [{ slug: 'parent', from: 99, to: 1 }]);
});

test('a count that lost its children is taken back down, not left high', () => {
    /* Deleting a remix is the drift an increment-only counter cannot see. */
    const root = scratch();
    game(root, 'parent', record('parent', { remixCount: 3 }));

    reconcileRemixCounts({ repoRoot: root });
    assert.equal(countOf(root, 'parent'), 0);
});

test('a second pass over a correct tree writes nothing at all', () => {
    /*
     * Not merely tidy. The write is a rename, and reconcile runs at the end of
     * every remix; churning every record's mtime on every run would move
     * timestamps the server has no reason to see move.
     */
    const root = chainOfThree();
    reconcileRemixCounts({ repoRoot: root });

    const before = ['child', 'middle', 'original'].map(
        (slug) => readFileSync(join(root, 'games', slug, 'game.json'), 'utf8'),
    );
    const second = reconcileRemixCounts({ repoRoot: root });

    assert.deepEqual(second.written, []);
    assert.deepEqual(second.skipped, []);
    const after = ['child', 'middle', 'original'].map(
        (slug) => readFileSync(join(root, 'games', slug, 'game.json'), 'utf8'),
    );
    assert.deepEqual(after, before);
});

test('a chain counts one generation each, never descendants', () => {
    /* "2 remixes" has to mean two games made from this one, not two somewhere
     * below it, or the number on the oldest game grows without anyone
     * remixing it. */
    const root = chainOfThree();
    reconcileRemixCounts({ repoRoot: root });

    assert.equal(countOf(root, 'original'), 1);
    assert.equal(countOf(root, 'middle'), 1);
    assert.equal(countOf(root, 'child'), 0);
});

test('a game with no game.json is skipped, and reported when it has remixes', () => {
    const root = scratch();
    game(root, 'recordless', null);
    game(root, 'one', record('one', { parent: 'recordless' }));

    const { written, skipped } = reconcileRemixCounts({ repoRoot: root });

    assert.deepEqual(skipped, [
        { slug: 'recordless', why: 'it has no game.json to store a count in' },
    ]);
    assert.deepEqual(written.map((w) => w.slug), ['one']);
    /* And nothing was invented for it. */
    assert.equal(readGameJson(join(root, 'games', 'recordless')).record, null);
});

test('a childless recordless game is skipped quietly', () => {
    /* Every recordless game already "has" zero; a listing full of complaints
     * about games with no remixes buries the one that matters. */
    const root = scratch();
    game(root, 'recordless', null);

    assert.deepEqual(reconcileRemixCounts({ repoRoot: root }), { written: [], skipped: [] });
});

test('an unreadable record is reported, not thrown past', () => {
    const root = scratch();
    mkdirSync(join(root, 'games', 'broken'), { recursive: true });
    writeFileSync(join(root, 'games', 'broken', 'game.json'), '{ not json');
    game(root, 'one', record('one', { parent: 'broken' }));

    const { skipped } = reconcileRemixCounts({ repoRoot: root });

    assert.equal(skipped.length, 1);
    assert.equal(skipped[0].slug, 'broken');
    assert.match(skipped[0].why, /unreadable/);
});

test('a status game.json cannot hold is skipped rather than crashing the pass', () => {
    /*
     * `status` is the field writeGameJson validates, and it THROWS. A record
     * hand-edited to "building" would otherwise turn a bookkeeping pass into
     * an exception in a `finally`.
     */
    const root = scratch();
    game(root, 'odd', record('odd', { status: 'building' }));
    game(root, 'one', record('one', { parent: 'odd' }));

    const { written, skipped } = reconcileRemixCounts({ repoRoot: root });

    assert.equal(skipped.length, 1);
    assert.equal(skipped[0].slug, 'odd');
    assert.match(skipped[0].why, /"building"/);
    assert.deepEqual(written.map((w) => w.slug), ['one'], 'the rest of the tree still gets done');
});

test('reconcile preserves every other field of the record', () => {
    /* It rewrites the whole file, so a field it forgot to carry over would be
     * destroyed by a bookkeeping pass. */
    const root = scratch();
    const original = record('parent', {
        prompt: 'a lone diver',
        title: 'LONE DIVER',
        owner: 'github:583231',
        visibility: 'unlisted',
        /* Prompt 28's two. A bookkeeping pass rewrites the whole file, so a
         * field it forgot to carry over would be destroyed by a remix of
         * somebody else's game -- and these two are the ones a monthly spend
         * total reads, so losing them loses money rather than metadata. */
        costUsd: 1.2345,
        tokens: 38930,
    });
    game(root, 'parent', original);
    game(root, 'one', record('one', { parent: 'parent' }));

    reconcileRemixCounts({ repoRoot: root });

    assert.deepEqual(readGameJson(join(root, 'games', 'parent')).record, {
        ...original,
        remixCount: 1,
        /* Gained, for the same reason owner and visibility are gained by the
         * test below: the rewrite goes through writeGameJson, which fills in
         * the field a pre-Prompt-29 record never had. ['wii'] is not a
         * default being guessed -- it is what that record is. */
        targets: ['wii'],
        /* Gained the same way, and meaning the same thing: a record written
         * before Prompt 37 is a run on the house key, because there was no
         * other kind. */
        keySource: 'house',
        /* And the same again for Prompt 43: a record written before it has
         * never been run on a console, which `null` states rather than
         * implies. The sharp version of this -- a game that HAS been stamped
         * keeping its stamp through exactly this rewrite -- is in
         * test/forge/hardware-stamp.test.js, for the reason the BYOK case
         * below is separate from this one: the default is the dangerous
         * value, so only a populated field proves the carry-over works. */
        hardwareTested: null,
    });
});

test('a BYOK record SURVIVES a bookkeeping rewrite', () => {
    /*
     * The sharpest version of the test above, and the reason it is worth its
     * own case rather than a field in that object: writeGameJson's default
     * for keySource is 'house', so a rewrite that failed to carry the field
     * over would not break -- it would quietly move somebody's self-funded
     * run onto the OPERATOR's monthly cap, where it counts toward pausing
     * the free tier for strangers. Losing money rather than metadata, which
     * is the same argument the costUsd case above makes one field over.
     *
     * Triggered by somebody ELSE remixing the game, so the rewrite is not
     * something its owner did or could have noticed.
     */
    const root = scratch();
    game(root, 'parent', record('parent', { costUsd: 4.5, keySource: 'byok' }));
    game(root, 'one', record('one', { parent: 'parent' }));

    reconcileRemixCounts({ repoRoot: root });

    assert.equal(readGameJson(join(root, 'games', 'parent')).record.keySource, 'byok');
});

test('reconcile normalises a pre-Prompt-29 record to the console it actually is', () => {
    /*
     * The owner/visibility case below, for the console. A record from before
     * the GameCube existed names none, and the rewrite gives it an explicit
     * ['wii'] -- which is a statement of fact about a game that could not have
     * been built for anything else, not a default standing in for an unknown.
     *
     * The rewrite now lands in `targets` rather than `target`, because Prompt
     * 46 replaced the scalar: reconcile writes through writeGameJson, so what
     * it stores is whatever the current schema is, and that is the point of
     * asserting it here rather than trusting the field name.
     */
    const root = scratch();
    const legacy = record('parent');
    assert.ok(!('target' in legacy) && !('targets' in legacy), 'the fixture is pre-29');
    game(root, 'parent', legacy);
    game(root, 'one', record('one', { parent: 'parent' }));

    reconcileRemixCounts({ repoRoot: root });

    const after = readGameJson(join(root, 'games', 'parent')).record;
    assert.deepEqual(after.targets, ['wii']);
    assert.ok(!('target' in after),
        'the scalar must not come back -- two copies of one fact is what Prompt 46 removed');
});

test('a target game.json cannot hold is skipped rather than crashing the pass', () => {
    /*
     * The same trap as `status` and `visibility`. whyNotWritable has to name
     * every field writeGameJson validates, and `target` is now one of them: a
     * record hand-edited to `target: "gamecube"` would otherwise throw from
     * inside run.js's `finally` and replace the error already propagating.
     */
    const root = scratch();
    game(root, 'odd', record('odd', { target: 'gamecube' }));
    game(root, 'one', record('one', { parent: 'odd' }));

    const { written, skipped } = reconcileRemixCounts({ repoRoot: root });

    assert.equal(skipped.length, 1);
    assert.equal(skipped[0].slug, 'odd');
    assert.match(skipped[0].why, /"gamecube"/);
    assert.deepEqual(written.map((w) => w.slug), ['one'],
        'the rest of the tree still gets done');
});

test('reconcile normalises a pre-Prompt-26 record rather than dropping the new fields', () => {
    /*
     * A record written before owner/visibility existed has neither key. The
     * rewrite spreads the record and writeGameJson fills both with null, so
     * the file GAINS two explicit nulls -- which read identically to absent
     * (see server/visibility.js) and are what makes the file self-describing.
     * Asserted rather than left to chance because the alternative shape, two
     * keys silently missing from a record the writer claims is complete, is
     * how a reader starts guessing.
     */
    const root = scratch();
    const legacy = record('parent');
    assert.ok(!('owner' in legacy) && !('visibility' in legacy), 'the fixture is pre-26');
    game(root, 'parent', legacy);
    game(root, 'one', record('one', { parent: 'parent' }));

    reconcileRemixCounts({ repoRoot: root });

    const { record: written } = readGameJson(join(root, 'games', 'parent'));
    assert.equal(written.owner, null);
    assert.equal(written.visibility, null);
    assert.equal(written.costUsd, null);
    assert.equal(written.tokens, null);
});

test('a visibility game.json cannot hold is skipped rather than crashing the pass', () => {
    /*
     * The same trap as `status`, and the reason whyNotWritable has to name
     * every field writeGameJson validates. A record hand-edited to
     * `visibility: "friends"` would otherwise throw from inside run.js's
     * `finally` and replace the error that was already propagating.
     */
    const root = scratch();
    game(root, 'odd', record('odd', { visibility: 'friends' }));
    game(root, 'one', record('one', { parent: 'odd' }));

    const { written, skipped } = reconcileRemixCounts({ repoRoot: root });

    assert.equal(skipped.length, 1);
    assert.equal(skipped[0].slug, 'odd');
    assert.match(skipped[0].why, /"friends"/);
    assert.deepEqual(written.map((w) => w.slug), ['one'], 'the rest of the tree still gets done');
});

test('an owner game.json cannot hold is skipped rather than crashing the pass', () => {
    const root = scratch();
    game(root, 'odd', record('odd', { owner: '' }));
    game(root, 'one', record('one', { parent: 'odd' }));

    const { skipped } = reconcileRemixCounts({ repoRoot: root });

    assert.equal(skipped.length, 1);
    assert.match(skipped[0].why, /owner is ""/);
});

test('every field writeGameJson refuses is one whyNotWritable skips', () => {
    /*
     * The guard that keeps the list above honest. Each bad record below is one
     * writeGameJson throws on; reconcile must report it, never propagate it.
     * Without this, adding a validated field to game-json.js and forgetting
     * whyNotWritable produces a crash in a `finally` that no existing test
     * would notice.
     */
    for (const bad of [
        { status: 'building' },
        { visibility: 'friends' },
        { owner: '   ' },
        { costUsd: '0.42' },
        { costUsd: -1 },
        { tokens: 1.5 },
        { tokens: -3 },
    ]) {
        const root = scratch();
        const subject = record('odd', bad);
        game(root, 'odd', subject);
        game(root, 'one', record('one', { parent: 'odd' }));

        /* It really would throw -- so the skip is load-bearing, not decorative. */
        assert.throws(
            () => writeGameJson({ dir: join(root, 'games', 'odd'), ...subject, remixCount: 1 }),
            /game.json|must be/,
            JSON.stringify(bad),
        );

        const { skipped } = reconcileRemixCounts({ repoRoot: root });
        assert.equal(skipped.length, 1, JSON.stringify(bad));
        assert.equal(skipped[0].slug, 'odd');
    }
});

test('reconcile on a checkout with no games at all does nothing', () => {
    const root = mkdtempSync(join(tmpdir(), 'retroforge-lineage-'));
    test.after(() => rmSync(root, { recursive: true, force: true }));
    assert.deepEqual(reconcileRemixCounts({ repoRoot: root }), { written: [], skipped: [] });
});

test('reconcile can be driven through injected deps without a filesystem', () => {
    /* The path run.js uses is the real one above; this pins that the seam
     * exists, because the finally that calls it must be testable without
     * twenty minutes of Docker. */
    const writes = [];
    const rows = [
        { slug: 'parent', dir: '/g/parent', record: { ...record('parent') }, error: null },
        { slug: 'one', dir: '/g/one', record: { ...record('one', { parent: 'parent' }) }, error: null },
    ];

    const { written } = reconcileRemixCounts({
        repoRoot: '/repo',
        deps: {
            listGames: () => rows,
            writeGameJson: (game_) => writes.push(game_),
        },
    });

    assert.deepEqual(written.map((w) => [w.slug, w.to]), [['parent', 1], ['one', 0]]);
    assert.deepEqual(writes.map((w) => [w.dir, w.remixCount]), [['/g/parent', 1], ['/g/one', 0]]);
});

test('the real tree listGames returns is the one reconcile walks', () => {
    /* Guards against reconcile quietly reading a different directory than the
     * one the caller named. */
    const root = chainOfThree();
    const slugs = listGames(root).map((g) => g.slug).sort();
    reconcileRemixCounts({ repoRoot: root });
    for (const slug of slugs) {
        assert.equal(typeof countOf(root, slug), 'number', slug);
    }
});
