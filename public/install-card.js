/*
 * install-card.js -- "Install to card" in the browser.
 *
 * The web half of Prompt 45: where the browser can, write the package
 * DIRECTLY onto the user's mounted SD card or memory stick, in the exact
 * layout the console needs, instead of handing over a zip and some
 * instructions.
 *
 * THE FALLBACK IS THE MAIN PATH, AND THAT IS A MEASUREMENT, NOT A HEDGE. The
 * File System Access API is at **30.9% global support** -- Chrome, Edge and
 * Opera on the DESKTOP only. Firefox: no. Safari: no. Every mobile browser:
 * no, including Chrome on Android. MDN calls it "Limited availability -- this
 * feature is not Baseline". So roughly 69% of visitors get the download, and
 * the download plus per-console steps is what has to be good; the direct
 * write is the enhancement on top. The prompt said to research the API's
 * support before coding rather than assume it, and this is what that changed.
 *
 * WHAT THIS DELIBERATELY DOES NOT DO: check free space. There is no API for
 * it. `navigator.storage.estimate()` reports the ORIGIN's quota, deliberately
 * fuzzed against fingerprinting, and says nothing whatever about a mounted
 * card; no method on a FileSystemDirectoryHandle exposes one either. So this
 * does not display a space figure it cannot know -- it attempts the write and
 * reports the real failure. cli/install.js, which has `statfs`, does check.
 * A fake reassurance is worse than none: it is the one a person would act on.
 *
 * WHAT IT DOES CHECK IS CONFLICTS, which it genuinely can: the chosen
 * directory is enumerated and every file that would be overwritten is named
 * before anything is written. Nothing is written on the first click.
 *
 * Pure logic here, DOM through an injected `doc` -- the split public/qr.js
 * established, so the plan, the conflict list and every message are testable
 * under `node --test` with no browser. Nothing is ever assigned to innerHTML.
 */

import { INSERT_AND_TURN_ON } from './last-word.js';
import { installNote } from './install.js';
import { readEntries, readFile, totalSize } from './zip.js';

/** Whether this browser can write to a directory at all. */
export function supportsDirectoryPicker(win = globalThis) {
    return typeof win?.showDirectoryPicker === 'function';
}

/**
 * One entry name from an archive, validated and rebuilt, or null.
 *
 * THE TWIN OF cli/install.js's cardPath, and it has to stay one. public/ and
 * cli/ cannot import each other, so test/public/install-card.test.js runs
 * both over the same list of names and fails on any disagreement -- the same
 * arrangement as the two zip readers.
 *
 * A package comes from this project, but it arrives over the network and is
 * written into a directory the user picked, which may be the root of their
 * card or the root of their home folder. "It is our own file" is not a
 * property a writer can check.
 */
export function cardPath(name) {
    if (typeof name !== 'string' || name === '' || name.length > 255) {
        return null;
    }
    if (name.includes('\\') || name.includes('\0')) {
        return null;
    }
    if (name.startsWith('/') || /^[A-Za-z]:/.test(name)) {
        return null;
    }
    const segments = name.split('/').filter((part) => part !== '');
    if (segments.length === 0 || segments.length > 8) {
        return null;
    }
    for (const segment of segments) {
        if (segment === '.' || segment === '..' || segment.length > 128) {
            return null;
        }
        /* Control characters as explicit code points, not typed literally --
         * a real control byte in source is invisible in a diff and makes grep
         * treat the file as binary. cli/install.js records the full reason. */
        /* eslint-disable-next-line no-control-regex */
        if (/[\u0000-\u001f\u007f]/.test(segment)) {
            return null;
        }
    }
    return segments.join('/');
}

/**
 * What writing this archive into a directory would do.
 *
 * Pure. `existing` is a Set of card-relative paths already present, which the
 * caller builds by enumerating the directory -- passed in rather than read
 * here, because enumeration is async and this is not.
 *
 * No `fits` field, unlike the CLI's plan: see the header. There is nothing
 * honest to put in it.
 */
