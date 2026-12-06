/*
 * `forge verify --hardware <slug>` -- the six-point on-device checklist, and
 * the only thing in this repository that may write `hardwareTested`.
 *
 * NOT scripts/verify.sh, AND THE NAMES ARE CLOSE ENOUGH TO MATTER. That one
 * takes a game directory and a target and checks the ARTIFACT: the bytes, the
 * headers, and -- for four consoles -- whether an emulator boots it. It is a
 * machine checking a machine's output and it runs in CI.
 *
 * This is a person reporting what happened in front of a television. Nothing
 * here parses a file or launches anything; it asks six questions and writes
 * down the answers. The two are not alternatives and neither subsumes the
 * other: `verify.sh` can pass on a game that is unplayable, and this can pass
 * on a game whose `.dol` nobody ever header-checked.
 *
 * WHY THE CHECKLIST LIVES HERE AS DATA. docs/HARDWARE.md prints the same six
 * points for somebody to read before they start, so there are two copies of
 * one fact -- the thing this repository keeps getting bitten by. This module
 * is the source and test/docs/hardware-doc.test.js holds the document against
 * it, the same arrangement as install.js's `needs` strings and the packager's
 * `zip_root`. Edit the list here; the document's test will tell you it is now
 * wrong.
 *
 * A STAMP MEANS ALL SIX PASSED, and a "no" refuses to write one rather than
 * recording a partial. That is not strictness for its own sake: the gallery
 * turns the stamp into a "Hardware verified" badge with no gradations, so a
 * record that stored "four of six" would be displayed as a full pass by the
 * only consumer it has. A failure is still the useful outcome -- the command
 * says which point failed and tells the operator where to write it down --
 * but it is not a verification and must not be stored as one.
 */

import { createInterface } from 'node:readline/promises';
import { join } from 'node:path';

import { ForgeError } from './errors.js';
import { readGameJson, writeGameJson } from './game-json.js';

/*
 * The six points, in order. `title` is the bolded phrase docs/HARDWARE.md
 * uses, so the document and this list are comparable; `question` is what the
 * operator is actually asked.
 *
 * ORDER IS LOAD-BEARING, mildly: boot before anything, and the ten-minute
 * soak before the power-off, because you cannot safely power off a thing that
 * never started and the soak is what gives the save something to be corrupted
 * by.
 */
export const CHECKLIST = Object.freeze([
    Object.freeze({
        id: 'boots',
        title: 'It boots',
        question: 'Did it reach the game\'s first frame (not the loader\'s menu)?',
    }),
    Object.freeze({
        id: 'title-readable',
        title: 'The title is readable on a real TV',
        question: 'Is the title readable on the television -- not a monitor, not an emulator?',
    }),
    Object.freeze({
        id: 'input',
        title: 'Input feels right',
        question: 'Does the input feel right -- latency, deadzone, actually usable?',
    }),
    Object.freeze({
        id: 'audio',
        title: 'Audio plays',
        question: 'Do both music and sound effects play through the console\'s own output?',
    }),
    Object.freeze({
        id: 'ten-minutes',
        title: 'Ten minutes without a crash',
        question: 'Did it run ten minutes without crashing, hanging or glitching out?',
    }),
    Object.freeze({
        id: 'power-off',
        title: 'It powers off safely',
        question: 'Did it power off cleanly -- no corrupted save, no card needing a reformat?',
    }),
]);

/** `yes`/`y` is a pass; `no`/`n` is a fail; anything else is neither. */
export function readAnswer(raw) {
    const text = String(raw ?? '').trim().toLowerCase();
    if (text === 'yes' || text === 'y') return true;
    if (text === 'no' || text === 'n') return false;
    return null;
}

/**
 * The verdict, as a pure function of the answers -- so the decision is
 * testable without a terminal.
 *
 * Returns `{ passed, failed }` where `failed` names the points that did not
 * pass, in checklist order. A missing answer counts as NOT passed: an
 * unanswered question is not a yes, and defaulting it either way is the kind
 * of quiet assumption a badge should never rest on.
 */
export function verdictFor(answers) {
    const failed = CHECKLIST.filter((point) => answers[point.id] !== true).map((p) => p.id);
    return { passed: failed.length === 0, failed };
}

/**
 * Stamp a game's record. The ONLY writer of `hardwareTested`.
 *
 * `now` and the device are passed in rather than read from the clock and the
 * environment, because a stamp is evidence and evidence with an invented
 * timestamp is worse than none.
 */
export function stampGame({ repoRoot, slug, device, now }) {
    const dir = join(repoRoot, 'games', slug);
    const { record, error } = readGameJson(dir);

    if (error) {
        throw new ForgeError(`games/${slug}/game.json could not be read: ${error}`);
    }
    if (!record) {
        throw new ForgeError(
            `no such game: ${slug}. \`node forge/cli.js list\` shows what there is.`,
        );
    }

    /*
     * The whole record is spread back, which is what every other rewrite in
     * this repository does and for the reason game-json.js's note on
     * `hardwareTested` gives: the field survives a write only because the old
     * value arrives as a named argument. Here the field is the one being
     * changed, so the spread matters for everything ELSE -- a stamp that
     * dropped the game's cost or its owner would be a worse bug than the one
     * it fixed.
     */
    const stamped = writeGameJson({
        ...record,
        dir,
        createdAt: record.createdAt,
        hardwareTested: {
            device,
            // Date only. A hardware test is an evening, not an instant, and a
            // time-of-day would imply a precision nobody recorded.
            date: now.toISOString().slice(0, 10),
        },
    });

    return stamped;
}

