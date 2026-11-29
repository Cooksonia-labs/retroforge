/*
 * toolchain-detect.js -- which build box does this repository need?
 *
 * Prompt 33's first half. `toolchain/build.sh` already maps a target to an
 * image, already builds a directory that lives outside this repo, and already
 * finds the produced artefact without being told its name. What it cannot do
 * is GUESS the target, and `--target` is a required argument. This supplies it
 * by reading the repository, so importing somebody's homebrew project needs
 * zero manual configuration.
 *
 * PURE AND SYNCHRONOUS, reading files and nothing else. No Docker, no network,
 * no git -- so every branch here is covered by `make test` against fixtures on
 * disk rather than by an expensive integration run.
 *
 * ---------------------------------------------------------------- the markers
 *
 * Each one was read out of a real file in this repository rather than recalled
 * (`MARKERS` below cites which), because a marker that is nearly right routes a
 * project to the wrong compiler and the failure appears forty lines into a
 * container log.
 *
 * COMMENTS ARE STRIPPED FIRST, and that is load-bearing rather than tidy.
 * templates-ps1/top-down/CMakeLists.txt mentions `psn00bsdk_add_executable` in
 * a COMMENT on line 224 as well as calling it on line 250, and its header
 * comment says "PSn00bSDK/CMake" on line 1. A scan that matched raw text would
 * therefore route any project whose comments merely *mention* a toolchain --
 * "ported from PSn00bSDK", "we used to use gba_rules" -- to that toolchain.
 * The marker has to be in code.
 *
 * ------------------------------------------------- two questions, in priority
 *
 * 1. Does the project SAY what it is? Our own templates declare
 *    `RETROFORGE_TARGET ?= wii`, which is unambiguous and settles the case
 *    below that would otherwise be a guess.
 * 2. Otherwise, which rules file does it include? This is the question a
 *    foreign repository answers, since it has never heard of RETROFORGE_TARGET.
 *
 * The order matters because of the devkitPPC conditional idiom:
 * templates/top-down/Makefile includes `wii_rules` AND `gamecube_rules`, picking
 * between them with `ifeq`. Reading markers alone, that project is two targets
 * at once. Reading its declared default first, it is one.
 *
 * A foreign project with both markers and no declaration is genuinely
 * ambiguous -- it builds for two consoles and nothing in the tree says which
 * the importer wants -- so it is REFUSED by name with both candidates listed,
 * rather than resolved by a coin toss dressed up as a default. The plan for
 * this prompt said "resolve to wii"; reading the real Makefiles changed that,
 * because the only projects with both markers are ones that also declare a
 * default, so the guess would never serve a real repository and would silently
 * mis-build a hypothetical one.
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join, relative } from 'node:path';

import { TARGETS } from './game-json.js';

/*
 * The nine targets toolchain/build.sh knows how to run -- IMPORTED, not
 * copied, and this one was a copy for no reason.
 *
 * cli/args.js, mcp/catalog.js and public/install.js each hold their own
 * because they cannot reach forge/: two are separately published npm
 * packages and the third is browser code. Each of those three is pinned to
 * this list by a test. This file is in forge/, beside game-json.js, with no
 * boundary between them and no cycle to worry about -- game-json.js imports
 * nothing but `node:fs` and `node:path`. So the fourth copy bought nothing
 * and was the only one a test did NOT compare against the canonical list;
 * it was pinned to a hand-written literal instead, which agrees with the
 * real list only for as long as somebody keeps them both in mind.
 *
 * Re-exported because test/forge/import.test.js and
 * test/forge/toolchain-detect.test.js both read TARGETS from here.
 */
export { TARGETS };

/**
 * What to CALL each target when refusing, keyed by target.
 *
 * Separate from MARKERS because this is the only place the user's words are
 * needed and detection has no use for them. `supportedSummary()` builds the
 * refusal sentence from this and MARKERS together, so a console cannot be
 * added to the detector and left out of the message -- which is exactly what
 * happened: Prompt 40 added four consoles and the "nothing here this knows
 * how to build" reason went on offering five, telling a Mega Drive owner
 * their console was unsupported. `toolchain-detect.test.js` asserts every
 * marker has an entry here and that every entry reaches the sentence.
 */
export const CONSOLE_NAMES = {
    wii: 'Wii',
    gc: 'GameCube',
    ps1: 'PlayStation',
    gba: 'Game Boy Advance',
    psp: 'PSP',
    genesis: 'Mega Drive',
    n64: 'Nintendo 64',
    nds: 'Nintendo DS',
    dreamcast: 'Dreamcast',
};

