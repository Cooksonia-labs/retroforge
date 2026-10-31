/*
 * install.js -- what to do with the zip, per console.
 *
 * One module because the same sentences are needed in three places: the
 * success card on the home page, the game page's install note, and the
 * download button's own label. Three copies of "open the Homebrew Channel"
 * would be three chances for one of them to still say it after a GameCube was
 * added -- which is the exact failure this file exists to prevent, because
 * NOTHING ELSE CATCHES IT. A wrong install sentence passes the typecheck, the
 * linter and every test; it fails only when somebody follows it.
 *
 * No DOM at top level, so `node --test` can import it with no jsdom -- the
 * same rule order.js and qr-codec.js are written to.
 *
 * THE TWO CONSOLES ARE NOT THE SAME SHAPE OF PROBLEM.
 *
 * A Wii has an SD slot on the front and the Homebrew Channel scans `apps/` on
 * the card. A GameCube has neither: no SD slot, and no Homebrew Channel at
 * all. Its storage goes in a MEMORY CARD slot via an SD Gecko adapter (or into
 * serial port 2 via an SD2SP2), and the loader is Swiss, which reads a .dol
 * from the card directly and has no manifest format -- which is why a
 * GameCube package carries no meta.xml. Saying "open the Homebrew Channel" to
 * a GameCube owner is not a small inaccuracy; it names a thing that does not
 * exist on their console.
 *
 * TARGETS is duplicated from forge/game-json.js, deliberately and for the
 * reason that file duplicates server/visibility.js: this is browser code and
 * cannot import from forge/ or server/. test/public/install.test.js pins the
 * two lists against each other so they cannot drift silently.
 */

export const TARGETS = ['wii', 'gc', 'ps1'];

/*
 * What a record without a target means, matching forge/game-json.js's
 * TARGET_DEFAULT. Not a guess: every game forged before the GameCube existed
 * is a Wii game.
 */
export const DEFAULT_TARGET = 'wii';

const NOTES = {
    wii: {
        /* What the console is called in a sentence. */
        label: 'Wii',
        /* One line, for the success card and the game page. */
        note: 'Unzip onto an SD card and open the Homebrew Channel.',
        /* The download button. Both consoles really do load from an SD card,
         * so "SD package" stays accurate for both -- what differs is where
         * the card goes. */
        button: 'Download SD package',
        /* The one-off thing the player needs that is not the zip. */
        needs: 'a softmodded Wii and a FAT32 SD card',
    },
    gc: {
        label: 'GameCube',
        /*
         * Swiss and SD Gecko by name, because they are what somebody has to
         * go and find. No mention of the Homebrew Channel, which does not
         * exist on this console.
         */
        note: 'Unzip onto an SD card, put it in an SD Gecko, and launch the '
            + '.dol from Swiss.',
        button: 'Download SD package',
        needs: 'an SD Gecko (or SD2SP2), a FAT32 SD card, and Swiss',
    },
    /*
     * THE PLAYSTATION IS THE FIRST TARGET WHOSE HONEST ANSWER IS "NOT ON A
     * STOCK CONSOLE", AND THIS COPY SAYS SO IN THE FIRST SENTENCE.
     *
     * The other two consoles need a softmod or an adapter, but both run the
     * output on the machine somebody already owns. A PS1 does not: the drive
     * checks for a wobble groove pressed into genuine discs that a burner
     * cannot reproduce, so a burned CD-R does not boot on an unmodified
     * console at all. What does run it is an emulator, or a console with a
     * modchip or an optical-drive emulator fitted.
     *
     * There is also no "SD package" here and the button must not say there
     * is: the artifact is a .bin/.cue disc image, which is a different kind
     * of thing from a folder you copy onto a card. Calling it an SD package
     * would be the exact failure the header of this file describes -- copy
     * that passes every test and fails the person following it.
     *
     * The note leads with the emulator because that is the path that needs no
     * hardware at all, and names the constraint rather than implying it.
     */
    ps1: {
        label: 'PlayStation 1',
        note: 'Open the .cue in an emulator such as DuckStation. On real '
            + 'hardware it needs a modchip or an ODE -- a stock PlayStation '
            + 'cannot boot a burned disc.',
        button: 'Download disc image',
        needs: 'an emulator, or a modded console (modchip or ODE) and a blank '
            + 'CD-R',
    },
};

/** One of TARGETS, for anything that might not be. */
export function normaliseTarget(target) {
    return TARGETS.includes(target) ? target : DEFAULT_TARGET;
}

/**
 * The install copy for a console.
 *
 * Never throws and never returns undefined: this feeds `textContent`, and an
 * empty install note is worse than a slightly wrong one -- it is a download
 * with no instructions at all. An unknown target reads as the default, which
 * is what every targetless record is.
 *
 * @param {string|null|undefined} target
 * @returns {{label: string, note: string, button: string, needs: string}}
 */
export function installNote(target) {
    return NOTES[normaliseTarget(target)];
}

/** Just the console's name, for a label or a table cell. */
export function consoleLabel(target) {
    return installNote(target).label;
}
