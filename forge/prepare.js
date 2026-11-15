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
    GAME_JSON, TARGET_DEFAULT, readGameJson, targetOf, templateRootFor,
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
import { DENY_FOR_REMIX, applyRename, copyTemplate, verifyRename } from './scaffold.js';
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
function finishPreparing({
    repoRoot, deps, gameDir, slug, title, prompt, templateName, templateRoot,
}) {
    applyRename({
        dir: gameDir,
        slug,
        title,
        shortDescription: deriveShortDescription(prompt),
        longDescription: deriveLongDescription(prompt, templateName),
        now: deps.now(),
    });

    /* Re-read from disk rather than trusting applyRename's return value. */
    const problems = verifyRename(gameDir, { slug, title });
    if (problems.length > 0) {
        throw new PrepareError(
            `the copied game was not renamed correctly:\n  ${problems.join('\n  ')}`,
        );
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
    const target = options.target ?? TARGET_DEFAULT;
    const templateRoot = templateRootFor(target);

    const catalog = parseCatalog(deps.readFile(join(repoRoot, templateRoot, 'README.md')));
    const pick = pickTemplate(prompt, catalog, { override: options.template ?? null });
    const template = templateByName(catalog, pick.name);

    const gameDir = join(gamesRoot ?? join(repoRoot, 'games'), slug);

    say(`forge: "${prompt}"`);
    say(`forge: template ${pick.name} -- ${pick.reason}`);
    say(`forge: target ${target}${options.target ? '' : ' (the default)'}`);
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

    const copiedFiles = copyTemplate({
        from: join(repoRoot, templateRoot, pick.name),
        to: gameDir,
        force: options.force === true,
    });

    const { conduct, customizing, systemPrompt } = finishPreparing({
        repoRoot, deps, gameDir, slug, title, prompt, templateName: pick.name,
        templateRoot,
    });

    return {
        slug,
        title,
        gameDir,
        gameDirRelative: repoRelative(repoRoot, gameDir),
        template: pick.name,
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
    const target = targetOf(record);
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
    say(`forge: target ${target} (inherited from the parent)`);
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
        templateRoot,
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
