/*
 * memory.js -- what a project knows, carried from one studio session to the next.
 *
 * Prompt 34 asks for "a persistent per-project memory file (decisions made,
 * constants tuned, hardware findings) so sessions build on each other instead
 * of starting over". This is that file's reader and writer.
 *
 * WHERE IT LIVES, AND WHY NOT IN THE REPOSITORY. The obvious place for a
 * project's memory is the project, and it is wrong here three times over:
 *
 *   - `prepareClone` HARD-RESETS a reused clone -- fetch --prune, checkout
 *     --detach, reset --hard, clean -fdx. An uncommitted file in there does not
 *     survive to the next session, which is the one thing this file is for.
 *   - `commitAll` runs `git add --all`. A forge-owned file inside a stranger's
 *     checkout gets committed into their pull request; that is the
 *     `description.md` bug, found on a live run and one longer sentence away
 *     from shipping. DESCRIBE_CHANGE exists in forge/tools.js because of it.
 *   - Committing it on purpose would not work either. Session 2 branches from
 *     origin/<default>, which does not yet contain session 1's unmerged pull
 *     request -- so it would read a memory missing exactly the session it is
 *     supposed to build on.
 *
 * So the memory is a SIBLING of the clone, which is the pattern
 * forge/repo-task.js already uses for `${dir}.task-log.md`. One difference, and
 * it is the whole point: the task log is TRUNCATED every run and this is
 * appended to.
 *
 * APPEND AT THE END, NEWEST LAST, ONE BLOCK PER SESSION. Three consequences
 * worth stating because each was a choice:
 *
 *   - A real append cannot corrupt what is already there. The alternative --
 *     inserting each new entry at the top of a "## Decisions" section -- means
 *     rewriting the whole file every session, and a rewrite interrupted by a
 *     timeout loses a project's history rather than one entry.
 *   - Notes are ATTRIBUTABLE. A decision recorded under "Session 3 -- M3" says
 *     who made it and while doing what, which a flat list of decisions cannot.
 *     The renderer regroups them by kind for the agent; the file keeps the
 *     provenance.
 *   - The FILE is not capped. A months-long project's accumulated memory is the
 *     deliverable, not a problem to trim. What is capped is the slice of it that
 *     goes into a prompt, and that cap lives in forge/studio-instructions.js
 *     where the prompt is assembled.
 *
 * AND THE AGENT DOES NOT WRITE IT. The parent does, from notes the agent
 * reported through a tool -- the same arrangement as git: "the agent has no git
 * tool, and that is the enforcement". A memory a model can rewrite is a memory
 * that can lose a hardware finding in a tidy-up.
 */

import { appendFileSync, existsSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';

import { ForgeError } from './errors.js';

export class MemoryError extends ForgeError {}

/*
 * 2 MB on READ. Not a limit on how much a project may remember -- it is so
 * that a wrong --memory path pointing at something that is not markdown fails
 * with a sentence rather than reading an arbitrary file into a prompt. At the
 * ~1.5 KB a session block actually costs, 2 MB is over a thousand sessions.
 */
export const MEMORY_MAX_BYTES = 2 * 1024 * 1024;

/*
 * The three kinds Prompt 34 names, in the order it names them. The ids are what
 * the agent's tool accepts and the headings are what the file reads as; both
 * live here so a tool argument and a markdown heading cannot drift apart.
 */
export const NOTE_KINDS = [
    { id: 'decision', heading: 'Decisions' },
    { id: 'constant', heading: 'Constants tuned' },
    { id: 'hardware', heading: 'Hardware findings' },
];

export const NOTE_KIND_IDS = NOTE_KINDS.map((k) => k.id);

/** 2 KB a note. A note is a sentence; this is the ceiling on one going wrong. */
export const NOTE_MAX_CHARS = 2048;

/*
 * A top-level entry: `## Session 3 — M3 — 2026-11-02T18:40:00Z`. The kind word
 * and the ISO date are what a reader scans for, so they are in the heading
 * rather than in a field underneath it.
 *
 * The heading is parsed from the RIGHT, because the reference itself contains a
 * separator -- "3 — M3" is two fields to a reader and one to this code. A
 * left-to-right split on the first dash captured "M3 — 2026-11-02T18:40:00Z" as
 * the tail, decided it was not a timestamp, and folded the whole thing back
 * into the reference: the entry kept its text and silently lost its date.
 */
const ENTRY_HEADING = /^##\s+(Session|Measurement)\s+(.+?)\s*$/;

/* ` — `, ` -- `, ` - `: the field separator inside an entry heading. */
const ENTRY_FIELD_SEPARATOR = /\s+[-–—]+\s+/;

/* An ISO instant, which is the only thing the last field is allowed to be. */
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T[0-9:.]+Z?$/;

const NOTE_HEADING = /^###\s+(.+?)\s*$/;

const BULLET = /^\s*[-*]\s+(.*)$/;

/* ------------------------------------------------------------------- paths */

/*
 * A path component made safe by construction rather than by checking. --plan
 * takes an arbitrary path and this turns it into one filename segment, so there
 * is nothing left in it that a filesystem reads as a separator or a parent
 * directory. Asserted non-empty afterwards, because a plan directory of "./"
 * would otherwise slug to nothing and silently collide with the root case.
 */
function slugifySegment(text) {
    const slug = text
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60);
    return slug;
}

