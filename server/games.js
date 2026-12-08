/*
 * games.js -- games/ as the database, read side.
 *
 * Prompt 21 says "the games/ folder IS the database -- no DB", so there is no
 * index, no cache and no second copy of anything: every request reads the
 * directory. That is the whole design, and it is what makes a game forged
 * from the terminal appear on the website without anyone telling the website.
 *
 * Two jobs live here rather than in app.js, because both are logic worth
 * testing without an HTTP server in the way:
 *
 *   1. WHAT STATUS IS THIS FOLDER IN. forge records `ok` or `failed`, and
 *      forge/list.js adds `unreadable` and `no record` for the two ways a
 *      record can be missing. A server has to say more than that, because it
 *      is the thing that was killed: a folder can be mid-build right now, or
 *      can be the wreckage of a run that was killed before it recorded
 *      anything. Those are different facts and the UI needs both.
 *
 *   2. IS THIS SLUG SAFE. The slug arrives in a URL. Everything that turns it
 *      into a path goes through isValidSlug() first, and the download handler
 *      rebuilds the filename from the validated slug rather than using any of
 *      the bytes the client sent.
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import {
    STATUS_FAILED, STATUS_OK, TARGET_DEFAULT, listGames, readGameJson, targetOf,
    targetsOf,
} from '../forge/game-json.js';
import { childCounts } from '../forge/lineage.js';
import { lineageOf, withRemixCounts } from './lineage.js';
import { parseCatalog, templateByName } from '../forge/catalog.js';
import { SLUG_MAX } from '../forge/slug.js';
import { canList, canReach, ownership } from './visibility.js';
import { LEGACY_BASE, linkFor } from './v1.js';

export const FORGE_LOG = 'forge-log.md';
export const DESCRIPTION = 'description.md';
/** The gaps the agent filled, one bullet each -- see forge/instructions.js. */
export const CHOICES = 'choices.md';
export const MAX_CHOICES = 10;

/*
 * choices.md, as a list of plain sentences. Bullets only (`- ` or `* `), at
 * most ten, each trimmed to 200 characters: it is model output shown on a
 * page, so the shape is enforced here rather than trusted.
 */
export function readChoices(dir) {
    const path = join(dir, CHOICES);
    if (!existsSync(path)) {
        return [];
    }
    let text;
    try {
        text = readFileSync(path, 'utf8');
    } catch {
        return [];
    }
    return text.split('\n')
        .map((line) => line.match(/^\s*[-*]\s+(.+?)\s*$/)?.[1] ?? null)
        .filter(Boolean)
        .slice(0, MAX_CHOICES)
        .map((line) => (line.length > 200 ? `${line.slice(0, 199)}…` : line));
}
export const META_XML = 'meta.xml';
export const DOWNLOAD_SUFFIX = '-sd.zip';
/*
 * The collector disc, written by scripts/make-disc.sh. Separate from the SD
 * zip because it is a separate promise: the zip is produced by every finished
 * forge run, while a disc is made by hand for one game at a time. Most games
 * will never have one, which is why every reference to it is gated on the file
 * being there rather than on the game having succeeded.
 */
export const DISC_SUFFIX = '-disc.iso';

/*
 * The PlayStation package. A THIRD suffix rather than reusing DOWNLOAD_SUFFIX,
 * and the reason is honesty rather than mechanism.
 *
 * scripts/package-sd.sh deliberately writes one zip NAME for the Wii and the
 * GameCube, because a game has exactly one console and keeping the path stable
 * means this route needs no notion of a target. That argument still holds for
 * the PS1 -- but "<slug>-sd.zip" would be a lie about what is inside it. The
 * other two consoles really do load from an SD card; a PlayStation loads a
 * .bin/.cue disc image, which is a different kind of thing, and public/
 * install.js's button for it says "Download disc image" rather than
 * "Download SD package". A filename that contradicts the button it is behind
 * is exactly the sort of wrong-copy problem install.js exists to prevent.
 *
 * Distinct from DISC_SUFFIX above, which is the WII's optional disc image for
 * a drive-modded console -- a different artifact for a different machine.
 */
export const PS1_SUFFIX = '-ps1.zip';

/*
 * The two handhelds, on the same reasoning as PS1_SUFFIX above.
 *
 * A PSP package IS removable-card-shaped -- it is dragged onto a memory stick
 * -- so "-sd.zip" is nearly right for it and still wrong: it names the wrong
 * kind of card, and install.js's button says "Download PSP package". A GBA ROM
 * is not a card package at all. Each gets its own suffix so the filename never
 * contradicts the button in front of it.
 */
export const GBA_SUFFIX = '-gba.zip';
export const PSP_SUFFIX = '-psp.zip';

/*
 * And the Mega Drive, on the same reasoning again: a .gen ROM in a zip is not
 * a card package, install.js's button for it says "Download ROM", and
 * "-sd.zip" would name a card this console does not have a slot for.
 */
export const GENESIS_SUFFIX = '-genesis.zip';

/*
 * And the Nintendo 64, on the reasoning a fourth time: a .z64 cartridge
 * image in a zip is not a card package, install.js's button for it says
 * "Download ROM", and "-sd.zip" would name a card this console has no slot
 * for -- it has no writable storage of any kind.
 */
export const N64_SUFFIX = '-n64.zip';

/*
 * And the Nintendo DS, which is the fifth console whose package is not a
 * card. A flashcard DOES take a microSD -- so this is the one target where
 * "-sd.zip" would be nearly right and still wrong: the card belongs to the
 * flashcard, not to the console, and a DS with a retail cartridge has no
 * card slot at all. install.js's button says "Download ROM".
 */
