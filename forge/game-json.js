/*
 * game-json.js -- games/<slug>/game.json, the machine-readable record of a run.
 *
 * Written at the end of EVERY run, including the ones that fail. That is the
 * point of it: a failed run keeps its folder and its log, and this is what says
 * so, rather than leaving a directory nobody can tell apart from a working
 * game.
 *
 * THIRTEEN KEYS, AND NO MORE. The shape is specified, so this file matches the
 * specification exactly rather than helpfully adding things:
 *
 *     {slug, title, prompt, template, target, parent, createdAt, status,
 *      remixCount, owner, visibility, costUsd, tokens, keySource}
 *
 * It was seven until Prompt 23, which asks for the remix count to be
 * maintained on the parent. `remixCount` is last-but-two because it is the
 * only field that is about OTHER games rather than this one, and the only one
 * a later pass rewrites -- see reconcileRemixCounts() in lineage.js, which
 * recomputes it from the children's `parent` fields rather than incrementing
 * it, so the stored copy cannot drift from the thing it counts.
 *
 * `target` arrived with Prompt 29, which adds the GameCube, and sits beside
 * `template` because the two answer the same kind of question: what this game
 * IS. Unlike every other field it has a DEFAULT ON READ rather than being
 * nullable -- a record without one is from before there was a choice, and
 * every game forged before Prompt 29 was a Wii game. Absent therefore means
 * 'wii', which is a fact about those records and not a guess.
 *
 * `owner` and `visibility` arrived with Prompt 26 and sit at the end because
 * they are the only two fields that are about a PERSON rather than a game.
 * Both are nullable-by-absence on purpose: records written before Prompt 26
 * have neither, and server/visibility.js reads a missing `visibility` as
 * public and a missing `owner` as unowned. That is not a default being
 * applied, it is a statement about data that is already world-readable -- the
 * only game committed to this repository has no game.json at all and cannot be
 * given one, so calling it private would be a fiction about a file in version
 * control. "Private by default" is a rule about what a NEW forge chooses, and
 * it lives at the forge-time seam in server/queue.js, not here.
 *
 * The temptation is to record the failure reason here too. It stays out:
 * forge-log.md holds the reason, in detail, next to the compiler output and
 * every instruction that was sent. game.json records only THAT a run failed,
 * which is what "marked" asks for.
 *
 * `costUsd` and `tokens` arrived with Prompt 28, which is the prompt this file
 * had been reserving them for since Prompt 18. They go LAST because they are
 * the only two fields that are about the RUN rather than the game, and they
 * are the only two that a reader should treat as approximate:
 *
 *   - `costUsd` is what the AGENT cost -- the creative call, every repair, the
 *     self-review and any revision. It is NOT what the game cost. The art
 *     providers in forge/art-providers.js can spend real money and report
 *     none, so a game whose sprite came from a paid provider cost more than
 *     this says and there is nothing here that could know by how much.
 *   - `tokens` is every billed bucket summed, cache included. See
 *     forge/usage.js: a measured reply had 2 input and 4 output tokens
 *     against 38,924 of cache creation, so the naive sum would have been
 *     wrong by four orders of magnitude.
 *
 * Both are null rather than zero when nothing was measured -- a dry run, an
 * unparseable reply -- because zero is a measurement and null is the absence
 * of one, and a monthly total that counted unknowns as zero would
 * under-report.
 *
 * SINCE PROMPT 21 THE WRITE IS ATOMIC -- see writeAtomically() below. The
 * server can be killed in the middle of a twenty-minute run, and this file is
 * the thing that says whether a game is finished, so it must never be
 * observable half-written.
 */

