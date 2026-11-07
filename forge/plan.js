/*
 * plan.js -- reading PLAN.md as data, so a project can be resumed by milestone.
 *
 *     node forge/cli.js studio <owner/repo> --milestone M3
 *
 * Prompt 33 fixed the SHAPE of a PLAN.md and said why: `planInstructions()` in
 * forge/import.js tells the agent that "later tooling resumes a project by
 * milestone id, so the ids have to be there and be in order". This file is that
 * later tooling, and it is the FIRST consumer of that contract.
 *
 *     # <project name>
 *     ## Goal
 *     ## Milestones
 *     ### M1 -- <short title>
 *     ### M2 -- <short title>
 *     ## Constraints
 *     ## Open questions
 *
 * TWO THINGS ABOUT THAT CONTRACT MAKE THIS FILE DEFENSIVE RATHER THAN TERSE.
 *
 * First, nothing enforces it. The shape is stated in a prompt and asserted
 * nowhere against real output -- test/forge/import.test.js checks the
 * INSTRUCTIONS, not what any model wrote. So every PLAN.md this file meets is
 * model output, and the only PLAN.md that has ever existed was written in one
 * live session. Parsing it strictly would mean a project that cannot be resumed
 * because its plan used the wrong kind of dash.
 *
 * Second, the heading separator in the contract is an EM DASH (U+2014), not a
 * hyphen. A `-` is what anybody types and what most editors leave alone, and a
 * parser that required U+2014 would reject a plan that reads correctly to a
 * human. So the id is required and the separator is not: `### M3 - title`,
 * `### M3 -- title`, `### M3 : title` and `### M3 title` all parse.
 *
 * WHAT IS REFUSED, AND WHY IT IS REFUSED BY NAME. Three states make a plan
 * genuinely unresumable rather than merely untidy -- duplicate ids (there is no
 * single M3 to resume), a milestone with nothing in it (there is no work to
 * do), and a milestone with no Acceptance line (there is no way to know when to
 * stop). Each gets its own message naming what was found, because "could not
 * parse PLAN.md" sends somebody to the wrong file.
 *
 * AND WHAT IS NOT REFUSED. Out-of-order or gappy ids are reported by
 * planWarnings() rather than thrown: M1/M2/M4 is a plan somebody deleted a
 * milestone from, and refusing to work on M4 over it would be this program
 * being tidier than the user. Resumability is about one milestone; tidiness is
 * about the document.
 */

import { ForgeError } from './errors.js';

export class PlanError extends ForgeError {}

/*
 * 512 KB. A PLAN.md is a page of prose and six headings; the largest one that
 * exists is 5,107 bytes. The cap is not about plausible plans, it is so that a
 * wrong --plan path pointing at a disc image fails with a sentence instead of
 * reading half a gigabyte into a string.
 */
export const PLAN_MAX_BYTES = 512 * 1024;

/*
 * The four `##` sections the contract names, lower-cased for matching. Written
 * out rather than "any ## heading" because the Milestones section is the one
 * whose contents mean something structurally, and the other three have to be
 * distinguishable from it by name rather than by position -- a plan that puts
 * Constraints before Milestones is still a plan.
 */
const SECTION_GOAL = 'goal';
const SECTION_MILESTONES = 'milestones';
const SECTION_CONSTRAINTS = 'constraints';
const SECTION_OPEN_QUESTIONS = 'open questions';

/*
 * `### M3 -- Chase camera`, `### M3 — Chase camera`, `### M3: Chase camera`,
 * `### M3`. The id is the whole requirement. The separator class covers the
 * hyphen, the en dash (U+2013), the em dash (U+2014) and a colon, any number of
 * them, with optional space either side -- so the three dashes a markdown
 * editor might substitute for each other all land in the same place.
 */
const MILESTONE_HEADING = /^###\s+(M(\d+))\s*(?:[-–—:]+\s*)?(.*)$/;

/* A `##` heading, and its text. */
const SECTION_HEADING = /^##\s+(.+?)\s*$/;

/* The first `#` heading, which the contract makes the project name. */
const TITLE_HEADING = /^#\s+(.+?)\s*$/;

/*
 * `**Acceptance:** somebody can walk past the guard`. Bold is how the contract
 * writes it, but the asterisks are optional here for the same reason the dash
 * is: they are formatting, and a plan that lost them still says what it means.
 */
const ACCEPTANCE_LINE = /^\s*(?:\*\*)?Acceptance:(?:\*\*)?\s*(.*)$/i;

