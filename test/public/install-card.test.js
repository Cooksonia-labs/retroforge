/*
 * public/install-card.js -- "Install to card" in the browser.
 *
 * Three things carry the weight here:
 *
 *   1. **cardPath must agree with cli/install.js's**, byte for byte in
 *      behaviour. They are the same validator written twice because public/
 *      and cli/ cannot import each other, and a validator that drifts is one
 *      that refuses on the terminal and accepts in the browser. Compared over
 *      a shared list below rather than each checked against its own table.
 *   2. **Nothing is written on the first click.** The flow is pick -> show ->
 *      confirm -> write, and the test drives it with a fake directory handle
 *      that RECORDS writes, so "it wrote before asking" is provable.
 *   3. **A dismissed picker is not an error.** `AbortError` is the user
 *      closing the dialog; reporting it as a failure trains people to ignore
 *      the error line.
 *
 * The directory handle is a fake implementing the four methods this uses --
 * getDirectoryHandle, getFileHandle, createWritable, and a name. That is the
 * whole File System Access surface here, and faking it is the only option: no
 * headless browser on this machine exposes a real picker, which needs a user
 * gesture and a human choosing a folder.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
    cardPath,
    describeFailure,
    fallbackSteps,
    humanBytes,
    previewLines,
    runInstall,
    scanForConflicts,
    successLines,
    supportsDirectoryPicker,
    webInstallPlan,
    writeToDirectory,
} from '../../public/install-card.js';
import {
    confirmRegion,
    installButton,
    linesPanel,
    wireInstallToCard,
} from '../../public/install-card-view.js';
import { cardPath as cliCardPath } from '../../cli/install.js';
import { INSERT_AND_TURN_ON } from '../../public/last-word.js';
import { TARGETS, installNote } from '../../public/install.js';
import { readEntries } from '../../public/zip.js';

function archive() {
    const text = readFileSync(
        fileURLToPath(new URL('../fixtures/zip/package-wii.zip.base64', import.meta.url)),
        'utf8',
    );
    return Buffer.from(
        text.split('\n').filter((l) => l && !l.startsWith('#')).join(''), 'base64',
    );
}

/**
 * A fake FileSystemDirectoryHandle.
 *
 * `seed` is a list of paths that already exist. Every write is recorded, and
 * `closed` tracks whether each stream was closed -- an unclosed writable is a
 * truncated file on a real card.
 */
function fakeDirectory(name = 'FORGESD', seed = []) {
    const files = new Map(seed.map((p) => [p, new Uint8Array(0)]));
    const dirs = new Set();
    const writes = [];
    const unclosed = [];

    const make = (prefix) => ({
        name: prefix === '' ? name : prefix.split('/').pop(),
        async getDirectoryHandle(part, options = {}) {
            const path = prefix === '' ? part : `${prefix}/${part}`;
            if (!dirs.has(path) && !options.create) {
                const error = new Error(`no such directory ${path}`);
                error.name = 'NotFoundError';
                throw error;
            }
            dirs.add(path);
            return make(path);
        },
        async getFileHandle(part, options = {}) {
            const path = prefix === '' ? part : `${prefix}/${part}`;
            if (!files.has(path) && !options.create) {
                const error = new Error(`no such file ${path}`);
                error.name = 'NotFoundError';
                throw error;
            }
            return {
                name: part,
                async createWritable() {
                    const record = { path, bytes: null, closed: false };
                    unclosed.push(record);
                    return {
                        async write(bytes) { record.bytes = bytes; },
                        async close() {
                            record.closed = true;
                            files.set(path, record.bytes);
                            writes.push(record);
                        },
                    };
                },
            };
        },
    });

    const root = make('');
    /* Seeded paths imply their parent directories exist. */
    for (const path of seed) {
        const parts = path.split('/');
        for (let i = 1; i < parts.length; i += 1) {
            dirs.add(parts.slice(0, i).join('/'));
        }
    }
    return {
        root, writes, files, dirs,
        unclosed: () => unclosed.filter((r) => !r.closed),
    };
}

/* ------------------------------------------------- the two validators agree */