import {
    closeSync, existsSync, fsyncSync, openSync, readFileSync, readdirSync,
    renameSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { KEY_BYOK, KEY_HOUSE, KEY_SOURCES, isHouseRun } from './key-source.js';

export const GAME_JSON = 'game.json';

/*
 * In this order, and this is the whole schema.
 *
 * It doubles as JSON.stringify's replacer below, so it is an ALLOWLIST as well
 * as an order: a field handed to writeGameJson without being listed here is
 * dropped silently. That is deliberate -- it keeps "add a field" from being a
 * one-liner somebody does by accident -- but it also means adding one here is
 * the first step of adding one at all, not a tidy-up afterwards.
 */
export const GAME_JSON_KEYS = [
    'slug', 'title', 'prompt', 'template', 'targets', 'parent', 'createdAt',
    'status', 'remixCount', 'owner', 'visibility', 'costUsd', 'tokens',
    'keySource', 'hardwareTested',
];

/*
 * THE REPLACER IS NOT THE SCHEMA ANY MORE, and splitting them is Prompt 43's
 * doing rather than a tidy-up.
 *
 * GAME_JSON_KEYS stays exactly what two tests assert it is: the record's
 * TOP-LEVEL keys, in order, so `Object.keys(JSON.parse(raw))` equals it. That
 * property is what makes the list readable as the format's specification.
 *
 * `hardwareTested` is the first field whose value is an OBJECT -- `{device,
 * date}` -- and `JSON.stringify`'s array replacer filters by key name at
 * EVERY depth. So the nested names have to be in the list handed to
 * stringify, and putting them in GAME_JSON_KEYS would have meant the schema
 * list no longer equalled the record's keys: 17 entries against 15 keys, and
 * both of those assertions quietly rewritten to accommodate it. Bending a
 * test to fit an implementation is how a specification stops specifying.
 *
 * Hence a separate constant, named for the one job it does.
 *
 * WHAT GOES WRONG WITHOUT IT is worse than a dropped field. With only
 * `hardwareTested` listed, a stamped game serialises as
 *
 *     "hardwareTested": {}
 *
 * and `readGameJson` hands back a TRUTHY object -- so the gallery renders a
 * "Hardware verified" badge for a game whose device and date were thrown away
 * on write. A badge claiming a console test that cannot say which console or
 * when is a false claim about hardware, which is the one subject here where
 * that is least acceptable.
 *
 * Prompt 46's note below records the same trap for `[{target, status}]`, found
 * the same way, and its answer was to DERIVE that state at read time instead.
 * That is not available here: a hardware test is a fact about an event in the
 * physical world, witnessed once by a person, and there is nothing to derive
 * it from.
 */
export const GAME_JSON_NESTED_KEYS = ['device', 'date'];
export const GAME_JSON_REPLACER = [...GAME_JSON_KEYS, ...GAME_JSON_NESTED_KEYS];

/*
 * `targets` REPLACED `target` IN PROMPT 46, in place rather than beside it.
 *
 * A game is for the consoles its creator picked -- some, not all -- so the
 * field is a list. Keeping the old scalar as well would be two copies of one
 * fact, which forge/lineage.js already explains is unrepresentable-by-design
 * here rather than a bug to be found later. So this list has thirteen keys
 * still and `target` is not one of them.
 *
 * WHAT A RECORD WRITTEN BEFORE THIS PROMPT MEANS is `targetsOf`'s job, not
 * this list's: see it for the four ways a record can fail to name a console
 * and why they all have one answer. Nothing migrates -- there are no
 * committed records, and a deployed server's are read tolerantly.
 *
 * AND NOTE WHAT THE REPLACER DOES TO AN ARRAY, which is measured rather than
 * assumed. `JSON.stringify(record, GAME_JSON_KEYS, 2)` filters by key name
 * RECURSIVELY: an array of strings survives intact once its key is listed
 * here, but an array of OBJECTS has every nested key filtered too, so
 * `[{target, status}]` would serialise as `[{}, {}]` -- present, empty, and
 * silent. That is why per-target build state is DERIVED at read time by
 * server/games.js and never stored.
 */


/*
 * Re-exported, NOT redefined. forge/key-source.js owns these -- see its
 * header for why they left this file -- and game-json.js re-exports them
 * because it is the record's schema and a reader looking for a field's legal
 * values looks here first. One definition, two doors.
 */
export { KEY_BYOK, KEY_HOUSE, KEY_SOURCES, isHouseRun };

export const STATUS_OK = 'ok';
export const STATUS_FAILED = 'failed';

/*
 * The consoles a game can be built for, and the one a record without a
 * `target` means.
 *
 * These strings are the SAME ones toolchain/build.sh takes as --target and the
 * same ones a template's Makefile accepts as RETROFORGE_TARGET, deliberately:
 * the value travels from an HTTP request through the CLI into make without
 * being translated anywhere, so a new console is one entry in three lists and
 * not a mapping table.
 *
 * 'ps1' JOINED IN PROMPT 30 AND IS NOT LIKE THE OTHER TWO. wii and gc share
 * one devkitPPC image, one libogc, and a .dol; ps1 has its own image
 * (toolchain/Dockerfile.ps1), its own SDK, CMake instead of make, its own
 * template tree (templates-ps1/) and a .bin/.cue disc image instead of an
 * executable. build.sh dispatches on the string rather than threading a
 * second flag, so the claim above still holds -- but "RETROFORGE_TARGET" is a
 * make variable and the PS1 build never runs make, which is why that half of
 * the sentence is about the two PowerPC consoles only.
 *
 * TARGET_DEFAULT is not a policy choice. It is what every record written
 * before Prompt 29 actually is.
 */
export const TARGETS =
    ['wii', 'gc', 'ps1', 'gba', 'psp', 'genesis', 'n64', 'nds', 'dreamcast'];
export const TARGET_DEFAULT = 'wii';

/*
 * The three levels, duplicated from server/visibility.js on purpose.
 *
 * forge/ must not import from server/ -- the CLI runs with no server in the
 * picture and nothing else in forge/ reaches that way -- and a validator that
 * imported the thing it validates would be the wrong dependency anyway. The
 * cost is one list in two places, which test/forge/game-json.test.js pins
 * against the server's copy so the two cannot drift apart silently.
 */
export const VISIBILITY_LEVELS = ['private', 'unlisted', 'public'];

/*
 * Which template tree a console's games are built from.
 *
 * A FUNCTION RATHER THAN A STRING IN SIX PLACES. Before Prompt 30 the answer
 * was always 'templates', so `join(repoRoot, 'templates', ...)` was written
 * out at every site that needed it -- four in forge/prepare.js, two in
 * forge/cli.js, one in server/games.js. Adding a second tree turns every one
 * of those into a decision, and a missed one does not fail: it hands the PS1
 * agent the Wii template, which compiles, and produces GRRLIB code for a
 * machine with no GRRLIB.
 *
 * WHY THE PS1 TREE IS SEPARATE AT ALL, since the duplication is the cost:
 * forge/catalog.js identifies the template table by its SHAPE in
 * templates/README.md, so a PS1 row added to that file would put a PS1 game
 * in the Wii catalog and offer it to a Wii forge. A sibling tree gets its own
 * README and its own catalog, and the two cannot be confused.
 *
 * Unknown targets fall back to the default tree rather than throwing: this is
 * called on records written before the field existed, and TARGETS is
 * validated at the edges.
 */
const TEMPLATE_ROOTS = {
    wii: 'templates',
    gc: 'templates',
    ps1: 'templates-ps1',
    gba: 'templates-gba',
    psp: 'templates-psp',
    genesis: 'templates-genesis',
    n64: 'templates-n64',
    nds: 'templates-nds',
    dreamcast: 'templates-dreamcast',
};

export function templateRootFor(target) {
    return TEMPLATE_ROOTS[target] ?? TEMPLATE_ROOTS[TARGET_DEFAULT];
}

/*
 * Every tree a template can live in, de-duplicated -- for the places that
 * need the whole set rather than one console's: the agent-write guard in
 * forge/guards.js, and anything that sweeps all templates.
 *
 * Derived from the map above so a fourth console cannot add a tree here and
 * forget it there.
 */
export const TEMPLATE_ROOTS_ALL = [...new Set(Object.values(TEMPLATE_ROOTS))];

/*
 * WHICH SUBDIRECTORY OF A GAME A CONSOLE BUILDS IN, and it is keyed by TREE
 * rather than by target -- which is the whole point of this function existing
 * instead of just using the target name.
 *
 * Prompt 46 gives a multi-target game one buildable directory per tree, since
 * each tree's build file hard-errors on a foreign console and one directory
 * cannot hold two of those Makefiles. But WII AND GAMECUBE ARE ONE TREE: they
 * share templates/top-down entirely -- one Makefile, one config.h with an
 * `#ifdef GEKKO`, one main.c -- and differ only in RETROFORGE_TARGET at build
 * time and in how the result is packaged.
 *
 * So a directory per TARGET would have given those two identical copies of
 * every file the agent edits -- main.c, hud.c, draw.c -- and an agent that
 * reskinned the HUD in one of them would have shipped a GameCube build that
 * looked different from the Wii build of the same game. A directory per tree
 * cannot have that bug, because there is only one copy to edit.
 *
 * `ppc` for the devkitPPC tree, named for the TOOLCHAIN rather than for either
 * console. `wii` would have been a lie in a GameCube-only game and `wii-gc`
 * would have been a lie in both single-console cases; the toolchain is the
 * thing the directory actually is. CLAUDE.md already calls them "the devkitPPC
 * consoles". Every other tree serves exactly one console, so its own name is
 * correct and is used.
 */
const TREE_DIRS = { templates: 'ppc' };

export function gameTreeDir(target) {
    const root = templateRootFor(target);
    return TREE_DIRS[root] ?? root.replace(/^templates-/, '');
}

/**
 * Where a console builds, inside a game directory.
 *
 * The PRIMARY tree is the game directory itself and every other tree is a
 * subdirectory of it, so this is the one function that knows the difference --
 * callers pass a target and get a path, and cannot accidentally build the
 * primary console in `games/<slug>/ppc` (which does not exist) or an extra one
 * in the root (which is another console's tree).
 *
 * @param {string} gameDir
 * @param {string} target
 * @param {string[]} targets every console the game is for
 * @returns {string}
 */
export function gameTreePathFor(gameDir, target, targets) {
    const trees = gameTrees(targets);
    const dir = gameTreeDir(target);
    if (trees.length === 0 || trees[0].dir === dir) {
        return gameDir;
    }
    return join(gameDir, dir);
}

/**
 * The distinct tree directories a set of targets needs, in TARGETS order.
 *
 * De-duplicated, so forging for wii+gc lays out ONE directory and builds it
 * twice -- which is also what `scripts/smoke.sh` does to the template, and the
 * reason it carries a guard that one console's objects are not relinked for the
 * other.
 *
 * @param {string[]} targets
 * @returns {Array<{dir: string, targets: string[]}>}
 */
export function gameTrees(targets) {
    const byDir = new Map();
    for (const target of TARGETS) {
        if (!targets.includes(target)) {
            continue;
        }
        const dir = gameTreeDir(target);
        if (!byDir.has(dir)) {
            byDir.set(dir, []);
        }
        byDir.get(dir).push(target);
    }
    return [...byDir].map(([dir, members]) => ({ dir, targets: members }));
}

export class GameJsonError extends Error {}

/*
 * Write, then rename over the target. Never write the target in place.
 *
 * A plain writeFileSync truncates the real file and then fills it, so there
 * is a window -- small, but entirely real on a run that takes twenty minutes
 * and can be killed at any moment -- in which games/<slug>/game.json exists
 * and is half a record. That is the one shape nothing downstream can cope
 * with honestly: readGameJson reports it as `unreadable`, which reads as
 * "something corrupted this game" when the truth is "the write was
 * interrupted". A rename cannot do that. A reader sees the old bytes or the
 * new ones, and a run that dies mid-write leaves the game with NO record,
 * which is exactly what an unfinished run should look like.
 *
 * The tmp file is in the same directory on purpose: rename is only atomic
 * within one filesystem, so a tmpdir() staging file would silently degrade
 * to a copy. It is dot-prefixed so a half-written record never shows up in a
 * glob, and pid-stamped so two processes cannot collide on it.
 *
 * fsync before the rename, not after: that is what rules out the
 * right-name-wrong-bytes outcome a crash can otherwise leave on APFS and
 * ext4. The directory entry is deliberately NOT fsynced -- losing the rename
 * itself just leaves the previous record in place, which is safe, so paying
 * for a second fsync (and for its portability problems) would buy nothing.
 */
function writeAtomically(dir, name, body) {
    const target = join(dir, name);
    const tmp = join(dir, `.${name}.${process.pid}.tmp`);

    try {
        const fd = openSync(tmp, 'w');
        try {
            writeFileSync(fd, body);
            fsyncSync(fd);
        } finally {
            closeSync(fd);
        }
        renameSync(tmp, target);
    } catch (cause) {
        /* Leave nothing behind. This unlink can itself fail -- the open may
         * never have succeeded -- and that must not replace `cause`, which is
         * the error anyone debugging this actually needs. */
        try {
            unlinkSync(tmp);
        } catch {
            /* There was no tmp file to remove. */
        }
        throw cause;
    }
}

/**
 * Writes games/<slug>/game.json.
 *
 * @param {{
 *   dir: string, slug: string, title: string, prompt: string,
 *   template: string, target?: string|null, parent: string|null,
 *   createdAt: Date|string, status: 'ok'|'failed', remixCount?: number,
 *   owner?: string|null, visibility?: string|null,
 *   costUsd?: number|null, tokens?: number|null,
 * }} game
 * @returns {object} the record as written
 */
export function writeGameJson({
    dir, slug, title, prompt, template, targets = null, target = TARGET_DEFAULT,
    parent = null, createdAt, status, remixCount = 0, owner = null,
    visibility = null, costUsd = null, tokens = null, keySource = KEY_HOUSE,
    hardwareTested = null,
}) {
    if (status !== STATUS_OK && status !== STATUS_FAILED) {
        throw new GameJsonError(
            `status must be "${STATUS_OK}" or "${STATUS_FAILED}", got ${JSON.stringify(status)}`,
        );
    }
    if (!existsSync(dir)) {
        /*
         * Refused rather than created. This is only ever called once a run has
         * a game directory; being asked to write into one that does not exist
         * means a failure happened BEFORE there was a game, and inventing a
         * folder to mark it failed would put a game in `forge list` that
         * nobody asked for and that contains nothing.
         */
        throw new GameJsonError(`no such game directory: ${dir}`);
    }

    if (!Number.isInteger(remixCount) || remixCount < 0) {
        /*
         * Validated for the same reason `status` is: this is the only other
         * field with a shape a reader relies on. A string "2" would sort
         * wrongly in the gallery and a negative count would read as a bug in
         * the counting rather than in whatever wrote it.
         */
        throw new GameJsonError(
            `remixCount must be a non-negative integer, got ${JSON.stringify(remixCount)}`,
        );
    }

    /*
     * Validated on the `status` model, and the only reason this check is worth
     * having twice -- server/queue.js refuses a bad level before spawning too
     * -- is that THIS throw cannot be relied on. run.js calls the write from a
     * `finally` and downgrades a GameJsonError to a warning on purpose, so a
     * refusal here produces a run with no record at all, reported as
     * `interrupted`. That is a terrible answer to "that is not a visibility",
     * which is why the useful refusal happens at the request. This one is the
     * backstop for everything that does not come through a request: the CLI,
     * a script, a test.
     */
    if (visibility !== null && !VISIBILITY_LEVELS.includes(visibility)) {
        throw new GameJsonError(
            `visibility must be one of ${VISIBILITY_LEVELS.join(', ')} or absent, `
            + `got ${JSON.stringify(visibility)}`,
        );
    }
    if (owner !== null && (typeof owner !== 'string' || owner.trim() === '')) {
        throw new GameJsonError(
            `owner must be a non-empty string or absent, got ${JSON.stringify(owner)}`,
        );
    }

    /*
     * Validated on the `visibility` model above, and a bad value is refused
     * rather than defaulted for the same reason: this is the backstop for
     * everything that does not arrive through an HTTP request, and quietly
     * turning a typo into 'wii' would build the wrong console's game and
     * report success.
     *
     * UNLIKE visibility, there is no `!== null` escape. An absent list is not
     * a statement about an unowned game, it is an absent answer to a question
     * the pipeline has to have answered -- so the DEFAULT is applied in the
     * parameter list, where every caller gets it, and by the time the check
     * runs the list is always a real one.
     *
     * BOTH SPELLINGS ARE ACCEPTED HERE AND ONLY ONE IS WRITTEN. `targets`
     * is the field; `target` is the scalar every caller passed before Prompt
     * 46 and is taken as a one-console list. That is not two copies of a
     * fact -- the RECORD has exactly one -- it is one migration seam, in the
     * single function that writes the file, so twenty call sites can move
     * one commit at a time instead of in a feature dump.
     */
    const chosen = normaliseTargets(targets ?? target);
    if (chosen.error) {
        throw new GameJsonError(chosen.error);
    }

    /*
     * Validated for the same reason `status` and `remixCount` are: these are
     * fields a reader relies on the shape of. A string "0.42" would break any
     * sum, and a negative cost would read as a bug in the adding rather than
     * in whatever wrote it.
     *
     * `costUsd` is a FLOAT and `tokens` an INTEGER, deliberately: dollars come
     * back from the API as fractions and rounding them here would lose money
     * that a monthly total needs, while a fractional token does not exist.
     */
    if (costUsd !== null && !(typeof costUsd === 'number'
        && Number.isFinite(costUsd) && costUsd >= 0)) {
        throw new GameJsonError(
            `costUsd must be a non-negative number or absent, got ${JSON.stringify(costUsd)}`,
        );
    }
    if (tokens !== null && !(Number.isInteger(tokens) && tokens >= 0)) {
        throw new GameJsonError(
            `tokens must be a non-negative integer or absent, got ${JSON.stringify(tokens)}`,
        );
    }
    /*
     * REFUSED rather than coerced to "house", unlike the absent case above.
     * Absent is a record from before the field existed and means something;
     * `keySource: "hosue"` is a typo that would silently move a user's run
     * onto the operator's bill, and a cap that can be escaped by misspelling
     * a field is not a cap.
     */
    if (!KEY_SOURCES.includes(keySource)) {
        throw new GameJsonError(
            `keySource must be ${KEY_SOURCES.join(' or ')}, got ${JSON.stringify(keySource)}`,
        );
    }

    /*
     * VALIDATED ON THE `status` MODEL, and of all the fields here this is the
     * one whose bad value is a lie rather than a bug. Everything else in this
     * record describes something the machine did and can be re-derived; a
     * hardware stamp describes something a PERSON did, once, in front of a
     * television, and the gallery turns it into a badge that tells a stranger
     * this game has run on real hardware. A stamp with a missing device, an
     * empty device, or a date that is not a date would render that badge just
     * as happily -- so a malformed stamp is refused at the write rather than
     * tolerated and displayed.
     *
     * Shape is `{device, date}` and nothing else; an unknown key is refused
     * too, because the recursive replacer would silently drop it and the
     * caller would never learn that the thing they recorded is not stored.
     */
    if (hardwareTested !== null) {
        const stamp = hardwareTested;
        if (typeof stamp !== 'object' || Array.isArray(stamp)) {
            throw new GameJsonError(
                'hardwareTested must be an object {device, date} or null, got '
                + JSON.stringify(stamp),
            );
        }
        const extra = Object.keys(stamp).filter((k) => k !== 'device' && k !== 'date');
        if (extra.length > 0) {
            throw new GameJsonError(
                `hardwareTested accepts only device and date, got extra key(s): ${extra.join(', ')}`
                + ' -- GAME_JSON_KEYS filters nested names recursively, so an unlisted key'
                + ' would be dropped on write without saying so',
            );
        }
        if (typeof stamp.device !== 'string' || stamp.device.trim() === '') {
            throw new GameJsonError(
                'hardwareTested.device must be a non-empty string naming the machine it ran on,'
                + ` got ${JSON.stringify(stamp.device)}`,
            );
        }
        if (typeof stamp.date !== 'string' || Number.isNaN(Date.parse(stamp.date))) {
            throw new GameJsonError(
                `hardwareTested.date must be a parseable date string, got ${JSON.stringify(stamp.date)}`,
            );
        }
    }

    const record = {
        slug,
        title,
        prompt,
        template,
        targets: chosen.targets,
        parent: parent ?? null,
        createdAt: createdAt instanceof Date ? createdAt.toISOString() : String(createdAt),
        status,
        remixCount,
        /*
         * Null rather than omitted, so the record is self-describing to
         * somebody who cats it: "owner": null says this game has no owner,
         * where a missing key leaves them wondering whether the field exists.
         * Readers must treat the two the same -- see server/visibility.js,
         * which normalises both to the legacy reading.
         */
        owner: owner ?? null,
        visibility: visibility ?? null,
        costUsd: costUsd ?? null,
        keySource,
        tokens: tokens ?? null,
        /*
         * Null rather than omitted, like `owner` above -- and here the
         * self-describing form earns its keep twice over, because "this game
         * has not been tested on hardware" is a fact a reader of the file
         * wants stated rather than inferred from an absence.
         *
         * IT SURVIVES A REWRITE BECAUSE OF THE DEFAULT, not by accident. Two
         * callers rewrite an existing record by spreading it --
         * forge/lineage.js bumping remixCount and server/app.js changing
         * visibility -- so the old value arrives as a named argument and is
         * written straight back. A stamp destroyed by somebody publishing
         * their game would be invisible until a badge quietly vanished, which
         * is why test/forge/hardware-stamp.test.js exercises both of those
         * paths rather than only the round trip.
         */
        hardwareTested: hardwareTested ?? null,
    };

    /* Trailing newline: this is a file people will `cat`. */
    // GAME_JSON_REPLACER, not GAME_JSON_KEYS -- the nested {device, date} of
    // `hardwareTested` would be filtered out at depth otherwise, leaving `{}`.
    // See the note beside those constants.
    writeAtomically(dir, GAME_JSON, `${JSON.stringify(record, GAME_JSON_REPLACER, 2)}\n`);
    return record;
}

/**
 * Reads one game's record.
 *
 * Returns null for a game that has none -- which is not an error. Games forged
 * before Prompt 18 do not have one, and no attempt is made to reconstruct it
 * from forge-log.md: that would be a second source of truth for the same data,
 * and it would start lying the moment the log's wording changed. A game with no
 * record simply has no record, and saying so beats inferring it.
 *
 * @returns {{record: object|null, error: string|null}}
 */
export function readGameJson(dir) {
    const path = join(dir, GAME_JSON);
    if (!existsSync(path)) {
        return { record: null, error: null };
    }
    try {
        const parsed = JSON.parse(readFileSync(path, 'utf8'));
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return { record: null, error: 'not a JSON object' };
        }
        return { record: parsed, error: null };
    } catch (cause) {
        /*
         * Reported, not thrown. One corrupt file must not take down `forge
         * list` for every other game -- the listing is how you find out
         * something is wrong, so it has to survive something being wrong.
         */
        return { record: null, error: `unreadable: ${cause.message}` };
    }
}

