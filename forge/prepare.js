/*
 * prepare.js -- getting a buildable game into games/<slug>/ before the agent
 * is invoked.
 *
 * Extracted from run.js for two reasons that happen to be the same reason.
 * run.js had grown past the repo's 500-line limit; and `forge remix` differs
 * from `forge` in EXACTLY this phase and nowhere else -- it copies a finished
 * game instead of a template, and frames the request as a change rather than a
 * creation. Everything after this (invoke, build, repair, describe, package) is
 * identical.
 *
 * So both preparers return the same shape, and the loop in run.js cannot tell
 * which one ran. A remix is a different preparer, not a second copy of the
 * pipeline.
 */

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { catalogColumnMarkdown, parseCatalog, templateByName } from './catalog.js';
import { ForgeError } from './errors.js';
import { repoRelative } from './guards.js';
import { SYSTEM_PROMPT_PATH } from './exec.js';
import {
    GAME_JSON, TARGET_DEFAULT, gameTrees, normaliseTargets, readGameJson,
    targetsOf, templateRootFor,
} from './game-json.js';

/*
 * How each console is NAMED to the agent, which is not how it is named on a
 * command line. The instructions say "a complete, compiling GameCube game";
 * "a complete, compiling gc game" would read as a typo and invite the agent
 * to treat it as one.
 */
const TARGET_NAMES = {
    wii: 'Wii',
    gc: 'GameCube',
    ps1: 'PlayStation 1',
    gba: 'Game Boy Advance',
    psp: 'PSP',
    genesis: 'Mega Drive',
    n64: 'Nintendo 64',
    nds: 'Nintendo DS',
    dreamcast: 'Dreamcast',
};
import {
    buildInstructions,
    buildRemixInstructions,
    extractSections,
} from './instructions.js';
import { pickTemplate } from './match.js';
import {
    DENY_FOR_REMIX, applyRename, copyFileList, copyTemplate, sharedLayerFor,
    verifyRename,
} from './scaffold.js';
import {
    deriveLongDescription,
    deriveShortDescription,
    deriveTitle,
    slugify,
} from './slug.js';

/* A ForgeError subclass: a caller catching ForgeError catches this too,
 * without having to know which phase gave up. */
export class PrepareError extends ForgeError {}


/*
 * The rename, the read-back and the shared reads every run needs. Both
 * preparers funnel through here so a game can never be prepared one way
 * without the checks the other way gets.
 */
/**
 * Where a game's shared layer lives, and where each console's tree lives.
 *
 * ONE DIRECTORY PER TARGET, because a template's build file hard-REFUSES a
 * foreign console rather than falling back -- templates/top-down/Makefile:50 is
 * `$(error RETROFORGE_TARGET must be wii or gc, got ...)` and
 * templates-gba's errors unless it is exactly `gba`. One directory cannot hold
 * two of those Makefiles, so a multi-target game cannot be one directory.
 *
 * The shared layer deliberately mirrors templates/'s own shape, so that
 * `$(SHARED)/top-down/source/arena.c` -- which every tree's staging block
 * already says -- resolves inside the game once SHARED points at it.
 *
 * @param {string} gameDir
 * @param {string} templateName
 */
function gameLayout(gameDir, templateName, targets) {
    const trees = gameTrees(targets);
    return {
        /* THE PRIMARY TREE IS THE GAME DIRECTORY ITSELF, which is the whole
         * reason this layout is cheap. A single-target game is byte-for-byte
         * the layout that existed before Prompt 46, so the agent's instructions,
         * its tools' relative paths, every doc that says `source/config.h` and
         * every test that writes one are untouched. Only a SECOND console adds
         * anything, and it adds a subdirectory rather than moving the first. */
        rootTree: trees[0],
        extraTrees: trees.slice(1),
        /* The gameplay files, which exist once -- in the game root's source/ --
         * and are staged into every extra tree from `../source`. Empty for a
         * template that lives in one tree, which makes all of this a no-op. */
        sharedFiles: sharedLayerFor(templateName),
        gameplayDir: join(gameDir, 'source'),
    };
}

