/*
 * studio-report.js -- what a studio session SAYS, as opposed to what it is told.
 *
 * The mirror of forge/studio-instructions.js. That file decides what one
 * session is allowed to see; this one decides what it leaves behind: the pull
 * request body a human reviews, and the one-paragraph log entry the project
 * memory keeps.
 *
 * THE HARDWARE SECTION IS ALWAYS PRESENT, and it is the reason this file is
 * worth its own module rather than a template string. Nothing in this
 * repository can run a GameCube or Wii binary -- Dolphin reads the DOL and the
 * emulated machine never starts, with six avenues ruled out in CLAUDE.md -- so
 * a pull request from a studio session on a console project is never
 * hardware-verified at the moment it opens. A body that simply omitted the
 * subject would read as a pull request with nothing to say about hardware,
 * which on a screen is indistinguishable from one that passed. So it says, in
 * those words, that it was not verified and what would change that.
 */

import { oneLine } from './repo-task.js';

/* 60 KB, the same margin against GitHub's practical 65,536 that
 * forge/repo-task.js uses, and for the same reason. */
const MAX_PR_BODY = 60_000;

/**
 * The pull request body for a milestone session.
 *
 * Exported so a test can assert the one paragraph that has to be in it rather
 * than re-describing it.
 *
 * ITS HARDWARE SECTION IS ALWAYS PRESENT, and that is the point of it. Nothing
 * in this repository can run a GameCube or Wii binary -- Dolphin's emulated
 * machine never starts here -- so a pull request from a studio session on a
 * console project is never hardware-verified at the moment it opens. A body
 * that simply omitted the subject would read as a pull request with nothing to
 * say about hardware, which is indistinguishable from one that passed.
 */
export function milestonePullBody({
    plan, milestone, fullName, branch, base, log, session, acceptanceMet,
    hardware = [],
}) {
    const head = [
        `## ${milestone.id} — ${milestone.title}`,
        '',
        `A studio session on **${fullName}**, resumed on one milestone of `
        + `\`${plan.title ?? 'this project'}\`'s plan.`,
        '',
        `**Acceptance:** ${milestone.acceptance}`,
        '',
        acceptanceMet === true
            ? '**The agent reports this acceptance is met.** PLAN.md is marked `done` in '
                + 'this branch.'
            : '**The agent reports this acceptance is NOT yet met.** PLAN.md is marked '
                + '`in progress` in this branch, so the next session resumes the same '
                + 'milestone.',
        '',
        '### What it says it did',
        '',
        oneLine(session.description ?? session.text ?? 'The session reported nothing.'),
        '',
        '### Hardware',
        '',
        hardware.length > 0
            ? hardware.map((h) => `- ${h.text}  _(${h.from})_`).join('\n')
            : 'No measurement from a real console has been recorded for this project. '
                + 'Nothing in this repository can run a Wii or GameCube binary, so this '
                + 'branch is built and checked but **not hardware-verified**. Run it and '
                + 'record the result with `forge perf` to change that.',
        '',
        '### Nothing here has been reviewed by a human',
        '',
        'An agent wrote it. Read the diff.',
        '',
        '### Session log',
        '',
    ].join('\n');

    const fence = '```';
    const room = MAX_PR_BODY - head.length - 64;
    /* The END of the log, as repo-task.js keeps, with the trim said out loud:
     * what went wrong is at the bottom. */
    const kept = log.length <= room
        ? log
        : `[... ${log.length - room} earlier characters of the log are in the session `
            + `log beside the clone]\n${log.slice(log.length - room)}`;

    return `${head}${fence}\n${kept}\n${fence}\n`;
}

/** The project's hardware findings, for the pull request's own section. */
export function hardwareNotes(memory) {
    if (!memory.exists) {
        return [];
    }
    const out = [];
    for (const entry of [...memory.entries].reverse()) {
        for (const note of entry.notes) {
            if (note.kind === 'hardware') {
                out.push({ text: note.text, from: entry.ref });
            }
        }
    }
    return out;
}

/*
 * The one-paragraph log entry Prompt 34 asks each session to end with.
 *
 * The agent's own paragraph when there is one. Otherwise a sentence this file
 * writes, because the three ways a session can end without one are all worth
 * recording and none of them is "nothing happened": it failed, it changed no
 * files, or it stopped without calling done().
 */
export function summaryFor({ session, outcome, failure, milestone }) {
    if (failure) {
        return `The session on ${milestone.id} failed: ${oneLine(failure.message)}`;
    }
    if (outcome && outcome.changed === false) {
        return `The session on ${milestone.id} finished without changing any files, so no `
            + 'pull request was opened. '
            + oneLine(session?.description ?? 'It reported nothing about why.');
    }
    if (session?.description) {
        return session.description;
    }
    return `The session on ${milestone.id} ended without a closing paragraph, so what it `
        + 'did is only in the session log.';
}
