/*
 * scaffold.js -- putting a copy of a template in games/<slug>/ and renaming it.
 *
 * Two jobs, both unglamorous, both places where a plausible-looking shortcut
 * produces a game that is wrong in a way nothing downstream notices.
 *
 * 1. THE COPY MUST LEAVE THE ARTIFACTS BEHIND. A template directory holds its
 *    own build output -- build/, <name>.dol, <name>.elf, icon.png -- gitignored
 *    but sitting right there on disk. Copy them along and toolchain/build.sh
 *    will find that stale .dol: it looks for <game-name>.dol, does not find one
 *    (the copy is called platformer.dol, the game is called something else) and
 *    then ACCEPTS A LONE *.dol as the answer (build.sh:108-117). So a run where
 *    the agent broke the code badly enough to produce no binary at all would
 *    still package and ship -- an unmodified Cavern Run, under the new game's
 *    name. The copy excludes them, and assertNoArtifacts() checks afterwards
 *    rather than trusting that it did.
 *
 * 2. THE RENAME IS MECHANICAL, SO FORGE DOES IT, NOT THE AGENT.
 *    templates/CUSTOMIZING.md section 2 lists exactly where a game's name
 *    lives, and the list is not uniform: SAVE_NAME exists in platformer and
 *    top-down but pointer-shooter hard-codes the name at its hiscore_mount()
 *    call instead. An agent that misses one ships a game whose title screen
 *    says CAVERN RUN, or which silently loads another game's high score. Every
 *    site below is rewritten by pattern and then asserted.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, copyFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';

/*
 * What never gets copied. Mirrors .gitignore's build output rules, which is the
 * same list for the same reason -- nothing generated belongs in a new game.
 * icon.png is excluded as well even though it is not build output: it is
 * derived from the game's TITLE by make-icon.sh, so the template's icon is
 * actively wrong for the new game, and forge regenerates it.
 */
export const DENY_DIRS = ['build'];
export const DENY_EXTENSIONS = [
    '.dol', '.elf', '.map', '.o', '.d',
    /*
     * The containers the three newer consoles build. A stale one copied into a
     * fresh game is a binary of somebody else's game sitting beside its
     * source, and on the PSP it is one the firmware would happily boot.
     *
     * MATCHED CASE-INSENSITIVELY, which is not fussiness. PSPSDK writes
     * EBOOT.PBP and PARAM.SFO in capitals -- those are the literal filenames
     * the firmware looks for -- so a lowercase-only list let both straight
     * through into a forged game. Found by forging one and looking at what
     * landed in the directory, not by reading this list.
     */
    '.gba', '.pbp', '.prx', '.bin', '.cue', '.sfo', '.gen', '.z64', '.nds',
];
/* 1ST_READ.BIN is caught by '.bin' above. '.elf' is NOT in that list and
 * must not be: forge/scaffold.js's own deny list is about what may be
 * COPIED into a game, and templates-dreamcast's deliverable IS an .elf --
 * banning it would make that console's package impossible to assemble. */
export const DENY_NAMES = ['icon.png', '.DS_Store'];

/*
 * Additionally excluded when the SOURCE is a forged game rather than a
 * template -- i.e. by `forge remix`. A template contains none of these; a
 * forged game contains all three, and inheriting each is wrong in its own way:
 *
 *   description.md  the sharpest one. Prompt 17 fails a run that lacks a
 *                   description, so a remix carrying the parent's would pass
 *                   that check INSTANTLY and ship a game described as its
 *                   parent. The check becomes vacuous in exactly the case it
 *                   exists for.
 *   game.json       the child would claim the parent's slug, title, prompt and
 *                   parent. If it then failed before writing its own, two
 *                   directories would answer to one slug in `forge list`.
 *   forge-log.md    the child's log must be its own run, not two interleaved
 *                   under one heading.
 */
export const DENY_FOR_REMIX = ['description.md', 'game.json', 'forge-log.md'];