export const NDS_SUFFIX = '-nds.zip';

/*
 * And the Dreamcast, which is the ONE console here whose package is a disc
 * the owner can actually burn. A stock PlayStation refuses a CD-R and a
 * stock PSP refuses homebrew; a stock Dreamcast boots one, with no modchip
 * and no softmod. So the zip is a disc kit rather than a card package, and
 * install.js's button says "Download disc kit".
 */
export const DREAMCAST_SUFFIX = '-dreamcast.zip';

/*
 * The Dreamcast's BURNABLE IMAGE, which is a different artifact from the zip
 * above and from the Wii's DISC_SUFFIX.
 *
 * `-dreamcast.zip` is the disc KIT -- the scrambled binary, the .elf and a
 * README -- and `-dreamcast.iso` is the ISO9660 filesystem
 * scripts/make-dreamcast-iso.py builds from it, which is what `forge burn`
 * actually writes to a CD-R.
 *
 * NOT DISC_SUFFIX, deliberately. That one is the Wii's optional collector
 * disc, made by hand for drive-modded consoles, and it is a second-best
 * output there. For a Dreamcast the disc is THE deliverable -- the console has
 * no card slot and boots the CD itself -- so the two cannot share a name
 * without one target's "collector's edition" meaning another target's only
 * way to play.
 */
export const DREAMCAST_ISO_SUFFIX = '-dreamcast.iso';

/*
 * AND THE GAMECUBE, WHICH IS THE ONE SUFFIX ADDED BECAUSE A PREMISE EXPIRED
 * RATHER THAN BECAUSE A CONSOLE DID.
 *
 * Every comment above argues from honesty: the filename must not contradict
 * the button in front of it. The GameCube's did not have that problem -- it
 * really does load from an SD card, through an SD Gecko, so "-sd.zip" was
 * true. It shared the Wii's name for a different reason, stated twice above:
 * "a game has exactly one console, so only one package is ever wanted."
 *
 * Prompt 46 is exactly the removal of that premise. A game forged for wii AND
 * gc wants two packages, and two packages cannot be one filename -- the second
 * build would have overwritten the first and the download would have served
 * one console's binary under both names, with nothing to notice it. So the
 * GameCube gets its own, and the Wii keeps the unsuffixed one for the same
 * reason toolchain/build.sh keeps dist/<slug>/ for the Wii: the default
 * target's path is the one that does not move.
 */
export const GC_SUFFIX = '-gc.zip';

/*
 * WHICH PACKAGE A CONSOLE'S GAME IS IN -- a map, now that there are eight.
 *
 * wii and gc USED TO share one name, because both load from an SD card and a
 * game had exactly one console -- see GC_SUFFIX for why Prompt 46 ended that.
 * The other three each needed their own, which turned "the zip is always
 * <slug>-sd.zip" into a
 * decision -- and a decision made in one place rather than at each of the four
 * sites that used to write zipName() out.
 *
 * Unknown targets fall back to the default suffix rather than throwing: this
 * is reached for records written before `target` existed, and TARGETS is
 * validated at the edges.
 */
const PACKAGE_SUFFIX_BY_TARGET = {
    wii: DOWNLOAD_SUFFIX,
    gc: GC_SUFFIX,
    ps1: PS1_SUFFIX,
    gba: GBA_SUFFIX,
    psp: PSP_SUFFIX,
    genesis: GENESIS_SUFFIX,
    n64: N64_SUFFIX,
    nds: NDS_SUFFIX,
    dreamcast: DREAMCAST_SUFFIX,
};

/* The two forge records, re-exported so a caller never needs both modules. */
export { STATUS_OK, STATUS_FAILED };

/** A run this server is about to start, or is running now. */
export const STATUS_QUEUED = 'queued';
export const STATUS_BUILDING = 'building';
/*
 * A folder with no record and a log that never reached its end marker. In
 * practice: forge was killed. Kept distinct from `no-record` because one is a
 * run that died and the other is a game that predates the record format --
 * and telling somebody their game is broken when it is merely old is exactly
 * the kind of guess this repo keeps refusing to make.
 */
export const STATUS_INTERRUPTED = 'interrupted';
/** Finished before Prompt 18 invented game.json. `pong-but-the-paddles-are-sharks`. */
export const STATUS_NO_RECORD = 'no-record';
/** Where a game runs: a console's SD card or disc, or a computer (Godot). */
export const PLATFORM_CONSOLE = 'console';
export const PLATFORM_DESKTOP = 'desktop';
export const STATUS_UNREADABLE = 'unreadable';

/*
 * Exactly what forge/slug.js can emit, and nothing else.
 *
 * slugify() lowercases, splits on [^a-z0-9]+, drops the empty pieces and
 * joins with "-", so a real slug can never have a leading, trailing or
 * doubled hyphen. Matching that shape rather than the looser [a-z0-9-]{1,40}
 * costs nothing and means the pattern rejects strings forge would never have
 * produced. It cannot express "." or ".." or "/" at all, which is what makes
 * it usable as a path guard.
 */
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** @returns {boolean} whether this string is safe to turn into a path. */
export function isValidSlug(slug) {
    return typeof slug === 'string'
        && slug.length > 0
        && slug.length <= SLUG_MAX
        && SLUG_PATTERN.test(slug);
}

/**
 * The slug inside a download filename, or null if it is not one of ours.
 *
 * Returns the slug rather than a boolean so the caller is pushed into
 * rebuilding the filename from it -- `${slug}${DOWNLOAD_SUFFIX}` -- instead of
 * passing the client's own bytes to the filesystem.
 */
