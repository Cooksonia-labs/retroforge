/*
 * games/ read as a database, which is the only database Prompt 21 gets.
 *
 * Two things are tested here and neither needs an HTTP server, which is why
 * they live in their own module rather than inside a route handler.
 *
 * THE STATUS, because the server is the thing that gets killed. forge only
 * ever writes `ok` or `failed`, and it writes that record LAST -- so every
 * interesting state is one where there is no record yet, and they are not all
 * the same state. A folder can be building right now, queued behind another
 * build, the wreckage of a run that was killed, or a game that simply predates
 * game.json (Prompt 18). Collapsing those into "unknown" would tell somebody
 * their game is broken when it is merely old.
 *
 * THE SLUG, because it arrives in a URL and gets turned into a path. The
 * fixtures below include the traversal attempts rather than trusting that
 * `[a-z0-9-]` was typed correctly.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { readGameJson } from '../../forge/game-json.js';
import { reconcileRemixCounts } from '../../forge/lineage.js';
import {
    STATUS_BUILDING,
    STATUS_FAILED,
    STATUS_INTERRUPTED,
    STATUS_NO_RECORD,
    STATUS_OK,
    STATUS_QUEUED,
    STATUS_UNREADABLE,
    DISC_SUFFIX,
    DOWNLOAD_SUFFIX,
    GC_SUFFIX,
    GBA_SUFFIX,
    GENESIS_SUFFIX,
    N64_SUFFIX,
    NDS_SUFFIX,
    DREAMCAST_SUFFIX,
    DREAMCAST_ISO_SUFFIX,
    PS1_SUFFIX,
    PSP_SUFFIX,
    discName,
    downloadTarget,
    dreamcastIsoName,
    isValidSlug,
    listGameSummaries,
    packageName,
    readGameDetail,
    slugFromDownloadName,
} from '../../server/games.js';

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-games-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    mkdirSync(join(dir, 'games'), { recursive: true });
    mkdirSync(join(dir, 'dist'), { recursive: true });
    return dir;
}

/*
 * One game folder, described by what it is MISSING as much as by what it has
 * -- the shapes are taken from the six real directories in games/ rather than
 * invented, because a fixture richer than production hides exactly the
 * absent-file cases this module exists to tell apart.
 */
function makeGame(root, slug, {
    record = null,
    rawRecord = null,
    log = null,
    zip = false,
    disc = false,
    dol = false,
    description = null,
    meta = null,
} = {}) {
    const dir = join(root, 'games', slug);
    mkdirSync(dir, { recursive: true });

    if (rawRecord !== null) {
        writeFileSync(join(dir, 'game.json'), rawRecord);
    } else if (record !== null) {
        writeFileSync(join(dir, 'game.json'), `${JSON.stringify(record, null, 2)}\n`);
    }
    if (log !== null) {
        writeFileSync(join(dir, 'forge-log.md'), log);
    }
    if (description !== null) {
        writeFileSync(join(dir, 'description.md'), description);
    }
    if (meta !== null) {
        writeFileSync(join(dir, 'meta.xml'), meta);
    }
    if (dol) {
        /* A failed game still has one. It proves nothing. */
        writeFileSync(join(dir, `${slug}.dol`), 'not really a dol');
    }
    if (zip) {
        writeFileSync(join(root, 'dist', `${slug}-sd.zip`), 'PK\u0003\u0004not really a zip');
    }
    /* Pressed by hand, long after the zip, and for almost no game -- which is
     * why this is its own flag rather than something `zip` implies. */
    if (disc) {
        writeFileSync(join(root, 'dist', `${slug}-disc.iso`), 'not really an iso');
    }
    return dir;
}

function ok(slug, extra = {}) {
    return {
        slug,
        title: slug.toUpperCase(),
        prompt: `make ${slug}`,
        template: 'top-down',
        parent: null,
        createdAt: '2026-10-18T02:11:29.683Z',
        status: 'ok',
        ...extra,
    };
}

const FINISHED_LOG = '# Forge log: x\n\n---\n\n## Result: FORGED\n\n- **Took:** 47.4s\n';
const UNFINISHED_LOG = '# Forge log: x\n\n---\n\n## 1. agent-sdk -- initial\n\nstill going\n';

function statusOf(root, slug, jobs = []) {
    const found = listGameSummaries({ repoRoot: root, jobs })
        .find((game) => game.slug === slug);
    assert.ok(found, `${slug} is missing from the listing`);
    return found.status;
}

test('a finished game reports ok, and offers its zip', () => {
    const root = scratch();
    makeGame(root, 'shark-pong', { record: ok('shark-pong'), log: FINISHED_LOG, zip: true, dol: true });

    const [game] = listGameSummaries({ repoRoot: root });
    assert.equal(game.status, STATUS_OK);
    assert.equal(game.download, '/downloads/shark-pong-sd.zip');
    assert.equal(game.title, 'SHARK-PONG');
    assert.equal(game.template, 'top-down');
});