test('cardPath agrees with cli/install.js, name for name', () => {
    const names = [
        /* The real package's own entries. */
        ...readEntries(archive()).map((e) => e.path),
        'PSP/GAME/demo/EBOOT.PBP',
        'demo-game/demo.gen',
        'apps/demo/boot.dol',
        /* And everything that must be refused. */
        '/etc/passwd', '../escape', 'apps/../../escape', '..', '.',
        'C:/Windows', 'c:\\Windows', 'apps\\demo', 'a\\b',
        'apps/demo/boot\u0000.dol', 'apps/demo/boot\u001f.dol', 'apps/demo/boot\u007f.dol',
        '', 'a'.repeat(256), `${'a/'.repeat(9)}deep.bin`,
        'apps//demo//boot.dol', 'apps/./demo',
    ];
    for (const name of names) {
        assert.equal(cardPath(name), cliCardPath(name),
            `the two validators disagree on ${JSON.stringify(name.slice(0, 40))}`);
    }
    /* And the non-strings, which are the easiest half to get wrong twice. */
    for (const value of [null, undefined, 42, {}, []]) {
        assert.equal(cardPath(value), cliCardPath(value), `disagree on ${typeof value}`);
    }

    /* The positive control: this list is not all refusals. */
    assert.equal(cardPath('apps/demo/boot.dol'), 'apps/demo/boot.dol');
});

/* ------------------------------------------------------ feature  detection */

test('the picker is detected by its own function, not by a user agent', () => {
    assert.equal(supportsDirectoryPicker({ showDirectoryPicker: () => {} }), true);
    assert.equal(supportsDirectoryPicker({}), false);
    assert.equal(supportsDirectoryPicker(undefined), false);
    assert.equal(supportsDirectoryPicker({ showDirectoryPicker: 'yes' }), false);
    assert.equal(supportsDirectoryPicker(null), false);
});

/* ------------------------------------------------------------------- plans */

test('the plan is the archive\'s own layout', () => {
    const plan = webInstallPlan(readEntries(archive()));
    assert.deepEqual(plan.files.map((f) => f.cardPath), [
        'apps/demo-game/boot.dol',
        'apps/demo-game/icon.png',
        'apps/demo-game/pad.txt',
        'apps/demo-game/meta.xml',
    ]);
    assert.deepEqual(plan.directories, ['apps', 'apps/demo-game']);
    assert.equal(plan.bytes, 4058);
    assert.deepEqual(plan.conflicts, []);
    /* No `fits`: there is no web API for a mounted card's free space, so
     * there is nothing honest to put in it. */
    assert.equal('fits' in plan, false);
});

test('an unsafe entry is refused and named', () => {
    const plan = webInstallPlan([
        ...readEntries(archive()),
        { path: '../escape.bin', size: 1, isDirectory: false, method: 0 },
    ]);
    assert.deepEqual(plan.refused, ['../escape.bin']);
    assert.equal(plan.files.length, 4);
});

test('conflicts come from what is already on the card', () => {
    const plan = webInstallPlan(readEntries(archive()), {
        existing: new Set(['apps/demo-game/boot.dol']),
    });
    assert.deepEqual(plan.conflicts, ['apps/demo-game/boot.dol']);
});

/* ------------------------------------------------------------ the real scan */

test('a fresh card has no conflicts; a used one names them', async () => {
    const entries = readEntries(archive());
    const draft = webInstallPlan(entries);

    const fresh = fakeDirectory('FORGESD');
    assert.deepEqual([...await scanForConflicts(fresh.root, draft)], []);

    const used = fakeDirectory('FORGESD', [
        'apps/demo-game/boot.dol', 'apps/demo-game/meta.xml', 'apps/other/thing.bin',
    ]);
    const found = [...await scanForConflicts(used.root, draft)].sort();
    assert.deepEqual(found, ['apps/demo-game/boot.dol', 'apps/demo-game/meta.xml']);
    /* `apps/other/thing.bin` is on the card and is not this install's
     * business -- the scan walks only what the plan would touch. */
    assert.ok(!found.includes('apps/other/thing.bin'));
});

/* ------------------------------------------------------------- the writing */