export function slugFromDownloadName(name) {
    if (typeof name !== 'string' || !name.endsWith(DOWNLOAD_SUFFIX)) {
        return null;
    }
    const slug = name.slice(0, -DOWNLOAD_SUFFIX.length);
    return isValidSlug(slug) ? slug : null;
}

/**
 * What a /downloads name refers to, or null if it is not one of ours.
 *
 * One resolver for both artifacts so the validate-then-REBUILD discipline
 * cannot be implemented twice and drift. The returned `name` is reassembled
 * from the extracted slug and never contains a byte the client sent; `kind`
 * exists only to word the 404.
 *
 * @returns {{slug: string, name: string, kind: string}|null}
 */
export function downloadTarget(name) {
    if (typeof name !== 'string') {
        return null;
    }
    for (const [suffix, build, kind] of [
        [DOWNLOAD_SUFFIX, zipName, 'SD package'],
        [DISC_SUFFIX, discName, 'disc image'],
        /* Added with GC_SUFFIX. A name packageName() can PRODUCE and this
         * resolver does not accept is a game that builds, packages and then
         * 404s on its own page -- which is the failure the table test below
         * this file exists to catch, and did. */
        [GC_SUFFIX, gcName, 'GameCube SD package'],
        [PS1_SUFFIX, ps1Name, 'PlayStation disc image'],
        [GBA_SUFFIX, gbaName, 'Game Boy Advance ROM'],
        [PSP_SUFFIX, pspName, 'PSP package'],
        [GENESIS_SUFFIX, genesisName, 'Mega Drive ROM'],
        [N64_SUFFIX, n64Name, 'Nintendo 64 ROM'],
        [NDS_SUFFIX, ndsName, 'Nintendo DS ROM'],
        [DREAMCAST_SUFFIX, dreamcastName, 'Dreamcast disc kit'],
        /* Before DISC_SUFFIX would be wrong and after it is fine: a name
         * ending `-dreamcast.iso` does not end `-disc.iso`, so the two
         * cannot shadow each other whichever order they sit in. */
        [DREAMCAST_ISO_SUFFIX, dreamcastIsoName, 'Dreamcast disc image'],
    ]) {
        if (!name.endsWith(suffix)) {
            continue;
        }
        const slug = name.slice(0, -suffix.length);
        return isValidSlug(slug) ? { slug, name: build(slug), kind } : null;
    }
    return null;
}

export function gameDir(repoRoot, slug) {
    return join(repoRoot, 'games', slug);
}

/** `dist/<slug>-sd.zip`, which scripts/package-sd.sh writes and nothing else. */
export function zipName(slug) {
    return `${slug}${DOWNLOAD_SUFFIX}`;
}

/** `dist/<slug>-disc.iso`, which scripts/make-disc.sh writes and nothing else. */
export function discName(slug) {
    return `${slug}${DISC_SUFFIX}`;
}

/** `dist/<slug>-dreamcast.iso`, which scripts/make-dreamcast-iso.py writes. */
export function dreamcastIsoName(slug) {
    return `${slug}${DREAMCAST_ISO_SUFFIX}`;
}

/** `dist/<slug>-gc.zip`, which scripts/package-sd.sh --target gc writes. */
export function gcName(slug) {
    return `${slug}${GC_SUFFIX}`;
}

/** `dist/<slug>-ps1.zip`, which scripts/package-sd.sh --target ps1 writes. */
export function ps1Name(slug) {
    return `${slug}${PS1_SUFFIX}`;
}

/** `dist/<slug>-gba.zip`, which scripts/package-sd.sh --target gba writes. */
export function gbaName(slug) {
    return `${slug}${GBA_SUFFIX}`;
}

/** `dist/<slug>-psp.zip`, which scripts/package-sd.sh --target psp writes. */
export function pspName(slug) {
    return `${slug}${PSP_SUFFIX}`;
}

/** `dist/<slug>-genesis.zip`, which package-sd.sh --target genesis writes. */
export function genesisName(slug) {
    return `${slug}${GENESIS_SUFFIX}`;
}

/** `dist/<slug>-n64.zip`, which package-sd.sh --target n64 writes. */
export function n64Name(slug) {
    return `${slug}${N64_SUFFIX}`;
}

/** `dist/<slug>-nds.zip`, which package-sd.sh --target nds writes. */
export function ndsName(slug) {
    return `${slug}${NDS_SUFFIX}`;
}

/** `dist/<slug>-dreamcast.zip`, which package-sd.sh --target dreamcast writes. */
export function dreamcastName(slug) {
    return `${slug}${DREAMCAST_SUFFIX}`;
}

/**
 * The package a game of this console is in.
 *
 * THE FIX FOR A REAL BUG, not just plumbing for two new targets. Before this,
 * gameSummary() probed for zipName(slug) whatever the console was -- so a
 * finished PlayStation game, whose package is sitting in dist/ as
 * <slug>-ps1.zip, reported `download: null` and the game page rendered "The
 * package for this one is missing. Make your own version below to get a fresh
 * copy." The route to serve it already existed; nothing ever built the URL.
 *
 * @param {string} slug
 * @param {string} target
 */
export function packageName(slug, target) {
    return `${slug}${PACKAGE_SUFFIX_BY_TARGET[target] ?? DOWNLOAD_SUFFIX}`;
}

/*
 * THE GODOT WEB BUILD. toolchain/build-godot.sh exports a game made from
 * templates-godot/ into dist/<slug>/godot/ -- an index.html, its .js loader,
 * the engine .wasm and the game .pck -- which the browser can run directly.
 * /play/<slug>/<file> serves those files; nothing else is reachable there.
 */