/**
 * Lays out a fresh multi-target game: one shared layer, one tree per console.
 *
 * THE ORDER MATTERS AND THE FIRST COPY IS THE ONE THAT CAN REFUSE. The first
 * target's copyTemplate is the only call passing `force`, because it is the one
 * that creates (or replaces) games/<slug>/ -- the later ones write into
 * subdirectories of a directory that now certainly exists, so passing force
 * again would mean "replace the thing I just made" and would delete the shared
 * layer on the second console.
 *
 * THE SHARED FILES ARE DENIED FROM EVERY TREE, which is the half that makes
 * this a layout rather than a copy. Without it the Wii's tree would carry its
 * own arena.c and stages.c -- templates/ is both the canonical gameplay copy
 * and the Wii's console layer -- and the game would hold two copies of the
 * file the agent edits to say what the game is about. Two copies of a fact
 * drift, and here they would drift into one console playing a different game.
 *
 * templates/common/ is deliberately NOT part of the shared layer and stays
 * canonical in the repo. The line is what the agent edits: arena.c and
 * stages.c are the GAME, and collide.c, sprite.c and hiscore.c are the ENGINE.
 * Copying the engine into every game would also drag in text.c, sound.c and
 * controls.c, which only the Wii can compile.
 *
 * @returns {string[]} every file written, relative to the game directory
 */
function scaffoldTargets({ repoRoot, gameDir, templateName, targets, force }) {
    const { rootTree, extraTrees, sharedFiles, gameplayDir } =
        gameLayout(gameDir, templateName, targets);
    const written = [];

    /* The primary tree, straight into the game directory -- the call that can
     * refuse, because it is the one creating (or with --force replacing) the
     * directory. Nothing is denied from it: this copy IS the game. */
    written.push(...copyTemplate({
        from: join(repoRoot, templateRootFor(rootTree.targets[0]), templateName),
        to: gameDir,
        force,
    }));

    /*
     * THE GAMEPLAY SOURCES, PUT WHERE THE ROOT TREE CAN COMPILE THEM.
     *
     * For the devkitPPC tree this is already true and the copy rewrites the
     * same bytes: templates/ is simultaneously the canonical gameplay copy and
     * that console's layer, which is exactly the asymmetry that made every
     * other console's game unreachable to the agent.
     *
     * For any OTHER root -- forge --target gba,psp, with no Wii in it -- the
     * files are genuinely absent, because that tree stages them. Copying them
     * in is what lets a handheld-only game be edited at all, and it is read
     * from templates/ rather than from the root tree for the same reason: the
     * root tree does not have them to copy.
     */
    if (sharedFiles.length > 0) {
        copyFileList({
            from: join(repoRoot, 'templates', templateName, 'source'),
            to: gameplayDir,
            names: sharedFiles,
        });
        written.push(...sharedFiles.map((name) => join('source', name)));
    }

    /*
     * Every additional tree, as a subdirectory, with the gameplay DENIED so the
     * game holds exactly one copy of the files the agent edits. Two copies of
     * stages.c would drift, and they would drift into one console playing a
     * different game from the other -- which compiles, packages and ships.
     */
    for (const tree of extraTrees) {
        const files = copyTemplate({
            from: join(repoRoot, templateRootFor(tree.targets[0]), templateName),
            to: join(gameDir, tree.dir),
            denyNames: sharedFiles,
        });
        written.push(...files.map((rel) => join(tree.dir, rel)));
    }

    return [...new Set(written)].sort();
}