/*
 * THE ACCEPTANCE IS A PARAGRAPH, NOT A LINE, and reading it as a line was a
 * real bug rather than a tidy-up.
 *
 * The contract's prose is hard-wrapped at about 79 columns -- every document in
 * this repository is -- so `**Acceptance:** ...` almost never fits on the line
 * that starts it. Taking only that line gave M1's acceptance as
 *
 *     "`./toolchain/build.sh templates/stealth-3d --target wii` and"
 *
 * which ends in the word "and", and gave M3's as a clause with its two other
 * conditions missing. That text is what `done()` asks the agent to judge, and
 * `forge` writes the verdict into PLAN.md where the NEXT session believes it --
 * so a fragment here is not a cosmetic truncation, it is a milestone marked
 * done against a criterion nobody stated.
 *
 * It also put `**Status:** done` INSIDE the sentence, because the insertion
 * point was "the line after the acceptance line".
 *
 * Not caught by the malformed-plan corpus because every fixture in it had a
 * one-line acceptance: the corpus varied the separator, the heading level, the
 * ordering, duplicate ids and CRLF, and never varied the one dimension these
 * two bugs lived in. Wrapping is now a fixture.
 *
 * A paragraph ends at a blank line, at another bold field (`**Status:**`), or
 * at any heading. Deliberately NOT at a list item: an acceptance written as a
 * bulleted list is a single criterion in several parts, and dropping the parts
 * is the bug this exists to fix.
 */
function endsAcceptance(line) {
    return line.trim() === ''
        || /^\s*(?:\*\*)?[A-Z][A-Za-z ]{0,30}:(?:\*\*)/.test(line)
        || /^#{1,6}\s/.test(line);
}

/*
 * `**Status:** done`. NOT part of Prompt 33's contract -- this file introduces
 * it, because a milestone has to be able to say it is finished and the contract
 * gave it nowhere to say so. A sibling of the Acceptance line was chosen over a
 * tick in the heading (`### M3 — title ✅`) so that marking a milestone done
 * never edits the line the id is parsed from: an id that changes when its
 * status changes is an id you cannot resume by.
 *
 * Absent means open. That is the important direction: every PLAN.md written
 * before this file existed has no Status lines at all, and must read as a
 * project with all its work ahead of it rather than one with none.
 */
const STATUS_LINE = /^\s*(?:\*\*)?Status:(?:\*\*)?\s*(.*)$/i;

/** The word that means finished. Compared case-insensitively, trimmed. */
const STATUS_DONE = 'done';

/* ------------------------------------------------------------------ parsing */

/*
 * CRLF is normalised for parsing and the ORIGINAL ending is remembered for
 * writing. A plan edited on Windows that comes back from markMilestoneDone()
 * with half its lines converted would show every line as changed in the pull
 * request, which buries the one line that did change.
 */
function lineEndingOf(markdown) {
    return markdown.includes('\r\n') ? '\r\n' : '\n';
}

function splitLines(markdown) {
    return markdown.replace(/\r\n/g, '\n').split('\n');
}

/** Joined, trimmed of leading and trailing blank lines, inner ones kept. */
function block(lines) {
    const text = lines.join('\n');
    return text.replace(/^\s*\n/, '').replace(/\s+$/, '');
}

/**
 * Parses a PLAN.md.
 *
 * Tolerant on purpose: this returns the structure it can see and leaves the
 * judgement about whether a given milestone is workable to assertResumable().
 *
 * @param {string} markdown contents of PLAN.md
 * @param {{source?: string}} [options] a path, for error messages only
 * @returns {{title: string|null, goal: string, constraints: string,
 *            openQuestions: string, milestones: Array<{
 *              id: string, n: number, title: string, body: string,
 *              acceptance: string|null, done: boolean, status: string|null,
 *              headingLine: number,
 *            }>}}
 */