export const BROWSER_PLAY_DIR = 'godot';
export const BROWSER_PLAY_FILE = /^(?!\.)[A-Za-z0-9_.-]{1,80}$/;

export function browserPlayDir(repoRoot, slug) {
    return join(distDir(repoRoot), slug, BROWSER_PLAY_DIR);
}

/*
 * Desktop downloads of a Godot game: dist/<slug>-<platform>.zip, written by
 * scripts/package-godot.sh after `build-godot.sh --desktop`. Listed only when
 * the file is there, in the order a visitor is most likely to need them.
 */
export const DESKTOP_PLATFORMS = Object.freeze([
    { platform: 'windows', label: 'Windows' },
    { platform: 'macos', label: 'Mac' },
    { platform: 'linux', label: 'Linux' },
]);

export function desktopZip(repoRoot, slug, platform) {
    return join(distDir(repoRoot), `${slug}-${platform}.zip`);
}

export function desktopDownloads(repoRoot, slug, base = '') {
    if (!isValidSlug(slug)) return [];
    const out = [];
    for (const { platform, label } of DESKTOP_PLATFORMS) {
        const file = desktopZip(repoRoot, slug, platform);
        if (existsSync(file)) {
            out.push({ platform, label, url: linkFor(base, `/desktop/${slug}/${platform}`), bytes: statSync(file).size });
        }
    }
    return out;
}

export function hasBrowserPlay(repoRoot, slug) {
    return isValidSlug(slug) && existsSync(join(browserPlayDir(repoRoot, slug), 'index.html'));
}

export function distDir(repoRoot) {
    return join(repoRoot, 'dist');
}

export const PREVIEW_DIR = 'preview';

/*
 * A screenshot filename, rebuilt rather than passed through.
 *
 * scripts/preview.sh writes frame-1.png, frame-2.png, frame-3.png. The
 * pattern is a little wider than that so a hand-placed hero shot works too,
 * but it is still a whitelist: the name goes nowhere near the filesystem
 * until it has been matched and reassembled, which is the same discipline
 * /downloads uses and for the same reason.
 */
const PREVIEW_PATTERN = /^([a-z0-9][a-z0-9-]{0,39})\.png$/;

export function previewFileName(name) {
    const match = typeof name === 'string' ? PREVIEW_PATTERN.exec(name) : null;
    return match ? `${match[1]}.png` : null;
}

export function previewDir(repoRoot, slug) {
    return join(gameDir(repoRoot, slug), PREVIEW_DIR);
}

/**
 * The screenshots a game actually has, as URLs.
 *
 * Empty for every game today: scripts/preview.sh cannot capture anything
 * because Dolphin never starts the emulated machine here, so the three
 * preview/ directories on disk are all empty. The front end falls back to a
 * drawn placeholder. This exists so that the day a frame IS captured, it
 * appears with no further work.
 */
export function listScreenshots(repoRoot, slug, base = LEGACY_BASE) {
    const dir = previewDir(repoRoot, slug);
    if (!existsSync(dir)) {
        return [];
    }
    try {
        return readdirSync(dir)
            .filter((name) => previewFileName(name) !== null)
            .sort()
            .map((name) => linkFor(base, `/api/games/${slug}/${PREVIEW_DIR}/${name}`));
    } catch {
        return [];
    }
}

export function logPath(repoRoot, slug) {
    return join(gameDir(repoRoot, slug), FORGE_LOG);
}

/*
 * forge/log.js writes "## Result: FORGED" or "## Result: FAILED" as the last
 * thing a run does (log.js:237-252). Its PRESENCE is all this needs -- the
 * question is only "did the run reach its end", not "what did it say", so
 * there is no need to care that `forge review` appends another section after
 * it. Anything reading the verdict itself would have to take the LAST match.
 */
const RESULT_MARKER = /^## Result: (?:FORGED|FAILED)$/m;

function logReachedTheEnd(dir) {
    const path = join(dir, FORGE_LOG);
    if (!existsSync(path)) {
        return false;
    }
    try {
        return RESULT_MARKER.test(readFileSync(path, 'utf8'));
    } catch {
        /* An unreadable log says nothing about whether the run finished. */
        return false;
    }
}

/**
 * What state this folder is in, given its record and any live job for it.
 *
 * @param {{dir: string, record: object|null, error: string|null, job: object|null}} input
 */
export function deriveStatus({ dir, record, error, job }) {
    /*
     * A live job wins over the folder, because while a run is in flight the
     * folder is mid-write by definition. Only the two LIVE states override;
     * once the child has exited, the record it left is the authority and a
     * finished job has nothing to add.
     */
    if (job?.state === 'running') {
        return STATUS_BUILDING;
    }
    if (job?.state === 'queued') {
        return STATUS_QUEUED;
    }

    if (error) {
        return STATUS_UNREADABLE;
    }
    if (record) {
        /*
         * Only the two forge can write. A hand-edited `status: "shipped"`
         * parses perfectly well, and passing an unknown token through to a
         * client that switches on it would be worse than admitting the record
         * cannot be interpreted.
         */
        return record.status === STATUS_OK || record.status === STATUS_FAILED
            ? record.status
            : STATUS_UNREADABLE;
    }

    return logReachedTheEnd(dir) ? STATUS_NO_RECORD : STATUS_INTERRUPTED;
}

