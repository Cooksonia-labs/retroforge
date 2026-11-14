/*
 * finish.js -- the three steps between "it compiles" and "here is your zip".
 *
 * Split out of run.js so that file stays under the repo's 500-line limit, and
 * because these steps are their own phase: run.js decides whether there IS a
 * game, this decides whether the game is shippable. Identical for a forge and
 * a remix.
 *
 * Each step fails the run rather than warning. A game with no description is a
 * zip nobody can describe to anybody; a game with no icon is a blank tile in
 * the Homebrew Channel; a packaging failure means there is no artefact at all.
 * None of those is a success with a caveat.
 *
 * `fail(reason)` is supplied by run.js and does both halves of a failure --
 * writes the summary into forge-log.md with that run's counts and cost, then
 * throws. Those numbers live in run.js, so the bookkeeping stays there and
 * this file only decides what counts as wrong.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { ForgeError } from './errors.js';
/*
 * THE ZIP NAME FROM server/games.js RATHER THAN A FOURTH COPY OF THE RULE.
 *
 * This fallback used to spell the rule out -- `(target === 'wii' || target ===
 * 'gc') ? '-sd' : `-${target}`` -- and that was the third implementation of
 * "one zip per game" in the repo. Prompt 46 gave the GameCube its own suffix,
 * which made this copy wrong the moment it was written: a gc game would have
 * been told to look for a -sd.zip that nothing writes any more.
 *
 * server/games.js owns the map, the download route reads it, and
 * test/server/games.test.js pins every row of it to the route's own suffixes.
 * forge/cli.js already imports from server/, so this is an established seam
 * rather than a new one.
 */
import { packageName } from '../server/games.js';
import { gameTreePathFor } from './game-json.js';
import { capturePreview } from './preview.js';
import {
    VERDICT_INCONCLUSIVE,
    VERDICT_PROBLEMS,
    buildReviewInstructions,
    buildRevisionInstructions,
    extractParagraph,
    parseVerdict,
} from './review.js';

/**
 * @param {{
 *   repoRoot: string, gameDir: string, gameDirRelative: string,
 *   slug: string, title: string, logPath: string,
 *   lastResultWasError: boolean,
 *   deps: object, say: (line: string) => void, log: object,
 *   fail: (reason: string) => never,
 * }} input
 * @returns {{zipPath: string, descriptionWords: number}}
 */
