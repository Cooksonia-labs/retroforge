/*
 * perf.js -- reading a frame capture off a memory card, and believing it.
 *
 * THIS IS THE STEP THAT CLOSES PROMPT 34's ACCEPTANCE BAR, and it is worth
 * being precise about what it does and does not do.
 *
 * The bar is "60fps on real hardware, measured, not assumed". Nothing in this
 * repository can run a GameCube or Wii binary -- Dolphin reads the DOL and the
 * emulated machine never starts, with six avenues ruled out in CLAUDE.md -- so
 * the measuring had to move onto the console. templates/common/perf.c counts
 * vertical retraces, because at 60 Hz a retrace delta of exactly one on every
 * frame IS 60fps sustained, and writes the tally to the card as CSV.
 *
 * What is left is one step only a person can take: run it, press B, bring the
 * card back. This reads what it wrote and files it as a `hardware` note in the
 * project's memory -- which is one of the three kinds Prompt 34 names, and the
 * one that could not otherwise exist.
 *
 * IT REFUSES AN EMPTY CAPTURE, and that is the single most important thing
 * here. A capture of zero frames is what a run that never started produces,
 * and `held_sixty` is 0 for it -- so recording it would put "0 frames, 0% on
 * time" into a project's permanent record as a hardware finding, which reads
 * as a measurement that FAILED rather than as a measurement that never
 * happened. Those are different facts and only one of them is true.
 *
 * AND IT DOES NOT TRUST THE FILE'S OWN SUMMARY. The CSV carries
 * `on_time_permille` and `held_sixty` as well as the raw counts, and this
 * recomputes both from the counts and refuses a file where they disagree.
 * A capture whose summary had been edited -- by hand, or by a later version of
 * perf.c with a different definition -- would otherwise be filed as a
 * hardware finding that the hardware never reported.
 */

import { readFileSync, statSync } from 'node:fs';

import { ForgeError } from './errors.js';

export class PerfError extends ForgeError {}

/*
 * 256 KB. A capture is around a kilobyte -- twelve summary rows and seventeen
 * buckets -- so this is not a limit on a plausible file. It is so that a wrong
 * path pointing at a disc image fails with a sentence instead of reading half
 * a gigabyte into a string.
 */
export const CAPTURE_MAX_BYTES = 256 * 1024;

/* The rows templates/common/perf.c writes. Named here so a capture missing one
 * is a named refusal rather than an undefined that propagates. */
export const REQUIRED_FIELDS = [
    'frames', 'on_time', 'late_one', 'late_many', 'same_retrace',
    'on_time_permille', 'held_sixty', 'worst_cpu_us', 'mean_cpu_us',
    'p99_cpu_us',
];

function integerOr(value, field) {
    if (!/^-?\d+$/.test(value)) {
        throw new PerfError(
            `${field} in the capture is "${value}", which is not a whole number`,
        );
    }
    const n = Number(value);
    if (n < 0) {
        throw new PerfError(`${field} in the capture is ${n}, which cannot be negative`);
    }
    return n;
}

/**
 * Parses a capture.
 *
 * @param {string} text  the CSV templates/common/perf.c wrote
 * @param {{source?: string}} [options] a path, for error messages only
 */