/*
 * The seven record fields plus two the server derives. Nothing more: the
 * description, the prose from meta.xml and the controls belong on the detail
 * endpoint, which is what a game page calls, and putting them in the listing
 * would mean reading three extra files per game to render a row that does not
 * show them.
 *
 * `slug` comes from the DIRECTORY NAME, not from the record. The directory is
 * what every path is built from, so if the two ever disagreed the directory
 * is the one that is true.
 *
 * THE RECORD FIRST, THEN THE JOB. There is a window -- the whole build, up to
 * twenty minutes -- in which the directory has been scaffolded but game.json
 * has not been written, because forge writes the record LAST so that it also
 * covers the runs that fail. In that window the record is null, and reading
 * only the record meant a remix in progress reported `parent: null`: its page
 * showed no lineage and its parent's remix count silently dropped it until the
 * build finished. pendingSummary() below already took these four from the job
 * for the seconds BEFORE scaffolding, which made the gap look like it was
 * handled. Found by running a real Surprise me and watching the listing, not
 * by reading this function.
 */
export function gameSummary({
    repoRoot, slug, dir, record, error, job = null, base = LEGACY_BASE,
}) {
    /*
     * The consoles are resolved FIRST, because each package's name depends on
     * one. See the note on `target` below for why this is targetsOf and not a
     * nullable field, and packageName() for the bug this ordering fixes.
     */
    const targets = record
        ? targetsOf(record)
        : (job?.targets ?? (job?.target ? [job.target] : [TARGET_DEFAULT]));
    /*
     * A GODOT GAME IS NOT FOR A CONSOLE. One made from templates-godot/ is
     * played on Windows, Mac and Linux (desktopDownloads) or in the browser
     * (browserPlay), never from an SD card -- so it has no console rows and no
     * SD download, and the page says where it does run instead. `target` keeps
     * its every-row guarantee for the readers that switch on it; `platform` is
     * what tells them to look past it. Read from the folder, like everything
     * else here: project.godot is what makes a directory a Godot game.
     */
    const desktop = existsSync(join(dir, 'project.godot'));
    const [target] = targets;
    const pkg = packageName(slug, target);
    const hasZip = existsSync(join(distDir(repoRoot), pkg));

    /*
     * ONE ROW PER CONSOLE, DERIVED AT READ TIME AND NEVER STORED.
     *
     * game.json keeps `targets` as a flat array of strings, and that is not a
     * stylistic choice: GAME_JSON_KEYS is used as JSON.stringify's replacer,
     * and an array replacer is RECURSIVE -- so `targets: [{target, status}]`
     * would keep whichever INNER keys happen to be in the allowlist and
     * silently drop the rest. It would appear to work today, because both
     * `target` and `status` are in that list, and break the day `target`
     * leaves it. Deriving from the filesystem cannot rot that way.
     *
     * `download` is the honest signal per console for the same reason it is
     * for the game as a whole: a FAILED game still has a .dol, because
     * forge/finish.js fails at the description check, which is after the
     * build. The zip is the last step.
     */
    const builds = targets.map((one) => {
        const name = packageName(slug, one);
        const present = existsSync(join(distDir(repoRoot), name));
        return {
            target: one,
            /*
             * THROUGH linkFor, like the two whole-game links below it. This
             * row was written against a server with no versioned API and
             * handed back a bare `/downloads/x`, so a /api/v1 caller reading
             * the per-console list was sent off the versioned surface on its
             * second call -- which test/server/v1.test.js's "never hands back
             * a link off the version" is exactly the guard for.
             */
            download: present ? linkFor(base, `/downloads/${name}`) : null,
        };
    });
    /*
     * Discs are made one at a time by hand, so the file on disk is the only
     * thing that can say whether this game has one. Deriving it from status
     * would offer a link to 404 for every game that was never pressed.
     */
    /*
     * AND THE DREAMCAST'S DISC IS A DIFFERENT FILE, which is the whole reason
     * this is not one `existsSync`. For every other console `discDownload` is
     * the Wii's collector disc; for the Dreamcast the disc is the deliverable,
     * and it is the ISO scripts/make-dreamcast-iso.py builds. Reading
     * discName() for a Dreamcast game would report no disc for the one console
     * that has nothing else -- which is exactly what `forge burn` refused on
     * before this existed.
     */
    const discFile = target === 'dreamcast' ? dreamcastIsoName(slug) : discName(slug);
    const hasDisc = existsSync(join(distDir(repoRoot), discFile));
    return {
        slug,
        title: record?.title ?? null,
        prompt: record?.prompt ?? job?.prompt ?? null,
        template: record?.template ?? job?.template ?? null,
        /*
         * targetOf, and NOT `record?.target ?? job?.target ?? null`. Every
         * other field here falls back to null because it genuinely can be
         * unknown; a console cannot. A record without one is a Wii game from
         * before there was a choice, so null would make the page say "we do
         * not know what this runs on" about a game that definitely runs on a
         * Wii -- and the install instructions are chosen from this value.
         *
         * The job is still consulted first-ish: game.json is written LAST, so
         * for the whole of a build the only place the chosen console exists is
         * the job.
         */
        /* The PRIMARY console, which is targets[0]. Kept beside `targets` for
         * every consumer written when a game had exactly one -- the install
         * sentence, the row in `forge list`, the MCP summary. Anything showing
         * a row PER console reads `builds` instead. */
        target,
        /* Every console this game is for, and one build row each. */
        targets,
        builds: desktop ? [] : builds,
        parent: record?.parent ?? job?.parent ?? null,
        /* The job's enqueue time rather than null, so a game being built now
         * sorts with the newest instead of falling to the bottom next to the
         * one that predates records. */
        createdAt: record?.createdAt ?? job?.enqueuedAt ?? null,
        status: deriveStatus({ dir, record, error, job }),
        /*
         * Only when the archive is really there. A FAILED game still has a
         * .dol and a dist/<slug>/boot.dol -- forge/finish.js fails at the
         * description check, which is after the build -- so "has a binary" is
         * not a test of anything. The zip is the last step and the only
         * honest signal.
         */
        platform: desktop ? PLATFORM_DESKTOP : PLATFORM_CONSOLE,
        download: hasZip && !desktop ? linkFor(base, `/downloads/${pkg}`) : null,
        discDownload: hasDisc && !desktop ? linkFor(base, `/downloads/${discFile}`) : null,
        /*
         * RECORD ONLY, with no job fallback, and that is the whole point of
         * the field. A job is a build this machine is running; a hardware
         * stamp is a person's report of a game on a real console. There is no
         * sense in which a job could supply one, and a `?? job?.…` here would
         * be an invitation for something to start.
         *
         * Passed through as the OBJECT rather than as a boolean, so the page
         * can say which machine and when. A bare `hardwareVerified: true`
         * would make the badge unfalsifiable from the front end -- see
         * forge/game-json.js on why `{}` is the dangerous shape.
         */
        hardwareTested: record?.hardwareTested ?? null,
        /*
         * Record first then job, like the four above, and for the sharpest
         * version of that reason: these two decide who may SEE the row.
         * Reading only the record would make every game public for the whole
         * of its build.
         */
        ...ownership({ record, job }),
    };
}