/** Joins with commas and a final "and", because the sentence is read aloud. */
function listWords(items) {
    if (items.length <= 1) {
        return items[0] ?? '';
    }
    return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/**
 * One sentence naming every console this can detect, grouped by build system.
 *
 * Derived rather than written down, so it cannot go stale. Exported because
 * the test asserts the derivation rather than the wording.
 */
export function supportedSummary() {
    const byKind = new Map();
    for (const { target, kind } of MARKERS) {
        const name = CONSOLE_NAMES[target];
        if (!name) {
            continue;
        }
        const seen = byKind.get(kind) ?? [];
        if (!seen.includes(name)) {
            seen.push(name);
        }
        byKind.set(kind, seen);
    }
    /*
     * Ordered by TARGETS, not by the order MARKERS happens to be written in
     * -- otherwise the sentence opens with the PSP. Groups are separated by a
     * semicolon rather than "and", because "… and Dreamcast and CMake
     * projects …" is two ands doing different jobs.
     */
    const rank = (name) => TARGETS.indexOf(
        TARGETS.find((t) => CONSOLE_NAMES[t] === name));
    const groups = [...byKind.entries()]
        .map(([kind, names]) => [kind, [...names].sort((a, b) => rank(a) - rank(b))])
        .sort(([, a], [, b]) => rank(a[0]) - rank(b[0]));

    const parts = groups.map(([kind, names]) =>
        `${kind === 'cmake' ? 'CMake' : 'make'} projects for the ${listWords(names)}`);
    return `Retro Forge builds ${parts.join('; ')}.`;
}

/*
 * The build files worth reading, in the order a homebrew project tends to put
 * them. GNUmakefile wins over Makefile for GNU make itself, so it is checked
 * first for the same reason.
 */
const MAKE_FILES = ['GNUmakefile', 'Makefile', 'makefile'];
const CMAKE_FILES = ['CMakeLists.txt'];

/**
 * Marker → target, each with the file it was read from.
 *
 * `kind` says which build file the marker may appear in: a `psn00bsdk_add_*`
 * call in a Makefile means nothing, and matching it there would be a way to
 * route a project on a stray word.
 */
export const MARKERS = [
    {
        target: 'psp',
        kind: 'make',
        /* templates-psp/top-down/Makefile:181 -- `include $(PSPSDK)/lib/build.mak`.
         * Matched on build.mak rather than on PSPSDK, because line 180 sets
         * PSPSDK from psp-config and a project could name the variable without
         * being a PSPSDK build. The include is the thing that makes it one. */
        pattern: /^\s*(?:-)?include\s+.*\bbuild\.mak\b/m,
        marker: 'include $(PSPSDK)/lib/build.mak',
    },
    {
        target: 'gba',
        kind: 'make',
        /* templates-gba/top-down/Makefile:18 */
        pattern: /^\s*(?:-)?include\s+.*\bgba_rules\b/m,
        marker: 'include $(DEVKITARM)/gba_rules',
    },
    {
        target: 'gc',
        kind: 'make',
        /* templates/top-down/Makefile:45 */
        pattern: /^\s*(?:-)?include\s+.*\bgamecube_rules\b/m,
        marker: 'include $(DEVKITPPC)/gamecube_rules',
    },
    {
        target: 'wii',
        kind: 'make',
        /* wii-starter/Makefile:11 and templates/top-down/Makefile:39 */
        pattern: /^\s*(?:-)?include\s+.*\bwii_rules\b/m,
        marker: 'include $(DEVKITPPC)/wii_rules',
    },
    {
        target: 'nds',
        kind: 'make',
        /*
         * templates-nds/top-down/Makefile -- `include $(DEVKITARM)/ds_rules`.
         *
         * THIS ONE SITS NEXT TO THE GBA'S AND MUST NOT BE FOLDED INTO IT.
         * devkitARM serves both consoles out of the same image, so
         * `gba_rules` and `ds_rules` differ by exactly the part that says
         * which console it is. A pattern matching `_rules` would route every
         * devkitARM project to one of them, which is the distinction this
         * whole table exists to make.
         */
        pattern: /^\s*(?:-)?include\s+.*\bds_rules\b/m,
        marker: 'include $(DEVKITARM)/ds_rules',
    },
    {
        target: 'n64',
        kind: 'make',
        /* templates-n64/top-down/Makefile -- libdragon's own makefile
         * fragment, which supplies the %.z64 rule. Matched on the filename
         * rather than on N64_INST, because a project could set that variable
         * without being a libdragon build; the include is what makes it one. */
        pattern: /^\s*(?:-)?include\s+.*\bn64\.mk\b/m,
        marker: 'include $(N64_INST)/include/n64.mk',
    },
    {
        target: 'genesis',
        kind: 'make',
        /*
         * templates-genesis/top-down/Makefile delegates to SGDK's own
         * makefile.gen. Matched on that filename for the same reason as the
         * N64's: $GDK can be set by anything.
         *
         * THIS MARKER MATCHED NOTHING UNTIL THE PROMPT 32-33 AUDIT, and the
         * way it hid is the point. It used to require `include …makefile.gen`
         * or `$(MAKE) …-f …makefile.gen` on ONE line. The only real SGDK
         * project here splits them -- `GEN_ARGS = -f $(GDK)/makefile.gen` on
         * :244 is an ASSIGNMENT, and the `$(MAKE) $(GEN_ARGS) release` that
         * consumes it on :317 names neither `-f` nor the file, because both
         * are inside the variable. So no line satisfied either arm.
         *
         * It looked supported because that template also declares
         * `RETROFORGE_TARGET ?= genesis`, and a declaration short-circuits
         * the marker scan -- so the one project that could have exercised
         * this never reached it, and a FOREIGN SGDK repo using the same
         * idiom was undetectable.
         *
         * The invariant is `-f` pointing at makefile.gen, wherever that
         * argument is assembled. `\S*` between them is what keeps it tight:
         * `-f` must be followed by a single token ending in the filename, so
         * `-ffast-math` and prose that merely mentions makefile.gen -- which
         * :15's `$(error …)` does -- still do not route.
         */
        pattern: /^\s*(?:-)?include\s+\S*\bmakefile\.gen\b|(?:^|\s)-f\s*\S*\bmakefile\.gen\b/m,
        marker: '-f $(GDK)/makefile.gen',
    },
    {
        target: 'dreamcast',
        kind: 'make',
        /*
         * templates-dreamcast/top-down/Makefile calls `kos-cc`, KallistiOS's
         * compiler wrapper, in its own compile and link rules.
         *
         * THE ONLY MARKER HERE THAT IS A COMMAND RATHER THAN AN INCLUDE, and
         * that is forced: a KallistiOS project may include
         * $(KOS_BASE)/Makefile.rules or may write its own rules as this
         * template does, so the include is not reliable. `kos-cc` is, because
         * nothing else is named that and a project cannot compile for this
         * console without it.
         */
        pattern: /^\s*(?:@|-)?\s*kos-c(?:c|\+\+)\b/m,
        marker: 'kos-cc',
    },
    {
        target: 'ps1',
        kind: 'cmake',
        /* templates-ps1/top-down/CMakeLists.txt:250 -- the function CALL, which
         * only PSn00bSDK's cmake package defines. */
        pattern: /^\s*psn00bsdk_add_(?:executable|cd_image)\s*\(/m,
        marker: 'psn00bsdk_add_executable(...)',
    },
];

/**
 * Removes `#` comments so a marker only counts when it is code.
 *
 * Both GNU make and CMake use `#` to end of line. A make RECIPE line can carry
 * a `#` through to the shell, so this can in principle blank something a shell
 * would have seen -- which cannot produce a false POSITIVE, only a false
 * negative on a project that hides an include inside a recipe, and no project
 * does that because includes are parse-time.
 */
export function stripComments(text) {
    return String(text ?? '')
        .split('\n')
        .map((line) => {
            const hash = line.indexOf('#');
            return hash === -1 ? line : line.slice(0, hash);
        })
        .join('\n');
}

/**
 * The target a project declares for itself, or null.
 *
 * `RETROFORGE_TARGET ?= wii` / `:= wii` / `= wii`. Only our own projects carry
 * this; it exists so a dual-rules Makefile is not ambiguous.
 */
export function declaredTarget(makeText) {
    const match = /^\s*RETROFORGE_TARGET\s*[?:+]?=\s*([A-Za-z0-9_-]+)/m.exec(makeText);
    if (!match) {
        return null;
    }
    const target = match[1].trim();
    return TARGETS.includes(target) ? target : null;
}

/** The first of `names` that exists in `dir`, or null. */
function firstExisting(dir, names) {
    for (const name of names) {
        const path = join(dir, name);
        if (existsSync(path) && statSync(path).isFile()) {
            return path;
        }
    }
    return null;
}

/*
 * Where to look for a build file: the root, then one level down.
 *
 * One level, not a recursive walk. Homebrew projects put their Makefile at the
 * root or in a single obvious subdirectory (`src/`, `source/`); a deep search
 * would start finding the Makefiles of VENDORED dependencies, and picking one
 * of those is worse than not finding anything -- it would build a library and
 * report a green import.
 */
function buildFileCandidates(dir) {
    const found = [];

    const rootMake = firstExisting(dir, MAKE_FILES);
    const rootCmake = firstExisting(dir, CMAKE_FILES);
    if (rootMake) {
        found.push({ path: rootMake, kind: 'make' });
    }
    if (rootCmake) {
        found.push({ path: rootCmake, kind: 'cmake' });
    }
    if (found.length > 0) {
        return found;
    }

    let entries = [];
    try {
        entries = readdirSync(dir, { withFileTypes: true });
    } catch {
        return found;
    }
    for (const entry of entries) {
        /* `.git` first because it is the one guaranteed to be large. */
        if (!entry.isDirectory() || entry.name.startsWith('.')
            || entry.name === 'node_modules') {
            continue;
        }
        const sub = join(dir, entry.name);
        const make = firstExisting(sub, MAKE_FILES);
        const cmake = firstExisting(sub, CMAKE_FILES);
        if (make) {
            found.push({ path: make, kind: 'make' });
        }
        if (cmake) {
            found.push({ path: cmake, kind: 'cmake' });
        }
    }
    return found;
}

/**
 * Which build box this directory needs.
 *
 * @param {string} dir a checkout
 * @returns {{ok: true, target: string, marker: string, file: string,
 *            buildDir: string, declared: boolean, candidates?: string[]}
 *          | {ok: false, reason: string, looked: string[]}}
 */
export function detectToolchain(dir) {
    if (typeof dir !== 'string' || dir === '') {
        return { ok: false, reason: 'no directory to inspect', looked: [] };
    }
    if (!existsSync(dir)) {
        return { ok: false, reason: `no such directory: ${dir}`, looked: [] };
    }

    const files = buildFileCandidates(dir);
    const where = (path) => relative(dir, path) || basename(path);

    if (files.length === 0) {
        return {
            ok: false,
            reason: 'no Makefile and no CMakeLists.txt, at the top level or one '
                + 'directory down, so there is nothing here this knows how to build. '
                + supportedSummary(),
            looked: [...MAKE_FILES, ...CMAKE_FILES],
        };
    }

    const hits = [];
    for (const file of files) {
        let text;
        try {
            text = stripComments(readFileSync(file.path, 'utf8'));
        } catch (cause) {
            return {
                ok: false,
                reason: `${where(file.path)} could not be read: ${cause.message}`,
                looked: [where(file.path)],
            };
        }

        /* The project's own declaration wins, and ends the search. */
        if (file.kind === 'make') {
            const declared = declaredTarget(text);
            if (declared) {
                return {
                    ok: true,
                    target: declared,
                    marker: `RETROFORGE_TARGET ?= ${declared}`,
                    file: where(file.path),
                    buildDir: join(dir, relative(dir, file.path), '..'),
                    declared: true,
                };
            }
        }

        for (const candidate of MARKERS) {
            if (candidate.kind === file.kind && candidate.pattern.test(text)) {
                hits.push({ ...candidate, file: file.path });
            }
        }
    }

    if (hits.length === 0) {
        return {
            ok: false,
            reason: `${files.map((f) => where(f.path)).join(', ')} contains none of the `
                + 'toolchain markers this recognises. Looked for: '
                + `${MARKERS.map((m) => m.marker).join('; ')}.`,
            looked: MARKERS.map((m) => m.marker),
        };
    }

    const targets = [...new Set(hits.map((hit) => hit.target))];
    if (targets.length > 1) {
        /*
         * Genuinely two consoles, and nothing in the tree says which. Refused
         * rather than resolved: the only projects that carry two rules files
         * are ones that ALSO declare a default (handled above), so a guess here
         * would never help a real repository and would quietly mis-build an
         * unusual one. `--target` is the answer, and the message says so.
         */
        return {
            ok: false,
            reason: `${where(hits[0].file)} builds for more than one console `
                + `(${targets.join(' and ')}) and does not declare which is its default, `
                + 'so the console cannot be inferred. Pass --target explicitly, or add '
                + `\`RETROFORGE_TARGET ?= ${targets[0]}\` to the Makefile.`,
            looked: targets,
        };
    }

    const hit = hits[0];
    return {
        ok: true,
        target: hit.target,
        marker: hit.marker,
        file: where(hit.file),
        /* build.sh is handed the directory holding the build file, which is not
         * always the directory that was imported. */
        buildDir: join(hit.file, '..'),
        declared: false,
        ...(hits.length > 1 ? { candidates: hits.map((h) => where(h.file)) } : {}),
    };
}
