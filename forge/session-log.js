/*
 * session-log.js -- a studio session's log, written AS IT HAPPENS.
 *
 * WHY THIS EXISTS AT ALL, when repo-task.js already writes a session log.
 * That one is written with a single writeFileSync when the session ENDS
 * (`${cloneDir}.task-log.md`), so there is nothing to tail while a session is
 * running: a panel claiming to be live would sit empty for ninety minutes and
 * then fill in one lump. This is the other file -- append-and-flush, one line
 * at a time, which is what makes a stream possible. The end-of-run log is
 * untouched and still the record the pull request body embeds.
 *
 * WRITTEN BY THE CHILD, NOT THE PARENT, AND THAT IS THE WHOLE POINT.
 * runClaudeViaSdk drives the agent with **spawnSync**, so the parent is
 * blocked for the entire session: every `say()` in forge/studio.js fires
 * before the session starts or after it ends. Teeing the parent's progress
 * callback alone would produce six lines, then ninety minutes of silence,
 * then a burst -- the end-of-run log with extra steps. The only process that
 * can report a session in progress is the one running it, so the path is
 * handed to the worker through request.json and the worker writes every tool
 * call as it is made.
 *
 * THE HEADER CARRIES THE START TIMESTAMP, and that is load-bearing rather
 * than decorative. server/tail.js detects a re-run by fingerprinting the
 * start of the file over the overlap -- its own comment says the header
 * "carries the run's start timestamp, so a second run does not match the
 * first". Two studio sessions on the same repository truncate and rewrite
 * this same path, so without a differing header the tail would read the
 * second run as a continuation of the first and splice two sessions into one
 * incoherent log.
 *
 * EVERY WRITE IS FLUSHED. appendFileSync, one call per line, no buffering --
 * buffering would be faster and would make the file untailable, which is the
 * only thing it is for. forge/log.js takes the same bargain for the same
 * reason.
 */

import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** A line's worth of agent activity, as one markdown bullet. */
function toolLine({ tool, detail, ok }) {
    const mark = ok === false ? ' **failed**' : '';
    const said = detail ? ` -- ${String(detail).replace(/\s*\n\s*/g, ' ')}` : '';
    return `- \`${tool}\`${mark}${said}`;
}

/**
 * Opens (and truncates) a session log.
 *
 * @param {{path: string, repo?: string, milestone?: string, startedAt: string}} input
 *        `startedAt` is required and is not defaulted: see the header. A log
 *        whose header does not change between runs is worse than no log.
 * @returns {{path: string, note: Function, tool: Function, end: Function}}
 */
export function createSessionLog({ path, repo = null, milestone = null, startedAt }) {
    if (typeof startedAt !== 'string' || startedAt === '') {
        throw new Error('a session log needs `startedAt`: the tail reads it to tell runs apart');
    }

    mkdirSync(dirname(path), { recursive: true });
    /*
     * Truncated, then written in one call, so the header is complete the
     * first time a tail reads it. An empty file followed by appends would let
     * a fast poller fingerprint zero bytes.
     */
    writeFileSync(path, [
        `# Studio session${repo ? `: ${repo}` : ''}`,
        '',
        `- **Started:** ${startedAt}`,
        milestone ? `- **Milestone:** ${milestone}` : null,
        '',
        '### What the agent is doing',
        '',
        '',
    ].filter((line) => line !== null).join('\n'));

    const append = (text) => appendFileSync(path, `${text}\n`);

    return {
        path,
        /** A line from the pipeline itself -- clone, plan, push, pull request. */
        note(text) {
            append(`- ${String(text).replace(/\s*\n\s*/g, ' ')}`);
        },
        /** One tool call, written the moment it is made. */
        tool(call) {
            append(toolLine(call));
        },
        /** The closing line, so a reader can tell "finished" from "cut off". */
        end(summary) {
            append('');
            append(`- **Ended:** ${summary}`);
        },
    };
}