test('a failed game offers no download even though it has a .dol', () => {
    /*
     * THE TRAP. forge/finish.js fails at the description check, which happens
     * AFTER the build -- so a failed game really does carry a compiled .dol
     * and a dist/<slug>/boot.dol. Treating "has a binary" as "has something to
     * download" would hand people a 404 or, worse, a half-made package. The
     * zip is the last step of the pipeline and the only honest signal.
     */
    const root = scratch();
    makeGame(root, 'broken-game', {
        record: ok('broken-game', { status: 'failed' }),
        log: FINISHED_LOG,
        dol: true,
        zip: false,
    });

    const [game] = listGameSummaries({ repoRoot: root });
    assert.equal(game.status, STATUS_FAILED);
    assert.equal(game.download, null, 'a failed game must not advertise a package');
});

test('no record but a finished log is a game older than the record format', () => {
    /* games/pong-but-the-paddles-are-sharks was exactly this (removed from the
     * repository in December 2026): forged before Prompt 18, log says FORGED,
     * no game.json. A game like it on an older server is not broken. */
    const root = scratch();
    makeGame(root, 'legacy-game', { log: FINISHED_LOG });
    assert.equal(statusOf(root, 'legacy-game'), STATUS_NO_RECORD);
});

test('no record and a log that never reached the end is an interrupted run', () => {
    /* This is what killing the server mid-build leaves behind, and the whole
     * reason the two no-record cases are not one case. */
    const root = scratch();
    makeGame(root, 'killed-game', { log: UNFINISHED_LOG });
    assert.equal(statusOf(root, 'killed-game'), STATUS_INTERRUPTED);
});

test('no record and no log at all is also interrupted', () => {
    /* Killed between scaffolding the directory and opening the log. */
    const root = scratch();
    makeGame(root, 'barely-started', {});
    assert.equal(statusOf(root, 'barely-started'), STATUS_INTERRUPTED);
});

test('a record that will not parse is unreadable, and does not take the listing down', () => {
    const root = scratch();
    makeGame(root, 'corrupt-game', { rawRecord: '{"slug": "corrupt-game", "status":' });
    makeGame(root, 'fine-game', { record: ok('fine-game'), zip: true });

    const listed = listGameSummaries({ repoRoot: root });
    assert.equal(listed.length, 2, 'one bad record must not hide the other games');
    assert.equal(statusOf(root, 'corrupt-game'), STATUS_UNREADABLE);
    assert.equal(statusOf(root, 'fine-game'), STATUS_OK);
});

test('a record carrying a status forge never writes is unreadable, not passed through', () => {
    /*
     * `{"status": "shipped"}` parses perfectly well. Passing it to a client
     * that switches on the field would be worse than admitting the record
     * cannot be interpreted -- the UI would fall through every branch and
     * render nothing, with no clue why.
     */
    const root = scratch();
    makeGame(root, 'hand-edited', { record: ok('hand-edited', { status: 'shipped' }) });
    assert.equal(statusOf(root, 'hand-edited'), STATUS_UNREADABLE);
});

test('a live job overrides the folder, and a finished one does not', () => {
    const root = scratch();
    makeGame(root, 'in-flight', { log: UNFINISHED_LOG });
    makeGame(root, 'all-done', { record: ok('all-done'), log: FINISHED_LOG, zip: true });

    assert.equal(statusOf(root, 'in-flight', [{ slug: 'in-flight', state: 'running' }]),
        STATUS_BUILDING);
    assert.equal(statusOf(root, 'in-flight', [{ slug: 'in-flight', state: 'queued' }]),
        STATUS_QUEUED);

    /*
     * The negative control. Once the child has exited, game.json is the
     * authority -- a job object lingering in memory must not be able to
     * relabel a finished game, or a crashed run would keep claiming to be
     * building for as long as the server stayed up.
     */
    assert.equal(statusOf(root, 'all-done', [{ slug: 'all-done', state: 'done' }]), STATUS_OK);
    assert.equal(statusOf(root, 'all-done', [{ slug: 'all-done', state: 'failed' }]), STATUS_OK);
});

test('a job with no directory yet is listed first, not omitted', () => {
    /*
     * There is a window between accepting a POST and forge creating the
     * folder. A gallery that showed nothing in that window would look broken
     * to the person who just pressed the button, and it is also the newest
     * thing in the list by definition.
     */
    const root = scratch();
    makeGame(root, 'older-game', { record: ok('older-game'), zip: true });

    const listed = listGameSummaries({
        repoRoot: root,
        jobs: [{
            slug: 'brand-new', state: 'queued', prompt: 'make brand new',
            template: null, enqueuedAt: '2026-10-18T09:00:00.000Z',
        }],
    });

    assert.deepEqual(listed.map((g) => g.slug), ['brand-new', 'older-game']);
    assert.equal(listed[0].status, STATUS_QUEUED);
    assert.equal(listed[0].prompt, 'make brand new');
    assert.equal(listed[0].download, null);
    assert.equal(listed[0].title, null, 'nothing is known about it yet; it must not be invented');
});

