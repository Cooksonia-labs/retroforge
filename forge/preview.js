/*
 * preview.js -- running scripts/preview.sh and reading its answer.
 *
 * Thin on purpose. All the knowledge about Dolphin's flags, the private user
 * folder, the watchdog and which backends to try lives in the script, where it
 * can be run by hand and where the emulator's own log is on stderr for a human
 * to read. This file only turns the script's exit code into something the
 * pipeline can branch on.
 *
 * THE THREE OUTCOMES ARE KEPT DISTINCT, and that is the whole point of the
 * module. "Dolphin is broken", "this machine cannot capture headlessly" and "no
 * game to look at" are three different facts, and collapsing them into a
 * boolean is how a run ends up reporting a toolchain failure for an OS
 * limitation. On this machine the answer is always `captured: false` with
 * `reason: 'unavailable'` -- see the script's header for the six things that
 * were tried -- and forge carries on and packages the game, because a game that
 * could not be photographed is still a game.
 */

import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';

/* scripts/preview.sh's contract, restated here because this is the file that
 * depends on it. 3 is "ran, produced nothing"; anything else non-zero is a
 * genuine failure of the script or the emulator. */
export const EXIT_NO_CAPTURE = 3;

/**
 * Captures preview frames for a built game.
 *
 * @param {{
 *   gameDir: string,
 *   repoRoot: string,
 *   artifactPath?: string|null,
 *   deps: {runScript: (options: object) => object},
 * }} input
 * @returns {{
 *   captured: boolean,
 *   frames: string[],
 *   reason: 'ok'|'unavailable'|'no-dol'|'not-previewable'|'failed',
 *   detail: string,
 *   output: string,
 *   argv: string[],
 * }}
 */
export function capturePreview({ gameDir, repoRoot, artifactPath = null, deps }) {
    /*
     * build.sh names the DOL after the directory's basename, so this is
     * derivable -- but it is passed in when the caller already knows it rather
     * than re-deriving the convention in a second place.
     */
    const dol = artifactPath ?? join(gameDir, `${basename(gameDir)}.dol`);

    /*
     * THIS FUNCTION DRIVES DOLPHIN, WHICH IS A NINTENDO EMULATOR.
     *
     * Since Prompt 30 a build can produce a PlayStation 1 disc image, and
     * handing a .cue to scripts/preview.sh would get as far as launching
     * Dolphin before failing on a file it has no idea how to boot -- spending
     * three graphics backends and a kill-timeout to find out. Refused here
     * instead, with a reason that names the actual situation rather than
     * pretending the file is missing.
     *
     * A PS1 preview is DuckStation's job, and duckstation-regtest can really
     * do it headlessly -- see docs. Until that is wired up, a PS1 game has no
     * automatic preview and says so.
     */
    if (!dol.endsWith('.dol')) {
        return {
            captured: false,
            frames: [],
            reason: 'not-previewable',
            detail: `${dol} is not a .dol, and scripts/preview.sh drives Dolphin; `
                + 'this console needs its own emulator',
            output: '',
            argv: [],
        };
    }

    if (!existsSync(dol)) {
        /* Distinct from a capture failure: there is nothing to boot. Reported
         * rather than attempted, so the script's six backends are not spent on
         * a file that is not there. */
        return {
            captured: false,
            frames: [],
            reason: 'no-dol',
            detail: `there is no ${dol} to boot, so there is nothing to photograph`,
            output: '',
            argv: [],
        };
    }

    const result = deps.runScript({
        command: './scripts/preview.sh',
        args: [dol, join(gameDir, 'preview')],
        cwd: repoRoot,
    });

    /*
     * The frame paths are stdout, one per line -- but runScript COMBINES stdout
     * and stderr (build.sh writes its failing tail to stderr, and the repair
     * loop needs it). So the paths are recovered by shape rather than by
     * stream: an existing .png under this game's preview/ directory.
     */
    const frames = result.output
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.endsWith('.png') && line.includes(`${join(gameDir, 'preview')}`))
        .filter((line) => existsSync(line));

    if (result.exitCode === EXIT_NO_CAPTURE) {
        return {
            captured: false,
            frames: [],
            reason: 'unavailable',
            detail:
                'Dolphin ran but produced no frames, so headless capture is unavailable on '
                + 'this machine. scripts/preview.sh prints the emulator\'s own log, and its '
                + 'header lists the six things that were tried.',
            output: result.output,
            argv: result.argv,
        };
    }

    if (!result.ok) {
        return {
            captured: false,
            frames: [],
            reason: 'failed',
            detail: `scripts/preview.sh exited ${result.exitCode}`,
            output: result.output,
            argv: result.argv,
        };
    }

    if (frames.length === 0) {
        /*
         * Exit 0 with no frames would mean the script's own contract was
         * broken. Reported as a failure rather than as a successful capture of
         * nothing, because the next step would otherwise ask the model to look
         * at an empty list.
         */
        return {
            captured: false,
            frames: [],
            reason: 'failed',
            detail: 'scripts/preview.sh reported success but no frame files exist',
            output: result.output,
            argv: result.argv,
        };
    }

    return {
        captured: true,
        frames,
        reason: 'ok',
        detail: `${frames.length} frame(s)`,
        output: result.output,
        argv: result.argv,
    };
}
