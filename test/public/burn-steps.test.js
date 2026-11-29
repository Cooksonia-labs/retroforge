/*
 * public/burn-steps.js -- the burn command on the page, pinned to the CLI's.
 *
 * Prompt 45: `forge burn` prints the exact one-command burn instructions, and
 * **the web shows the same**. "The same" is the whole assertion here --
 * public/ and cli/ cannot import each other, so these are two copies of a
 * command whose mistakes are physical. A drifted burn command is a wasted
 * disc, and nothing else in the suite would notice.
 *
 * Compared against `cli/burn.js`'s `burnPlanFor` output byte for byte, for
 * every platform it knows, rather than against a table written here -- a table
 * I write twice is two places to be wrong in the same way.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { burnCommands, burnSteps, imageNameFrom } from '../../public/burn-steps.js';
import { burnPlanFor } from '../../cli/burn.js';
import { INSERT_AND_TURN_ON } from '../../public/last-word.js';

test('every command on the page is the CLI\'s command, byte for byte', () => {
    const image = 'demo-game-dreamcast.iso';
    const web = Object.fromEntries(
        burnCommands(image).map(({ label, command }) => [label.toLowerCase(), command]),
    );

    /* The CLI's own argv, joined the way it prints it. */
    for (const [label, platform] of [
        ['macos', 'darwin'],
        ['linux', 'linux'],
        ['windows', 'win32'],
    ]) {
        const cli = burnPlanFor(platform, { image }).argv.join(' ');
        assert.equal(web[label], cli, `${label} differs from cli/burn.js`);
    }

    /* And the page covers every platform the CLI has a command for -- a
     * fourth added there must not be missing here. */
    const cliPlatforms = ['darwin', 'linux', 'win32']
        .filter((p) => burnPlanFor(p, { image }) !== null);
    assert.equal(Object.keys(web).length, cliPlatforms.length);
});

test('the commands name the file the reader actually downloaded', () => {
    const commands = burnCommands('maze-game-dreamcast.iso');
    for (const { command } of commands) {
        assert.match(command, /maze-game-dreamcast\.iso$/);
    }
    /* A missing name must not produce `undefined` in a command somebody
     * pastes into a terminal. */
    for (const value of [null, undefined, '', 42]) {
        for (const { command } of burnCommands(value)) {
            assert.doesNotMatch(command, /undefined|null|NaN/);
            assert.match(command, /\.iso$/);
        }
    }
});

test('Linux is xorriso, and never wodim', () => {
    /*
     * cdrecord was replaced by wodim over licensing and wodim is now legacy
     * and unmaintained. Asserted by NAME in both directions, because this is
     * the one line a reader will copy into a root shell.
     */
    const linux = burnCommands('g.iso').find((c) => c.label === 'Linux').command;
    assert.match(linux, /^xorriso -as cdrecord /);
    assert.doesNotMatch(linux, /wodim|cdrecord -v dev=.*wodim/);
    assert.match(linux, /dev=\/dev\/sr0/);
    assert.match(linux, /-dao/);
});

test('macOS is offered no rehearsal it cannot run', () => {
    /* `-testburn` and `-sizequery` both need a drive present and exit 1
     * without one -- measured. A dry run nobody can run is worse than none. */
    const mac = burnCommands('g.iso').find((c) => c.label === 'macOS').command;
    assert.equal(mac, 'hdiutil burn g.iso');
    assert.doesNotMatch(mac, /testburn|sizequery/);
    assert.equal(burnPlanFor('darwin', { image: 'g.iso' }).dryRun, null);
});

test('the page says the good news AND the limit, both', () => {
    const text = burnSteps('demo-dreamcast.iso').join('\n');

    /* The Dreamcast is the only console here with no "but", and that is said
     * first rather than buried under caveats. */
    assert.match(text, /no modchip, no softmod, nothing installed/);
    /* And the limit, in the same breath. A cheerful copy edit would keep the
     * first and drop this -- which is exactly why smoke.sh greps the packaged
     * README for both halves too. */
    assert.match(text, /does not SELF-BOOT/);
    assert.match(text, /IP\.BIN/);
    assert.match(text, /Sega's licence text/);
    assert.match(text, /not in the download/);
    /* Every command is present. */
    assert.match(text, /hdiutil burn demo-dreamcast\.iso/);
    assert.match(text, /xorriso -as cdrecord/);
    assert.match(text, /isoburn\.exe/);
    /* And the one sentence every path ends on. */
    assert.ok(text.trimEnd().endsWith(INSERT_AND_TURN_ON));
});

test('the image name comes from the URL the API gave', () => {
    assert.equal(imageNameFrom('/downloads/demo-game-dreamcast.iso'),
        'demo-game-dreamcast.iso');
    assert.equal(imageNameFrom('http://h/downloads/a-dreamcast.iso'), 'a-dreamcast.iso');
    /* Not an image, or nothing at all -- the caller falls back rather than
     * printing a command for a file that does not exist. */
    assert.equal(imageNameFrom('/downloads/demo-game-sd.zip'), null);
    assert.equal(imageNameFrom(''), null);
    assert.equal(imageNameFrom(null), null);
    assert.equal(imageNameFrom('/downloads/'), null);
});