export function webInstallPlan(entries, { existing = new Set() } = {}) {
    const directories = [];
    const files = [];
    const refused = [];

    for (const entry of entries) {
        const safe = cardPath(entry.path);
        if (safe === null) {
            refused.push(entry.path);
            continue;
        }
        if (entry.isDirectory) {
            if (!directories.includes(safe)) {
                directories.push(safe);
            }
        } else {
            files.push({ ...entry, cardPath: safe, conflict: existing.has(safe) });
        }
    }

    /* Parents for every file, listed or not -- `zip` writes directory entries
     * and a hand-made archive may not. */
    for (const file of files) {
        const parts = file.cardPath.split('/');
        for (let i = 1; i < parts.length; i += 1) {
            const dir = parts.slice(0, i).join('/');
            if (!directories.includes(dir)) {
                directories.push(dir);
            }
        }
    }
    directories.sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));

    return {
        directories,
        files,
        refused,
        conflicts: files.filter((file) => file.conflict).map((file) => file.cardPath),
        /* Uncompressed, which is what the archive's central directory holds --
         * shown so a person can sanity-check it against their card, never
         * compared against a free-space figure this cannot obtain. */
        bytes: totalSize(files.map((file) => ({ ...file, isDirectory: false }))),
    };
}

/**
 * Which of a plan's files already exist in the chosen directory.
 *
 * Walks only the directories the plan would touch, rather than the whole
 * card: a card can hold thousands of unrelated files and none of them are
 * this install's business.
 */
export async function scanForConflicts(root, plan) {
    const existing = new Set();

    for (const file of plan.files) {
        const parts = file.cardPath.split('/');
        const name = parts.pop();
        let dir = root;
        let reachable = true;
        for (const part of parts) {
            try {
                /* eslint-disable-next-line no-await-in-loop -- a path is sequential */
                dir = await dir.getDirectoryHandle(part);
            } catch {
                /* Not there yet, so nothing under it can be either. */
                reachable = false;
                break;
            }
        }
        if (!reachable) {
            continue;
        }
        try {
            /* eslint-disable-next-line no-await-in-loop */
            await dir.getFileHandle(name);
            existing.add(file.cardPath);
        } catch {
            /* Absent: not a conflict. */
        }
    }
    return existing;
}

/**
 * Writes the plan into the chosen directory.
 *
 * Directories are created shallowest-first via `{create: true}`, then each
 * file is written through a writable stream and CLOSED before the next --
 * `close()` resolving is the only signal the bytes are committed, and a card
 * pulled out between the write and the close holds a truncated file.
 */
export async function writeToDirectory(root, archive, plan, {
    readFileImpl = readFile,
} = {}) {
    for (const dir of plan.directories) {
        let handle = root;
        for (const part of dir.split('/')) {
            /* eslint-disable-next-line no-await-in-loop -- a path is sequential */
            handle = await handle.getDirectoryHandle(part, { create: true });
        }
    }

    let written = 0;
    for (const file of plan.files) {
        const parts = file.cardPath.split('/');
        const name = parts.pop();
        let dir = root;
        for (const part of parts) {
            /* eslint-disable-next-line no-await-in-loop */
            dir = await dir.getDirectoryHandle(part, { create: true });
        }

        /* eslint-disable-next-line no-await-in-loop */
        const bytes = await readFileImpl(archive, file);
        if (bytes.length !== file.size) {
            throw new Error(
                `"${file.cardPath}" came out of the package as ${bytes.length} bytes, `
                + `not the ${file.size} it declares. Nothing further was written.`,
            );
        }
        /* eslint-disable-next-line no-await-in-loop */
        const handle = await dir.getFileHandle(name, { create: true });
        /* eslint-disable-next-line no-await-in-loop */
        const stream = await handle.createWritable();
        /* eslint-disable-next-line no-await-in-loop */
        await stream.write(bytes);
        /* eslint-disable-next-line no-await-in-loop */
        await stream.close();
        written += bytes.length;
    }
    return { files: plan.files.length, bytes: written };
}

/* --------------------------------------------------------------- the words */

/** Bytes as something a person can compare to a card. */
export function humanBytes(bytes) {
    if (bytes < 1024) {
        return `${bytes} B`;
    }
    const units = ['KB', 'MB', 'GB'];
    let value = bytes / 1024;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit += 1;
    }
    return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

/**
 * The lines shown before anything is written.
 *
 * Names the directory the user picked and the layout the console expects, so
 * the two can be compared by eye -- picking the wrong folder is the one
 * mistake this flow cannot detect, because any folder is a legal answer.
 */
export function previewLines(plan, { target, directoryName }) {
    const note = installNote(target);
    const lines = [
        `Installing to: ${directoryName}`,
        `Layout: ${note.cardLayout}`,
        `${plan.files.length} ${plan.files.length === 1 ? 'file' : 'files'}, `
            + `${humanBytes(plan.bytes)}`,
    ];
    if (plan.conflicts.length > 0) {
        lines.push(`${plan.conflicts.length} existing `
            + `${plan.conflicts.length === 1 ? 'file' : 'files'} will be overwritten: `
            + `${plan.conflicts.join(', ')}`);
    }
    if (plan.refused.length > 0) {
        lines.push(`${plan.refused.length} entries were refused as unsafe names `
            + 'and will not be written.');
    }
    /*
     * No free-space line. There is no web API that can report a mounted
     * card's free space -- see the header -- and a number invented here is
     * the one a person would rely on.
     */
    return lines;
}

