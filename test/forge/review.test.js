/*
 * The self-review: the verdict, and what forge does about it.
 *
 * THE FAILURE MODE THIS FILE EXISTS FOR is a review that silently passes. A
 * reviewer that errored, timed out, or answered without a verdict must NOT be
 * read as approval -- "the model did not answer" and "the model said yes" are
 * different facts, and only one of them means the game was looked at. Every
 * test below that pins `inconclusive` is pinning that distinction.
 *
 * The second is a revise pass that runs twice, or none. The prompt says one.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createLog } from '../../forge/log.js';
import { reviewAndMaybeRevise } from '../../forge/finish.js';
import {
    REVIEW_QUESTION,
    VERDICT_INCONCLUSIVE,
    VERDICT_MATCHES,
    VERDICT_PROBLEMS,
    buildReviewInstructions,
    buildRevisionInstructions,
    extractParagraph,
    parseVerdict,
} from '../../forge/review.js';

/* ---------------------------------------------------------------- the parser */

test('a verdict is read from the required token, and nothing else', () => {
    assert.equal(parseVerdict('Looks good.\nVERDICT: matches'), VERDICT_MATCHES);
    assert.equal(parseVerdict('The title is clipped.\nVERDICT: problems'), VERDICT_PROBLEMS);
    assert.equal(parseVerdict('  verdict: MATCHES  '), VERDICT_MATCHES);
});

test('a reply with no token is INCONCLUSIVE, never a pass', () => {
    /*
     * The load-bearing assertion in this file. Deciding to spend a rebuild on
     * the sentiment of a paragraph is the same mistake as matching usage limits
     * with a regex, which this repo made twice -- and the dangerous direction
     * is the one where silence reads as approval.
     */
    for (const text of [
        '', '   ', undefined, null,
        'Everything looks fine to me.',
        'This is great, no problems at all!',
        'I think there may be problems with the title.',
        'VERDICT: unclear',
        'VERDICT:',
    ]) {
        assert.equal(parseVerdict(text), VERDICT_INCONCLUSIVE,
            `${JSON.stringify(text)} must not count as a verdict`);
    }
});

test('the LAST token wins, so a reply that reasons aloud lands on its conclusion', () => {
    const text = [
        'At first I thought this was wrong.',
        'VERDICT: problems',
        'But looking again at frame-2, the title is complete.',
        'VERDICT: matches',
    ].join('\n');
    assert.equal(parseVerdict(text), VERDICT_MATCHES);
});

test('a token mentioned mid-sentence does not count', () => {
    /* `^...$` anchored: the instructions ask for it on its own line. Without
     * the anchor, a reply explaining the format would verdict itself. */
    assert.equal(
        parseVerdict('I would answer with VERDICT: problems if the title were clipped.'),
        VERDICT_INCONCLUSIVE,
    );
});

test('the paragraph is the prose without the verdict line', () => {
    const paragraph = extractParagraph('frame-2 shows a clipped title.\nVERDICT: problems');
    assert.equal(paragraph, 'frame-2 shows a clipped title.');
    assert.ok(!paragraph.includes('VERDICT'));
});

/* ---------------------------------------------------------- the instructions */

test('the question is asked verbatim, and the frames are named', () => {
    const text = buildReviewInstructions({
        prompt: 'a lone diver dodges jellyfish',
        title: 'LONE DIVER',
        frames: ['/g/preview/frame-1.png', '/g/preview/frame-2.png'],
    });
    assert.ok(text.includes(REVIEW_QUESTION), 'the prompt\'s own question must be asked');
    assert.match(text, /a lone diver dodges jellyfish/);
    assert.match(text, /LONE DIVER/);
    assert.match(text, /frame-1\.png/);
    assert.match(text, /frame-2\.png/);
    assert.match(text, /VERDICT: matches/);
    assert.match(text, /VERDICT: problems/);
});

test('the reviewer is told the capture was unattended, or it reports the method as a bug', () => {
    /*
     * A twelve-second boot with no controller input shows a title screen. A
     * reviewer not told that will correctly observe "no player visible" and
     * forge will then spend a rebuild trying to fix the capture method.
     */
    const text = buildReviewInstructions({ prompt: 'p', title: 'T', frames: ['/g/f.png'] });
    assert.match(text, /no\s+controller input/i);
    assert.match(text, /absence of a visible player/i);
    assert.match(text, /Nobody has played this game/i);
});

test('the revision gets the verdict prose, not the pixels', () => {
    /* So it behaves the same on both agent paths, and on the SDK path stays
     * inside the jail. */
    const text = buildRevisionInstructions({
        prompt: 'sharks', slug: 'a-game',
        paragraph: 'frame-2 shows the title clipped at both edges.',
        frames: ['/g/preview/frame-2.png'], conduct: '- original content only',
    });
    assert.match(text, /title clipped at both edges/);
    assert.match(text, /original content only/, 'the conduct rules must carry through');
    assert.match(text, /one pass/i);
    assert.match(text, /do not run a build yourself/i);
});