/*
 * THE GAME'S SHARED LAYER -- the files that are the game rather than the
 * console, and therefore exist ONCE per game however many consoles it is for.
 *
 * Prompt 46 made a game multi-target, and that turned an asymmetry nobody had
 * to care about into a correctness problem. templates/ is simultaneously the
 * canonical copy of the gameplay logic AND the Wii's console layer, so a Wii
 * game got arena.c and stages.c in its own directory and every other console
 * STAGED them out of pristine templates/ -- which forge/guards.js forbids the
 * agent from editing. The agent therefore had strictly more editing power on a
 * Wii game than on any other console, and a wii+gba game would have shipped
 * the real game for the Wii and the untouched template for the GBA.
 *
 * So a game holds exactly ONE copy of them, in the game root's source/, and
 * every extra console's tree stages from `../source` instead of from
 * templates/. The game root is the PRIMARY tree, which is where a single-target
 * game has always been -- so nothing the agent is told, no doc that says
 * `source/config.h`, and no test that writes one had to change. A second
 * console adds a subdirectory; it does not move the first.
 *
 * These names are what each extra tree is told NOT to copy, which is the half
 * that makes it one copy rather than two. Two copies of stages.c would drift,
 * and they would drift into one console playing a different game from the
 * other -- which compiles, packages and ships.
 *
 * stages.c IS ON THIS LIST AND THAT IS THE POINT. templates/README.md calls it
 * "Reskin: the content -- the STAGE_TYPES schedule", so it is the file an agent
 * edits to make the game be about something. A shared layer that held only
 * headers would have left exactly the interesting file per-console.
 *
 * theme.h is here for the same reason one step further: it is the title and the
 * palette, so a reskin has to reach every console from one file. config.h is
 * NOT here -- it is the screen size and the buttons, which is what genuinely
 * differs per machine.
 *
 * PER TEMPLATE, AND MOST TEMPLATES HAVE NONE. This list is top-down's, because
 * top-down is the only template that exists in more than one tree -- the first
 * draft hard-coded it as "the" shared layer and `platformer` promptly failed to
 * be forged at all, since its gameplay files are levels.c, physics.c and
 * boss.c and it has no theme.h. A template that lives in one tree has nothing
 * to share FROM, so its entry is absent and the layout degenerates to exactly
 * what it was before this change.
 *
 * test/forge/game-layout.test.js keys off the filesystem and each tree's
 * STAGE_TD rather than this comment: a template that gains a second tree
 * without gaining an entry here, or an entry whose basenames drift from what
 * the Makefiles actually stage, fails there.
 */
export const SHARED_LAYER_BY_TEMPLATE = {
    'top-down': [
        ...['arena', 'stages', 'enemy', 'input', 'run', 'spawn']
            .flatMap((base) => [`${base}.c`, `${base}.h`]),
        'theme.h',
    ],
};

/**
 * The files a game owns once, however many consoles it is for.
 *
 * @param {string} templateName
 * @returns {string[]} possibly empty, which means "no shared layer"
 */
export function sharedLayerFor(templateName) {
    return SHARED_LAYER_BY_TEMPLATE[templateName] ?? [];
}

/*
 * WHICH MAKE PROJECTS ARE devkitPPC, AS ONE PATTERN RATHER THAN TWO.
 *
 * A devkitPPC game has a meta.xml -- the Homebrew Channel manifest -- and no
 * other make-based tree does. The test is the rules file its Makefile includes,
 * and it is needed twice: applyRename decides whether to REWRITE the manifest,
 * verifyRename decides whether to REQUIRE it.
 *
 * It used to be written out at both sites, and they drifted: the verifier's
 * copy was missing `ds_rules`, `n64.mk` and `kos-cc`, so a Nintendo 64 or
 * Dreamcast game was classified devkitPPC there and rejected with "meta.xml:
 * no <name> element at all" -- a manifest neither console can use. One
 * constant, so a tenth console added to one list cannot be missing from the
 * other.
 */
const NON_DEVKITPPC_MAKEFILE =
    /gba_rules|ds_rules|PSPSDK|build\.mak|makefile\.gen|n64\.mk|kos-cc/;

export class ScaffoldError extends Error {}

function isDenied(name, isDirectory, extraNames = []) {
    if (isDirectory) {
        return DENY_DIRS.includes(name);
    }
    return (
        DENY_NAMES.includes(name) ||
        extraNames.includes(name) ||
        DENY_EXTENSIONS.some((ext) => name.toLowerCase().endsWith(ext))
    );
}

function walk(root, current = root, found = [], extraNames = []) {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
        const full = join(current, entry.name);
        if (isDenied(entry.name, entry.isDirectory(), extraNames)) {
            continue;
        }
        if (entry.isDirectory()) {
            walk(root, full, found, extraNames);
        } else if (entry.isFile()) {
            found.push(relative(root, full));
        }
    }
    return found;
}