/**
 * Which console a record is for, including records that never said.
 *
 * The read-side half of `target`, in one place so every consumer agrees. There
 * are three ways a record can fail to name a console and all three mean the
 * same thing:
 *
 *   - forged before Prompt 29, when there was only one console
 *   - no record at all, which is every game forged before Prompt 18
 *   - a `target` that is not a target, from a hand-edited file
 *
 * All read as 'wii'. The first two are statements of fact about those games.
 * The third is a judgement call, and it goes this way because this function's
 * callers are READERS -- a gallery row, a listing column, an API response --
 * and refusing to describe a game at all because one field is malformed would
 * take the whole listing down with it. writeGameJson is where a bad target is
 * refused, which is the place that can still do something about it.
 *
 * @param {object|null} record a game.json record, or null
 * @returns {string} one of TARGETS
 */
export function targetOf(record) {
    return targetsOf(record)[0];
}

/**
 * Which consoles a record is for, including records that never said.
 *
 * The read-side half of `targets`, and the one place every consumer agrees.
 * `targetOf` above is now a thin view on this -- the FIRST of the list, in
 * canonical order -- kept because a listing column, a log line and a template
 * lookup each genuinely want one console and the first is the one a creator
 * named first.
 *
 * FOUR ways a record can fail to name a list, and all four mean the same
 * thing. The first three are the ones `targetOf` already had:
 *
 *   - forged before Prompt 29, when there was only one console
 *   - no record at all, which is every game forged before Prompt 18
 *   - a `target` that is not a target, from a hand-edited file
 *   - forged between Prompt 29 and Prompt 46, when the field was a SCALAR
 *
 * The fourth is the new one and it is not a guess: `target: "gba"` means a
 * game for the Game Boy Advance and nothing else, so it reads as `['gba']`.
 * The others read as `['wii']`, which is what every record written before
 * there was a choice actually is.
 *
 * TOLERANT HERE, STRICT IN writeGameJson -- the asymmetry `targetOf`'s own
 * comment already argues for: these callers are READERS, and refusing to
 * describe a game because one field is malformed would take a whole listing
 * down with it. An unrecognised entry inside an otherwise good list is
 * dropped rather than poisoning the rest, and a list that empties out that
 * way falls back with the others.
 *
 * @param {object|null} record a game.json record, or null
 * @returns {string[]} a non-empty list, in TARGETS order, no duplicates
 */