/* ------------------------------------------------------------- the loop */

function harness({ verdicts = ['matches'], rebuildOk = true, withRunClaude = true }) {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'retroforge-review-')));
    test.after(() => rmSync(root, { recursive: true, force: true }));
    const gameDir = join(root, 'games', 'a-game');
    mkdirSync(join(gameDir, 'preview'), { recursive: true });
    const frames = [1, 2, 3].map((i) => {
        const p = join(gameDir, 'preview', `frame-${i}.png`);
        writeFileSync(p, 'png');
        return p;
    });
    writeFileSync(join(gameDir, 'a-game.dol'), 'dol');

    const calls = { review: [], revise: [], rebuild: [], script: [] };
    let tick = 0;
    let reviewIndex = 0;

    const deps = {
        now: () => new Date(Date.UTC(2026, 9, 18, 12, 0, tick++)),
        runnerLabel: 'claude -p',
        runScript: ({ command, args }) => {
            calls.script.push(command);
            return { argv: [command, ...args], ok: true, exitCode: 0, output: frames.join('\n') };
        },
        runReview: ({ instructions }) => {
            const verdict = verdicts[Math.min(reviewIndex, verdicts.length - 1)];
            reviewIndex += 1;
            calls.review.push({ instructions });
            if (verdict === 'throw') {
                throw new Error('the reviewer could not be started');
            }
            return {
                text: verdict === 'none'
                    ? 'I had a look and I am not sure.'
                    : `A paragraph about frame-2.\nVERDICT: ${verdict}`,
                costUsd: 0.02,
            };
        },
        runBuild: () => {
            calls.rebuild.push(1);
            return { ok: rebuildOk, output: rebuildOk ? 'linking ... ok' : 'main.c:1: error', artifactPath: null };
        },
    };
    if (withRunClaude) {
        deps.runClaude = ({ instructions }) => {
            calls.revise.push({ instructions });
            return { argv: ['claude'], exitCode: 0, text: 'shortened the title', costUsd: 0.5, isError: false };
        };
    } else {
        deps.runClaude = null;
    }

    const logPath = join(gameDir, 'forge-log.md');
    writeFileSync(logPath, '# Forge log\n');
    const log = createLog({ path: logPath, now: deps.now });

    const outcome = reviewAndMaybeRevise({
        repoRoot: root, gameDir, slug: 'a-game', title: 'A GAME',
        prompt: 'a lone diver dodges jellyfish', conduct: '- rules',
        deps, say: () => {}, log,
    });

    return { outcome, calls, log: readFileSync(logPath, 'utf8'), frames, gameDir };
}

test('frames are linked relative to the LOG, so the images actually render', () => {
    /*
     * This was wrong first time: the link was guessed from the last two path
     * components, which is right for `preview/frame-1.png` and wrong for a
     * screenshot supplied from anywhere else -- and "anywhere else" is exactly
     * what `forge review <slug> <png>` passes. A broken link in the artefact
     * whose job is to show you the frames.
     */
    const { log, frames, gameDir } = harness({ verdicts: ['matches'] });
    assert.match(log, /!\[frame-1\.png\]\(preview\/frame-1\.png\)/);
    assert.ok(!log.includes(`](${gameDir}`), 'an absolute path is not a working relative link');
    assert.ok(!log.includes('](a-game/preview/'), 'the link must not include the game dir itself');
    assert.equal(frames.length, 3);
});

test('a matching verdict reviews once and revises nothing', () => {
    const { outcome, calls, log } = harness({ verdicts: ['matches'] });
    assert.equal(outcome.verdict, VERDICT_MATCHES);
    assert.equal(calls.review.length, 1);
    assert.equal(calls.revise.length, 0, 'nothing should have been revised');
    assert.equal(calls.rebuild.length, 0);
    assert.match(log, /\*\*Verdict:\*\* MATCHES/);
    assert.match(log, /A paragraph about frame-2/, 'the self-review paragraph must be in the log');
});

test('a problems verdict revises ONCE, rebuilds, and re-reviews', () => {
    /* "One revise-and-rebuild pass", exactly as the prompt words it. */
    const { outcome, calls, log } = harness({ verdicts: ['problems', 'matches'] });

    assert.equal(calls.revise.length, 1, 'exactly one revision');
    assert.equal(calls.rebuild.length, 1, 'exactly one rebuild');
    assert.equal(calls.review.length, 2, 'the fix must be re-reviewed, or the log cannot say it worked');
    assert.equal(outcome.revised, true);
    assert.equal(outcome.verdict, VERDICT_MATCHES, 'the SECOND verdict is the outcome');
    assert.match(calls.revise[0].instructions, /A paragraph about frame-2/);
    assert.match(log, /self-review \(after revision\)/);
});