export function parseCapture(text, { source = 'the capture' } = {}) {
    if (typeof text !== 'string' || text.trim() === '') {
        throw new PerfError(`${source} is empty`);
    }

    const rows = new Map();
    const buckets = [];

    for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
        const trimmed = line.trim();
        if (trimmed === '' || trimmed.startsWith('#')) {
            continue;
        }
        const comma = trimmed.indexOf(',');
        if (comma < 0) {
            continue;
        }
        const key = trimmed.slice(0, comma);
        const value = trimmed.slice(comma + 1);

        if (/^cpu_us_\d+$/.test(key)) {
            buckets.push({
                lowerUs: Number(key.slice('cpu_us_'.length)),
                frames: integerOr(value, key),
            });
            continue;
        }
        rows.set(key, value);
    }

    if (!rows.has('label')) {
        throw new PerfError(
            `${source} has no "label" row, so it is not a capture this reads. `
            + 'templates/common/perf.c writes one; check the path.',
        );
    }
    for (const field of REQUIRED_FIELDS) {
        if (!rows.has(field)) {
            throw new PerfError(`${source} has no "${field}" row`);
        }
    }
    if (buckets.length === 0) {
        throw new PerfError(
            `${source} has no cpu_us_* buckets, which a complete capture always has. `
            + 'A capture truncated by a card pulled mid-write loses them first, '
            + 'because they are at the end of the file.',
        );
    }

    const capture = {
        label: rows.get('label'),
        bucketUs: rows.has('bucket_us') ? integerOr(rows.get('bucket_us'), 'bucket_us') : null,
        frames: integerOr(rows.get('frames'), 'frames'),
        onTime: integerOr(rows.get('on_time'), 'on_time'),
        lateOne: integerOr(rows.get('late_one'), 'late_one'),
        lateMany: integerOr(rows.get('late_many'), 'late_many'),
        sameRetrace: integerOr(rows.get('same_retrace'), 'same_retrace'),
        worstCpuUs: integerOr(rows.get('worst_cpu_us'), 'worst_cpu_us'),
        meanCpuUs: integerOr(rows.get('mean_cpu_us'), 'mean_cpu_us'),
        p99CpuUs: integerOr(rows.get('p99_cpu_us'), 'p99_cpu_us'),
        buckets,
    };

    /*
     * REFUSED, NOT RECORDED. A capture of zero frames is what a run that never
     * started produces -- and its held_sixty is 0, so filing it would put "0
     * frames, 0% on time" into a project's permanent record as a hardware
     * finding. That reads as a measurement that FAILED rather than one that
     * never happened, and those are different facts.
     */
    if (capture.frames === 0) {
        throw new PerfError(
            `${source} recorded 0 frames, so there is nothing to report. That is `
            + 'what a capture written before the run started looks like -- play '
            + 'for a while, then press the capture button.',
        );
    }

    /*
     * THE COUNTS HAVE TO ADD UP. Every frame is on time, one late, several
     * late, or inside the same retrace; perf.c classifies into exactly those
     * four. A file where they do not sum has been edited or was written by a
     * perf.c with a different definition, and either way its summary describes
     * something this does not understand.
     */
    const classified = capture.onTime + capture.lateOne + capture.lateMany +
        capture.sameRetrace;
    if (classified !== capture.frames) {
        throw new PerfError(
            `${source} says ${capture.frames} frames but classifies ${classified} `
            + '(on time + late + same-retrace). The file has been edited, or was '
            + 'written by a different version of perf.c.',
        );
    }

    const bucketed = buckets.reduce((n, b) => n + b.frames, 0);
    if (bucketed !== capture.frames) {
        throw new PerfError(
            `${source} says ${capture.frames} frames but its CPU buckets hold `
            + `${bucketed}. A capture loses its buckets first if it is truncated.`,
        );
    }

    /*
     * AND THE SUMMARY IS RECOMPUTED RATHER THAN READ. The file carries
     * on_time_permille and held_sixty, and this derives both from the counts
     * and refuses a file where they disagree -- because a summary that had been
     * edited by hand would otherwise be filed as a hardware finding the
     * hardware never reported.
     */
    capture.onTimePermille = Math.floor((capture.onTime * 1000) / capture.frames);
    capture.heldSixty = capture.onTime === capture.frames;

    const claimedPermille = integerOr(rows.get('on_time_permille'), 'on_time_permille');
    const claimedHeld = rows.get('held_sixty') === '1';
    if (claimedPermille !== capture.onTimePermille) {
        throw new PerfError(
            `${source} claims ${claimedPermille} permille on time; its own counts say `
            + `${capture.onTimePermille}. The summary and the data disagree.`,
        );
    }
    if (claimedHeld !== capture.heldSixty) {
        throw new PerfError(
            `${source} claims held_sixty=${claimedHeld ? 1 : 0}; its own counts say `
            + `${capture.heldSixty ? 1 : 0}. The summary and the data disagree.`,
        );
    }

    return capture;
}

/** Reads and parses a capture from disk. */
export function readCapture(path) {
    if (typeof path !== 'string' || path.trim() === '') {
        throw new PerfError('reading a capture needs a path to one');
    }
    let size;
    try {
        ({ size } = statSync(path));
    } catch (error) {
        throw new PerfError(`cannot read ${path}: ${error.message}`);
    }
    if (size > CAPTURE_MAX_BYTES) {
        throw new PerfError(
            `${path} is ${size} bytes, far larger than a frame capture. Check the path.`,
        );
    }
    return parseCapture(readFileSync(path, 'utf8'), { source: path });
}

/**
 * The capture as one sentence, for the project memory's hardware findings.
 *
 * ONE SENTENCE, because that is what a note is -- forge/memory.js flattens
 * anything longer and the renderer puts it in a bulleted list. It leads with
 * the verdict, because a reader scanning a project's hardware findings for
 * "did it hold 60fps" should not have to parse a number first.
 *
 * AND IT NEVER SAYS "60fps" WHEN IT DID NOT. `held_sixty` means every frame,
 * not almost every -- perf.c has no threshold in it, deliberately, because a
 * threshold would be that file deciding how much stutter is acceptable on
 * somebody's television.
 */
export function describeCapture(capture, { target = null, when = null } = {}) {
    const where = target ? ` on ${target}` : '';
    const dated = when ? ` (${when})` : '';
    const permille = `${Math.floor(capture.onTimePermille / 10)}.${capture.onTimePermille % 10}%`;
    const dropped = capture.lateOne + capture.lateMany;

    const verdict = capture.heldSixty
        ? `HELD 60fps${where}: ${capture.frames} frames, every one on time`
        : `did NOT hold 60fps${where}: ${capture.frames} frames, ${permille} on time, `
            + `${dropped} dropped`;

    const detail = `worst frame ${Math.round(capture.worstCpuUs / 100) / 10}ms of CPU, `
        + `mean ${Math.round(capture.meanCpuUs / 100) / 10}ms, `
        + `p99 ${Math.round(capture.p99CpuUs / 100) / 10}ms`;

    const odd = capture.sameRetrace > 0
        ? `; ${capture.sameRetrace} frame(s) shared a retrace, which means something `
            + 'submitted two frames inside one vsync'
        : '';

    return `${capture.label} ${verdict}${dated} -- ${detail}${odd}.`;
}