export function parsePlan(markdown, { source = 'PLAN.md' } = {}) {
    if (typeof markdown !== 'string') {
        throw new PlanError(`${source} could not be read as text`);
    }
    if (markdown.trim() === '') {
        throw new PlanError(
            `${source} is empty. A project needs a plan before a milestone can `
            + 'be resumed -- `forge import` proposes one as a pull request.',
        );
    }
    if (Buffer.byteLength(markdown, 'utf8') > PLAN_MAX_BYTES) {
        throw new PlanError(
            `${source} is larger than ${PLAN_MAX_BYTES} bytes, which is not a plan. `
            + 'Check the --plan path.',
        );
    }

    const lines = splitLines(markdown);

    let title = null;
    let section = null;
    const sectionLines = new Map();
    const milestones = [];
    let current = null;
    /* `## M1` where `### M1` was meant -- collected rather than thrown on, so
     * the message can name every one of them at once. */
    const demoted = [];

    const closeMilestone = () => {
        if (current) {
            current.milestone.body = block(current.body);
            /* Space-joined, because the lines are one hard-wrapped sentence and
             * the only consumer interpolates it into a sentence of its own.
             * Keeping the newlines would put a line break mid-clause in the
             * middle of a numbered rule. */
            if (current.acceptanceLines) {
                const joined = current.acceptanceLines.join(' ').replace(/\s+/g, ' ').trim();
                current.milestone.acceptance = joined === '' ? null : joined;
            }
            milestones.push(current.milestone);
            current = null;
        }
    };

    lines.forEach((line, index) => {
        const milestoneMatch = MILESTONE_HEADING.exec(line);
        if (milestoneMatch) {
            closeMilestone();
            const [, id, digits, rest] = milestoneMatch;
            current = {
                milestone: {
                    id,
                    n: Number(digits),
                    title: rest.trim(),
                    body: '',
                    acceptance: null,
                    status: null,
                    done: false,
                    headingLine: index,
                },
                body: [],
            };
            /* A milestone heading inside Constraints is still a milestone --
             * the section it sits under is the document's business, not this
             * parser's. */
            section = SECTION_MILESTONES;
            return;
        }

        const sectionMatch = SECTION_HEADING.exec(line);
        if (sectionMatch) {
            closeMilestone();
            const name = sectionMatch[1].trim();
            /* The ID only, not the whole heading. "writes M1 — First, M2 —
             * Second as a ## heading" buries the two ids in the titles it
             * happens to have; the ids are what the reader has to go and
             * find. */
            const demotedId = /^(M\d+)\b/.exec(name);
            if (demotedId) {
                demoted.push(demotedId[1]);
            }
            section = name.toLowerCase().replace(/[.:]\s*$/, '');
            if (!sectionLines.has(section)) {
                sectionLines.set(section, []);
            }
            return;
        }

        if (title === null && !current) {
            const titleMatch = TITLE_HEADING.exec(line);
            if (titleMatch) {
                title = titleMatch[1].trim();
                return;
            }
        }

        if (current) {
            const acceptance = ACCEPTANCE_LINE.exec(line);
            if (acceptance && current.milestone.acceptance === null) {
                /* Opened even when the first line is empty -- `**Acceptance:**`
                 * alone on its line with the text under it is legal prose and
                 * is how a long criterion often gets written. */
                current.acceptanceLines = acceptance[1].trim() === ''
                    ? [] : [acceptance[1].trim()];
                current.acceptanceOpen = true;
                current.body.push(line);
                return;
            }
            if (current.acceptanceOpen) {
                if (endsAcceptance(line)) {
                    current.acceptanceOpen = false;
                    /* Falls through, so the line that CLOSED the paragraph is
                     * still offered to the status match below -- `**Status:**`
                     * directly under the acceptance is the shape this file
                     * writes itself. */
                } else {
                    current.acceptanceLines.push(line.trim());
                    current.body.push(line);
                    return;
                }
            }
            const status = STATUS_LINE.exec(line);
            if (status && current.milestone.status === null) {
                current.milestone.status = status[1].trim() || null;
                current.milestone.done =
                    (status[1] || '').trim().toLowerCase() === STATUS_DONE;
            }
            current.body.push(line);
            return;
        }

        if (section && sectionLines.has(section)) {
            sectionLines.get(section).push(line);
        }
    });
    closeMilestone();

    if (demoted.length > 0 && milestones.length === 0) {
        /* Only when NOTHING parsed. A plan with four good `###` milestones and
         * one stray `## M5` is a plan with a typo in it, and refusing to resume
         * M3 over M5's hashes would be this program being unhelpful on
         * purpose -- planWarnings() reports that case instead. */
        throw new PlanError(
            `${source} writes ${demoted.join(', ')} as a "##" heading. Milestones have `
            + 'to be "### M<n> -- <title>" (three hashes) to be addressable by id.',
        );
    }

    if (milestones.length === 0) {
        throw new PlanError(
            `${source} has no milestones. Expected headings like "### M1 -- <title>" `
            + 'under "## Milestones". `forge import` proposes a plan in that shape '
            + 'as a pull request.',
        );
    }

    const duplicates = [...new Set(
        milestones.map((m) => m.id).filter((id, i, all) => all.indexOf(id) !== i),
    )];
    if (duplicates.length > 0) {
        /* Thrown rather than warned: with two M3 headings there is no single M3
         * to resume, and silently taking the first would do work on a milestone
         * the user was not looking at. */
        throw new PlanError(
            `${source} defines ${duplicates.join(', ')} more than once, so there is no `
            + 'one milestone to resume by that id. Give each milestone a distinct id.',
        );
    }

    return {
        title,
        goal: block(sectionLines.get(SECTION_GOAL) ?? []),
        constraints: block(sectionLines.get(SECTION_CONSTRAINTS) ?? []),
        openQuestions: block(sectionLines.get(SECTION_OPEN_QUESTIONS) ?? []),
        milestones,
        /* Kept so planWarnings() can mention them without re-scanning. */
        demotedHeadings: demoted,
    };
}

