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
    lastResultWasError, deps, say, log, fail,
}) {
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

    say('forge: scripts/package-sd.sh');
    const packageStarted = deps.now();
    const packaged = deps.runPackage({ gameDir, repoRoot });
    log.script({
        name: 'scripts/package-sd.sh',
        argv: packaged.argv,
        ok: packaged.ok,
        durationMs: deps.now() - packageStarted,
        output: packaged.output,
    });
    if (!packaged.ok) {
        fail(`package-sd.sh failed, so there is no zip:\n${packaged.output}`);
    }

    return {
        zipPath: packaged.zipPath ?? join(repoRoot, 'dist', `${slug}-sd.zip`),
        descriptionWords: description.trim().split(/\s+/).length,
    };
}