/**
 * Copies a template directory, leaving its build output behind.
 *
 * @param {{from: string, to: string, force?: boolean}} options
 * @returns {string[]} the files copied, relative to `to`, sorted
 */
export function copyTemplate({ from, to, force = false, denyNames = [] }) {
    if (!existsSync(from) || !statSync(from).isDirectory()) {
        throw new ScaffoldError(`no such template directory: ${from}`);
    }

    if (existsSync(to)) {
        /*
         * Refused rather than merged or overwritten. A second forge run on the
         * same prompt would otherwise half-overwrite a game somebody had since
         * edited by hand -- and the files it did not happen to overwrite would
         * stay, leaving a mixture neither version would build from.
         */
        if (!force) {
            throw new ScaffoldError(
                `${to} already exists. Re-run with --force to replace it, or ` +
                'change the prompt so it gets a different name.',
            );
        }
        rmSync(to, { recursive: true, force: true });
    }

    const files = walk(from, from, [], denyNames).sort();
    if (files.length === 0) {
        throw new ScaffoldError(`${from} has no files to copy`);
    }

    for (const rel of files) {
        const target = join(to, rel);
        mkdirSync(dirname(target), { recursive: true });
        copyFileSync(join(from, rel), target);
    }

    assertNoArtifacts(to, denyNames);
    return files;
}

/**
 * Copies a NAMED LIST of files, refusing if any is absent.
 *
 * copyTemplate takes a directory and a deny list, which is the right shape for
 * "everything except"; the game's shared layer is the opposite -- an exact
 * list, where a missing entry is a broken template rather than an absence to
 * tolerate. Hence `required` rather than a wildcard: a shared layer silently
 * short of stages.c would leave every console staging that file from the
 * pristine template, which is the failure this layer exists to prevent and is
 * invisible afterwards.
 *
 * @param {{from: string, to: string, names: string[]}} options
 * @returns {string[]} the files copied, relative to `to`, sorted
 */
export function copyFileList({ from, to, names }) {
    if (!existsSync(from) || !statSync(from).isDirectory()) {
        throw new ScaffoldError(`no such source directory: ${from}`);
    }
    if (!Array.isArray(names) || names.length === 0) {
        throw new ScaffoldError('copyFileList was given no file names, so it would copy nothing');
    }

    const missing = names.filter((name) => !existsSync(join(from, name)));
    if (missing.length > 0) {
        throw new ScaffoldError(
            `${from} is missing ${missing.join(', ')}. These are the files that make a `
            + 'game the same game on every console it was forged for, so a template '
            + 'without them cannot be forged for more than one.',
        );
    }

    mkdirSync(to, { recursive: true });
    for (const name of names) {
        copyFileSync(join(from, name), join(to, name));
    }
    return [...names].sort();
}

/*
 * Checked after the copy, not assumed from it. The deny list above is the only
 * thing standing between a run and finding 2, and a guard that is only ever
 * exercised by the code it guards is not evidence of anything.
 */
export function assertNoArtifacts(dir, denyNames = []) {
    const offenders = [];
    const scan = (current) => {
        for (const entry of readdirSync(current, { withFileTypes: true })) {
            const full = join(current, entry.name);
            if (isDenied(entry.name, entry.isDirectory(), denyNames)) {
                offenders.push(relative(dir, full));
                continue;
            }
            if (entry.isDirectory()) {
                scan(full);
            }
        }
    };
    scan(dir);
    if (offenders.length > 0) {
        throw new ScaffoldError(
            `${dir} contains build artifacts copied from the template: ` +
            `${offenders.join(', ')}. A stale .dol here can be packaged and ` +
            'shipped in place of the game that was supposed to be built.',
        );
    }
}

/*
 * A content hash of a game's source, ignoring build output and the forge log.
 *
 * Exists to answer one question: did the agent actually change anything? A
 * copied template compiles perfectly, so an invocation that errored out, hit
 * its budget cap or simply decided to do nothing leaves a game that BUILDS and
 * PACKAGES -- and forge would report success having shipped the template with
 * a new title on it. The build succeeding is not evidence that any work was
 * done, so that has to be checked separately.
 */