/* A job that has been accepted but has not scaffolded a directory yet. There
 * is no folder to read, so every record field is genuinely unknown. */
function pendingSummary(job) {
    return {
        slug: job.slug,
        title: null,
        prompt: job.prompt,
        template: job.template ?? null,
        /*
         * THE FUNCTION THE COMMENT BELOW SAYS GETS MISSED. `target` is the
         * fourth field to be threaded through this seam and this is the
         * fourth time this line has had to be remembered.
         *
         * TARGET_DEFAULT and not null, unlike every neighbour: a queued job
         * always has a console, because create.js resolves one before
         * enqueueing. A null here would make the page say it does not know
         * what a game runs on while it is being built for a console somebody
         * explicitly picked.
         */
        target: job.targets?.[0] ?? job.target ?? TARGET_DEFAULT,
        /*
         * AND THE LIST, WHICH IS THE FIFTH FIELD THROUGH THIS SEAM -- the
         * comment above was written about the fourth and predicted this.
         *
         * `builds` is present and EMPTY rather than absent. A queued game has
         * no zip for any console yet, so a row per console with a null
         * download would be truthful and useless; an absent key would make
         * every consumer write `summary.builds ?? []` and one of them would
         * forget. Empty says "no packages yet" in a shape the caller can
         * iterate.
         */
        targets: job.targets ?? (job.target ? [job.target] : [TARGET_DEFAULT]),
        builds: [],
        /* A queued REMIX knows its parent before it has a directory. Reading
         * it from the job rather than hard-coding null is what stops an
         * in-flight remix being listed as a fresh forge. */
        parent: job.parent ?? null,
        createdAt: job.enqueuedAt ?? null,
        status: pendingStatus(job.state),
        download: null,
        discDownload: null,
        /*
         * THE SEAM THE CHANGELOG ALREADY HAS A SCAR ON. Threading `parent`
         * took five edits and this function was the one that got missed --
         * "missing that last one lists an in-flight remix as a brand-new game
         * that appeared from nowhere". For these two fields the same omission
         * means a private game is listed publicly from the moment somebody
         * presses the button until the record lands twenty minutes later,
         * which is exactly when they are watching it.
         */
        ...ownership({ job }),
    };
}

/*
 * A job with no directory is usually waiting or running -- but a child that
 * dies before forge scaffolds anything (no Claude login, a missing tool, a
 * crash on start) leaves a FAILED job with no folder. That used to fall
 * through to "queued", so the page sat on "Waiting to start" forever for a
 * run that was already over. A finished job here can only have ended badly:
 * a successful run always writes its folder.
 */
export function pendingStatus(state) {
    if (state === 'running') {
        return STATUS_BUILDING;
    }
    if (state === 'failed' || state === 'done') {
        return STATUS_FAILED;
    }
    return STATUS_QUEUED;
}

/*
 * The last "Why it failed" line forge/log.js wrote into the result block, or
 * null. Only the tail of the log is read: a long run's log is mostly agent
 * transcript, and the result block is always at the end.
 */
export const FAILURE_TAIL_BYTES = 64 * 1024;
const WHY_LINE = /^- \*\*Why it failed:\*\* (.+)$/gm;

export function readFailureReason(dir) {
    const path = join(dir, FORGE_LOG);
    if (!existsSync(path)) {
        return null;
    }
    let text;
    try {
        text = readFileSync(path, 'utf8');
    } catch {
        return null;
    }
    const tail = text.length > FAILURE_TAIL_BYTES ? text.slice(-FAILURE_TAIL_BYTES) : text;
    let last = null;
    for (const match of tail.matchAll(WHY_LINE)) {
        last = match[1].trim();
    }
    return last ? last.slice(0, 500) : null;
}

