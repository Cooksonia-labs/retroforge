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

export const TARGETS =
    ['wii', 'gc', 'ps1', 'gba', 'psp', 'genesis', 'n64', 'nds', 'dreamcast'];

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
        /*
         * What the console picker shows, which is RICHER than `label`.
         *
         * The dropdown used to hard-code five strings like this one in
         * index.html. A sixth console would have been forgeable through the
         * API and unselectable in the UI, with nothing going red -- exactly
         * the failure public/order.test.js describes for the gallery's
         * template filter, which was fixed the same way. The picker is now
         * built from TARGETS and reads this field, so a new console is one
         * entry here and nowhere else.
         */
        pickerLabel: 'Wii — SD card, Homebrew Channel',
        /*
         * WHERE THE FILES GO, AND WHETHER A CARD IS THE MEDIUM AT ALL.
         *
         * `cardLayout` is the one sentence the install-to-card button shows
         * before it writes anything, so the player can recognise the shape
         * before agreeing to it. It is NOT used to build the path: that comes
         * from the package itself, whose first path component already IS the
         * on-card layout (package-sd.sh zips from inside its staging
         * directory). Copy that drifted from the archive would therefore be
         * wrong on screen and right on the card -- which is the safer way
         * round, and still a lie, so test/public/install.test.js pins the
         * root named here against the packager's own table.
         *
         * `toCard` is false for the two disc targets. A PlayStation has no
         * card slot and a Dreamcast boots from the CD, so offering to
         * "install to card" there is not a gap -- it is the wrong question,
         * and the button is absent rather than present-and-refusing.
         */
        medium: 'SD card',
        toCard: true,
        cardLayout: 'apps/<game>/ at the root of the card -- which is where the Homebrew '
            + 'Channel looks',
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
        pickerLabel: 'GameCube — SD Gecko, Swiss',
        /*
         * WHERE THE FILES GO, AND WHETHER A CARD IS THE MEDIUM AT ALL.
         *
         * `cardLayout` is the one sentence the install-to-card button shows
         * before it writes anything, so the player can recognise the shape
         * before agreeing to it. It is NOT used to build the path: that comes
         * from the package itself, whose first path component already IS the
         * on-card layout (package-sd.sh zips from inside its staging
         * directory). Copy that drifted from the archive would therefore be
         * wrong on screen and right on the card -- which is the safer way
         * round, and still a lie, so test/public/install.test.js pins the
         * root named here against the packager's own table.
         *
         * `toCard` is false for the two disc targets. A PlayStation has no
         * card slot and a Dreamcast boots from the CD, so offering to
         * "install to card" there is not a gap -- it is the wrong question,
         * and the button is absent rather than present-and-refusing.
         */
        medium: 'SD card',
        toCard: true,
        cardLayout: '<game>/ at the root of the card, where Swiss will find it',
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
        pickerLabel: 'PlayStation — disc image, emulator or modded console',
        /*
         * WHERE THE FILES GO, AND WHETHER A CARD IS THE MEDIUM AT ALL.
         *
         * `cardLayout` is the one sentence the install-to-card button shows
         * before it writes anything, so the player can recognise the shape
         * before agreeing to it. It is NOT used to build the path: that comes
         * from the package itself, whose first path component already IS the
         * on-card layout (package-sd.sh zips from inside its staging
         * directory). Copy that drifted from the archive would therefore be
         * wrong on screen and right on the card -- which is the safer way
         * round, and still a lie, so test/public/install.test.js pins the
         * root named here against the packager's own table.
         *
         * `toCard` is false for the two disc targets. A PlayStation has no
         * card slot and a Dreamcast boots from the CD, so offering to
         * "install to card" there is not a gap -- it is the wrong question,
         * and the button is absent rather than present-and-refusing.
         */
        medium: 'disc',
        toCard: false,
        cardLayout: 'a disc image, not files for a card -- a PlayStation has no card slot '
            + 'to install to',
    },
    /*
     * THE GAME BOY ADVANCE NEEDS A FLASHCART, AND THERE IS NO SOFTMOD
     * ALTERNATIVE.
     *
     * The Wii and the GameCube run the output on hardware somebody already
     * owns once it is softmodded or has an adapter. A GBA cannot be softmodded
     * at all -- it has no writable storage and no loader -- so a cartridge is
     * the only route onto the console, and that is a thing to go and buy rather
     * than a thing to configure. The note says so in the second sentence
     * rather than leaving somebody to discover it after a download.
     *
     * "Download ROM" and not "SD package": the artifact is a single .gba file,
     * and a flashcart's microSD card is incidental to it rather than the
     * medium the console reads.
     */
    gba: {
        label: 'Game Boy Advance',
        note: 'Open the .gba in an emulator such as mGBA. On real hardware it '
            + 'needs a flashcart -- a GBA has no other way to load a ROM.',
        button: 'Download ROM',
        needs: 'an emulator, or a GBA flashcart and the microSD card it takes',
        pickerLabel: 'Game Boy Advance — ROM, flashcart or emulator',
        /*
         * WHERE THE FILES GO, AND WHETHER A CARD IS THE MEDIUM AT ALL.
         *
         * `cardLayout` is the one sentence the install-to-card button shows
         * before it writes anything, so the player can recognise the shape
         * before agreeing to it. It is NOT used to build the path: that comes
         * from the package itself, whose first path component already IS the
         * on-card layout (package-sd.sh zips from inside its staging
         * directory). Copy that drifted from the archive would therefore be
         * wrong on screen and right on the card -- which is the safer way
         * round, and still a lie, so test/public/install.test.js pins the
         * root named here against the packager's own table.
         *
         * `toCard` is false for the two disc targets. A PlayStation has no
         * card slot and a Dreamcast boots from the CD, so offering to
         * "install to card" there is not a gap -- it is the wrong question,
         * and the button is absent rather than present-and-refusing.
         */
        medium: 'microSD card',
        toCard: true,
        cardLayout: '<game>/ on the flashcart\'s microSD card',
    },
    /*
     * THE PSP IS THE EASIEST OF THE FIVE, AND THE COPY SHOULD SAY SO.
     *
     * No adapter, no card reader gymnastics, no burning: a PSP running custom
     * firmware mounts its memory stick over USB, and installing a game is
     * dragging one folder into PSP/GAME. That is genuinely simpler than every
     * other console here, which is why the plan calls this the widest
     * real-hardware audience of the five.
     *
     * The one condition is custom firmware, and it is named rather than
     * implied -- a stock PSP will not list homebrew at all, and somebody who
     * dragged the folder across and saw nothing would have no way to know why.
     */
    psp: {
        label: 'PSP',
        note: 'Unzip onto the memory stick so PSP/GAME holds the game folder, '
            + 'then launch it from the PSP menu. Needs custom firmware; a '
            + 'stock PSP will not list it.',
        button: 'Download PSP package',
        needs: 'a PSP running custom firmware, and a USB cable or a '
            + 'memory-stick reader',
        pickerLabel: 'PSP — drag onto the memory stick, custom firmware',
        /*
         * WHERE THE FILES GO, AND WHETHER A CARD IS THE MEDIUM AT ALL.
         *
         * `cardLayout` is the one sentence the install-to-card button shows
         * before it writes anything, so the player can recognise the shape
         * before agreeing to it. It is NOT used to build the path: that comes
         * from the package itself, whose first path component already IS the
         * on-card layout (package-sd.sh zips from inside its staging
         * directory). Copy that drifted from the archive would therefore be
         * wrong on screen and right on the card -- which is the safer way
         * round, and still a lie, so test/public/install.test.js pins the
         * root named here against the packager's own table.
         *
         * `toCard` is false for the two disc targets. A PlayStation has no
         * card slot and a Dreamcast boots from the CD, so offering to
         * "install to card" there is not a gap -- it is the wrong question,
         * and the button is absent rather than present-and-refusing.
         */
        medium: 'Memory Stick',
        toCard: true,
        cardLayout: 'PSP/GAME/<game>/ on the Memory Stick -- the folder the PSP\'s own '
            + 'menu reads',
    },
    /*
     * THE ONLY CONSOLE HERE WHOSE HARDWARE STORY HAS GOOD NEWS IN IT.
     *
     * Every other non-Wii entry above ends in a limitation: a stock
     * PlayStation cannot boot a burned disc, a GBA cannot be softmodded, a
     * stock PSP will not list homebrew. A Mega Drive needs a flashcart and
     * then it simply runs -- full speed, real hardware, nothing installed and
     * nothing to soft-modify. `note` says the constraint first, because that
     * is what somebody deciding needs to know, and `needs` names the specific
     * part rather than "a flashcart" in the abstract.
     */
    genesis: {
        label: 'Mega Drive / Genesis',
        note: 'Open the .gen in an emulator such as BlastEm. On real hardware '
            + 'it needs a flashcart such as a Mega EverDrive -- a cartridge '
            + 'console has no other way to load a ROM -- and then it runs at '
            + 'full speed with nothing to install.',
        button: 'Download ROM',
        needs: 'an emulator, or a Mega Drive flashcart and the SD card it takes',
        pickerLabel: 'Mega Drive / Genesis — ROM, flashcart or emulator',
        /*
         * WHERE THE FILES GO, AND WHETHER A CARD IS THE MEDIUM AT ALL.
         *
         * `cardLayout` is the one sentence the install-to-card button shows
         * before it writes anything, so the player can recognise the shape
         * before agreeing to it. It is NOT used to build the path: that comes
         * from the package itself, whose first path component already IS the
         * on-card layout (package-sd.sh zips from inside its staging
         * directory). Copy that drifted from the archive would therefore be
         * wrong on screen and right on the card -- which is the safer way
         * round, and still a lie, so test/public/install.test.js pins the
         * root named here against the packager's own table.
         *
         * `toCard` is false for the two disc targets. A PlayStation has no
         * card slot and a Dreamcast boots from the CD, so offering to
         * "install to card" there is not a gap -- it is the wrong question,
         * and the button is absent rather than present-and-refusing.
         */
        medium: 'microSD card',
        toCard: true,
        cardLayout: '<game>/ on the flashcart\'s SD card',
    },
    /*
     * THE EMULATOR IS NAMED SPECIFICALLY HERE, AND THAT IS NOT A STYLE CHOICE.
     *
     * Every other console on this list runs in more or less any emulator, so
     * "such as <one>" is a helpful example. On this one it is a REQUIREMENT:
     * scripts/check-n64-boot.sh records that mupen64plus cannot run a ROM
     * built here at all -- it pattern-matches Nintendo's boot code to decide
     * when RDRAM holds garbage, libdragon's open-source boot code writes the
     * same registers in a different order, and the emulator corrupts memory
     * for the whole run. A user who reached for the most widely packaged N64
     * emulator would get a black screen and conclude the game was broken.
     *
     * So `note` says "ares", the emulator libdragon's own community targets,
     * and `needs` repeats it rather than saying "an emulator" in the abstract.
     * The same discipline as the PlayStation's "a stock console cannot boot a
     * burned disc": name the constraint where somebody deciding will read it.
     */
    n64: {
        label: 'Nintendo 64',
        note: 'Open the .z64 in ares -- not every N64 emulator runs homebrew, '
            + 'and mupen64plus will not run this one. On real hardware it '
            + 'needs a flashcart such as an EverDrive-64 -- a cartridge '
            + 'console has no other way to load a ROM -- and then it runs at '
            + 'full speed with nothing to install.',
        button: 'Download ROM',
        needs: 'the ares emulator, or an N64 flashcart and the SD card it takes',
        pickerLabel: 'Nintendo 64 — ROM, flashcart or ares',
        /*
         * WHERE THE FILES GO, AND WHETHER A CARD IS THE MEDIUM AT ALL.
         *
         * `cardLayout` is the one sentence the install-to-card button shows
         * before it writes anything, so the player can recognise the shape
         * before agreeing to it. It is NOT used to build the path: that comes
         * from the package itself, whose first path component already IS the
         * on-card layout (package-sd.sh zips from inside its staging
         * directory). Copy that drifted from the archive would therefore be
         * wrong on screen and right on the card -- which is the safer way
         * round, and still a lie, so test/public/install.test.js pins the
         * root named here against the packager's own table.
         *
         * `toCard` is false for the two disc targets. A PlayStation has no
         * card slot and a Dreamcast boots from the CD, so offering to
         * "install to card" there is not a gap -- it is the wrong question,
         * and the button is absent rather than present-and-refusing.
         */
        medium: 'microSD card',
        toCard: true,
        cardLayout: '<game>/ on the flashcart\'s SD card',
    },
    /*
     * THE EASIEST REAL HARDWARE OF THE EIGHT, and the note says so because
     * that is the honest answer here rather than a caveat.
     *
     * Every other cartridge console on this list needs a flashcart that costs
     * more than the console. A DS flashcard is the cheapest and most widely
     * sold loader of any machine here, takes an ordinary microSD, and needs no
     * softmod -- so unlike the PlayStation, the PSP and the Game Boy Advance
     * there is nothing standing between somebody and playing this on the real
     * thing.
     *
     * And no emulator warning, unlike the Nintendo 64's. DeSmuME and melonDS
     * both run homebrew with no copyrighted boot ROM, so there is no trap to
     * steer anybody around. `needs` says "a DS flashcard and a microSD" rather
     * than "a flashcard" in the abstract, because the microSD is the part
     * people already own and do not realise counts.
     */
    nds: {
        label: 'Nintendo DS',
        note: 'Open the .nds in an emulator such as melonDS or DeSmuME. On '
            + 'real hardware it needs a flashcard -- a cartridge with a '
            + 'microSD slot -- which is the cheapest loader of any console '
            + 'here, needs no softmod, and then simply runs.',
        button: 'Download ROM',
        needs: 'an emulator, or a DS flashcard and any microSD card',
        pickerLabel: 'Nintendo DS — ROM, flashcard or emulator',
        /*
         * WHERE THE FILES GO, AND WHETHER A CARD IS THE MEDIUM AT ALL.
         *
         * `cardLayout` is the one sentence the install-to-card button shows
         * before it writes anything, so the player can recognise the shape
         * before agreeing to it. It is NOT used to build the path: that comes
         * from the package itself, whose first path component already IS the
         * on-card layout (package-sd.sh zips from inside its staging
         * directory). Copy that drifted from the archive would therefore be
         * wrong on screen and right on the card -- which is the safer way
         * round, and still a lie, so test/public/install.test.js pins the
         * root named here against the packager's own table.
         *
         * `toCard` is false for the two disc targets. A PlayStation has no
         * card slot and a Dreamcast boots from the CD, so offering to
         * "install to card" there is not a gap -- it is the wrong question,
         * and the button is absent rather than present-and-refusing.
         */
        medium: 'microSD card',
        toCard: true,
        cardLayout: '<game>/ on the flashcard\'s microSD card',
    },
    /*
     * THE ONLY ENTRY ON THIS LIST WHOSE HARDWARE STORY HAS NO "BUT".
     *
     * Every other console needs something bought or something broken into: a
     * softmodded Wii, an SD Gecko, a modchip or an ODE for the PlayStation,
     * custom firmware for the PSP, a flashcart for the GBA, Mega Drive and
     * N64, a flashcard for the DS. A stock Dreamcast boots a burned CD-R.
     * Nothing installed, nothing opened, nothing voided.
     *
     * So `note` leads with that rather than burying it, and `needs` names a
     * blank CD-R and a burner -- which is the whole shopping list.
     *
     * WHAT IT DOES NOT PROMISE is that this repo produced a finished disc
     * image. The zip is a disc KIT: the scrambled binary under the name the
     * bootstrap looks for, plus the .elf an emulator loads, plus
     * instructions. Making the disc bootable needs an IP.BIN, which carries
     * Sega's licence text and is therefore not generated here -- the same
     * line templates-ps1 draws about the PlayStation's licence sector. The
     * README in the zip says so plainly, and so does `button`: a kit, not an
     * image.
     */
    dreamcast: {
        label: 'Dreamcast',
        note: 'A stock Dreamcast boots a burned CD-R -- no modchip, no '
            + 'softmod, nothing installed, which is true of no other console '
            + 'here. The zip is a disc kit: burn it following the included '
            + 'README, or just open the .elf in Flycast.',
        button: 'Download disc kit',
        needs: 'a blank CD-R and a burner, or the Flycast emulator',
        pickerLabel: 'Dreamcast — burn a CD-R, or an emulator',
        /*
         * WHERE THE FILES GO, AND WHETHER A CARD IS THE MEDIUM AT ALL.
         *
         * `cardLayout` is the one sentence the install-to-card button shows
         * before it writes anything, so the player can recognise the shape
         * before agreeing to it. It is NOT used to build the path: that comes
         * from the package itself, whose first path component already IS the
         * on-card layout (package-sd.sh zips from inside its staging
         * directory). Copy that drifted from the archive would therefore be
         * wrong on screen and right on the card -- which is the safer way
         * round, and still a lie, so test/public/install.test.js pins the
         * root named here against the packager's own table.
         *
         * `toCard` is false for the two disc targets. A PlayStation has no
         * card slot and a Dreamcast boots from the CD, so offering to
         * "install to card" there is not a gap -- it is the wrong question,
         * and the button is absent rather than present-and-refusing.
         */
        medium: 'disc',
        toCard: false,
        cardLayout: 'a disc kit to burn, not files for a card -- a Dreamcast boots from '
            + 'the CD itself',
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