test('a queued REMIX is listed as a remix, not as a fresh forge', () => {
    /*
     * There is a window where a remix has been accepted and has no directory
     * yet, so its row is built from the job alone. If the row does not carry
     * the parent, the gallery shows a brand-new game that happens to appear
     * from nowhere -- and the lineage Prompt 23 builds on is wrong from the
     * first frame.
     */
    const root = scratch();
    makeGame(root, 'shark-pong', { record: ok('shark-pong'), zip: true });

    const listed = listGameSummaries({
        repoRoot: root,
        jobs: [{
            slug: 'twice-as-fast', state: 'queued', prompt: 'twice as fast',
            parent: 'shark-pong', template: null, enqueuedAt: '2026-10-19T09:00:00.000Z',
        }],
    });

    const pending = listed.find((game) => game.slug === 'twice-as-fast');
    assert.equal(pending.parent, 'shark-pong', 'the in-flight remix lost its parent');

    /* And the parent's count sees it immediately, before the child exists. */
    assert.equal(listed.find((game) => game.slug === 'shark-pong').remixCount, 1);
});

test('remixCount counts children, and is zero for everything else', () => {
    const root = scratch();
    makeGame(root, 'parent-game', { record: ok('parent-game') });
    makeGame(root, 'child-a', { record: ok('child-a', { parent: 'parent-game' }) });
    makeGame(root, 'child-b', { record: ok('child-b', { parent: 'parent-game' }) });
    makeGame(root, 'unrelated', { record: ok('unrelated') });

    const byslug = Object.fromEntries(
        listGameSummaries({ repoRoot: root }).map((game) => [game.slug, game.remixCount]),
    );
    assert.equal(byslug['parent-game'], 2);
    assert.equal(byslug['child-a'], 0);
    assert.equal(byslug.unrelated, 0);
});

test('a job whose directory now exists is not listed twice', () => {
    const root = scratch();
    makeGame(root, 'scaffolded', { log: UNFINISHED_LOG });

    const listed = listGameSummaries({
        repoRoot: root,
        jobs: [{ slug: 'scaffolded', state: 'running', prompt: 'x', enqueuedAt: 'now' }],
    });

    assert.deepEqual(listed.map((g) => g.slug), ['scaffolded']);
    assert.equal(listed[0].status, STATUS_BUILDING);
});

test('the detail view adds the prose, and decodes meta.xml entities', () => {
    const root = scratch();
    makeGame(root, 'diver-game', {
        record: ok('diver-game'),
        log: FINISHED_LOG,
        zip: true,
        description: 'One lamp, one trench.\n',
        meta: '<?xml version="1.0"?>\n<app version="1">\n'
            + '  <short_description>Tom &amp; Jerry&apos;s trench</short_description>\n'
            + '  <long_description>A &lt;deep&gt; one.</long_description>\n</app>\n',
    });

    const detail = readGameDetail({ repoRoot: root, slug: 'diver-game' });
    assert.equal(detail.description, 'One lamp, one trench.');
    assert.equal(detail.shortDescription, "Tom & Jerry's trench");
    assert.equal(detail.longDescription, 'A <deep> one.');
    assert.equal(detail.hasLog, true);
    assert.equal(detail.stream, '/api/forge/diver-game/stream');
    assert.equal(detail.download, '/downloads/diver-game-sd.zip');
});

test('the detail view of a game with no prose reports null rather than empty strings', () => {
    /* A failed game has no description.md at all. "" would read as "it has a
     * description and it is blank", which is a different and wrong fact. */
    const root = scratch();
    makeGame(root, 'bare-game', { record: ok('bare-game', { status: 'failed' }) });

    const detail = readGameDetail({ repoRoot: root, slug: 'bare-game' });
    assert.equal(detail.description, null);
    assert.equal(detail.shortDescription, null);
    assert.equal(detail.longDescription, null);
    assert.equal(detail.hasLog, false);
});

test('the detail view is null for a game that does not exist and has no job', () => {
    const root = scratch();
    assert.equal(readGameDetail({ repoRoot: root, slug: 'never-forged' }), null);
});

test('the detail view of a queued job works before its directory exists', () => {
    const root = scratch();
    const detail = readGameDetail({
        repoRoot: root,
        slug: 'about-to-start',
        job: { slug: 'about-to-start', state: 'queued', prompt: 'go', enqueuedAt: 'now' },
    });
    assert.equal(detail.status, STATUS_QUEUED);
    assert.equal(detail.hasLog, false);
    assert.equal(detail.stream, '/api/forge/about-to-start/stream');
});