/**
 * Where a project's memory lives: beside its clone, named for its plan.
 *
 * ONE MEMORY PER (REPOSITORY, PLAN), not per repository. A repository can hold
 * several projects -- this one holds a 3D starter inside a tree of templates --
 * and merging their memories would hand a session the constants somebody tuned
 * on a different game.
 *
 * @param {{cloneDir: string, planPath: string, repoRoot?: string}} options
 *   planPath may be absolute or relative to the clone; only its DIRECTORY
 *   matters, because one directory holds at most one PLAN.md.
 * @returns {string} absolute path
 */
export function memoryPathFor({ cloneDir, planPath = 'PLAN.md' }) {
    if (typeof cloneDir !== 'string' || cloneDir.trim() === '') {
        throw new MemoryError('a project memory needs the directory its clone is in');
    }
    const clone = resolve(cloneDir);

    /* Relative to the clone, whichever way it arrived, so an absolute
     * --plan inside the checkout and the same path written relatively name the
     * same memory file. */
    const abs = resolve(clone, planPath);
    const within = relative(clone, abs);
    const planDir = dirname(within);

    if (planDir === '.' || planDir === '' || within.startsWith('..')) {
        /* A plan at the root -- or outside the clone entirely, which only
         * happens for a local directory project and still has exactly one
         * memory. */
        return `${clone}.memory.md`;
    }

    const slug = slugifySegment(planDir);
    if (slug === '') {
        return `${clone}.memory.md`;
    }
    return `${clone}.${slug}.memory.md`;
}

/* ----------------------------------------------------------------- reading */

/**
 * Reads a project memory. A file that is not there is not an error -- it is a
 * project on its first session, which is the common case exactly once.
 *
 * @returns {{path: string, exists: boolean, bytes: number,
 *            entries: Array<{kind: string, ref: string, when: string|null,
 *                            summary: string, notes: Array<{kind: string, text: string}>}>}}
 */
export function readMemory(path) {
    if (typeof path !== 'string' || path.trim() === '') {
        throw new MemoryError('a project memory needs a path');
    }
    if (!existsSync(path)) {
        return { path, exists: false, bytes: 0, entries: [] };
    }

    const { size } = statSync(path);
    if (size > MEMORY_MAX_BYTES) {
        throw new MemoryError(
            `${path} is ${size} bytes, larger than a project memory should ever be. `
            + 'Check the --memory path.',
        );
    }

    const markdown = readFileSync(path, 'utf8');
    return { path, exists: true, bytes: size, entries: parseMemory(markdown) };
}

/**
 * Parses the entry blocks out of a memory file.
 *
 * Tolerant in the same way forge/plan.js is, and for a weaker reason: this file
 * is written by this module, so its shape is not in doubt -- but it is a plain
 * markdown file a human is invited to read and may well edit, and losing a
 * project's history to a hand-added heading would be a poor trade for strictness.
 */