/** What to say when it worked. Ends on the sentence every path ends on. */
export function successLines(result, { target }) {
    const note = installNote(target);
    return [
        `${result.files} ${result.files === 1 ? 'file' : 'files'} written to your `
            + `${note.medium}.`,
        'Eject it from your desktop before pulling it out.',
        INSERT_AND_TURN_ON,
    ];
}

/**
 * The steps for a browser that cannot write to a directory -- about 69% of
 * them.
 *
 * Not an apology: it is the same install, done by hand, and it is what most
 * people will read. The console-specific wording comes from install.js, which
 * is the one copy the whole front end shares.
 */
export function fallbackSteps(target) {
    const note = installNote(target);
    if (!note.toCard) {
        return [
            note.cardLayout.charAt(0).toUpperCase() + note.cardLayout.slice(1),
            `You need ${note.needs}.`,
            INSERT_AND_TURN_ON,
        ];
    }
    return [
        `Download the package and unzip it onto your ${note.medium}.`,
        `Put it at ${note.cardLayout}.`,
        'Unzip it to the card itself, not into a folder on the card -- a game '
            + 'one level too deep is the commonest reason a console does not see it.',
        INSERT_AND_TURN_ON,
    ];
}

/**
 * Why a failed install failed, in a sentence a person can act on.
 *
 * The DOMException names matter: `AbortError` is the user closing the picker,
 * which is not an error at all and must not be reported as one, and
 * `NotAllowedError` is permission being declined, which no retry will fix
 * without them choosing differently.
 */
export function describeFailure(error) {
    const name = error?.name ?? '';
    if (name === 'AbortError') {
        return null;
    }
    if (name === 'NotAllowedError' || name === 'SecurityError') {
        return 'The browser would not give permission to write to that folder. '
            + 'Use the download instead.';
    }
    if (name === 'NotFoundError') {
        return 'That folder is no longer there -- was the card removed?';
    }
    if (name === 'QuotaExceededError' || /no space|ENOSPC/i.test(error?.message ?? '')) {
        return 'The card ran out of room partway through. Free some space and try again.';
    }
    return `The install stopped: ${error?.message ?? String(error)}`;
}

/**
 * The flow, from the click to the last sentence.
 *
 * Two clicks, never one: the first picks the folder and shows the plan, and
 * only the second writes. `onPreview` and `onDone` are how the caller renders
 * them, so this function holds the sequence and no markup. `confirm` receives
 * the plan AND the already-rendered lines, so what the user agrees to is the
 * same text they were shown.
 *
 * @returns {Promise<{installed: boolean, reason?: string}>}
 */
export async function runInstall({
    archiveBytes,
    target,
    win = globalThis,
    confirm,
    onPreview = () => {},
    onDone = () => {},
    onError = () => {},
}) {
    if (!supportsDirectoryPicker(win)) {
        return { installed: false, reason: 'unsupported' };
    }

    let root;
    try {
        /* `mode: 'readwrite'` up front, so the permission prompt happens once
         * rather than again at the first write. */
        root = await win.showDirectoryPicker({ id: 'retroforge-card', mode: 'readwrite' });
    } catch (error) {
        const message = describeFailure(error);
        if (message) {
            onError(message);
            return { installed: false, reason: 'failed' };
        }
        /* The picker was dismissed. Not an error. */
        return { installed: false, reason: 'cancelled' };
    }

    try {
        const entries = readEntries(archiveBytes);
        const draft = webInstallPlan(entries);
        const existing = await scanForConflicts(root, draft);
        const plan = webInstallPlan(entries, { existing });

        if (plan.files.length === 0) {
            onError('That package holds no files this can write.');
            return { installed: false, reason: 'empty' };
        }

        /* The lines are computed ONCE and handed to both, so the text the
         * user agrees to is literally the text they were shown -- a caller
         * recomputing them could show one thing and confirm another. */
        const lines = previewLines(plan, { target, directoryName: root.name });
        onPreview(lines);
        if (!await confirm(plan, lines)) {
            return { installed: false, reason: 'declined' };
        }

        const result = await writeToDirectory(root, archiveBytes, plan);
        onDone(successLines(result, { target }), result);
        return { installed: true, ...result };
    } catch (error) {
        const message = describeFailure(error);
        if (message) {
            onError(message);
        }
        return { installed: false, reason: 'failed' };
    }
}