test('isValidSlug accepts what slugify emits and nothing else', () => {
    for (const good of [
        'a', 'pong', 'shark-pong', 'a-lone-diver-dodges-drifting-jellyfish',
        'top-down-2', '0', 'a'.repeat(40),
    ]) {
        assert.equal(isValidSlug(good), true, `${good} should be valid`);
    }

    for (const bad of [
        '', '..', '.', '../etc', 'games/../dist', 'a/b', 'a\\b',
        'Shark-Pong', 'shark_pong', 'shark pong', '-leading', 'trailing-',
        'double--hyphen', 'a'.repeat(41), 'sh%2fark', 'sh\u0000ark',
        null, undefined, 42, {},
    ]) {
        assert.equal(isValidSlug(bad), false, `${JSON.stringify(bad)} should be rejected`);
    }
});

test('slugFromDownloadName returns a slug only for a well-formed package name', () => {
    assert.equal(slugFromDownloadName('shark-pong-sd.zip'), 'shark-pong');
    assert.equal(slugFromDownloadName('a-sd.zip'), 'a');

    for (const bad of [
        'shark-pong.zip', 'shark-pong-sd.ZIP', 'shark-pong-sd.zip.bak', '-sd.zip',
        '../secrets-sd.zip', '..%2fsecrets-sd.zip', '/etc/passwd-sd.zip',
        'Shark-sd.zip', 'sd.zip', '', null, undefined,
    ]) {
        assert.equal(slugFromDownloadName(bad), null, `${JSON.stringify(bad)} should be rejected`);
    }
});

test('downloadTarget resolves every artifact and rebuilds the filename', () => {
    /*
     * ALL SIX, where this used to check two.
     *
     * The -sd.zip and -disc.iso cases were the only ones here, so the PS1, GBA
     * and PSP branches of downloadTarget's table went in untested and the
     * Mega Drive's would have too. That matters more than coverage arithmetic
     * suggests: a missing row does not throw, it returns null, and
     * server/files.js turns null into a 404 -- so the symptom is a download
     * button that leads nowhere for one console only, which is precisely the
     * bug PACKAGE_SUFFIX_BY_TARGET was introduced to fix on the PS1.
     *
     * Each case asserts the KIND as well as the name, because the kind is
     * what the route logs and what a reader of that log uses to tell a
     * mis-routed console from a missing file.
     */
    assert.deepEqual(downloadTarget('shark-pong-sd.zip'),
        { slug: 'shark-pong', name: 'shark-pong-sd.zip', kind: 'SD package' });
    assert.deepEqual(downloadTarget('shark-pong-disc.iso'),
        { slug: 'shark-pong', name: 'shark-pong-disc.iso', kind: 'disc image' });
    assert.deepEqual(downloadTarget('shark-pong-ps1.zip'),
        { slug: 'shark-pong', name: 'shark-pong-ps1.zip',
            kind: 'PlayStation disc image' });
    assert.deepEqual(downloadTarget('shark-pong-gba.zip'),
        { slug: 'shark-pong', name: 'shark-pong-gba.zip',
            kind: 'Game Boy Advance ROM' });
    assert.deepEqual(downloadTarget('shark-pong-psp.zip'),
        { slug: 'shark-pong', name: 'shark-pong-psp.zip', kind: 'PSP package' });
    assert.deepEqual(downloadTarget('shark-pong-genesis.zip'),
        { slug: 'shark-pong', name: 'shark-pong-genesis.zip',
            kind: 'Mega Drive ROM' });

    /* Each of these is malformed in its OWN way -- wrong extension, wrong
     * case, a suffix that is only a prefix, traversal, an empty slug -- so a
     * rule that happened to reject on one of them alone cannot pass this. */
    for (const bad of [
        'shark-pong.iso', 'shark-pong-disc.ISO', 'shark-pong-disc.iso.bak',
        '-disc.iso', '../secrets-disc.iso', '..%2fsecrets-disc.iso',
        '/etc/passwd-disc.iso', 'Shark-disc.iso', 'disc.iso',
        'shark-pong-disc.iso%00.txt', 'shark-pong', '', null, undefined,
    ]) {
        assert.equal(downloadTarget(bad), null, `${JSON.stringify(bad)} should be rejected`);
    }
});