export function fingerprint(dir) {
    const hash = createHash('sha256');
    for (const rel of walk(dir).sort()) {
        /*
         * forge-log.md is written DURING the run, so counting it would make
         * every fingerprint differ and the check vacuous.
         *
         * description.md is excluded for a different reason: it is prose ABOUT
         * the game, not the game. An agent that wrote a paragraph and touched
         * no code has not forged anything, and must not be able to satisfy the
         * did-any-work check by describing a game it did not make.
         */
        if (rel === 'forge-log.md' || rel === 'description.md' || rel === 'game.json') {
            continue;
        }
        hash.update(rel);
        hash.update('\0');
        hash.update(readFileSync(join(dir, rel)));
        hash.update('\0');
    }
    return hash.digest('hex');
}

function escapeXml(text) {
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

/* A C string literal, for GAME_TITLE and SAVE_NAME. */
function escapeC(text) {
    return String(text).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/*
 * One substitution, with the match count asserted. `required` separates "this
 * template does not have a SAVE_NAME" -- true of pointer-shooter, and fine --
 * from "the pattern no longer matches anything", which means the templates have
 * moved and this file is silently doing nothing.
 */
/*
 * A value written LITERALLY into a substitute() replacement string.
 *
 * In String.replace's replacement, $$ $& $` $' and $<n> are patterns, and the
 * titles and descriptions spliced in here come from a stranger's prompt. The
 * December 2026 review found "steal $$$" losing a dollar sign in meta.xml, and
 * "$'" pasting the rest of a file into itself -- after which the next rename
 * found two SAVE_NAME lines and the forge stopped. Doubling every $ makes the
 * replacement write the value exactly as given; the $1 the patterns use on
 * purpose is in the literal around it, not in the value.
 */
const lit = (text) => String(text).replace(/\$/g, '$$$$');

function substitute(path, { pattern, replacement, what, required = true }) {
    const before = readFileSync(path, 'utf8');
    const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
    const matches = before.match(new RegExp(pattern.source, flags));
    const count = matches ? matches.length : 0;

    if (count === 0) {
        if (required) {
            throw new ScaffoldError(
                `${path}: found no ${what} to rewrite (looked for ${pattern}). ` +
                'The template has changed shape and this rename is a no-op.',
            );
        }
        return null;
    }
    if (count > 1) {
        throw new ScaffoldError(
            `${path}: found ${count} candidates for ${what} (${pattern}); ` +
            'refusing to guess which one names the game.',
        );
    }

    const after = before.replace(pattern, replacement);
    if (after !== before) {
        writeFileSync(path, after);
    }
    return { file: path, what };
}

/* meta.xml wants YYYYMMDDHHMMSS. */
function stampDate(date) {
    const pad = (n, w = 2) => String(n).padStart(w, '0');
    return (
        `${pad(date.getUTCFullYear(), 4)}${pad(date.getUTCMonth() + 1)}` +
        `${pad(date.getUTCDate())}${pad(date.getUTCHours())}` +
        `${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`
    );
}

/**
 * Renames a copied template in place, per templates/CUSTOMIZING.md section 2.
 *
 * @param {{
 *   dir: string, slug: string, title: string,
 *   shortDescription: string, longDescription: string,
 *   coder?: string, now?: Date,
 * }} options
 * @returns {Array<{file: string, what: string}>} the sites actually rewritten
 */
export function applyRename({
    dir,
    slug,
    title,
    shortDescription,
    longDescription,
    sharedDir = null,
    coder = 'Quovel',
    now = new Date(),
}) {
    const makefile = join(dir, 'Makefile');
    const metaXml = join(dir, 'meta.xml');
    const configH = join(dir, 'source', 'config.h');
    /*
     * WHERE THE TITLE AND THE SAVE NAME LIVE, which is not always config.h
     * since Prompt 46.
     *
     * That prompt split top-down's config.h: the constants that change when
     * the screen does stayed, and the console-independent ones -- the title,
     * the save name, the counts, the scores and every colour -- moved to a
     * theme.h the console trees share, so one reskin reaches every selected
     * console instead of only the first.
     *
     * platformer and pointer-shooter are NOT split and still carry both in
     * config.h, so this resolves per game rather than assuming either shape.
     * Getting it wrong is not subtle: substitute() below is `required`, and
     * when the title moved out from under it the rename refused 76 tests'
     * worth of runs with "the template has changed shape and this rename is
     * a no-op" -- which is that guard working exactly as written.
     *
     * AND SINCE THE PER-TARGET LAYOUT IT MAY NOT BE IN THIS DIRECTORY EITHER.
     * A multi-target game keeps theme.h in games/<slug>/shared/<template>/
     * source/, one copy for every console, so `sharedDir` is searched first
     * and `dir` second. Both orders are needed: a single-target game forged
     * before this change, and every template tree, still have it as a sibling
     * of config.h.
     */
    const themeCandidates = [
        ...(sharedDir ? [join(sharedDir, 'theme.h')] : []),
        join(dir, 'source', 'theme.h'),
    ];
    const themeH = themeCandidates.find((candidate) => existsSync(candidate)) ?? null;
    const reskinH = themeH ?? configH;
    const reskinName = themeH ? 'theme.h' : 'config.h';
    const mainC = join(dir, 'source', 'main.c');
    const cmakeLists = join(dir, 'CMakeLists.txt');
    const isoXml = join(dir, 'iso.xml');

    /*
     * WHICH KIND OF PROJECT THIS IS, decided by what is in it.
     *
     * Until Prompt 30 there was one answer: a Makefile, a meta.xml and a
     * config.h, and anything missing one of the three was not a game
     * directory. A PlayStation game has none of the first two -- it is a CMake
     * project, and meta.xml is a Homebrew Channel manifest for a console that
     * has no Homebrew Channel.
     *
     * The requirement is therefore per KIND rather than relaxed. Dropping
     * meta.xml from the universal list would have been the easy change and the
     * wrong one: a Wii game with no meta.xml is broken, and this function is
     * the only thing that would have noticed.
     */
    const cmakeProject = existsSync(cmakeLists);

    /*
     * THREE KINDS NOW, AND THE THIRD IS DETECTED POSITIVELY.
     *
     * Prompt 39 added two more make-based consoles -- a Game Boy Advance on
     * devkitARM and a PSP on PSPSDK -- and neither has a meta.xml, because
     * that file is a Homebrew Channel manifest and neither console has a
     * Homebrew Channel. So "has a Makefile" no longer implies "needs a
     * meta.xml".
     *
     * The tempting discriminator is the absence of meta.xml itself, and it is
     * the wrong one for exactly the reason the block above gives: a Wii game
     * that had LOST its meta.xml would be silently reclassified as a console
     * that never had one, and this function is the only thing that would have
     * noticed it was broken.
     *
     * So the signal is positive and comes from the Makefile's own include
     * line. wii_rules and gamecube_rules are devkitPPC's, and they are what a
     * Homebrew Channel app is built with; gba_rules and PSPSDK's build.mak are
     * not. A template whose Makefile says neither is treated as needing a
     * manifest, which is the safe default -- it fails loudly on a missing
     * meta.xml rather than quietly shipping without one.
     */
    const makefileText = !cmakeProject && existsSync(makefile)
        ? readFileSync(makefile, 'utf8')
        : '';
    /*
     * A MARKER PER NON-devkitPPC MAKEFILE, and the Genesis one is `makefile.gen`
     * -- the SGDK makefile every templates-genesis Makefile delegates to. The
     * Nintendo 64's is `n64.mk`, libdragon's equivalent, for the same reason,
     * the Nintendo DS's is `ds_rules`, and the Dreamcast's is `kos-cc` --
     * KallistiOS's compiler wrapper, which that tree's Makefile names in
     * its own compile rule rather than inheriting from an SDK rules file.
     *
     * `ds_rules` is the one that could NOT be shortened to a shared pattern
     * with the GBA's: both come from devkitARM and sit side by side in the
     * same image, so `gba_rules` and `ds_rules` differ by exactly the part
     * that says which console it is. Matching `_rules` would classify both as
     * one thing, which is precisely the distinction this test exists to make.
     *
     * The two are matched by their own names and NOT by one pattern covering
     * both: `makefile.gen` and `n64.mk` have no shared substring that a
     * devkitPPC Makefile lacks, and a regex loose enough to catch both would
     * start catching the thing this test exists to separate them from.
     *
     * The failure this prevents is silent in a particular way: an unrecognised
     * Makefile is classified as devkitPPC, and a devkitPPC project is then
     * REQUIRED to have a meta.xml, so a Genesis game would be rejected for
     * lacking a Homebrew Channel manifest that its console cannot use.
     */
    const devkitPpcProject = !cmakeProject && !NON_DEVKITPPC_MAKEFILE.test(makefileText);

    const kind = cmakeProject ? 'CMake' : 'make';

    const required = cmakeProject
        ? [cmakeLists, configH]
        : devkitPpcProject
            ? [makefile, metaXml, configH]
            : [makefile, configH];

    for (const path of required) {
        if (!existsSync(path)) {
            throw new ScaffoldError(
                `${dir} is not a ${kind} game directory: ${path} is missing`,
            );
        }
    }

    const changed = [];
    const record = (result) => {
        if (result) {
            changed.push(result);
        }
    };

    if (!cmakeProject) {
        /* The Makefile's output name. build.sh looks for <game-name>.dol
         * first, so getting this right is what keeps it off the lone-*.dol
         * fallback path. */
        record(substitute(makefile, {
            pattern: /^(TARGET\s*:=\s*)\S+$/m,
            replacement: `$1${lit(slug)}`,
            what: 'Makefile TARGET',
        }));
    }

    /*
     * meta.xml, which exists only on a Wii/GameCube game. The whole block is
     * conditional rather than each substitute() being `required: false`:
     * optional-everywhere would mean a Wii game whose meta.xml had lost its
     * <name> element renamed cleanly and shipped a lying manifest.
     *
     * Gated on devkitPpcProject rather than on !cmakeProject since Prompt 39:
     * the GBA and PSP templates are make projects too, and have no manifest to
     * rewrite.
     */
    if (devkitPpcProject) {
    record(substitute(metaXml, {
        pattern: /<name>[\s\S]*?<\/name>/,
        replacement: `<name>${lit(escapeXml(title))}</name>`,
        what: 'meta.xml <name>',
    }));
    record(substitute(metaXml, {
        pattern: /<coder>[\s\S]*?<\/coder>/,
        replacement: `<coder>${lit(escapeXml(coder))}</coder>`,
        what: 'meta.xml <coder>',
        required: false,
    }));
    record(substitute(metaXml, {
        pattern: /<release_date>[\s\S]*?<\/release_date>/,
        replacement: `<release_date>${stampDate(now)}</release_date>`,
        what: 'meta.xml <release_date>',
        required: false,
    }));
    /*
     * Both descriptions, not just the short one. The template's
     * long_description is a paragraph about Cavern Run's six levels of coins
     * and spikes; left in place it is a lying string shipped to the Homebrew
     * Channel, and no build, test or lint in this repo can see it.
     */
    record(substitute(metaXml, {
        pattern: /<short_description>[\s\S]*?<\/short_description>/,
        replacement: `<short_description>${lit(escapeXml(shortDescription))}</short_description>`,
        what: 'meta.xml <short_description>',
    }));
    record(substitute(metaXml, {
        pattern: /<long_description>[\s\S]*?<\/long_description>/,
        replacement: `<long_description>${lit(escapeXml(longDescription))}</long_description>`,
        what: 'meta.xml <long_description>',
    }));
    } else if (cmakeProject) {
        /*
         * `else if (cmakeProject)` AND NOT A BARE `else`, WHICH IS A BUG FIX.
         *
         * The bare `else` made this the catch-all for everything that is not
         * devkitPPC, and the only thing in it is the PlayStation's iso.xml. So
         * a GBA, PSP, Mega Drive, Nintendo 64, Nintendo DS or Dreamcast game
         * landed here and substitute() opened a file none of those trees has.
         * substitute reads before it checks, so `required: false` could not
         * save it: the rename died with
         *
         *     ENOENT: no such file or directory, open '<game>/iso.xml'
         *
         * which means `forge --target gba` -- and five other consoles -- could
         * not scaffold a game AT ALL. Their templates build, because
         * scripts/smoke.sh builds TEMPLATES; nothing ever forged one.
         *
         * The comment above explains gating the meta.xml half on
         * devkitPpcProject "since Prompt 39: the GBA and PSP templates are
         * make projects too, and have no manifest to rewrite". That was right
         * and only half the change -- the same reasoning says those trees have
         * no DISC to label either, and the else was left catching them.
         * test/forge/game-layout.test.js now renames all nine trees.
         *
         * The disc's volume label is the PlayStation's nearest thing to
         * meta.xml -- the name an emulator shows in its game list.
         *
         * THE EXECUTABLE IS DELIBERATELY *NOT* RENAMED. It is tempting to make
         * it the slug, but the name inside an ISO 9660 image is uppercase and
         * short, SYSTEM.CNF's BOOT= line must match it EXACTLY, and a disc
         * whose BOOT= names a file that is not there spins and stops. A slug
         * does not survive that transformation predictably -- "collect-scrap"
         * is not a name mkpsxiso will have written -- so renaming it is three
         * coupled edits with the boot as the thing that breaks.
         *
         * Nothing is lost: toolchain/build.sh names the OUTPUT FILES after the
         * game directory and rewrites the cue's FILE line to match, so the
         * player's download is <slug>.cue / <slug>.bin regardless of what the
         * executable inside is called.
         */
        record(substitute(isoXml, {
            pattern: /(volume\s*=\s*")[^"]*"/,
            replacement: `$1${lit(escapeXml(slug).slice(0, 32))}"`,
            what: 'iso.xml volume label',
            required: false,
        }));
    }

    /* The title screen. hud_draw_title() reads GAME_TITLE and nothing else does
     * (CUSTOMIZING.md:49). */
    record(substitute(reskinH, {
        pattern: /^(#define\s+GAME_TITLE\s+)"(?:[^"\\]|\\.)*"/m,
        replacement: `$1"${lit(escapeC(title))}"`,
        what: `${reskinName} GAME_TITLE`,
    }));

    /*
     * The save file. Present in platformer and top-down; pointer-shooter has no
     * SAVE_NAME and passes the name straight to hiscore_mount() in main.c, so
     * exactly one of these two fires per template. Without it a new game would
     * read and overwrite the high score of whichever template it came from.
     */
    const savedViaConfig = substitute(reskinH, {
        pattern: /^(#define\s+SAVE_NAME\s+)"(?:[^"\\]|\\.)*"/m,
        replacement: `$1"${lit(escapeC(slug))}"`,
        what: `${reskinName} SAVE_NAME`,
        required: false,
    });
    record(savedViaConfig);

    let savedViaMain = null;
    if (!savedViaConfig && existsSync(mainC)) {
        savedViaMain = substitute(mainC, {
            /* Only a literal. `hiscore_mount(SAVE_NAME)` is already covered by
             * the config.h branch and must not be turned into a string. */
            pattern: /(hiscore_mount\()"(?:[^"\\]|\\.)*"/,
            replacement: `$1"${lit(escapeC(slug))}"`,
            what: 'main.c hiscore_mount() name',
            required: false,
        });
        record(savedViaMain);
    }

    if (!savedViaConfig && !savedViaMain) {
        throw new ScaffoldError(
            `${dir}: found neither a SAVE_NAME in source/config.h nor a literal ` +
            'game name at hiscore_mount() in source/main.c, so this game would ' +
            "share another game's high score file.",
        );
    }

    return changed;
}

/**
 * Reads the renamed fields back off disk and checks each one says what it is
 * supposed to say.
 *
 * Deliberately a POSITIVE check rather than a hunt for the old template name.
 * Hunting has two failure modes this does not: it cannot tell a forgotten
 * rename from a legitimate overlap (the prompt "top down shooter" slugifies to
 * "top-down-shooter", which contains "top-down"), and it passes when a
 * substitution writes something wrong but merely different. Asserting the
 * expected value catches both.
 *
 * Independent of applyRename() on purpose: it re-reads the files rather than
 * trusting the return value of the thing it is checking.
 *
 * @param {string} dir the game directory
 * @param {{slug: string, title: string}} expected
 * @returns {string[]} one description per field that is wrong; empty when right
 */
export function verifyRename(dir, { slug, title, sharedDir = null }) {
    const problems = [];

    /* `file` is relative to the game directory, EXCEPT for the reskin header
     * under the per-target layout: that one lives in the game's shared layer,
     * a sibling of this directory rather than inside it, so it arrives
     * absolute. Resolved rather than assumed, because join() would silently
     * produce a path under `dir` that does not exist and `field` treats a
     * missing file as "nothing to check". */
    const field = (file, pattern, what, want) => {
        const path = isAbsolute(file) ? file : join(dir, file);
        if (!existsSync(path)) {
            return null;
        }
        const match = readFileSync(path, 'utf8').match(pattern);
        if (!match) {
            return null;
        }
        const got = match[1].trim();
        if (want !== null && got !== want) {
            problems.push(`${file}: ${what} is "${got}", expected "${want}"`);
        }
        return got;
    };

    /*
     * Per KIND, matching applyRename. A CMake project is a PlayStation game:
     * no Makefile to carry a TARGET, and no meta.xml because the console has
     * no Homebrew Channel to read one.
     *
     * Checked by what is on disk rather than by a target passed in, so this
     * function keeps its one job -- re-reading the result instead of trusting
     * the caller -- and cannot be told the wrong answer.
     */
    const cmakeProject = existsSync(join(dir, 'CMakeLists.txt'));

    if (cmakeProject) {
        /* The executable name is not the slug and must not be -- see the note
         * in applyRename. What IS checked is that the two files which have to
         * agree about the boot still do, because that is the failure that
         * produces a disc an emulator refuses. */
        const cnf = join(dir, 'system.cnf');
        if (!existsSync(cnf)) {
            problems.push('system.cnf: missing, so the disc would have nothing to boot');
        } else {
            const boot = readFileSync(cnf, 'utf8').match(/BOOT\s*=\s*cdrom:\\?([^;\s]+)/i);
            if (!boot) {
                problems.push('system.cnf: no BOOT= line, so the disc would have nothing to boot');
            } else if (existsSync(join(dir, 'iso.xml'))
                && !readFileSync(join(dir, 'iso.xml'), 'utf8').includes(boot[1])) {
                problems.push(
                    `iso.xml does not mention ${boot[1]}, which system.cnf boots -- `
                    + 'the disc would build and then refuse to start',
                );
            }
        }
    } else {
        if (field('Makefile', /^TARGET\s*:=\s*(\S+)\s*$/m, 'TARGET', slug) === null) {
            problems.push('Makefile: no TARGET line at all');
        }
        /*
         * The manifest, only on the consoles that have one -- the same
         * positive test applyRename uses, and for the same reason. A GBA or
         * PSP game is a make project with no meta.xml, so checking for one
         * unconditionally would report every one of them as broken; checking
         * for its ABSENCE instead would let a Wii game that had lost its
         * manifest through unnoticed.
         */
        const makefilePath = join(dir, 'Makefile');
        const makefileText = existsSync(makefilePath)
            ? readFileSync(makefilePath, 'utf8')
            : '';
        if (!NON_DEVKITPPC_MAKEFILE.test(makefileText)
            && field('meta.xml', /<name>([\s\S]*?)<\/name>/, '<name>', title) === null) {
            problems.push('meta.xml: no <name> element at all');
        }
    }
    /*
     * theme.h first, config.h second -- the same per-game resolution
     * applyRename does, and for the same reason: top-down's title moved to
     * theme.h in Prompt 46 while platformer's and pointer-shooter's did not.
     * Checking only one of the two would make this verifier either blind to
     * a split template or wrong about an unsplit one.
     */
    /* The same three-candidate search applyRename does, in the same order:
     * the game's shared layer, then this tree's own source/, then config.h for
     * the two templates that were never split. */
    const titleHeader = [
        ...(sharedDir ? [join(sharedDir, 'theme.h')] : []),
        'source/theme.h',
    ].find((candidate) => existsSync(isAbsolute(candidate) ? candidate : join(dir, candidate)))
        ?? 'source/config.h';
    if (field(titleHeader, /^#define\s+GAME_TITLE\s+"((?:[^"\\]|\\.)*)"/m,
        'GAME_TITLE', title) === null) {
        problems.push(`${titleHeader}: no GAME_TITLE define at all`);
    }

    /*
     * Exactly one of these two carries the save name, and which one depends on
     * the template -- so each is only checked when present, and then the pair is
     * checked for having produced an answer at all. Skipping that last step
     * would let a template with neither pass silently, which means sharing
     * another game's high score file.
     */
    const viaConfig = field(titleHeader,
        /^#define\s+SAVE_NAME\s+"((?:[^"\\]|\\.)*)"/m, 'SAVE_NAME', slug);
    const viaMain = field('source/main.c',
        /hiscore_mount\("((?:[^"\\]|\\.)*)"/, 'the hiscore_mount() name', slug);
    if (viaConfig === null && viaMain === null) {
        problems.push(
            `neither ${titleHeader} SAVE_NAME nor a literal name at ` +
            'hiscore_mount() in source/main.c -- the save file is not this game\'s',
        );
    }

    return problems;
}