test('every file is written, and every stream is closed', async () => {
    const entries = readEntries(archive());
    const plan = webInstallPlan(entries);
    const card = fakeDirectory();

    const result = await writeToDirectory(card.root, archive(), plan);
    assert.deepEqual(result, { files: 4, bytes: 4058 });

    assert.deepEqual(card.writes.map((w) => w.path), [
        'apps/demo-game/boot.dol',
        'apps/demo-game/icon.png',
        'apps/demo-game/pad.txt',
        'apps/demo-game/meta.xml',
    ]);
    /*
     * `close()` resolving is the only signal the bytes are committed -- a
     * card pulled out between the write and the close holds a truncated file.
     */
    assert.deepEqual(card.unclosed(), [], 'a writable stream was left open');
    assert.equal(Buffer.from(card.files.get('apps/demo-game/boot.dol')).toString(),
        'DOLDOLDOL');
    assert.equal(card.files.get('apps/demo-game/pad.txt').length, 4000);
    /* The parents were created, shallowest first. */
    assert.ok(card.dirs.has('apps'));
    assert.ok(card.dirs.has('apps/demo-game'));
});

test('a short file stops the write rather than landing on the card', async () => {
    const plan = webInstallPlan(readEntries(archive()));
    const card = fakeDirectory();
    await assert.rejects(
        () => writeToDirectory(card.root, archive(), plan, {
            readFileImpl: async () => new Uint8Array(3),
        }),
        /came out of the package as 3 bytes, not the 9/,
    );
    assert.deepEqual(card.writes, [], 'it committed a short file before refusing');
});

/* ------------------------------------------------------------ the sequence */

test('NOTHING is written until the second, explicit confirmation', async () => {
    const card = fakeDirectory();
    let previewed = null;

    const result = await runInstall({
        archiveBytes: archive(),
        target: 'wii',
        win: { showDirectoryPicker: async () => card.root },
        confirm: async () => {
            /* At the moment of asking, the card must still be untouched. */
            assert.deepEqual(card.writes, [], 'it wrote BEFORE asking');
            return false;
        },
        onPreview: (lines) => { previewed = lines; },
    });

    assert.deepEqual(result, { installed: false, reason: 'declined' });
    assert.deepEqual(card.writes, [], 'it wrote after being declined');
    assert.ok(previewed, 'it never showed a plan');
    assert.ok(previewed.join('\n').includes('FORGESD'),
        'the preview does not name the folder that was picked');
});

test('confirming writes the package and ends on the one sentence', async () => {
    const card = fakeDirectory();
    let done = null;

    const result = await runInstall({
        archiveBytes: archive(),
        target: 'wii',
        win: { showDirectoryPicker: async () => card.root },
        confirm: async () => true,
        onDone: (lines) => { done = lines; },
    });

    assert.equal(result.installed, true);
    assert.equal(result.files, 4);
    assert.equal(card.writes.length, 4);
    assert.equal(done[done.length - 1], INSERT_AND_TURN_ON);
});

test('the picker asks for readwrite up front, not at the first write', async () => {
    /* Otherwise the permission prompt arrives halfway through, after the plan
     * has already been confirmed. */
    const card = fakeDirectory();
    let options = null;
    await runInstall({
        archiveBytes: archive(),
        target: 'wii',
        win: { showDirectoryPicker: async (o) => { options = o; return card.root; } },
        confirm: async () => false,
    });
    assert.equal(options.mode, 'readwrite');
});

test('a browser without the picker says so, and does not throw', async () => {
    const result = await runInstall({
        archiveBytes: archive(), target: 'wii', win: {}, confirm: async () => true,
    });
    assert.deepEqual(result, { installed: false, reason: 'unsupported' });
});

test('a dismissed picker is not an error', async () => {
    /*
     * AbortError is the user closing the dialog. Reporting it as a failure
     * teaches people to ignore the error line, which is the line that matters
     * when something really does go wrong.
     */
    const errors = [];
    const abort = Object.assign(new Error('The user aborted a request.'), { name: 'AbortError' });
    const result = await runInstall({
        archiveBytes: archive(),
        target: 'wii',
        win: { showDirectoryPicker: async () => { throw abort; } },
        confirm: async () => true,
        onError: (m) => errors.push(m),
    });
    assert.deepEqual(result, { installed: false, reason: 'cancelled' });
    assert.deepEqual(errors, [], 'closing the picker was reported as an error');
});