function finishPreparing({
    repoRoot, deps, gameDir, slug, title, prompt, templateName, templateRoot,
    targets,
}) {
    const { rootTree, extraTrees, gameplayDir } = gameLayout(gameDir, templateName, targets);

    /*
     * RENAMED PER TREE, because what a rename touches is per-console: meta.xml
     * is a Wii file, iso.xml and system.cnf are the PlayStation's, and each
     * tree's Makefile names its own output.
     *
     * The TITLE is the exception, and `sharedDir` is how each extra tree finds
     * it. It lives once, in the game root's source/theme.h, so applyRename
     * rewrites it on the root and then finds it already correct for every
     * other console -- which is precisely what one copy means, and is what
     * makes a reskin reach all of them.
     */
    const trees = [
        { dir: gameDir, members: rootTree.targets, sharedDir: null },
        ...extraTrees.map((tree) => ({
            dir: join(gameDir, tree.dir),
            members: tree.targets,
            sharedDir: gameplayDir,
        })),
    ];

    for (const { dir, members, sharedDir } of trees) {
        applyRename({
            dir,
            sharedDir,
            slug,
            title,
            shortDescription: deriveShortDescription(prompt),
            longDescription: deriveLongDescription(prompt, templateName),
            now: deps.now(),
        });

        /* Re-read from disk rather than trusting applyRename's return value. */
        const problems = verifyRename(dir, { slug, title, sharedDir });
        if (problems.length > 0) {
            throw new PrepareError(
                `the copied game was not renamed correctly for ${members.join('/')}:\n  `
                + problems.join('\n  '),
            );
        }
    }

    /*
     * Read here, before any invocation, so a missing or empty brain fails the
     * run before the agent has been paid to work without it. The hash goes in
     * the log: it says WHICH version of the system prompt forged this game,
     * which matters once that file starts changing.
     */
    const systemPromptText = deps.readFile(SYSTEM_PROMPT_PATH);
    if (systemPromptText.trim() === '') {
        throw new PrepareError(
            `${SYSTEM_PROMPT_PATH} is empty. Every run prepends it; forging without ` +
            'it would produce a game built with none of the hardware or content rules.',
        );
    }

    return {
        conduct: extractSections(deps.readFile(join(repoRoot, 'CLAUDE.md'))),
        customizing: deps.readFile(join(repoRoot, templateRoot, 'CUSTOMIZING.md')),
        systemPrompt: {
            path: repoRelative(repoRoot, SYSTEM_PROMPT_PATH),
            bytes: Buffer.byteLength(systemPromptText, 'utf8'),
            sha256: createHash('sha256').update(systemPromptText).digest('hex'),
        },
    };
}

/**
 * A fresh game from a template, chosen by matching the prompt.
 *
 * @returns {{
 *   slug: string, title: string, gameDir: string, gameDirRelative: string,
 *   template: string, target: string, parent: null, copiedFiles: string[],
 *   instructions: string, conduct: object, pick: object,
 * }}
 */
export function prepareFromTemplate({
    prompt, repoRoot, options = {}, deps, say,
    /*
     * WHERE THE GAME IS WRITTEN, and a parameter rather than a constant only
     * since Prompt 44.
     *
     * Every forge this server runs puts the game in `games/<slug>`, and that
     * is still the default. `forge new --local` needs the same scaffold -- the
     * same template pick, the same rename, the same instructions -- WITHOUT a
     * half-finished game directory appearing in the repo for a run happening
     * on somebody else's machine. So it scaffolds into a temp tree, reads the
     * files back out, and deletes it.
     *
     * Joined with the slug here, so one place decides what a game directory is
     * called. `prepareFromParent` deliberately does NOT take this: a remix
     * reads its parent out of the repo and is a server-side forge by
     * definition.
     */
    gamesRoot = null,
}) {
    /* Names first: a prompt that cannot become a directory name fails before
     * anything has been written. */
    const slug = slugify(prompt);
    const title = deriveTitle(prompt);

    /*
     * Which console. Unlike the template there is nothing to match on -- a
     * prompt does not imply a console -- so an unspecified target is simply
     * the default rather than a guess with a warning attached.
     *
     * DECIDED BEFORE THE CATALOG IS READ, which it was not until Prompt 30.
     * Each console's template tree has its own README and therefore its own
     * catalog, so the target is what picks the list of templates to match the
     * prompt against. Reading the catalog first and the target second would
     * have matched a PS1 prompt against the Wii's templates and then copied
     * whichever name it chose out of the PS1 tree -- where that name may not
     * exist at all.
     */
    /*
     * ONE OR MORE CONSOLES, and the FIRST is load-bearing beyond being first.
     *
     * Prompt 46 made the picker pick-one-or-more, so this is a list. The head
     * of it is the PRIMARY target, and it decides the two things that cannot be
     * decided per console: which tree's README supplies the catalog the prompt
     * is matched against, and which CUSTOMIZING.md the agent is handed. Those
     * are per-tree documents, and a game is one game -- matching the prompt
     * nine times could pick nine different templates.
     *
     * normaliseTargets refuses an unknown or duplicated console by name here,
     * before anything has been written, rather than letting a typo become a
     * directory.
     */
    const chosen = normaliseTargets(options.targets ?? options.target ?? TARGET_DEFAULT);
    if (chosen.error) {
        throw new PrepareError(chosen.error);
    }
    const targets = chosen.targets;
    const target = targets[0];
    const templateRoot = templateRootFor(target);

    const catalog = parseCatalog(deps.readFile(join(repoRoot, templateRoot, 'README.md')));
    const pick = pickTemplate(prompt, catalog, { override: options.template ?? null });
    const template = templateByName(catalog, pick.name);

    const gameDir = join(gamesRoot ?? join(repoRoot, 'games'), slug);

    say(`forge: "${prompt}"`);
    say(`forge: template ${pick.name} -- ${pick.reason}`);
    const askedForTargets = options.targets ?? options.target;
    say(`forge: targets ${targets.join(', ')}`
        + `${askedForTargets ? '' : ' (the default)'}`);
    if (!pick.earned) {
        /* Loud, and on stdout rather than only in the log. An unmatched pick is
         * the common case and the person who typed the prompt should not have
         * to open a file to discover that the choice was arbitrary. */
        say('forge: WARNING -- that is a default, not a match. Use --template to choose.');
    }
    say(`forge: game ${repoRelative(repoRoot, gameDir)}`);

    /*
     * Taken BEFORE the copy, so the copy's own new files are not in it and the
     * comparison after each invocation is against the state of the repo as the
     * run found it. It has to happen here rather than in run.js because the
     * copy is here.
     */
    const dirtyBefore = deps.gitStatusPaths({ cwd: repoRoot });

    const copiedFiles = scaffoldTargets({
        repoRoot, gameDir, templateName: pick.name, targets,
        force: options.force === true,
    });

    const { conduct, customizing, systemPrompt } = finishPreparing({
        repoRoot, deps, gameDir, slug, title, prompt, templateName: pick.name,
        templateRoot, targets,
    });

    return {
        slug,
        title,
        gameDir,
        gameDirRelative: repoRelative(repoRoot, gameDir),
        template: pick.name,
        targets,
        /* The PRIMARY target, which is targets[0] and not a summary of them.
         * Kept so the many callers written when a game had exactly one console
         * keep working; anything that FANS OUT must read `targets`, and
         * test/forge/game-layout.test.js pins the two together so this cannot
         * drift into meaning "the only one". */
        target,
        parent: null,
        copiedFiles,
        dirtyBefore,
        conduct,
        systemPrompt,
        pick,
        instructions: buildInstructions({
            prompt,
            slug,
            title,
            templateName: pick.name,
            targetName: TARGET_NAMES[target] ?? target,
            catalogColumn: catalogColumnMarkdown(template),
            customizing,
            conduct,
            pick,
        }),
    };
}