/**
 * The default question-asker: one readline interface for the whole walk.
 *
 * INJECTED AS A FUNCTION RATHER THAN AS STREAMS, which the tests forced and
 * which is the better shape regardless. Passing fake `input`/`output` streams
 * does not work: readline drains its input eagerly, so a finite stream --
 * which is what any fixture is -- closes the interface after the buffered
 * lines are delivered and every later `question()` throws
 * ERR_USE_AFTER_CLOSE. The walk asks seven questions, so it died on the
 * seventh with five tests red.
 *
 * Making the SEAM the act of asking, rather than the pipes underneath it,
 * means this module's subject -- the conversation and what it decides -- is
 * testable with a queue, and readline appears exactly once, here.
 */
export function readlineAsker({ input = process.stdin, output = process.stdout } = {}) {
    const rl = createInterface({ input, output });
    return {
        ask: (question) => rl.question(question),
        close: () => rl.close(),
    };
}

/**
 * Walk the checklist interactively and stamp on a clean sweep.
 *
 * Every dependency is injectable so the whole walk is testable with no
 * terminal: `asker` does the asking, `output` takes the narration, `now` is a
 * Date, and `isTty` can be forced.
 */
export async function verifyHardware({
    repoRoot,
    slug,
    input = process.stdin,
    output = process.stdout,
    now = new Date(),
    isTty = undefined,
    asker = undefined,
} = {}) {
    if (!slug) {
        throw new ForgeError('verify --hardware needs a game slug: forge verify --hardware <slug>');
    }

    /*
     * The game is read BEFORE a single question is asked. Walking somebody
     * through six questions about a television and then telling them the slug
     * was wrong is the kind of thing that only happens once before they stop
     * using the command.
     */
    const dir = join(repoRoot, 'games', slug);
    const { record, error } = readGameJson(dir);
    if (error) {
        throw new ForgeError(`games/${slug}/game.json could not be read: ${error}`);
    }
    if (!record) {
        throw new ForgeError(
            `no such game: ${slug}. \`node forge/cli.js list\` shows what there is.`,
        );
    }

    /*
     * REFUSED ON A NON-TTY RATHER THAN DEFAULTED, the rule Prompt 45's
     * `forge install` established and the reason it established it: there is
     * nobody there to answer, so every available default is a lie. Defaulting
     * to yes stamps a hardware test that never happened; defaulting to no
     * throws away a real one. `--yes` is deliberately NOT offered here, which
     * is the difference from `forge install`: that flag means "I accept the
     * risk of this write", and no flag can mean "I watched the game run".
     */
    const tty = isTty ?? Boolean(input.isTTY);
    if (!tty) {
        throw new ForgeError(
            'verify --hardware has to be run in an interactive terminal: it is a '
            + 'person reporting what they saw on a real console, and there is no flag '
            + 'that can stand in for having watched it. Nothing was written.',
        );
    }

    const write = (line) => output.write(`${line}\n`);

    write('');
    write(`  ${record.title ?? slug} -- ${slug}`);
    write(`  consoles: ${(record.targets ?? []).join(', ') || '(none recorded)'}`);
    if (record.hardwareTested) {
        write(`  already stamped: ${record.hardwareTested.device} `
            + `on ${record.hardwareTested.date} -- answering again replaces it`);
    }
    write('');
    write('  Six questions. Answer yes or no; anything else asks again.');
    write('  A single no means no stamp, which is the honest outcome.');
    write('');

    const session = asker ?? readlineAsker({ input, output });
    const answers = {};
    try {
        for (const [index, point] of CHECKLIST.entries()) {
            let answer = null;
            while (answer === null) {
                /* eslint-disable-next-line no-await-in-loop */
                const raw = await session.ask(`  ${index + 1}/6  ${point.question} `);
                answer = readAnswer(raw);
                if (answer === null) write('        yes or no, please.');
            }
            answers[point.id] = answer;
        }

        const { passed, failed } = verdictFor(answers);

        if (!passed) {
            const names = failed
                .map((id) => CHECKLIST.find((p) => p.id === id).title)
                .join('; ');
            write('');
            write(`  NOT STAMPED. These did not pass: ${names}`);
            write('  That is the useful outcome -- it is the first thing anybody has');
            write('  learned about this game on real hardware. Write it down in');
            write('  docs/followups/ so the next session can act on it.');
            write('');
            return { stamped: false, failed, record };
        }

        /*
         * The device is asked for LAST, after six passes, because it is the
         * one answer that is only worth collecting once the rest succeeded --
         * and because it is free text, so asking for it first trains somebody
         * to hit return through the questions that matter.
         */
        let device = '';
        while (device === '') {
            /* eslint-disable-next-line no-await-in-loop */
            const raw = await session.ask(
                '  Which machine was it? (e.g. "Wii RVL-001, softmodded") ',
            );
            device = String(raw ?? '').trim();
            if (device === '') write('        A stamp without a device cannot say what was tested.');
        }

        const stamped = stampGame({ repoRoot, slug, device, now });
        write('');
        write(`  STAMPED: ${stamped.hardwareTested.device} on ${stamped.hardwareTested.date}`);
        /*
         * BOTH HALVES, and the order they arrived in is why this comment
         * exists. An earlier commit on this branch printed the gallery
         * sentence before the badge was built -- a command telling somebody
         * their work is visible somewhere it is not, which is the same class
         * of error as an install sentence for the wrong console. It said only
         * the file until public/app.js could keep the promise. It now can:
         * `hardwareBadge` renders from the stamp's own fields.
         */
        write(`  Written to games/${slug}/game.json.`);
        write('  The gallery shows a "Hardware verified" badge for this game,');
        write('  with the machine and the date on hover.');
        write('');
        return { stamped: true, failed: [], record: stamped };
    } finally {
        session.close();
    }
}