test('discDownload is offered only when the image is really on disk', () => {
    /*
     * A disc is pressed by hand, so nothing about a game's status implies one
     * exists. A finished game with a zip and no disc is the ORDINARY case and
     * must report null, or the page offers a link that 404s.
     */
    const root = scratch();
    makeGame(root, 'pressed', { record: ok('pressed'), log: FINISHED_LOG, zip: true, disc: true });
    makeGame(root, 'zip-only', { record: ok('zip-only'), log: FINISHED_LOG, zip: true });
    /* A FAILED game with a disc somehow present still gets the honest answer:
     * the file is the only signal, and it is there. */
    makeGame(root, 'failed-but-pressed', {
        record: { ...ok('failed-but-pressed'), status: 'failed' }, log: FINISHED_LOG, disc: true,
    });

    const bySlug = Object.fromEntries(
        listGameSummaries({ repoRoot: root }).map((game) => [game.slug, game]),
    );

    assert.equal(bySlug['pressed'].discDownload, '/downloads/pressed-disc.iso');
    assert.equal(bySlug['zip-only'].discDownload, null);
    assert.equal(bySlug['failed-but-pressed'].discDownload,
        '/downloads/failed-but-pressed-disc.iso');

    /* The two downloads are independent: having a disc says nothing about
     * having a zip, which is what makes them separate fields. */
    assert.equal(bySlug['failed-but-pressed'].download, null);
    assert.equal(bySlug['zip-only'].download, '/downloads/zip-only-sd.zip');

    /* And the detail endpoint agrees with the listing, rather than the field
     * existing on only one of the two shapes a page can be rendered from. */
    assert.equal(
        readGameDetail({ repoRoot: root, slug: 'pressed' }).discDownload,
        '/downloads/pressed-disc.iso',
    );
    assert.equal(readGameDetail({ repoRoot: root, slug: 'zip-only' }).discDownload, null);
});

/* ---- lineage, and the single counting rule ---- */

/* A chain: child -> middle -> original. */
function chain(root) {
    makeGame(root, 'original', { record: ok('original'), log: FINISHED_LOG });
    makeGame(root, 'middle', { record: ok('middle', { parent: 'original' }), log: FINISHED_LOG });
    makeGame(root, 'child', { record: ok('child', { parent: 'middle' }), log: FINISHED_LOG });
}

const detail = (root, slug, extra = {}) => readGameDetail({ repoRoot: root, slug, ...extra });

test('the detail endpoint returns the whole chain, nearest first', () => {
    const root = scratch();
    chain(root);

    assert.deepEqual(detail(root, 'child').lineage, [
        { slug: 'middle', title: 'MIDDLE', known: true },
        { slug: 'original', title: 'ORIGINAL', known: true },
    ]);
    assert.deepEqual(detail(root, 'middle').lineage, [
        { slug: 'original', title: 'ORIGINAL', known: true },
    ]);
    assert.deepEqual(detail(root, 'original').lineage, []);
});

test('a parent whose directory is gone is named but marked unknown', () => {
    /*
     * `parent` has no referential integrity. Reporting the slug lets the page
     * say where a game came from; `known: false` is what stops it offering a
     * link that 404s.
     */
    const root = scratch();
    makeGame(root, 'orphan', { record: ok('orphan', { parent: 'deleted' }), log: FINISHED_LOG });

    assert.deepEqual(detail(root, 'orphan').lineage, [
        { slug: 'deleted', title: null, known: false },
    ]);
});

test('a recordless ancestor is linkable but has no title', () => {
    /* The committed pong game is exactly this: it exists, so it is a real
     * link, but it has no record to take a title from. */
    const root = scratch();
    makeGame(root, 'pong', { log: FINISHED_LOG });
    makeGame(root, 'remixed', { record: ok('remixed', { parent: 'pong' }), log: FINISHED_LOG });

    assert.deepEqual(detail(root, 'remixed').lineage, [
        { slug: 'pong', title: null, known: true },
    ]);
});

test('a cycle in the records does not hang the detail endpoint', () => {
    const root = scratch();
    makeGame(root, 'a', { record: ok('a', { parent: 'b' }), log: FINISHED_LOG });
    makeGame(root, 'b', { record: ok('b', { parent: 'a' }), log: FINISHED_LOG });

    assert.deepEqual(detail(root, 'a').lineage, [{ slug: 'b', title: 'B', known: true }]);
});

test('a queued remix shows its parent before it has a directory', () => {
    /* Which is exactly when somebody is looking at it. */
    const root = scratch();
    makeGame(root, 'original', { record: ok('original'), log: FINISHED_LOG });
    const job = {
        slug: 'original-but-everything-is-tiny',
        prompt: 'original but everything is tiny',
        parent: 'original',
        state: 'running',
        enqueuedAt: '2026-10-18T03:00:00.000Z',
    };

    const found = detail(root, job.slug, { job });
    assert.deepEqual(found.lineage, [{ slug: 'original', title: 'ORIGINAL', known: true }]);
});