/**
 * A remix: a copy of a finished game, with the prompt framed as a change to it.
 *
 * @returns the same shape as prepareFromTemplate, with `parent` set
 */
export function prepareFromParent({ parentSlug, prompt, repoRoot, options = {}, deps, say }) {
    const parentDir = join(repoRoot, 'games', parentSlug);
    if (!existsSync(parentDir)) {
        throw new PrepareError(
            `no game called "${parentSlug}" in games/. Run \`node forge/cli.js list\` ` +
            'to see what there is.',
        );
    }

    /*
     * The parent's record is what says which template the code descends from,
     * and a remix inherits that rather than re-matching the new prompt: the
     * code in the directory came from that template, whatever the new sentence
     * sounds like.
     *
     * Refused when the parent has none. Games forged before Prompt 18 have no
     * game.json, and guessing a template for them would put a wrong answer in
     * the child's permanent record -- see game-json.js on why nothing is
     * reconstructed from the log.
     */
    const { record, error } = readGameJson(parentDir);
    if (error) {
        throw new PrepareError(`games/${parentSlug}/${GAME_JSON} is ${error}`);
    }
    if (!record) {
        throw new PrepareError(
            `games/${parentSlug} has no ${GAME_JSON}, so forge cannot tell which ` +
            'template it descends from. It was forged before that file existed. ' +
            `Re-forge it with \`node forge/cli.js "<its prompt>" --force\` and remix ` +
            'the result, or write its game.json by hand.',
        );
    }
    if (!record.template) {
        throw new PrepareError(
            `games/${parentSlug}/${GAME_JSON} does not name a template`,
        );
    }

    /*
     * A variant of a GameCube game is a GameCube game. Inherited rather than
     * taken from --target for the same reason the template is: a remix is the
     * same game changed, and re-deciding its console would quietly rebuild it
     * for different hardware than the thing it is a variant of.
     *
     * targetOf rather than record.target, so a parent forged before Prompt 29
     * -- which has no target at all -- yields 'wii' instead of undefined.
     * Unlike the template above this is NOT a hard error when missing: a
     * recordless or targetless parent is an ordinary pre-Prompt-29 game, and
     * there is a correct answer for it.
     */
    /*
     * EVERY console the parent was for, and the remix is for the same ones
     * unless told otherwise -- Prompt 46's requirement 4. targetsOf reads the
     * four legacy shapes a record can have, so a parent forged before Prompt 29
     * (no target at all) yields ['wii'] and one forged before Prompt 46 yields
     * [its single target].
     *
     * An override is validated here rather than trusted: a remix for a console
     * the parent was not built for is legitimate, but a typo is not.
     */
    const inherited = targetsOf(record);
    const chosen = normaliseTargets(options.targets ?? options.target ?? inherited);
    if (chosen.error) {
        throw new PrepareError(chosen.error);
    }
    const targets = chosen.targets;
    const target = targets[0];
    const templateRoot = templateRootFor(target);

    const slug = slugify(prompt);
    const title = deriveTitle(prompt);
    if (slug === parentSlug) {
        /*
         * Refused rather than allowed with --force: the remix would overwrite
         * its own parent, and `parent` would point the record at a directory
         * that no longer holds the game it names.
         */
        throw new PrepareError(
            `that prompt slugifies to "${slug}", which is the parent itself. ` +
            'A remix needs a prompt that gives it a different name.',
        );
    }

    const gameDir = join(repoRoot, 'games', slug);

    say(`forge: remix of ${parentSlug} -- "${prompt}"`);
    say(`forge: template ${record.template} (inherited from the parent, not re-matched)`);
    const inheritedTargets = options.targets ?? options.target
        ? `${targets.join(', ')} (overriding the parent's ${inherited.join(', ')})`
        : `${targets.join(', ')} (inherited from the parent)`;
    say(`forge: targets ${inheritedTargets}`);
    say(`forge: game ${repoRelative(repoRoot, gameDir)}`);

    /*
     * DENY_FOR_REMIX on top of the artifact deny-list. A template has none of
     * these files; a forged game has all three, and inheriting any of them is
     * wrong in its own way -- most sharply description.md, which would satisfy
     * Prompt 17's description check instantly with the PARENT's prose and ship
     * a game described as something else.
     */
    const dirtyBefore = deps.gitStatusPaths({ cwd: repoRoot });

    const copiedFiles = copyTemplate({
        from: parentDir,
        to: gameDir,
        force: options.force === true,
        denyNames: DENY_FOR_REMIX,
    });

    const { conduct, customizing, systemPrompt } = finishPreparing({
        repoRoot, deps, gameDir, slug, title, prompt, templateName: record.template,
        templateRoot, targets,
    });

    /* What the game currently IS, so the agent is changing something rather
     * than guessing at it. Absent on a parent whose own run predates
     * description.md, which is survivable -- the parent's prompt still says
     * roughly what it was. */
    const parentDescriptionPath = join(parentDir, 'description.md');
    const parentDescription = existsSync(parentDescriptionPath)
        ? deps.readFile(parentDescriptionPath)
        : null;

    /* The PARENT's tree, via the target inherited above: a remix of a PS1
     * game is a PS1 game, so it must be described by the PS1 catalog. */
    const catalog = parseCatalog(deps.readFile(join(repoRoot, templateRoot, 'README.md')));

    return {
        slug,
        title,
        gameDir,
        gameDirRelative: repoRelative(repoRoot, gameDir),
        template: record.template,
        targets,
        /* The PRIMARY target, which is targets[0] and not a summary of them.
         * Kept so the many callers written when a game had exactly one console
         * keep working; anything that FANS OUT must read `targets`, and
         * test/forge/game-layout.test.js pins the two together so this cannot
         * drift into meaning "the only one". */
        target,
        parent: parentSlug,
        copiedFiles,
        dirtyBefore,
        conduct,
        systemPrompt,
        /* A remix was never keyword-matched, and the log should say so rather
         * than showing a score table that had no bearing on anything. */
        pick: {
            name: record.template,
            earned: true,
            scores: [],
            reason: `inherited from the parent game ${parentSlug}; no keyword matching was run`,
        },
        instructions: buildRemixInstructions({
            prompt,
            slug,
            title,
            parentSlug,
            parentPrompt: record.prompt ?? null,
            parentTitle: record.title ?? null,
            parentDescription,
            templateName: record.template,
            targetName: TARGET_NAMES[target] ?? target,
            catalogColumn: catalogColumnMarkdown(templateByName(catalog, record.template)),
            customizing,
            conduct,
        }),
    };
}
