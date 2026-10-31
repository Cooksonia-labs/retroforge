/*
 * capturePreview() -- turning scripts/preview.sh's exit code into a fact.
 *
 * The three outcomes are kept apart deliberately, and these tests are mostly
 * about that: "Dolphin is broken", "this machine cannot capture headlessly" and
 * "there is no game to look at" are different things, and a boolean would make
 * a run report a toolchain failure for an OS limitation.
 *
 * On this machine the real answer is always `unavailable` -- Dolphin reads the
 * DOL and never starts the emulated machine; preview.sh's header lists the six
 * things that were tried. So the case that matters most here is the one where
 * capture fails and forge carries on anyway.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { EXIT_NO_CAPTURE, capturePreview } from '../../forge/preview.js';

function fixture({ withDol = true } = {}) {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'retroforge-preview-')));
    test.after(() => rmSync(root, { recursive: true, force: true }));
    const gameDir = join(root, 'games', 'a-game');
    mkdirSync(join(gameDir, 'preview'), { recursive: true });
    if (withDol) {
        writeFileSync(join(gameDir, 'a-game.dol'), 'not really a dol');
    }
    return { root, gameDir };
}

/* A fake preview.sh. `frames` are created on disk, because capturePreview
 * recovers the paths by checking they exist -- a fake that only printed names
 * would pass against an implementation that never verified them. */
function fakeScript({ exitCode = 0, frames = [], extraOutput = '' }) {
    const calls = [];
    return {
        calls,
        runScript: ({ command, args, cwd }) => {
            calls.push({ command, args, cwd });
            for (const frame of frames) {
                writeFileSync(frame, 'png');
            }
            return {
                argv: [command, ...args],
                ok: exitCode === 0,
                exitCode,
                output: `${frames.join('\n')}\n${extraOutput}`,
            };
        },
    };
}

test('a successful capture returns the frames it can prove exist', () => {
    const { root, gameDir } = fixture();
    const frames = [1, 2, 3].map((i) => join(gameDir, 'preview', `frame-${i}.png`));
    const fake = fakeScript({ frames });

    const result = capturePreview({ gameDir, repoRoot: root, deps: fake });

    assert.equal(result.captured, true);
    assert.equal(result.reason, 'ok');
    assert.deepEqual(result.frames, frames);
    assert.equal(fake.calls.length, 1);
    assert.equal(fake.calls[0].command, './scripts/preview.sh');
    assert.equal(fake.calls[0].cwd, root, 'preview.sh must run from the repo root');
    assert.deepEqual(fake.calls[0].args, [join(gameDir, 'a-game.dol'), join(gameDir, 'preview')]);
});

test('exit 3 is "capture is unavailable here", not a failure', () => {
    /*
     * THE CASE THIS MACHINE ACTUALLY PRODUCES. It has to be distinguishable
     * from a broken script, because forge carries on and packages the game for
     * one and reports a problem for the other.
     */
    const { root, gameDir } = fixture();
    const fake = fakeScript({ exitCode: EXIT_NO_CAPTURE, extraOutput: 'no CORE lines were logged' });

    const result = capturePreview({ gameDir, repoRoot: root, deps: fake });

    assert.equal(result.captured, false);
    assert.equal(result.reason, 'unavailable');
    assert.deepEqual(result.frames, []);
    assert.match(result.detail, /unavailable/);
    /* The emulator's own output is kept, because it is the only evidence of
     * WHY, and the log entry quotes it. */
    assert.match(result.output, /no CORE lines/);
});

test('a genuinely broken script is NOT reported as unavailable', () => {
    /* Without this, exit 3 and exit 1 would be the same fact and a broken
     * preview.sh would masquerade as an OS limitation forever. */
    const { root, gameDir } = fixture();
    const result = capturePreview({
        gameDir, repoRoot: root, deps: fakeScript({ exitCode: 1 }),
    });
    assert.equal(result.reason, 'failed');
    assert.notEqual(result.reason, 'unavailable');
});