export function finishGame({
    repoRoot, gameDir, gameDirRelative, slug, title, logPath,
    lastResultWasError, prompt, conduct, deps, say, log, fail, target = null,
    targets = null,
}) {
    /*
     * The consoles to package for. `targets` since Prompt 46; `target` alone
     * for every caller written when a game had exactly one, which is why the
     * fallback is a list of one rather than an error.
     */
    const packageTargets = targets ?? (target ? [target] : [null]);
    /*
     * The player-facing paragraph, required rather than nice-to-have.
     *
     * Checked AFTER the build rather than after each invocation, because an
     * invocation that runs out of budget or hits a usage limit skips it -- it
     * is the last thing the agent is asked to do, so it is the first thing a
     * truncated run never reaches. Checking here gives the repair invocation,
     * which is told to look for it, a chance to write it first.
     */
    const descriptionPath = join(gameDir, 'description.md');
    const description = existsSync(descriptionPath)
        ? readFileSync(descriptionPath, 'utf8')
        : null;

    if (description === null || description.trim() === '') {
        /*
         * Name the likely cause rather than implying the agent simply forgot.
         * A live run hit a session limit after 13 turns -- enough edits that
         * the build passed, but it never reached the description -- and a
         * message that only said "no description" would send somebody looking
         * at the wrong thing entirely.
         */
        const cutOff = lastResultWasError
            ? ' The last invocation reported an error, so it was probably cut off ' +
              'before it got there rather than skipping it -- check the log for a ' +
              'usage or session limit, then re-run with --force.'
            : '';
        fail(
            `the game built, but ${gameDirRelative}/description.md is ` +
            `${description === null ? 'missing' : 'empty'}. Every forged game carries ` +
            'one paragraph of player-facing prose, and the agent is asked for it in ' +
            'both its system prompt and its instructions. Nothing is packaged without ' +
            `it.${cutOff} The agent's replies are in ${logPath}.`,
        );
    }

    say(`forge: description.md -- ${description.trim().split(/\s+/).length} words`);

    /*
     * Prompt 20: look at it before shipping it.
     *
     * Placed here -- after the description, before the icon -- because it needs
     * a built DOL and because a revision would invalidate the icon and the zip
     * if it ran later.
     */
    const review = reviewAndMaybeRevise({
        repoRoot, gameDir, slug, title, prompt, conduct, deps, say, log, target,
    });

    /* The icon is generated from the TITLE, which is why the template's own
     * icon.png is never copied: it would be the wrong game's. */
    say('forge: scripts/make-icon.sh');
    const iconStarted = deps.now();
    const icon = deps.runIcon({ gameDir, title, repoRoot });
    log.script({
        name: 'scripts/make-icon.sh',
        argv: icon.argv,
        ok: icon.ok,
        durationMs: deps.now() - iconStarted,
        output: icon.output,
    });
    if (!icon.ok) {
        fail(`make-icon.sh failed, so the game has no icon to package:\n${icon.output}`);
    }

    /*
     * ONE PACKAGE PER CONSOLE, which is what the creator actually downloads.
     *
     * `target` as well as the directory: the packager has to look in the path
     * the BUILD wrote to, and those differ per console. The DIRECTORY differs
     * too since Prompt 46 -- the primary console's tree is the game root and
     * every other one is a subdirectory -- so gameTreePathFor decides it
     * rather than this loop.
     *
     * A FAILURE HERE IS STILL FATAL, for every console rather than only the
     * first. A game that packaged for two of three and reported success would
     * put a download on its page that 404s, which is the shape of wrong this
     * repo keeps finding: built, recorded, and hollow.
     */
    const zipPaths = new Map();
    for (const one of packageTargets) {
        if (packageTargets.length > 1) {
            say(`forge: scripts/package-sd.sh (${one})`);
        } else {
            say('forge: scripts/package-sd.sh');
        }
        const packageStarted = deps.now();
        const packaged = deps.runPackage({
            gameDir: gameTreePathFor(gameDir, one, packageTargets),
            repoRoot,
            target: one,
        });
        log.script({
            name: 'scripts/package-sd.sh',
            argv: packaged.argv,
            ok: packaged.ok,
            durationMs: deps.now() - packageStarted,
            output: packaged.output,
        });
        if (!packaged.ok) {
            fail(`package-sd.sh failed for ${one}, so there is no zip:\n${packaged.output}`);
        }
        zipPaths.set(one, packaged.zipPath
            ?? join(repoRoot, 'dist', packageName(slug, one)));
    }
    const packaged = { zipPath: zipPaths.get(packageTargets[0]) };

    /*
     * THE FALLBACK KNOWS ABOUT THE TARGET, and that one word is a real bug fix.
     *
     * It was `packaged.zipPath ?? join(repoRoot, 'dist', `${slug}-sd.zip`)`.
     * The PlayStation package is `<slug>-ps1.zip` -- "sd" would contradict the
     * download button, which says "disc image" -- so runPackage's regex, which
     * only knew `-sd.zip`, returned null and this `??` confidently supplied a
     * path that was never written. The run succeeded, the zip was there, and
     * the ONE LINE telling anybody where it was pointed at nothing.
     *
     * NO existsSync HERE, deliberately, and that was tried first. runPackage is
     * an injected dep -- the whole point of this function being testable -- and
     * every test double returns output text without writing a file, so a
     * filesystem check in this function failed 44 tests that were not wrong
     * about anything. The check belongs in the PRODUCTION runPackage in
     * forge/cli.js, which is the code that actually wrote the file; it is there.
     */
    const zipPath = packaged.zipPath;

    return {
        zipPath,
        /* Every console's package, which the game page needs a row each for.
         * `zipPath` stays the primary's so the one-line "forge: wrote ..."
         * and every existing caller keep working. */
        zipPaths,
        descriptionWords: description.trim().split(/\s+/).length,
        review,
    };
}

