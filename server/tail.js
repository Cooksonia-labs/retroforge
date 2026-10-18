/*
 * tail.js -- reading forge-log.md while forge is still writing it.
 *
 * forge/log.js appends with appendFileSync, one logical line at a time, and
 * deliberately does not buffer: "Buffering would be faster and would lose the
 * whole log in the one case it matters most: a run killed by a timeout."
 * (log.js:11-13). So the file on disk is always current, and tailing it is
 * the right way to watch a build -- no IPC, no second channel that could
 * disagree with the record.
 *
 * What the file actually does, measured on the real logs in games/:
 *
 *   - It arrives in BURSTS. Each agent invocation dumps its ~22 KB of
 *     instructions inside a <details> block in one go, and then nothing
 *     happens for up to 24 minutes while the model works and Docker compiles.
 *   - It can be TRUNCATED. log.start() does writeFileSync(path, '') so that a
 *     --force re-run gets a fresh log instead of two runs interleaved
 *     (log.js:45-48).
 *   - It does not exist yet when a job is accepted. It is created after
 *     scaffolding, at run.js:154.
 *
 * Polling, not fs.watch. The bursts-then-silence shape means FSEvents
 * coalescing buys nothing, a timer is needed anyway for the SSE heartbeat and
 * the terminal check, and `watch` has enough platform-specific behaviour to
 * be the less predictable of the two. This module owns no timer of its own:
 * the caller decides when to read, which is also what makes it testable
 * without waiting for one.
 */

import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { StringDecoder } from 'node:string_decoder';

/*
 * Per read, not per poll-loop. A 40 KB log replays in one read; the ceiling
 * only matters for a pathological log, and the caller is polling again in a
 * few hundred milliseconds anyway, so the cost of hitting it is latency
 * rather than lost output.
 */
export const MAX_READ_BYTES = 1024 * 1024;

/*
 * Comfortably past the header forge writes first: the slug line, a blank,
 * then "- **Started:** <iso>", then the prompt. The timestamp is what makes
 * this discriminating between two runs of the same game, and a slug can be
 * 40 characters (slug.js:25), which already pushes the timestamp past byte
 * 64 on its own -- so this has to be generous rather than merely plausible.
 */
const SIGNATURE_BYTES = 256;

function readAt(path, length, position) {
    const buffer = Buffer.alloc(length);
    const fd = openSync(path, 'r');
    try {
        const bytes = readSync(fd, buffer, 0, length, position);
        return buffer.subarray(0, bytes);
    } finally {
        closeSync(fd);
    }
}

/**
 * A cursor over an append-only file.
 *
 * @param {{path: string}} input
 */
export function createTail({ path }) {
    let offset = 0;
    let signature = null;
    let decoder = new StringDecoder('utf8');
    /* The bytes after the last newline we have seen. A line is not emitted
     * until it is terminated, so a half-written line is never shown as a
     * whole one. */
    let carry = '';
    let ended = false;

    function restart() {
        offset = 0;
        decoder = new StringDecoder('utf8');
        carry = '';
    }

    return {
        get offset() {
            return offset;
        },

        /**
         * Everything appended since the last call.
         *
         * @returns {{exists: boolean, restarted: boolean, lines: string[]}}
         */
        read() {
            let stats;
            try {
                stats = statSync(path);
            } catch {
                /* Not created yet -- the normal state of a queued job -- or
                 * removed under us. Either way there is nothing to say. */
                return { exists: false, restarted: false, lines: [] };
            }

            /*
             * TWO WAYS TO NOTICE A RESTART, because one of them is not
             * enough. A file that shrank is unambiguous. But a --force re-run
             * truncates to zero and can be past our old offset again before
             * the next poll, and then the size alone looks like ordinary
             * growth and we would emit the middle of the new log as if it
             * continued the old one. So the header is fingerprinted too: it
             * carries the run's start timestamp, so a second run does not
             * match the first.
             */
            const shrank = stats.size < offset;

            /*
             * Compared over the OVERLAP, not over a fixed window. Appending
             * never changes bytes that are already there, so if the first
             * min(old, new) bytes differ, the file was rewritten rather than
             * extended. Fingerprinting a fixed 64 bytes got this wrong twice:
             * a short file's signature changed every time it grew, and a
             * 40-character slug pushes the start timestamp -- the part that
             * actually differs between two runs -- past byte 64 entirely.
             */
            const nextSignature = stats.size > 0
                ? readAt(path, Math.min(SIGNATURE_BYTES, stats.size), 0)
                : null;

            let rewritten = false;
            if (signature !== null && nextSignature !== null) {
                const overlap = Math.min(signature.length, nextSignature.length);
                rewritten = overlap > 0
                    && !signature.subarray(0, overlap).equals(nextSignature.subarray(0, overlap));
            }

            let restarted = false;
            if (shrank || rewritten) {
                restart();
                restarted = true;
            }
            if (nextSignature !== null) {
                signature = nextSignature;
            }

            if (stats.size <= offset) {
                return { exists: true, restarted, lines: [] };
            }

            const wanted = Math.min(stats.size - offset, MAX_READ_BYTES);
            const chunk = readAt(path, wanted, offset);
            offset += chunk.length;

            /*
             * Through the decoder, not toString(). A multi-byte codepoint can
             * straddle a read boundary -- which is not hypothetical here, the
             * logs are full of them ("--", curly quotes, pound signs) -- and
             * toString() on each half would emit two replacement characters
             * and lose the character for good.
             */
            carry += decoder.write(chunk);

            const pieces = carry.split('\n');
            /* The last piece has no newline after it yet. It may get one on
             * the next read, or it may be the final line of the file. */
            carry = pieces.pop();

            return { exists: true, restarted, lines: pieces };
        },

        /**
         * The last line, when it never got its newline.
         *
         * Called once at the end of a run. Safe to call when there is
         * nothing left, which is the usual case -- forge's own writes are
         * newline-terminated, so this only has something to return if the
         * process died mid-line.
         *
         * @returns {string[]} zero or one line
         */
        drain() {
            if (ended) {
                return [];
            }
            ended = true;
            const rest = carry + decoder.end();
            carry = '';
            return rest.length > 0 ? [rest] : [];
        },
    };
}