export function parseMemory(markdown) {
    if (typeof markdown !== 'string') {
        throw new MemoryError('a project memory could not be read as text');
    }

    const headingByName = new Map(NOTE_KINDS.map((k) => [k.heading.toLowerCase(), k.id]));
    const entries = [];
    let entry = null;
    let noteKind = null;

    for (const line of markdown.replace(/\r\n/g, '\n').split('\n')) {
        const entryMatch = ENTRY_HEADING.exec(line);
        if (entryMatch) {
            const [, kind, rest] = entryMatch;
            const fields = rest.split(ENTRY_FIELD_SEPARATOR);
            /* Popped only when it IS an instant, so a dated entry and an
             * undated one both keep their whole reference. */
            const when = ISO_INSTANT.test(fields[fields.length - 1])
                ? fields.pop()
                : null;
            entry = {
                kind: kind.toLowerCase(),
                ref: fields.join(' — '),
                when,
                summary: '',
                notes: [],
            };
            entries.push(entry);
            noteKind = null;
            continue;
        }

        if (!entry) {
            continue;
        }

        const noteMatch = NOTE_HEADING.exec(line);
        if (noteMatch) {
            noteKind = headingByName.get(noteMatch[1].trim().toLowerCase()) ?? null;
            continue;
        }

        if (noteKind) {
            const bullet = BULLET.exec(line);
            if (bullet && bullet[1].trim() !== '') {
                entry.notes.push({ kind: noteKind, text: bullet[1].trim() });
            }
            continue;
        }

        /* Prose before the first ### heading is the session's one-paragraph log
         * entry, which is what Prompt 34 asks each session to end with. */
        if (line.trim() !== '' && !line.startsWith('**')) {
            entry.summary = entry.summary ? `${entry.summary} ${line.trim()}` : line.trim();
        }
    }

    return entries;
}

/**
 * Every note of one kind, newest entry first.
 *
 * Newest first because this feeds a prompt that may be clipped: the thing a
 * session most needs to know is what the session before it decided.
 */
export function notesOfKind(memory, kind) {
    if (!NOTE_KIND_IDS.includes(kind)) {
        throw new MemoryError(
            `"${kind}" is not a kind of note. They are: ${NOTE_KIND_IDS.join(', ')}.`,
        );
    }
    const out = [];
    for (const entry of [...memory.entries].reverse()) {
        for (const note of entry.notes) {
            if (note.kind === kind) {
                out.push({ ...note, from: entry.ref, when: entry.when });
            }
        }
    }
    return out;
}

/* ----------------------------------------------------------------- writing */

/** The kind id a note claims, validated before it can reach the file. */
export function assertNoteKind(kind) {
    if (!NOTE_KIND_IDS.includes(kind)) {
        throw new MemoryError(
            `"${kind}" is not a kind of note. They are: ${NOTE_KIND_IDS.join(', ')}.`,
        );
    }
    return kind;
}

/*
 * Newlines and leading hashes are flattened out of a note before it is written.
 * The same lesson as forge/log.js and repo-task.js's oneLine(): everything
 * recorded here came from a model, this file is read as markdown, and a note
 * beginning "# Decisions" would render as a real heading and reparse as a
 * section on the next session's read.
 */
export function flattenNote(text) {
    if (typeof text !== 'string' || text.trim() === '') {
        throw new MemoryError('a note needs some text');
    }
    const flat = text
        .replace(/\r\n/g, '\n')
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line !== '')
        .join(' ')
        .replace(/^#+\s*/, '')
        .trim();

    if (flat === '') {
        throw new MemoryError('a note needs some text');
    }
    return flat.length > NOTE_MAX_CHARS ? `${flat.slice(0, NOTE_MAX_CHARS)}...` : flat;
}

function headingFor(kindId) {
    return NOTE_KINDS.find((k) => k.id === kindId).heading;
}

/**
 * Renders one entry block. Exported so a test can assert the shape without
 * writing a file, and so appendEntry() has exactly one place that knows it.
 */