/**
 * Tidiness findings: true, worth saying, and never a reason to stop.
 *
 * Reported to the operator and recorded in the session log rather than thrown,
 * because none of them stops one milestone from being workable.
 *
 * @returns {string[]}
 */
export function planWarnings(plan) {
    const warnings = [];
    const ids = plan.milestones.map((m) => m.n);

    const sorted = [...ids].sort((a, b) => a - b);
    if (ids.join(',') !== sorted.join(',')) {
        warnings.push(
            `the milestones are out of order (${plan.milestones.map((m) => m.id).join(', ')})`,
        );
    }

    const gaps = [];
    for (let i = 1; i < sorted.length; i += 1) {
        if (sorted[i] - sorted[i - 1] > 1) {
            gaps.push(`M${sorted[i - 1]}->M${sorted[i]}`);
        }
    }
    if (gaps.length > 0) {
        warnings.push(`the milestone numbering skips (${gaps.join(', ')})`);
    }

    const noAcceptance = plan.milestones.filter((m) => !m.acceptance);
    if (noAcceptance.length > 0) {
        warnings.push(
            `${noAcceptance.map((m) => m.id).join(', ')} `
            + `${noAcceptance.length === 1 ? 'has' : 'have'} no Acceptance line`,
        );
    }

    if ((plan.demotedHeadings ?? []).length > 0) {
        warnings.push(
            `${plan.demotedHeadings.join(', ')} is written with two hashes, so it is a `
            + 'section rather than a milestone',
        );
    }

    /* The contract asks for three to six. Said, not enforced: a two-milestone
     * plan is still resumable, and this program is not the author. */
    if (plan.milestones.length < 3) {
        warnings.push(`only ${plan.milestones.length} milestone(s); the plan shape asks for three to six`);
    }

    return warnings;
}

/* --------------------------------------------------------------- addressing */

/*
 * `m3`, `M3`, `3` and `#3` all mean M3. The flag is typed by a human at a shell
 * and the id in the file is capitalised; refusing `--milestone m3` over that
 * would be a refusal nobody learns anything from.
 */
function normaliseId(raw) {
    if (typeof raw !== 'string') {
        return null;
    }
    const match = /^#?\s*[mM]?\s*(\d+)$/.exec(raw.trim());
    return match ? `M${Number(match[1])}` : null;
}

/**
 * The milestone `--milestone` names.
 *
 * @throws {PlanError} naming the ids that DO exist, because the useful part of
 *   "no M7" is the list of what there is instead.
 */
export function milestoneById(plan, raw) {
    const id = normaliseId(raw);
    if (!id) {
        throw new PlanError(
            `"${raw}" is not a milestone id. Ids look like M1, M2, M3 -- this plan has `
            + `${plan.milestones.map((m) => m.id).join(', ')}.`,
        );
    }
    const found = plan.milestones.find((m) => m.id === id);
    if (!found) {
        throw new PlanError(
            `${id} is not in this plan. It has `
            + `${plan.milestones.map((m) => m.id).join(', ')}.`,
        );
    }
    return found;
}

/**
 * The first milestone not marked done, for a run with no `--milestone`.
 *
 * In FILE order, not id order. A plan whose milestones are out of order has
 * them in the order its author wrote them, and that reading is more likely to
 * be what they meant than a numeric sort of the same list.
 *
 * @returns {object|null} null when every milestone is done
 */
export function nextOpenMilestone(plan) {
    return plan.milestones.find((m) => !m.done) ?? null;
}