/**
 * The "may this caller reach this game" question, bound to one server.
 *
 * Shared rather than written four times, because four routes need it -- the
 * log, the screenshots, the SD package and the unfurled page -- and they do
 * not all live in the same file. Each hands over BYTES or raw log lines
 * rather than a summary object, so none of them builds a detail whose null
 * return would already have answered the question.
 *
 * It lives here rather than in visibility.js because the path to a game is
 * this module's knowledge, and visibility.js importing gameDir would make the
 * two files circular.
 *
 * A slug with no record is reachable. Not a hole: a game.json that does not
 * exist cannot claim an owner, the only game committed to this repository is
 * exactly that case, and dist/ holds four reference packages with no game
 * directory at all.
 *
 * @param {{repoRoot: string, queue: object, viewer: Function}} input
 */
export function createReach({ repoRoot, queue, viewer }) {
    return (slug, req) => canReach(
        ownership({
            record: readGameJson(gameDir(repoRoot, slug)).record,
            job: queue.job(slug),
        }),
        viewer(req),
    );
}

/**
 * A row as a client is allowed to see it.
 *
 * `owner` goes no further than this module. The prompt asks for ownership to
 * be ENFORCED, never displayed, and an owner id is an account identifier --
 * publishing one on every public game would hand out a list of which account
 * made what, for no feature. What a page actually needs is "is this mine",
 * which is one bit and cannot be used to enumerate anybody.
 *
 * `visibility` DOES go out: the owner needs to see what their game is set to,
 * and the toggle on the game page needs something to show. For a game that is
 * not yours the value is public or unlisted by construction -- a private one
 * never reaches a projection -- so it tells a stranger nothing they did not
 * already know by being able to see it.
 */
function forViewer(row, viewer) {
    const { owner, ...rest } = row;
    return { ...rest, mine: owner !== null && viewer !== null && owner === viewer };
}

/**
 * Every game the viewer may see, newest first -- the listing behind
 * GET /api/games.
 *
 * `jobs` are this server's live (queued or running) jobs. Those whose
 * directory does not exist yet are prepended: a run accepted ten seconds ago
 * is the newest thing there is, and a gallery that did not show it would look
 * broken to the person who just pressed the button.
 *
 * BOTH SOURCES ARE FILTERED. The on-disk rows and the pending ones are
 * assembled separately and a filter applied to only one of them is a hole that
 * is open for the twenty minutes a build takes -- see pendingSummary.
 *
 * @param {{repoRoot: string, jobs?: Array<object>, viewer?: string|null}} input
 */
export function listGameSummaries({
    repoRoot, jobs = [], viewer = null, base = LEGACY_BASE,
}) {
    const jobBySlug = new Map(jobs.map((job) => [job.slug, job]));

    /* listGames already sorts newest-first and puts recordless games last,
     * and it survives a corrupt record rather than throwing -- which matters
     * here, because the listing is how somebody finds out one is corrupt. */
    const onDisk = listGames(repoRoot).map((game) => gameSummary({
        base,
        repoRoot,
        slug: game.slug,
        dir: game.dir,
        record: game.record,
        error: game.error,
        job: jobBySlug.get(game.slug) ?? null,
    }));

    const scaffolded = new Set(onDisk.map((game) => game.slug));
    const pending = jobs
        .filter((job) => !scaffolded.has(job.slug))
        .map(pendingSummary);

    const visible = [...pending, ...onDisk].filter((row) => canList(row, viewer));

    /*
     * Counts derived over the FILTERED set, so a private remix cannot tick a
     * public parent's counter. That makes a displayed count viewer-dependent
     * -- the owner of a private child sees one more than a stranger does --
     * which is the correct answer rather than a wart: the alternative leaks
     * the existence of a private game as an increment somebody can watch.
     */
    return withRemixCounts(visible).map((row) => forViewer(row, viewer));
}

/** The five predefined XML entities, which is all meta.xml can contain. */
function decodeXml(text) {
    return text
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        /* Ampersand last, or "&amp;lt;" would decode twice into "<". */
        .replace(/&amp;/g, '&');
}

/*
 * The "Controls" row for a template, out of templates/README.md.
 *
 * Guarded at every step rather than called optimistically: `template` is null
 * for a game with no record, parseCatalog THROWS on a malformed table and
 * templateByName THROWS on a name it does not know -- and a game page is not
 * worth a 500. Unknown controls are null, which the page prints as a sentence
 * rather than an empty row.
 *
 * stripMarkup has already removed the bold, so the value is plain text.
 */
function controlsFor(repoRoot, template) {
    if (!template) {
        return null;
    }
    try {
        const catalog = parseCatalog(readFileSync(join(repoRoot, 'templates', 'README.md'), 'utf8'));
        const row = templateByName(catalog, template).rows
            .find((entry) => entry.label === 'Controls');
        return row?.value ?? null;
    } catch {
        return null;
    }
}

function readIfPresent(path) {
    if (!existsSync(path)) {
        return null;
    }
    try {
        return readFileSync(path, 'utf8');
    } catch {
        return null;
    }
}

/*
 * meta.xml carries the only prose a FAILED game has, and the only prose any
 * game had before description.md existed. Matched with a regex rather than
 * parsed, because this reads one known file that forge itself generated from
 * a fixed template -- bringing in an XML parser to read two elements out of
 * it would be the heavier, not the safer, choice.
 */
function metaDescriptions(dir) {
    const xml = readIfPresent(join(dir, META_XML));
    if (xml === null) {
        return { shortDescription: null, longDescription: null };
    }
    const pick = (tag) => {
        const match = xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
        return match ? decodeXml(match[1]).trim() : null;
    };
    return {
        shortDescription: pick('short_description'),
        longDescription: pick('long_description'),
    };
}

/**
 * One game in full -- GET /api/games/:slug.
 *
 * Returns null when there is no such directory, so the caller can 404 without
 * having to know how a game is stored.
 *
 * @param {{repoRoot: string, slug: string, job?: object|null,
 *          jobs?: Array<object>}} input
 */