test('a declined permission IS an error, and names the download', async () => {
    const errors = [];
    const denied = Object.assign(new Error('nope'), { name: 'NotAllowedError' });
    const result = await runInstall({
        archiveBytes: archive(),
        target: 'wii',
        win: { showDirectoryPicker: async () => { throw denied; } },
        confirm: async () => true,
        onError: (m) => errors.push(m),
    });
    assert.deepEqual(result, { installed: false, reason: 'failed' });
    assert.equal(errors.length, 1);
    assert.match(errors[0], /permission/);
    assert.match(errors[0], /download/);
});

test('each failure a card install really has gets its own sentence', () => {
    assert.equal(describeFailure({ name: 'AbortError' }), null);
    assert.match(describeFailure({ name: 'NotAllowedError' }), /permission/);
    assert.match(describeFailure({ name: 'SecurityError' }), /permission/);
    assert.match(describeFailure({ name: 'NotFoundError' }), /no longer there|card removed/);
    assert.match(describeFailure({ name: 'QuotaExceededError' }), /ran out of room/);
    assert.match(describeFailure({ name: 'Error', message: 'ENOSPC' }), /ran out of room/);
    /* Anything unrecognised still says something rather than nothing. */
    assert.match(describeFailure({ message: 'the cat sat on it' }), /the cat sat on it/);
});

/* ------------------------------------------------------------------ the copy */