/**
 * Is this milestone something an agent can actually be set to work on?
 *
 * Separate from parsePlan() so that one unworkable milestone does not make the
 * whole plan unreadable -- a project with a thin M5 can still resume M3.
 *
 * @throws {PlanError}
 */
export function assertResumable(milestone, { source = 'PLAN.md' } = {}) {
    if (milestone.body.trim() === '') {
        throw new PlanError(
            `${milestone.id} in ${source} is an empty milestone -- a heading and nothing `
            + 'under it. Write what it covers before resuming it.',
        );
    }
    if (!milestone.acceptance) {
        throw new PlanError(
            `${milestone.id} in ${source} has no "**Acceptance:**" line, so there is no `
            + 'way to tell when it is finished. Add one before resuming it.',
        );
    }
    if (milestone.done) {
        throw new PlanError(
            `${milestone.id} in ${source} is already marked done. Resume a later `
            + 'milestone, or remove its Status line to reopen it.',
        );
    }
    return milestone;
}

/* ---------------------------------------------------------------- rewriting */

/** @returns {{markdown: string, changed: boolean}} */
export function markMilestoneDone(markdown, rawId, options = {}) {
    return markMilestoneStatus(markdown, rawId, STATUS_DONE, options);
}

/**
 * Marks one milestone with a status, returning the whole document.
 *
 * Everything else is preserved byte for byte, including the file's own line
 * endings: this edits somebody's file and it arrives in a pull request they
 * read, so a rewrite that reformatted the document would bury the one line
 * that changed. Idempotent -- the same status twice adds no second line.
 *
 * ANY status, not just `done`, because a session that did three quarters of a
 * milestone has to be able to say so. `done` from a session whose own verdict
 * was false is the one way this machinery could lie to the next session, and
 * leaving the status ABSENT is not the alternative: absent means untouched, so
 * a milestone somebody spent a session and real money on would read as work
 * nobody had started.
 *
 * @param {string} markdown
 * @param {string} rawId
 * @param {string} status
 * @returns {{markdown: string, changed: boolean}}
 */
export function markMilestoneStatus(markdown, rawId, status, { source = 'PLAN.md' } = {}) {
    if (typeof status !== 'string' || status.trim() === '') {
        throw new PlanError('a milestone status needs a word -- "done", or what is left to do');
    }
    const wanted = status.trim();

    const plan = parsePlan(markdown, { source });
    const milestone = milestoneById(plan, rawId);
    if (milestone.status !== null && milestone.status === wanted) {
        return { markdown, changed: false };
    }

    const eol = lineEndingOf(markdown);
    const lines = splitLines(markdown);
    const statusText = `**Status:** ${wanted}`;

    /* An existing Status line that says something else ("in progress") is
     * REPLACED rather than added to, so a milestone never carries two. */
    if (milestone.status !== null) {
        for (let i = milestone.headingLine + 1; i < lines.length; i += 1) {
            if (MILESTONE_HEADING.test(lines[i]) || SECTION_HEADING.test(lines[i])) {
                break;
            }
            if (STATUS_LINE.test(lines[i])) {
                lines[i] = statusText;
                return { markdown: lines.join(eol), changed: true };
            }
        }
    }

    /*
     * Inserted directly after the Acceptance line when there is one, so the two
     * facts about a milestone's completion sit together; otherwise directly
     * after the heading. Appending at the end of the body would put it after
     * whatever sub-list the milestone has, where it reads as a note about the
     * last bullet rather than about the milestone.
     */
    let insertAt = milestone.headingLine + 1;
    for (let i = milestone.headingLine + 1; i < lines.length; i += 1) {
        if (MILESTONE_HEADING.test(lines[i]) || SECTION_HEADING.test(lines[i])) {
            break;
        }
        if (ACCEPTANCE_LINE.test(lines[i])) {
            /* PAST THE WHOLE PARAGRAPH, not past its first line. The acceptance
             * is hard-wrapped, so `i + 1` spliced `**Status:** done` into the
             * middle of the sentence -- leaving a plan whose criterion reads
             * "...recorded in the project / **Status:** done / memory as a
             * hardware finding...", which is both unreadable and no longer
             * parses as one acceptance. */
            insertAt = i + 1;
            while (insertAt < lines.length && !endsAcceptance(lines[insertAt])) {
                insertAt += 1;
            }
            break;
        }
    }

    lines.splice(insertAt, 0, statusText);
    return { markdown: lines.join(eol), changed: true };
}

/* Turning a parsed plan into prose for an agent is a different job -- choosing
 * what a session is allowed to see -- and lives in forge/studio-instructions.js. */