export function targetsOf(record) {
    const asked = Array.isArray(record?.targets)
        ? record.targets
        /* The scalar era. A string is one console; anything else is nothing. */
        : [record?.target];

    /* Filtering TARGETS rather than the input gives canonical order and drops
     * duplicates in one pass -- cli/args.js's parseScopeList does the same,
     * so two games asking for the same consoles look the same on disk. */
    const known = TARGETS.filter((target) => asked.includes(target));
    return known.length > 0 ? known : [TARGET_DEFAULT];
}

/**
 * A list of consoles as writeGameJson will accept it, or a reason it will not.
 *
 * Separate from the write so the forge, the server and the CLI can all refuse
 * early with the same sentence -- the server validates a request before
 * spending twenty minutes on it, and `writeGameJson`'s own throw lands in a
 * `finally` where run.js downgrades it to a warning and the run reports
 * `interrupted` with no record at all.
 *
 * @param {unknown} value
 * @returns {{targets: string[]}|{error: string}}
 */
export function normaliseTargets(value) {
    const asked = Array.isArray(value) ? value : [value];

    if (asked.length === 0) {
        return { error: `at least one console is required, from ${TARGETS.join(', ')}` };
    }

    /* Named, not quietly narrowed: a misspelled console is a build that never
     * happens, and the same rule server/pat.js states for scopes. */
    const unknown = asked.filter((target) => !TARGETS.includes(target));
    if (unknown.length > 0) {
        return {
            error: `${unknown.length === 1 ? 'console' : 'consoles'} `
                + `${unknown.map((t) => JSON.stringify(t)).join(', ')} `
                + `${unknown.length === 1 ? 'is not one of' : 'are not among'} `
                + `${TARGETS.join(', ')}`,
        };
    }

    return { targets: TARGETS.filter((target) => asked.includes(target)) };
}

/**
 * Every directory under games/, with its record if it has one.
 *
 * Sorted newest first by createdAt, with recordless games last -- they have no
 * date to sort by, and they are the least interesting rows.
 *
 * @returns {Array<{slug: string, dir: string, record: object|null, error: string|null}>}
 */
export function listGames(repoRoot) {
    const gamesDir = join(repoRoot, 'games');
    if (!existsSync(gamesDir)) {
        /* Not an error: a checkout that has never forged anything. */
        return [];
    }

    const games = readdirSync(gamesDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
        .map((entry) => {
            const dir = join(gamesDir, entry.name);
            return { slug: entry.name, dir, ...readGameJson(dir) };
        });

    return games.sort((a, b) => {
        const at = a.record?.createdAt ?? '';
        const bt = b.record?.createdAt ?? '';
        if (at === bt) {
            return a.slug.localeCompare(b.slug);
        }
        /* Missing dates sort last whichever side they are on. */
        if (at === '') return 1;
        if (bt === '') return -1;
        return bt.localeCompare(at);
    });
}