test('the preview names the folder and the layout, and no free space', () => {
    const plan = webInstallPlan(readEntries(archive()), {
        existing: new Set(['apps/demo-game/boot.dol']),
    });
    const text = previewLines(plan, { target: 'wii', directoryName: 'FORGESD' }).join('\n');

    assert.match(text, /Installing to: FORGESD/);
    assert.match(text, /apps\/<game>\//);
    assert.match(text, /4 files, 4\.0 KB/);
    assert.match(text, /1 existing file will be overwritten: apps\/demo-game\/boot\.dol/);
    /*
     * AND NO FREE-SPACE CLAIM. navigator.storage.estimate() reports the
     * ORIGIN's fuzzed quota and nothing about a card, so any figure here
     * would be invented -- and it is the one a person would act on.
     */
    assert.doesNotMatch(text, /free/i);
});

test('every console has usable fallback steps, ending on the one sentence', () => {
    for (const target of TARGETS) {
        const steps = fallbackSteps(target);
        assert.ok(steps.length >= 3, target);
        assert.equal(steps[steps.length - 1], INSERT_AND_TURN_ON, target);
        for (const step of steps) {
            assert.equal(typeof step, 'string');
            assert.ok(step.trim().length > 0, `${target} has an empty step`);
        }
    }
});

test('the card targets warn about the mistake that actually happens', () => {
    /* "Nine times in ten the card is not FAT32, or the zip was unzipped into
     * a subfolder instead of the root" -- about.html's own words. */
    for (const target of TARGETS.filter((t) => installNote(t).toCard)) {
        const text = fallbackSteps(target).join('\n');
        assert.match(text, /one level too deep/, target);
        assert.match(text, new RegExp(installNote(target).medium.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), target);
    }
    /* And the disc targets do NOT say it, because it is not their failure. */
    for (const target of TARGETS.filter((t) => !installNote(t).toCard)) {
        assert.doesNotMatch(fallbackSteps(target).join('\n'), /one level too deep/, target);
    }
});

test('success says where it went, and to eject', () => {
    const text = successLines({ files: 4, bytes: 4058 }, { target: 'psp' }).join('\n');
    assert.match(text, /4 files written to your Memory Stick/);
    assert.match(text, /Eject it/);
    assert.ok(text.endsWith(INSERT_AND_TURN_ON));
});

test('sizes read like something you can compare to a card', () => {
    assert.equal(humanBytes(0), '0 B');
    assert.equal(humanBytes(4058), '4.0 KB');
    assert.equal(humanBytes(2510637), '2.4 MB');
});

/* ----------------------------------------------------------------- the DOM */

/*
 * A document just large enough for these two builders, following
 * test/public/qr.test.js: attributes and children are recorded rather than
 * parsed, so if either function ever reached for innerHTML this fake would
 * not have it and the test would throw instead of quietly passing.
 */
function fakeDocument() {
    const made = [];
    const node = (name) => {
        const self = {
            name,
            attrs: {},
            children: [],
            listeners: [],
            textContent: '',
            className: '',
            type: '',
            setAttribute(key, value) { self.attrs[key] = value; },
            append(...kids) { self.children.push(...kids); },
            addEventListener(event, fn) { self.listeners.push([event, fn]); },
        };
        made.push(self);
        return self;
    };
    return { made, createElement: node };
}

test('the button is a real node, named for the console\'s own medium', () => {
    const doc = fakeDocument();
    const button = installButton({
        target: 'psp', doc, win: { showDirectoryPicker: () => {} },
    });
    assert.equal(button.name, 'button');
    assert.equal(button.type, 'button');
    /* `.btn.quiet`, so the DOWNLOAD stays the primary action -- it is the one
     * about 69% of visitors can use. */
    assert.equal(button.className, 'btn quiet');
    assert.equal(button.textContent, 'Install to Memory Stick');
    assert.match(button.attrs.title, /Memory Stick/);
    assert.equal(doc.made.length, 1);
});

test('the button is ABSENT where it cannot work, not disabled', () => {
    const doc = fakeDocument();
    /* No picker in this browser. */
    assert.equal(installButton({ target: 'wii', doc, win: {} }), null);
    /* A disc target, where installing to a card is the wrong question. */
    assert.equal(
        installButton({ target: 'ps1', doc, win: { showDirectoryPicker: () => {} } }), null);
    assert.equal(
        installButton({ target: 'dreamcast', doc, win: { showDirectoryPicker: () => {} } }),
        null);
    /* Nothing was built in any of those cases. */
    assert.deepEqual(doc.made, []);

    /* The control: the other seven do get one. */
    for (const target of TARGETS.filter((t) => installNote(t).toCard)) {
        assert.ok(installButton({
            target, doc: fakeDocument(), win: { showDirectoryPicker: () => {} },
        }), target);
    }
});

test('the click handler is attached through addEventListener', () => {
    const doc = fakeDocument();
    const onClick = () => {};
    const button = installButton({
        target: 'wii', doc, win: { showDirectoryPicker: () => {} }, onClick,
    });
    assert.deepEqual(button.listeners, [['click', onClick]]);
});

test('a panel is one paragraph per line, through textContent', () => {
    const doc = fakeDocument();
    const panel = linesPanel(['first', 'second & <third>'], { doc });
    assert.equal(panel.name, 'div');
    assert.equal(panel.className, 'install-plan');
    assert.equal(panel.children.length, 2);
    assert.deepEqual(panel.children.map((c) => c.name), ['p', 'p']);
    /* Raw text, not escaped markup: textContent is not a markup context, so
     * escaping here would show literal &amp; on the page. */
    assert.equal(panel.children[1].textContent, 'second & <third>');
});

/* ------------------------------------------------------- the second click */

test('the confirm region offers both answers, and settles on one', async () => {
    const doc = fakeDocument();
    const plan = webInstallPlan(readEntries(archive()));
    const region = confirmRegion(previewLines(plan, { target: 'wii', directoryName: 'SD' }),
        { doc, medium: 'SD card' });

    /* `Write` is the primary action HERE and only here: by this point the
     * folder is chosen and the files are named. The button next to the
     * download is `.btn.quiet`. */
    assert.equal(region.yes.className, 'btn');
    assert.equal(region.yes.textContent, 'Write to the SD card');
    assert.equal(region.no.className, 'btn quiet');
    assert.equal(region.no.textContent, 'Cancel');

    /* The lines are still there, above the buttons. */
    assert.ok(region.node.children.length > 1);
    assert.ok(region.node.children.some((c) => c.name === 'p'
        && c.textContent?.includes('Installing to: SD')));

    const click = (node) => node.listeners.find(([e]) => e === 'click')[1];
    click(region.yes)();
    assert.equal(await region.answered, true);
    /* And it cannot be answered twice -- a double click must not write twice. */
    assert.equal(region.yes.disabled, true);
    assert.equal(region.no.disabled, true);
});

test('cancel answers false, and so does Escape', async () => {
    const doc = fakeDocument();
    const cancelled = confirmRegion(['a plan'], { doc });
    cancelled.no.listeners.find(([e]) => e === 'click')[1]();
    assert.equal(await cancelled.answered, false);

    const escaped = confirmRegion(['a plan'], { doc: fakeDocument() });
    const keydown = escaped.node.listeners.find(([e]) => e === 'keydown')[1];
    keydown({ key: 'a' });
    keydown({ key: 'Escape' });
    assert.equal(await escaped.answered, false);
});

test('the confirm region never builds markup from a string', () => {
    /* The fake has no innerHTML, so reaching for one would throw rather than
     * quietly pass -- the same property test/public/qr.test.js relies on. */
    const doc = fakeDocument();
    const region = confirmRegion(['one & <two>'], { doc });
    const texts = region.node.children.filter((c) => c.name === 'p').map((c) => c.textContent);
    assert.ok(texts.includes('one & <two>'));
});

test('confirm is handed the SAME lines that were shown', async () => {
    /*
     * Otherwise a caller recomputes them and can show one thing while
     * confirming another -- the folder name in particular is only known
     * inside runInstall, so a second computation would have to guess it.
     */
    const card = fakeDirectory('MYCARD');
    let shown = null;
    let confirmed = null;

    await runInstall({
        archiveBytes: archive(),
        target: 'wii',
        win: { showDirectoryPicker: async () => card.root },
        onPreview: (lines) => { shown = lines; },
        confirm: async (plan, lines) => { confirmed = lines; return false; },
    });

    assert.ok(shown, 'nothing was shown');
    assert.deepEqual(confirmed, shown);
    assert.ok(shown.join('\n').includes('MYCARD'));
});

/* ----------------------------------------------------- joining it to a page */

/** A slot/panel pair that records what was put in it. */
function fakeSlot(doc) {
    const node = doc.createElement('div');
    node.hidden = true;
    node.replaceChildren = (...kids) => { node.children = kids; };
    return node;
}

test('ONE wiring serves both surfaces, and the fallback is never skipped', () => {
    /*
     * The game page and the build-done card offer the same thing. Two copies
     * of this wiring would be two places for the fallback to be forgotten --
     * and the fallback is the branch about 69% of visitors take.
     */
    const doc = fakeDocument();
    const slot = fakeSlot(doc);
    const panel = fakeSlot(doc);

    /* No picker: no button, and the steps appear instead. */
    const none = wireInstallToCard({
        slot, panel, target: 'wii', downloadUrl: '/downloads/x-sd.zip', doc, win: {},
    });
    assert.equal(none, null, 'a button was built in a browser that cannot write');
    assert.equal(panel.hidden, false, 'the fallback steps were not shown');
    const shown = panel.children[0].children.map((c) => c.textContent);
    assert.equal(shown[shown.length - 1], INSERT_AND_TURN_ON);
    assert.ok(shown.join('\n').includes('one level too deep'));
    assert.deepEqual(slot.children ?? [], [], 'the slot got something anyway');
});

test('with a picker, the button is placed and the panel stays empty', () => {
    const doc = fakeDocument();
    const slot = fakeSlot(doc);
    const panel = fakeSlot(doc);
    const button = wireInstallToCard({
        slot,
        panel,
        target: 'wii',
        downloadUrl: '/downloads/x-sd.zip',
        doc,
        win: { showDirectoryPicker: () => {} },
    });
    assert.ok(button, 'no button was built');
    assert.deepEqual(slot.children, [button]);
    /* Nothing is said until it is clicked. */
    assert.equal(panel.hidden, true);
});

test('a disc target gets no card button, and no card steps either', () => {
    for (const target of ['ps1', 'dreamcast']) {
        const doc = fakeDocument();
        const slot = fakeSlot(doc);
        const panel = fakeSlot(doc);
        const button = wireInstallToCard({
            slot, panel, target, downloadUrl: '/downloads/x.zip', doc,
            win: { showDirectoryPicker: () => {} },
        });
        assert.equal(button, null, target);
        /* No card instructions: showing "unzip onto your card" for a console
         * with no card slot would be actively wrong. */
        assert.equal(panel.hidden, true, target);
    }
});

test('a disc target WITH an image shows the burn command', () => {
    /*
     * The last clause of Prompt 45: `forge burn` prints the exact one
     * command, and "the web shows the same". The page used to say "burn it
     * following the included README" -- a redirection to a file inside a zip
     * the reader has not opened yet.
     */
    const doc = fakeDocument();
    const slot = fakeSlot(doc);
    const panel = fakeSlot(doc);
    const button = wireInstallToCard({
        slot,
        panel,
        target: 'dreamcast',
        downloadUrl: '/downloads/demo-dreamcast.zip',
        discUrl: '/downloads/demo-dreamcast.iso',
        doc,
        win: { showDirectoryPicker: () => {} },
    });

    assert.equal(button, null, 'a disc target must not get a card button');
    assert.equal(panel.hidden, false, 'the burn command was not shown');
    const text = panel.children[0].children.map((c) => c.textContent).join('\n');
    /* The exact command, naming the file the reader will actually have. */
    assert.match(text, /hdiutil burn demo-dreamcast\.iso/);
    assert.match(text, /xorriso -as cdrecord .*demo-dreamcast\.iso/);
    /* Both halves of the Dreamcast story. */
    assert.match(text, /no modchip, no softmod/);
    assert.match(text, /IP\.BIN/);
    assert.ok(text.trimEnd().endsWith(INSERT_AND_TURN_ON));
});

test('a disc target with NO image built gets no command for a missing file', () => {
    const doc = fakeDocument();
    const panel = fakeSlot(doc);
    wireInstallToCard({
        slot: fakeSlot(doc),
        panel,
        target: 'dreamcast',
        downloadUrl: '/downloads/demo-dreamcast.zip',
        discUrl: null,
        doc,
        win: { showDirectoryPicker: () => {} },
    });
    assert.equal(panel.hidden, true, 'it printed a command for an image that is not there');
});

test('nothing is wired without a download to install', () => {
    const doc = fakeDocument();
    assert.equal(wireInstallToCard({
        slot: fakeSlot(doc), panel: fakeSlot(doc), target: 'wii', downloadUrl: null, doc,
        win: { showDirectoryPicker: () => {} },
    }), null);
    /* And a page missing either element does not throw. */
    assert.equal(wireInstallToCard({ slot: null, panel: fakeSlot(doc), target: 'wii', doc }), null);
    assert.equal(wireInstallToCard({}), null);
});

test('a failed download is reported in the panel, not thrown', async () => {
    const doc = fakeDocument();
    const slot = fakeSlot(doc);
    const panel = fakeSlot(doc);
    const button = wireInstallToCard({
        slot,
        panel,
        target: 'wii',
        downloadUrl: '/downloads/x-sd.zip',
        doc,
        win: { showDirectoryPicker: async () => fakeDirectory().root },
        fetchImpl: async () => ({ ok: false, status: 503 }),
    });
    await button.listeners.find(([e]) => e === 'click')[1]();
    assert.match(panel.children[0].children[0].textContent, /would not download \(503\)/);
    /* And the button is usable again -- a transient 503 must not disable it
     * for the rest of the page's life. */
    assert.equal(button.disabled, false);
});

test('the whole flow runs from the click, through the fetch, to the card', async () => {
    const doc = fakeDocument();
    const slot = fakeSlot(doc);
    const panel = fakeSlot(doc);
    const card = fakeDirectory('FORGESD');
    const bytes = archive();

    const button = wireInstallToCard({
        slot,
        panel,
        target: 'wii',
        downloadUrl: '/downloads/demo-game-sd.zip',
        doc,
        win: { showDirectoryPicker: async () => card.root },
        fetchImpl: async (url) => {
            assert.equal(url, '/downloads/demo-game-sd.zip');
            return { ok: true, status: 200, arrayBuffer: async () => bytes.buffer.slice(
                bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
        },
    });

    const clicked = button.listeners.find(([e]) => e === 'click')[1]();
    /* The panel now holds the plan and its two buttons. Answer yes. */
    await new Promise((resolve) => setTimeout(resolve, 10));
    const region = panel.children[0];
    const yes = region.children.flatMap((c) => c.children ?? [])
        .find((c) => c.name === 'button' && c.textContent.startsWith('Write to'));
    assert.ok(yes, 'no write button appeared');
    assert.deepEqual(card.writes, [], 'it wrote before the second click');
    yes.listeners.find(([e]) => e === 'click')[1]();
    await clicked;

    assert.equal(card.writes.length, 4);
    assert.equal(Buffer.from(card.files.get('apps/demo-game/boot.dol')).toString(), 'DOLDOLDOL');
    const done = panel.children[0].children.map((c) => c.textContent);
    assert.equal(done[done.length - 1], INSERT_AND_TURN_ON);
});