export function readGameDetail({
    repoRoot, slug, job = null, jobs = [], viewer = null, base = LEGACY_BASE, playLink = null,
}) {
    const dir = gameDir(repoRoot, slug);
    const stream = linkFor(base, `/api/forge/${slug}/stream`);

    if (!existsSync(dir)) {
        /* A queued job has no directory yet, but it is still a real thing
         * somebody can ask about and stream. Anything read off disk is
         * genuinely unknown rather than empty. */
        if (!job) {
            return null;
        }
        /*
         * BOTH EXITS OF THIS FUNCTION ENFORCE, and this is the one that is
         * easy to miss. A game is reachable here for the seconds between
         * being accepted and being scaffolded, with no record in existence --
         * so the only thing that knows it is private is the job. Returning
         * null is the existing "no such game" idiom and every caller already
         * turns it into a 404, which is also the right answer to "that is not
         * yours": a 403 would confirm the game exists.
         */
        if (!canReach(ownership({ job }), viewer)) {
            return null;
        }
        return {
            ...forViewer(pendingSummary(job), viewer),
            remixCount: 0,
            /* A queued remix knows its parent before it has a directory, so
             * its page can show where it came from while it is still
             * building -- which is exactly when somebody is looking at it. */
            lineage: lineageOf(job.slug, listGames(repoRoot), [
                { slug: job.slug, parent: job.parent ?? null },
            ]),
            /* A queued remix inherits its parent's template, but nothing has
             * read the parent yet, so the controls are genuinely unknown. */
            controls: null,
            screenshots: [],
            shortDescription: null,
            longDescription: null,
            description: null,
            choices: [],
            browserPlay: null,
            desktopDownloads: [],
            hasLog: false,
            failureReason: pendingStatus(job.state) === STATUS_FAILED
                ? 'the build process stopped before it wrote a log'
                : null,
            stream,
        };
    }

    const { record, error } = readGameJson(dir);

    /*
     * The on-disk exit. Checked before anything else is read, so a refused
     * request does not go on to parse meta.xml, walk the tree or open
     * description.md for a game the caller may not see.
     */
    if (!canReach(ownership({ record, job }), viewer)) {
        return null;
    }

    const description = readIfPresent(join(dir, DESCRIPTION));

    /*
     * ONE listing, two answers. The count and the lineage both need every
     * game's `parent`, so they share a single pass -- this replaces a
     * remixCountFor() that scanned the whole tree for one number and then
     * disagreed with the listing endpoint about it.
     *
     * `jobs` is every live job, not just this game's: what bumps THIS game's
     * count is a queued remix OF it, which is a different job entirely. A
     * record cannot know about one, and that is the only thing the derivation
     * has over the stored copy.
     */
    const onDisk = listGames(repoRoot);
    const jobBySlug = new Map(jobs.map((live) => [live.slug, live]));
    const scaffolded = new Set(onDisk.map((game) => game.slug));

    /*
     * The job's parent stands in wherever the record has none -- the same
     * window gameSummary() explains, where a remix has a directory but has not
     * written game.json yet. Without this, a build in progress counted toward
     * nobody for the twenty minutes it ran and its own page showed no lineage.
     */
    /*
     * Only children the viewer may list, because childCounts turns each pair
     * into a visible number. A private remix of a public game would otherwise
     * raise that game's count on everybody's screen -- which publishes the
     * existence of a private game as an increment a stranger can watch, and
     * can be used to probe for one by remixing and reading the delta.
     */
    const pairs = [
        ...onDisk
            .filter((game) => canList(
                ownership({ record: game.record, job: jobBySlug.get(game.slug) ?? null }),
                viewer,
            ))
            .map((game) => ({
                slug: game.slug,
                parent: game.record?.parent ?? jobBySlug.get(game.slug)?.parent ?? null,
            })),
        ...jobs
            .filter((live) => !scaffolded.has(live.slug) && live.parent)
            .filter((live) => canList(ownership({ job: live }), viewer))
            .map((live) => ({ slug: live.slug, parent: live.parent })),
    ];
    const counts = childCounts(pairs);

    return {
        ...forViewer(gameSummary({ repoRoot, slug, dir, record, error, job, base }), viewer),
        ...metaDescriptions(dir),
        remixCount: counts.get(slug) ?? 0,
        lineage: lineageOf(slug, onDisk, pairs, viewer),
        controls: controlsFor(repoRoot, record?.template ?? null),
        screenshots: listScreenshots(repoRoot, slug, base),
        description: description === null ? null : description.trim(),
        choices: readChoices(dir),
        /* Present only when a Godot web build exists: the game page embeds it. */
        /* Where the web build plays from is the server's decision, not this
         * module's (Prompt 55): a separate play origin, the same origin in
         * single-user mode, or nowhere. `playLink` returns null for nowhere. */
        browserPlay: hasBrowserPlay(repoRoot, slug)
            ? (playLink
                ? playLink(slug, { visibility: record?.visibility ?? 'public' })
                : linkFor(base, `/play/${slug}/index.html`))
            : null,
        desktopDownloads: desktopDownloads(repoRoot, slug, base),
        /* So a client knows whether the stream will have anything in it. */
        hasLog: existsSync(join(dir, FORGE_LOG)),
        /* Plain words for the failure card. Only for a run that did not
         * succeed: an OK game's log may contain old repair-attempt lines. */
        failureReason: record?.status === STATUS_FAILED || (!record && !error)
            ? readFailureReason(dir)
            : null,
        stream,
    };
}