/**
 * Capture, review, and at most one revise-and-rebuild pass.
 *
 * NOTHING IN HERE FAILS THE RUN, and that is the design rather than an
 * oversight. Every other step in this file refuses: a game with no description
 * cannot be described to anybody, a game with no icon is a blank tile. A
 * verdict is different in kind -- it is one model's opinion of three stills
 * from a twelve-second unattended boot, and refusing to package over it would
 * throw away a compiled, described, packageable game on the strength of a
 * sentence about a title screen. So the verdict is attached to the game and the
 * game ships, which is what `fail` is deliberately NOT called for below.
 *
 * It returns what happened so `forge review` can print it and so the caller can
 * report it, rather than leaving the log as the only record.
 *
 * @returns {{verdict: string, paragraph: string, frames: string[], captured: boolean,
 *            revised: boolean, costUsd: number, tokens: number|null}}
 */
export function reviewAndMaybeRevise({
    repoRoot, gameDir, slug, title, prompt, conduct, deps, say, log,
    frames: givenFrames = null, target = null,
}) {
    const outcome = {
        verdict: 'none', paragraph: '', frames: [], captured: false, revised: false,
        costUsd: 0,
        /* Null until measured, like everywhere else: zero tokens is a
         * measurement, and a review that could not be run made none. */
        tokens: null,
    };

    /*
     * `forge review <slug> <png>` supplies its own frames -- a human captured
     * them in the GUI, which on this machine is the only way they exist at all.
     * An automatic run has to go and take them.
     */
    let frames = givenFrames ?? [];
    let captureDetail = 'supplied by hand';

    if (givenFrames === null) {
        say('forge: scripts/preview.sh');
        const capture = capturePreview({ gameDir, repoRoot, deps });
        frames = capture.frames;
        captureDetail = capture.detail;
        outcome.captured = capture.captured;

        if (!capture.captured) {
            /*
             * Recorded, not swallowed. "Headless capture does not work on this
             * OS" is a fact about the machine, and a log with no review entry
             * at all would read as though a review had passed.
             */
            say(`forge: no preview -- ${capture.reason}`);
            log.review({
                label: 'self-review (skipped)',
                frames: [],
                verdict: 'not reviewed',
                captureDetail: capture.detail,
                paragraph:
                    'No screenshots were captured, so the game was not reviewed. '
                    + `Reason: ${capture.detail}\n\n`
                    + 'To review it by hand, open the DOL in Dolphin, take a screenshot, and '
                    + `run \`node forge/cli.js review ${slug} <screenshot.png>\`.`,
            });
            outcome.verdict = 'not reviewed';
            outcome.paragraph = capture.detail;
            return outcome;
        }
        say(`forge: ${frames.length} preview frame(s)`);
    }

    outcome.frames = frames;
    outcome.captured = frames.length > 0;

    const first = askReviewer({ gameDir, prompt, title, frames, deps, say, log });
    outcome.costUsd += first.costUsd;
    if (typeof first?.tokens === 'number') {
        outcome.tokens = (outcome.tokens ?? 0) + first.tokens;
    }
    outcome.verdict = first.verdict;
    outcome.paragraph = first.paragraph;
    log.review({
        frames,
        verdict: first.verdict,
        paragraph: first.paragraph,
        captureDetail,
        durationMs: first.durationMs,
        costUsd: first.costUsd,
    });

    if (first.verdict !== VERDICT_PROBLEMS) {
        if (first.verdict === VERDICT_INCONCLUSIVE) {
            /* Said out loud: a reply with no verdict token is not approval, and
             * the one thing that must not happen is for it to pass silently. */
            say('forge: note -- the reviewer returned no verdict; treating it as inconclusive');
        }
        return outcome;
    }

    if (typeof deps.runClaude !== 'function') {
        /*
         * `forge review` by hand: it looks and reports, it does not rewrite the
         * game. Said explicitly rather than left to fall into the catch below,
         * where it would have surfaced as "deps.runClaude is not a function" --
         * a stack-trace detail standing in for a deliberate design choice.
         */
        say('forge: the reviewer found something; `forge review` reports but does not revise');
        log.review({
            label: 'revision (not attempted)',
            verdict: first.verdict,
            captureDetail,
            paragraph:
                'This review was invoked by hand with `forge review`, which looks and '
                + 'reports rather than editing the game. To have the agent act on this, '
                + 're-forge with --force, or make the change yourself.',
        });
        return outcome;
    }

    /*
     * ONE pass, exactly as the prompt specifies. The fixer gets the written
     * verdict rather than the images: the finding is what it needs to act on,
     * and this way the revision behaves identically on the headless and Agent
     * SDK paths -- on the latter it also stays inside the jail, because it goes
     * back through the same runClaude the forging used.
     */
    say('forge: the reviewer found something -- one revision pass');
    const revisionStarted = deps.now();
    let revision;
    try {
        revision = deps.runClaude({
            cwd: gameDir,
            instructions: buildRevisionInstructions({
                prompt, slug, paragraph: first.paragraph, frames, conduct: conduct ?? '',
            }),
            repoRoot,
        });
    } catch (error) {
        /* A revision that could not even be run leaves the reviewed game
         * exactly as it was, which is still shippable. */
        say(`forge: the revision could not be run (${error.message}); shipping as reviewed`);
        log.review({
            label: 'revision (not run)',
            verdict: first.verdict,
            captureDetail,
            paragraph: `The revision invocation could not be run: ${error.message}`,
        });
        return outcome;
    }
    outcome.costUsd += revision.costUsd ?? 0;
    if (typeof revision?.tokens === 'number') {
        outcome.tokens = (outcome.tokens ?? 0) + revision.tokens;
    }
    log.claude({
        label: 'revision after self-review',
        via: deps.runnerLabel ?? 'claude -p',
        argv: revision.argv,
        cwd: gameDir,
        instructions: '(see the revision instructions above)',
        result: revision,
        durationMs: deps.now() - revisionStarted,
    });

    say('forge: toolchain/build.sh (after revision)');
    const rebuildStarted = deps.now();
    const rebuild = deps.runBuild({ gameDir, repoRoot, target });
    log.build({
        attempt: 'after revision',
        ok: rebuild.ok,
        durationMs: deps.now() - rebuildStarted,
        output: rebuild.output,
        artifactPath: rebuild.artifactPath,
    });

    if (!rebuild.ok) {
        /*
         * THE DANGEROUS CASE, and the reason the revision is not just "one more
         * repair". The game compiled BEFORE the revision; it does not now. The
         * DOL on disk is whatever the failed build left, so the honest thing is
         * to say the revision broke it and that the shipped artefact is the
         * pre-revision one only if the build output survived -- which it may
         * not have. Reported loudly rather than quietly packaged.
         */
        say('forge: WARNING -- the revision broke the build; see the log');
        log.review({
            label: 'revision outcome',
            verdict: 'revision broke the build',
            captureDetail,
            paragraph:
                'The game compiled before the revision and does not compile after it. '
                + 'Nothing has been reverted -- the revision is still on disk. Review the '
                + 'diff and either fix it or discard it, then re-run with --force.',
        });
        outcome.revised = true;
        outcome.verdict = 'revision broke the build';
        return outcome;
    }

    outcome.revised = true;

    /* Re-reviewed once, so the log says whether the fix worked rather than
     * whether it was attempted. */
    const second = askReviewer({
        gameDir, prompt, title, frames, deps, say, log, label: 'self-review (after revision)',
    });
    outcome.costUsd += second.costUsd;
    if (typeof second?.tokens === 'number') {
        outcome.tokens = (outcome.tokens ?? 0) + second.tokens;
    }
    outcome.verdict = second.verdict;
    outcome.paragraph = second.paragraph;
    log.review({
        label: 'self-review (after revision)',
        frames,
        verdict: second.verdict,
        paragraph: second.paragraph,
        captureDetail,
        durationMs: second.durationMs,
        costUsd: second.costUsd,
    });

    return outcome;
}

/* One read-only look at the frames. */
function askReviewer({ gameDir, prompt, title, frames, deps, say, label = 'self-review' }) {
    const started = deps.now();
    say(`forge: ${label}`);
    try {
        const result = deps.runReview({
            cwd: gameDir,
            instructions: buildReviewInstructions({ prompt, title, frames }),
        });
        return {
            verdict: parseVerdict(result.text),
            paragraph: extractParagraph(result.text),
            costUsd: result.costUsd ?? 0,
            tokens: typeof result.tokens === 'number' ? result.tokens : null,
            durationMs: deps.now() - started,
        };
    } catch (error) {
        /*
         * A reviewer that could not run is inconclusive, not approving. The
         * distinction matters: this is the only step whose failure mode could
         * otherwise be read as a pass.
         */
        return {
            verdict: VERDICT_INCONCLUSIVE,
            paragraph: `The reviewer could not be run: ${error.message}`,
            costUsd: 0,
            tokens: null,
            durationMs: deps.now() - started,
        };
    }
}