export function renderEntry({
    kind = 'session',
    ref,
    when,
    summary = '',
    notes = [],
    pullRequest = null,
    costUsd = null,
    turns = null,
}) {
    if (typeof ref !== 'string' || ref.trim() === '') {
        throw new MemoryError('a memory entry needs a reference -- a milestone id or a date');
    }

    const out = ['', `## ${kind === 'session' ? 'Session' : 'Measurement'} ${ref.trim()}`
        + (when ? ` — ${when}` : ''), ''];

    let wrote_meta = false;

    if (pullRequest) {
        out.push(`**Pull request:** ${pullRequest}`);
        wrote_meta = true;
    }
    if (kind === 'session') {
        /*
         * ALWAYS on a session, and "unmeasured" rather than absent when there
         * is nothing to report. forge/usage.js returns null and never zero when
         * nothing was measured, so "$0.00 over 0 turns" would be a claim nobody
         * made -- but omitting the line entirely is the same error one step
         * quieter, because an absent number in a permanent record reads as a
         * decision that it was not worth recording.
         */
        const cost = costUsd === null ? 'unmeasured' : `$${costUsd.toFixed(2)}`;
        const t = turns === null ? 'unmeasured' : `${turns}`;
        out.push(`**Cost:** ${cost} over ${t} turns`);
        wrote_meta = true;
    }
    /* Only when something was actually written above it. A measurement entry
     * has no pull request and no cost, so an unconditional blank left two in a
     * row under its heading. */
    if (wrote_meta) {
        out.push('');
    }

    if (summary.trim() !== '') {
        out.push(flattenNote(summary), '');
    }

    for (const { id } of NOTE_KINDS) {
        const mine = notes.filter((n) => n.kind === id);
        if (mine.length === 0) {
            continue;
        }
        out.push(`### ${headingFor(id)}`, '');
        for (const note of mine) {
            out.push(`- ${flattenNote(note.text)}`);
        }
        out.push('');
    }

    return `${out.join('\n').replace(/\n+$/, '')}\n`;
}

/*
 * The file's first lines, written once. It names what the file is for and the
 * two things a reader has to know before editing it: that it is appended to,
 * and that it is not in their repository.
 */
function header({ project }) {
    return [
        `# Project memory — ${project}`,
        '',
        'Written by `forge studio`, one block per session, appended. It is what the',
        'next session is told about this project before it starts: decisions already',
        'made, constants already tuned, and what has been measured on hardware.',
        '',
        'It lives beside the clone rather than inside it, so that a `git clean -fdx`',
        'between sessions cannot destroy it and `git add --all` cannot commit it into',
        'a pull request. Edit it freely -- entries are only ever added below.',
        '',
    ].join('\n');
}

/**
 * Appends one entry, creating the file with its header if this is session one.
 *
 * A single appendFileSync, for the reason forge/log.js gives for the same
 * choice: a session that is killed by a timeout should still have recorded
 * what it learned before it died.
 *
 * @returns {{path: string, created: boolean, bytes: number}}
 */
export function appendEntry(path, entry, { project = null } = {}) {
    const existed = existsSync(path);
    const block = renderEntry(entry);
    const text = existed
        ? block
        : header({ project: project ?? basename(dirname(path)) }) + block;

    appendFileSync(path, text, 'utf8');
    return { path, created: !existed, bytes: Buffer.byteLength(text, 'utf8') };
}

/**
 * The number this session is, for its heading.
 *
 * Counted from the file rather than held anywhere, so it cannot disagree with
 * the file it numbers -- the lesson `server/queue.js` records about the spend
 * cap: a count you can reset by restarting is not a count.
 */
export function nextSessionNumber(memory) {
    return memory.entries.filter((e) => e.kind === 'session').length + 1;
}

/** `workspace/.../repo.memory.md` relative to a root, for printing. */
export function displayPath(path, repoRoot) {
    if (!repoRoot) {
        return path;
    }
    const rel = relative(repoRoot, path);
    return rel.startsWith('..') ? path : join(rel);
}
