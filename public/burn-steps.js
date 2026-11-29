/*
 * burn-steps.js -- the burn command, on the page.
 *
 * Prompt 45 asks that `forge burn` "produces the verified image and either
 * drives the platform's standard burner or prints the exact one-command burn
 * instructions; **the web shows the same**." This is that last clause.
 *
 * Before this, a Dreamcast game's page said "burn it following the included
 * README" -- which is a redirection, not an instruction, and the README is
 * inside the zip the reader has not opened yet. The exact command is short
 * enough to simply show.
 *
 * ALL THREE PLATFORMS, NOT A GUESS AT ONE. A page cannot know what somebody
 * will burn from -- `navigator.platform` is deprecated and lies behind
 * privacy guards -- and showing three short lines costs less than showing the
 * wrong one. The CLI, which genuinely knows its own platform, shows exactly
 * one; that is the right split.
 *
 * THE COMMANDS ARE PINNED AGAINST cli/burn.js's `burnPlanFor`, byte for byte,
 * by test/public/burn-steps.test.js. public/ and cli/ cannot import each other
 * -- the same split that forced two zip readers and two copies of the last
 * sentence -- and a burn command that drifts is a wasted disc. Specifically:
 *
 *   - Linux is `xorriso`, NOT `wodim`. cdrecord was replaced by wodim over
 *     licensing and wodim is now legacy and unmaintained; xorriso is the
 *     maintained one and handles optical media natively.
 *   - macOS gets no `-testburn` rehearsal, because that flag needs a drive
 *     present and exits 1 without one. Offering a dry run nobody can run is
 *     worse than offering none.
 */

import { INSERT_AND_TURN_ON } from './last-word.js';

/**
 * The one command per platform, for an image of this name.
 *
 * Returned as `{label, command}` rather than a formatted string so the view
 * can lay it out and a test can compare the command alone.
 */
export function burnCommands(imageName) {
    const image = typeof imageName === 'string' && imageName !== ''
        ? imageName
        : 'game-dreamcast.iso';
    return [
        { label: 'macOS', command: `hdiutil burn ${image}` },
        {
            label: 'Linux',
            command: `xorriso -as cdrecord -v dev=/dev/sr0 -dao ${image}`,
        },
        { label: 'Windows', command: `isoburn.exe /Q D: ${image}` },
    ];
}

/**
 * What a disc target's page shows, as lines.
 *
 * THE GOOD NEWS FIRST, because the Dreamcast is the only console here whose
 * hardware story has no "but" -- a stock, unmodified console boots a burned
 * CD-R. AND THE LIMIT IN THE SAME BREATH: the disc does not self-boot without
 * the user's own IP.BIN. A cheerful edit would keep the first and drop the
 * second, which is why smoke.sh greps the packaged README for both halves and
 * test/public/burn-steps.test.js asserts both here.
 */
export function burnSteps(imageName) {
    return [
        'A stock, unmodified Dreamcast boots a burned CD-R: no modchip, no '
            + 'softmod, nothing installed.',
        'Burn the image with exactly one of these:',
        ...burnCommands(imageName).map(({ label, command }) => `${label}:  ${command}`),
        'This image does not SELF-BOOT until you add your own IP.BIN bootstrap. '
            + 'That file carries Sega\'s licence text, which this project does not '
            + 'generate, so it is not in the download. Without it the disc is '
            + 'readable and will not start.',
        `With one: ${INSERT_AND_TURN_ON}`,
    ];
}

/**
 * The image's filename, from the URL the API gave for it.
 *
 * Taken from `discDownload` rather than built from the slug, so the command
 * names the file that will actually land in the reader's Downloads folder --
 * a command naming a file they do not have is one they will edit wrongly.
 */
export function imageNameFrom(discDownload) {
    if (typeof discDownload !== 'string' || discDownload === '') {
        return null;
    }
    const last = discDownload.split('/').filter(Boolean).pop();
    return last && last.endsWith('.iso') ? last : null;
}