test('no DOL is its own answer, and the script is never run', () => {
    /* Spending three emulator boots on a file that is not there would waste
     * ~40 seconds to learn something `existsSync` knows. */
    const { root, gameDir } = fixture({ withDol: false });
    const fake = fakeScript({});

    const result = capturePreview({ gameDir, repoRoot: root, deps: fake });

    assert.equal(result.reason, 'no-dol');
    assert.equal(result.captured, false);
    assert.equal(fake.calls.length, 0, 'preview.sh should not have been run');
    assert.match(result.detail, /\.dol/);
});

test('exit 0 with no frames on disk is a failure, not a capture of nothing', () => {
    /*
     * The script's contract broken. Reported rather than passed through,
     * because the next step would otherwise ask the model to look at an empty
     * list of images and the model would answer about nothing.
     */
    const { root, gameDir } = fixture();
    const result = capturePreview({
        gameDir, repoRoot: root, deps: fakeScript({ exitCode: 0, frames: [] }),
    });
    assert.equal(result.captured, false);
    assert.equal(result.reason, 'failed');
});

test('a path printed but absent is not counted as a frame', () => {
    /*
     * runScript COMBINES stdout and stderr, so the frame paths are recovered by
     * shape rather than by stream. That means anything .png-shaped in the
     * output could be mistaken for a frame -- so existence is checked, and a
     * path that is only mentioned must not count.
     */
    const { root, gameDir } = fixture();
    const real = join(gameDir, 'preview', 'frame-1.png');
    const fake = fakeScript({
        frames: [real],
        extraOutput: `${join(gameDir, 'preview', 'frame-99.png')}\n/somewhere/else/shot.png`,
    });

    const result = capturePreview({ gameDir, repoRoot: root, deps: fake });

    assert.deepEqual(result.frames, [real]);
    assert.ok(!result.frames.some((f) => f.includes('frame-99')), 'a named-but-absent file counted');
    assert.ok(!result.frames.some((f) => f.includes('/somewhere/else')), 'a path outside the game counted');
});

test('a non-.dol artifact is refused before Dolphin is launched', () => {
    /*
     * Prompt 30 made a build able to produce a PlayStation 1 .cue, and
     * scripts/preview.sh drives Dolphin. Handing it a .cue would launch a
     * Nintendo emulator on a Sony disc image and spend three graphics backends
     * discovering that. The refusal has to happen BEFORE runScript, so this
     * asserts the dep was never called -- not merely that the result was
     * false.
     */
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'retroforge-preview-ps1-')));
    test.after(() => rmSync(root, { recursive: true, force: true }));
    const gameDir = join(root, 'games', 'a-ps1-game');
    mkdirSync(gameDir, { recursive: true });
    const cue = join(gameDir, 'a-ps1-game.cue');
    writeFileSync(cue, 'FILE "a-ps1-game.bin" BINARY\n');

    let called = 0;
    const result = capturePreview({
        gameDir,
        repoRoot: root,
        artifactPath: cue,
        deps: { runScript: () => { called += 1; return { ok: true, output: '', argv: [] }; } },
    });

    assert.equal(result.captured, false);
    assert.equal(result.reason, 'not-previewable');
    assert.match(result.detail, /Dolphin/);
    assert.equal(called, 0, 'preview.sh must not be run for a non-.dol artifact');
});

test('an explicit artifactPath wins over the derived one', () => {
    const { root, gameDir } = fixture();
    const explicit = join(gameDir, 'custom.dol');
    writeFileSync(explicit, 'dol');
    const fake = fakeScript({ frames: [join(gameDir, 'preview', 'frame-1.png')] });

    capturePreview({ gameDir, repoRoot: root, artifactPath: explicit, deps: fake });
    assert.equal(fake.calls[0].args[0], explicit);
});