test('the listing and the detail endpoint agree about one game, mid-build', () => {
    /*
     * THE REGRESSION THIS FILE EXISTS TO HOLD. There used to be two counting
     * rules -- withRemixCounts, which counted live jobs, and a remixCountFor
     * that re-read every record and did not -- so these two numbers differed
     * for as long as a remix was building, and whichever endpoint somebody
     * happened to be looking at was the one that looked broken.
     */
    const root = scratch();
    makeGame(root, 'original', { record: ok('original'), log: FINISHED_LOG });
    makeGame(root, 'one', { record: ok('one', { parent: 'original' }), log: FINISHED_LOG });
    const jobs = [{
        slug: 'original-but-twice-as-fast',
        prompt: 'original but twice as fast',
        parent: 'original',
        state: 'running',
        enqueuedAt: '2026-10-18T03:00:00.000Z',
    }];

    const listed = listGameSummaries({ repoRoot: root, jobs })
        .find((game) => game.slug === 'original');
    const single = detail(root, 'original', { jobs });

    assert.equal(listed.remixCount, 2, 'one on disk plus one still building');
    assert.equal(single.remixCount, listed.remixCount);
});

test('a count is one generation, never every descendant', () => {
    /* Otherwise the number on the oldest game grows when nobody remixed it. */
    const root = scratch();
    chain(root);

    const listed = listGameSummaries({ repoRoot: root });
    const countOf = (slug) => listed.find((game) => game.slug === slug).remixCount;
    assert.equal(countOf('original'), 1);
    assert.equal(countOf('middle'), 1);
    assert.equal(countOf('child'), 0);
});

test('what the API reports is what reconcile would store -- no rot', () => {
    /*
     * The stored remixCount is a cache of this derivation, and the server
     * deliberately shows the derivation rather than the cache. This pins that
     * the two agree, so a stored number going stale is a red suite instead of
     * a wrong gallery.
     */
    const root = scratch();
    chain(root);
    reconcileRemixCounts({ repoRoot: root });

    for (const game of listGameSummaries({ repoRoot: root })) {
        const stored = readGameJson(join(root, 'games', game.slug)).record?.remixCount;
        assert.equal(stored, game.remixCount, game.slug);
    }
});

test('a stored count that disagrees with the children does not win', () => {
    /* A game copied in by hand makes the cache stale; the gallery must still
     * be right until somebody runs `forge recount`. */
    const root = scratch();
    makeGame(root, 'original', { record: ok('original', { remixCount: 99 }), log: FINISHED_LOG });
    makeGame(root, 'one', { record: ok('one', { parent: 'original' }), log: FINISHED_LOG });

    const listed = listGameSummaries({ repoRoot: root })
        .find((game) => game.slug === 'original');
    assert.equal(listed.remixCount, 1);
    assert.equal(detail(root, 'original').remixCount, 1);
});

test('an unreadable child goes uncounted rather than breaking the listing', () => {
    const root = scratch();
    makeGame(root, 'original', { record: ok('original'), log: FINISHED_LOG });
    makeGame(root, 'broken', { rawRecord: '{nope' });

    const listed = listGameSummaries({ repoRoot: root })
        .find((game) => game.slug === 'original');
    assert.equal(listed.remixCount, 0);
});

test('a remix that is MID-BUILD still names its parent', () => {
    /*
     * FOUND BY RUNNING A REAL SURPRISE ME, not by reading the code.
     *
     * forge writes game.json LAST, so that the runs which fail also leave a
     * record. That means a scaffolded game has a directory and no record for
     * the whole build -- twenty minutes -- and gameSummary used to read the
     * record only. So a remix in progress reported parent: null, its page
     * showed no lineage, and its parent's remix count silently dropped it
     * until the build finished.
     *
     * pendingSummary already took these fields from the job for the few
     * SECONDS before scaffolding, which is exactly what made the gap look
     * handled.
     */
    const root = scratch();
    makeGame(root, 'original', { record: ok('original'), log: FINISHED_LOG });
    /* Scaffolded: a directory, a log, and no game.json yet. */
    makeGame(root, 'original-but-twice-as-fast', { log: UNFINISHED_LOG });
    const jobs = [{
        slug: 'original-but-twice-as-fast',
        prompt: 'original but twice as fast',
        parent: 'original',
        template: 'top-down',
        state: 'running',
        enqueuedAt: '2026-10-18T03:00:00.000Z',
    }];

    const listed = listGameSummaries({ repoRoot: root, jobs });
    const child = listed.find((g) => g.slug === 'original-but-twice-as-fast');
    const parent = listed.find((g) => g.slug === 'original');

    assert.equal(child.parent, 'original', 'the job knows the parent even with no record');
    assert.equal(child.template, 'top-down');
    assert.equal(child.prompt, 'original but twice as fast');
    assert.equal(child.status, STATUS_BUILDING);
    /* And it sorts with the newest rather than falling to the bottom next to
     * the game that predates records. */
    assert.equal(child.createdAt, '2026-10-18T03:00:00.000Z');
    assert.equal(parent.remixCount, 1, 'the parent counts a build in progress');

    /* The detail endpoint agrees, and the child's page can draw its chain. */
    const single = detail(root, 'original-but-twice-as-fast', { jobs });
    assert.deepEqual(single.lineage, [{ slug: 'original', title: 'ORIGINAL', known: true }]);
    assert.equal(detail(root, 'original', { jobs }).remixCount, 1);
});