test('a problems verdict that stays problems does not loop', () => {
    /* The budget is one pass. A second would be a loop with no ceiling. */
    const { outcome, calls } = harness({ verdicts: ['problems', 'problems'] });
    assert.equal(calls.revise.length, 1);
    assert.equal(calls.review.length, 2);
    assert.equal(outcome.verdict, VERDICT_PROBLEMS, 'and it says so rather than hiding it');
});

test('an inconclusive review revises NOTHING and is logged as inconclusive', () => {
    /*
     * Not approval and not a problem: a rebuild spent on an unanswerable
     * question is a rebuild taken from a real one, and a log that said MATCHES
     * would claim the game was looked at and passed.
     */
    const { outcome, calls, log } = harness({ verdicts: ['none'] });
    assert.equal(outcome.verdict, VERDICT_INCONCLUSIVE);
    assert.equal(calls.revise.length, 0);
    assert.match(log, /\*\*Verdict:\*\* INCONCLUSIVE/);
    assert.ok(!/\*\*Verdict:\*\* MATCHES/.test(log), 'silence must not be recorded as a pass');
});

test('a reviewer that cannot be run is inconclusive, not a pass', () => {
    const { outcome, calls, log } = harness({ verdicts: ['throw'] });
    assert.equal(outcome.verdict, VERDICT_INCONCLUSIVE);
    assert.equal(calls.revise.length, 0);
    assert.match(log, /could not be run/);
    assert.ok(!/\*\*Verdict:\*\* MATCHES/.test(log));
});

test('a revision that breaks the build is reported loudly, not quietly packaged', () => {
    /*
     * The dangerous case, and why the revision is not just "one more repair":
     * the game compiled BEFORE the revision and does not after. Nothing is
     * reverted, so the log has to say that plainly.
     */
    const { outcome, calls, log } = harness({ verdicts: ['problems'], rebuildOk: false });
    assert.equal(calls.rebuild.length, 1);
    assert.equal(calls.review.length, 1, 're-reviewing a game that will not compile is pointless');
    assert.match(outcome.verdict, /broke the build/);
    assert.match(log, /does not compile after it/);
    assert.match(log, /Nothing has been reverted/);
});

test('`forge review` reports a problem but does not rewrite the game', () => {
    /* Invoked by hand with no agent wired in: it looks and reports. Said
     * explicitly rather than surfacing as "runClaude is not a function". */
    const { outcome, calls, log } = harness({ verdicts: ['problems'], withRunClaude: false });
    assert.equal(calls.revise.length, 0);
    assert.equal(calls.rebuild.length, 0);
    assert.equal(outcome.verdict, VERDICT_PROBLEMS);
    assert.match(log, /revision \(not attempted\)/);
    assert.match(log, /looks and\s+reports/);
});

test('a run whose capture failed is still reviewed-as-skipped and still ships', () => {
    /*
     * THE CASE THIS MACHINE PRODUCES. A game that could not be photographed is
     * still a game -- refusing to package over it would throw away a compiled,
     * described, packageable game because an emulator would not boot.
     */
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'retroforge-review-skip-')));
    test.after(() => rmSync(root, { recursive: true, force: true }));
    const gameDir = join(root, 'games', 'a-game');
    mkdirSync(gameDir, { recursive: true });
    writeFileSync(join(gameDir, 'a-game.dol'), 'dol');
    const logPath = join(gameDir, 'forge-log.md');
    writeFileSync(logPath, '# Forge log\n');

    let tick = 0;
    let reviewed = 0;
    const log = createLog({ path: logPath, now: () => new Date(Date.UTC(2026, 9, 18, 12, 0, tick++)) });
    const outcome = reviewAndMaybeRevise({
        repoRoot: root, gameDir, slug: 'a-game', title: 'A GAME', prompt: 'p', conduct: '',
        deps: {
            now: () => new Date(Date.UTC(2026, 9, 18, 12, 0, tick++)),
            /* exit 3: Dolphin ran, produced nothing. */
            runScript: ({ command, args }) => ({
                argv: [command, ...args], ok: false, exitCode: 3, output: 'no CORE lines logged',
            }),
            runReview: () => { reviewed += 1; return { text: 'VERDICT: matches' }; },
            runBuild: () => ({ ok: true, output: '' }),
            runClaude: () => ({ text: '' }),
        },
        say: () => {}, log,
    });

    assert.equal(outcome.captured, false);
    assert.equal(outcome.verdict, 'not reviewed');
    assert.equal(reviewed, 0, 'nothing should be reviewed when there is nothing to look at');

    const text = readFileSync(logPath, 'utf8');
    assert.match(text, /self-review \(skipped\)/);
    assert.match(text, /\*\*Verdict:\*\* NOT REVIEWED/);
    assert.ok(!/\*\*Verdict:\*\* MATCHES/.test(text), 'a skipped review must not read as a pass');
    /* And it tells the reader how to do it by hand, which on this machine is
     * the only way it happens at all. */
    assert.match(text, /forge\/cli\.js review a-game/);
});