test('a finished game prefers its record over a stale job', () => {
    /* The job fallback must not outrank a real record, or a finished run whose
     * job lingers in the queue's `finished` map would report the job's view. */
    const root = scratch();
    makeGame(root, 'child', {
        record: ok('child', { parent: 'the-real-parent' }),
        log: FINISHED_LOG,
    });
    const jobs = [{
        slug: 'child', prompt: 'something else', parent: 'a-stale-parent',
        template: 'platformer', state: 'done', enqueuedAt: '2020-01-01T00:00:00.000Z',
    }];

    const [found] = listGameSummaries({ repoRoot: root, jobs })
        .filter((g) => g.slug === 'child');
    assert.equal(found.parent, 'the-real-parent');
    assert.equal(found.template, 'top-down');
    assert.equal(found.createdAt, '2026-10-18T02:11:29.683Z');
});

test('every package suffix the route serves resolves, and nothing else does', () => {
    /*
     * CLOSING A GAP RATHER THAN ADDING A SEVENTH ROW TO A LIST.
     *
     * downloadTarget() was imported by this file and never asserted on. Its
     * -sd.zip and -disc.iso branches were covered indirectly by the app
     * tests; the PS1, GBA, PSP, Mega Drive and Nintendo 64 branches were
     * covered by NOTHING, so the four suffixes added since Prompt 29 went in
     * unverified and a fifth would have too. Found while adding the fifth.
     *
     * The table is the point. Each row is one console's whole round trip --
     * the suffix the route accepts, the `kind` that words the 404, and the
     * `target` string that must map to the same suffix through
     * packageName(). A console wired into one of those three and missed in
     * another is the exact failure this repo keeps hitting: a game that
     * builds, packages, and then reports `download: null` on its own page.
     */
    const cases = [
        { suffix: DOWNLOAD_SUFFIX, kind: /SD package/, targets: ['wii'] },
        /* gc split off the Wii's row in Prompt 46. The two shared -sd.zip while
         * a game had exactly one console; a game forged for both wants two
         * packages, and the second build would simply have overwritten the
         * first. This row is what proves the new name is served as well as
         * produced -- it failed first with "packageName('gc') disagrees with
         * the route's -sd.zip", which is this table doing its job. */
        { suffix: GC_SUFFIX, kind: /GameCube/, targets: ['gc'] },
        { suffix: PS1_SUFFIX, kind: /PlayStation/, targets: ['ps1'] },
        { suffix: GBA_SUFFIX, kind: /Game Boy Advance/, targets: ['gba'] },
        { suffix: PSP_SUFFIX, kind: /PSP/, targets: ['psp'] },
        { suffix: GENESIS_SUFFIX, kind: /Mega Drive/, targets: ['genesis'] },
        { suffix: N64_SUFFIX, kind: /Nintendo 64/, targets: ['n64'] },
        { suffix: NDS_SUFFIX, kind: /Nintendo DS/, targets: ['nds'] },
        { suffix: DREAMCAST_SUFFIX, kind: /Dreamcast/, targets: ['dreamcast'] },
    ];

    for (const { suffix, kind, targets } of cases) {
        const found = downloadTarget(`scrap-runner${suffix}`);
        assert.ok(found, `${suffix} does not resolve at all`);
        assert.equal(found.slug, 'scrap-runner', suffix);

        /*
         * REBUILT, never passed through. The route hands this `name` to the
         * filesystem, so the assertion is that it equals the name made from
         * the extracted slug -- not merely that it looks right.
         */
        assert.equal(found.name, `scrap-runner${suffix}`, suffix);
        assert.match(found.kind, kind, `${suffix} is worded as "${found.kind}"`);

        for (const target of targets) {
            assert.equal(packageName('scrap-runner', target),
                `scrap-runner${suffix}`,
                `packageName('${target}') disagrees with the route's ${suffix}`);
        }
    }

    /* The disc image, which is the one suffix with no target of its own: it is
     * a collector's edition for a drive-modded Wii or GameCube rather than a
     * console's package, so no `target` maps to it and packageName() must not
     * invent one. */
    const disc = downloadTarget(`scrap-runner${DISC_SUFFIX}`);
    assert.ok(disc, `${DISC_SUFFIX} does not resolve`);
    assert.match(disc.kind, /disc image/);

    /* Every suffix is distinct, so no two consoles can claim one package. */
    const suffixes = cases.map((c) => c.suffix).concat(DISC_SUFFIX);
    assert.equal(new Set(suffixes).size, suffixes.length, suffixes.join(' '));

    /*
     * And the refusals, because a resolver that accepted everything would
     * satisfy every assertion above. A traversal attempt, a bad slug and a
     * near-miss extension all have to come back null -- this function is what
     * stands between a URL and a readFile.
     */
    for (const bad of [
        'scrap-runner.tar', 'scrap-runner-n64.zip.bak', '-n64.zip',
        '../etc/passwd-n64.zip', 'Scrap_Runner-n64.zip', 'scrap-runner-z64.zip',
        null, undefined, 7, {},
    ]) {
        assert.equal(downloadTarget(bad), null, JSON.stringify(bad));
    }
});

/*
 * THE DREAMCAST'S DISC IS A DIFFERENT FILE FROM THE WII'S, and these two tests
 * exist because getting that wrong is invisible.
 *
 * For every other console `discDownload` is the Wii's optional collector disc
 * -- a second-best output for a drive-modded machine. For the Dreamcast the
 * disc is THE deliverable: the console has no card slot and boots the CD
 * itself. Reading `discName()` for a Dreamcast game reports no disc for the
 * one console that has nothing else, and `forge burn` then refuses with "its
 * disc kit has not been built" for a game whose image is sitting in dist/ --
 * which reads as a missing build rather than a wrong lookup.
 */
test('a Dreamcast game offers its ISO, not the Wii collector disc', () => {
    const root = scratch();
    const slug = 'dc-game';
    mkdirSync(join(root, 'games', slug), { recursive: true });
    writeFileSync(join(root, 'games', slug, 'game.json'), JSON.stringify({
        slug, title: 'DC Game', target: 'dreamcast', createdAt: '2026-01-01T00:00:00Z',
    }));
    writeFileSync(join(root, 'games', slug, 'description.md'), 'a game\n');
    /* The ISO, under the name make-dreamcast-iso.py writes. */
    writeFileSync(join(root, 'dist', dreamcastIsoName(slug)), 'x');

    const detail = readGameDetail({ repoRoot: root, slug });
    assert.equal(detail.discDownload, `/downloads/${dreamcastIsoName(slug)}`);
    assert.match(detail.discDownload, /-dreamcast\.iso$/);

    /* And the two names really are different, so this is not a tautology. */
    assert.notEqual(dreamcastIsoName(slug), discName(slug));
});

test('a Wii game still offers the collector disc, and only that', () => {
    /*
     * The control. Without it, making discDownload always return the
     * Dreamcast name would pass the test above and break every other console.
     */
    const root = scratch();
    const slug = 'wii-game';
    mkdirSync(join(root, 'games', slug), { recursive: true });
    writeFileSync(join(root, 'games', slug, 'game.json'), JSON.stringify({
        slug, title: 'Wii Game', target: 'wii', createdAt: '2026-01-01T00:00:00Z',
    }));
    writeFileSync(join(root, 'games', slug, 'description.md'), 'a game\n');
    writeFileSync(join(root, 'dist', discName(slug)), 'x');

    const detail = readGameDetail({ repoRoot: root, slug });
    assert.equal(detail.discDownload, `/downloads/${discName(slug)}`);

    /* A Dreamcast ISO sitting in dist/ must NOT be offered for a Wii game --
     * the lookup is per-target in both directions. */
    const other = scratch();
    mkdirSync(join(other, 'games', slug), { recursive: true });
    writeFileSync(join(other, 'games', slug, 'game.json'), JSON.stringify({
        slug, title: 'Wii Game', target: 'wii', createdAt: '2026-01-01T00:00:00Z',
    }));
    writeFileSync(join(other, 'games', slug, 'description.md'), 'a game\n');
    writeFileSync(join(other, 'dist', dreamcastIsoName(slug)), 'x');
    assert.equal(readGameDetail({ repoRoot: other, slug }).discDownload, null);
});

test('the download route accepts the Dreamcast ISO, by its own suffix', () => {
    const target = downloadTarget(`demo-game${DREAMCAST_ISO_SUFFIX}`);
    assert.ok(target, 'a -dreamcast.iso name was not accepted');
    assert.equal(target.slug, 'demo-game');
    assert.equal(target.name, dreamcastIsoName('demo-game'));
    assert.equal(target.kind, 'Dreamcast disc image');

    /* It must not be confused with the disc KIT, which is a different
     * artifact: the kit is the scrambled binary and a README, the ISO is the
     * filesystem built from it. */
    const kit = downloadTarget(`demo-game${DREAMCAST_SUFFIX}`);
    assert.equal(kit.kind, 'Dreamcast disc kit');
    assert.notEqual(kit.name, target.name);

    /* Nor with the Wii's collector disc, whose suffix is a strict
     * non-prefix of this one. */
    assert.equal(downloadTarget('demo-game-disc.iso').kind, 'disc image');

    /* And a traversal still cannot survive, through the new suffix either. */
    assert.equal(downloadTarget(`../../etc/passwd${DREAMCAST_ISO_SUFFIX}`), null);
    assert.equal(downloadTarget(`..${DREAMCAST_ISO_SUFFIX}`), null);
});
