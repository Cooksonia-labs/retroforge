/*
 * run.js -- the forge pipeline.
 *
 * Every call to the outside world arrives as a dependency, so the whole control
 * flow -- including the repair loop, the abort paths and the log -- is testable
 * with no Docker, no `claude` and no API spend. forge/cli.js supplies the real
 * ones from forge/exec.js.
 *
 * ON "max 3 times": the prompt says to run the build, and on failure "run
 * claude -p again with the compiler log appended, max 3 times". That is read
 * here as three REPAIR invocations after the first creative one -- so at most
 * four claude calls and four builds. MAX_REPAIR_ATTEMPTS is the knob.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { catalogColumnMarkdown, parseCatalog, templateByName } from './catalog.js';
/* notRepairable only READS a result object -- importing exec.js spawns nothing.
 * It lives there because it encodes the shape of what `claude -p` returns. */
import { SYSTEM_PROMPT_PATH, notRepairable } from './exec.js';
import { buildInstructions, buildRepairInstructions, extractSections } from './instructions.js';
import { pickTemplate } from './match.js';
import { applyRename, copyTemplate, fingerprint, verifyRename } from './scaffold.js';
import {
    deriveLongDescription,
    deriveShortDescription,
    deriveTitle,
    slugify,
} from './slug.js';

export const MAX_REPAIR_ATTEMPTS = 3;

export class ForgeError extends Error {}

/*
 * Normalises a path for comparison against git's output, which is always
 * repo-relative with forward slashes.
 */
function repoRelative(repoRoot, path) {
    return relative(repoRoot, path).split('\\').join('/');
}

/**
 * Anything the agent changed that is neither inside the game directory nor
 * already dirty before the run started.
 *
 * Baselined rather than compared against a clean tree because several sessions
 * routinely work in this checkout at once, so a tree that is already dirty is
 * normal and must not read as the agent having wandered.
 */
function changesOutside({ before, after, gameDirRelative }) {
    if (before === null || after === null) {
        return null;
    }
    const baseline = new Set(before);
    return after.filter(
        (path) => !path.startsWith(`${gameDirRelative}/`) && !baseline.has(path),
    );
}

/**
 * @param {{
 *   prompt: string,
 *   repoRoot: string,
 *   options?: {template?: string|null, force?: boolean, dryRun?: boolean},
 *   deps: {
 *     readFile: (path: string) => string,
 *     createLog: (options: object) => object,
 *     runClaude: (options: object) => object,
 *     runBuild: (options: object) => object,
 *     runIcon: (options: object) => object,
 *     runPackage: (options: object) => object,
 *     gitStatusPaths: (options: object) => string[]|null,
 *     now: () => Date,
 *     stdout?: (line: string) => void,
 *   },
 * }} input
 */
export function forge({ prompt, repoRoot, options = {}, deps }) {
    const say = deps.stdout ?? ((line) => process.stdout.write(`${line}\n`));
    const startedAt = deps.now();

    /* Names first: a prompt that cannot become a directory name fails before
     * anything has been written. */
    const slug = slugify(prompt);
    const title = deriveTitle(prompt);

    const catalog = parseCatalog(deps.readFile(join(repoRoot, 'templates', 'README.md')));
    const pick = pickTemplate(prompt, catalog, { override: options.template ?? null });
    const template = templateByName(catalog, pick.name);

    const gameDir = join(repoRoot, 'games', slug);
    const gameDirRelative = repoRelative(repoRoot, gameDir);

    say(`forge: "${prompt}"`);
    say(`forge: template ${pick.name} -- ${pick.reason}`);
    if (!pick.earned) {
        /* Loud, and on stdout rather than only in the log. An unmatched pick is
         * the common case and the person who typed the prompt should not have
         * to open a file to discover that the choice was arbitrary. */
        say('forge: WARNING -- that is a default, not a match. Use --template to choose.');
    }
    say(`forge: game ${gameDirRelative}`);

    /*
     * Taken BEFORE the copy, so the copy's own new files are not in it and the
     * comparison afterwards is against the state of the repo as the run found
     * it.
     */
    const dirtyBefore = deps.gitStatusPaths({ cwd: repoRoot });

    const templateFiles = copyTemplate({
        from: join(repoRoot, 'templates', pick.name),
        to: gameDir,
        force: options.force === true,
    });

    applyRename({
        dir: gameDir,
        slug,
        title,
        shortDescription: deriveShortDescription(prompt),
        longDescription: deriveLongDescription(prompt, pick.name),
        now: deps.now(),
    });

    /* Re-read from disk rather than trusting applyRename's return value. */
    const renameProblems = verifyRename(gameDir, { slug, title });
    if (renameProblems.length > 0) {
        throw new ForgeError(
            `the copied game was not renamed correctly:\n  ${renameProblems.join('\n  ')}`,
        );
    }

    /*
     * Read through deps.readFile so the tests can supply it, and read BEFORE
     * the first invocation so a missing or empty brain fails the run here
     * rather than after the agent has already been paid to work without it.
     */
    const systemPromptText = deps.readFile(SYSTEM_PROMPT_PATH);
    if (systemPromptText.trim() === '') {
        throw new ForgeError(
            `${SYSTEM_PROMPT_PATH} is empty. Every run prepends it; forging without ` +
            'it would produce a game built with none of the hardware or content rules.',
        );
    }
    const systemPrompt = {
        path: repoRelative(repoRoot, SYSTEM_PROMPT_PATH),
        bytes: Buffer.byteLength(systemPromptText, 'utf8'),
        sha256: createHash('sha256').update(systemPromptText).digest('hex'),
    };

    const log = deps.createLog({ path: join(gameDir, 'forge-log.md'), now: deps.now });
    log.start({
        prompt,
        slug,
        templateName: pick.name,
        pick,
        templateFiles: templateFiles.length,
        systemPrompt,
    });

    if (dirtyBefore === null) {
        log.note(
            '> **Note:** `git status` could not be read, so forge cannot tell ' +
            'whether the agent edited anything outside this directory. That guard ' +
            'is OFF for this run.',
        );
        say('forge: WARNING -- not a git checkout, so the "stay in your directory" guard is off');
    }

    const conduct = extractSections(deps.readFile(join(repoRoot, 'CLAUDE.md')));
    const customizing = deps.readFile(join(repoRoot, 'templates', 'CUSTOMIZING.md'));

    let instructions = buildInstructions({
        prompt,
        slug,
        title,
        templateName: pick.name,
        catalogColumn: catalogColumnMarkdown(template),
        customizing,
        conduct,
        pick,
    });

    if (options.dryRun === true) {
        /*
         * Everything up to the first invocation, and then stop. This is how the
         * assembled instructions get read before any tokens are spent, and how
         * the scaffold half is exercised without Docker.
         */
        log.note('> **Dry run:** stopped before the first `claude -p`.');
        say(`forge: dry run -- scaffolded ${gameDirRelative}, wrote no code and ran no build`);
        say(`forge: instructions would be ${Buffer.byteLength(instructions, 'utf8')} bytes`);
        return {
            ok: true,
            dryRun: true,
            slug,
            gameDir,
            template: pick.name,
            instructions,
            logPath: log.path,
            claudeCalls: 0,
            builds: 0,
        };
    }

    let claudeCalls = 0;
    let builds = 0;
    let totalCostUsd = 0;
    let built = false;
    let lastBuildOutput = '';
    let failure = null;

    /*
     * The state of the game as scaffolded, before any agent has touched it.
     * Compared after each invocation, because a copied template compiles
     * perfectly: an invocation that errored, hit its budget cap or did nothing
     * leaves a game that builds and packages, and forge would otherwise report
     * success having shipped the template under a new title.
     */
    const scaffolded = fingerprint(gameDir);
    let agentChangedSomething = false;
    /* Whether the LAST invocation reported is_error, so a later failure can name
     * being cut off as the likely cause instead of blaming the agent. */
    let lastResultWasError = false;

    for (let repair = 0; repair <= MAX_REPAIR_ATTEMPTS; repair += 1) {
        const label = repair === 0 ? 'initial' : `repair ${repair} of ${MAX_REPAIR_ATTEMPTS}`;
        say(`forge: claude -p (${label})`);

        claudeCalls += 1;
        const claudeStarted = deps.now();
        let result;
        try {
            result = deps.runClaude({ cwd: gameDir, instructions, repoRoot });
        } catch (error) {
            /* Logged before rethrowing: a killed invocation is exactly the case
             * where forge-log.md is the only evidence there is. */
            log.claude({
                label,
                argv: ['claude', '-p', '<not captured>'],
                cwd: gameDirRelative,
                instructions,
                durationMs: deps.now() - claudeStarted,
                error: error.message,
            });
            log.finish({
                ok: false,
                claudeCalls,
                builds,
                totalCostUsd,
                durationMs: deps.now() - startedAt,
                reason: `claude could not be run: ${error.message}`,
            });
            throw error;
        }

        totalCostUsd += result.costUsd ?? 0;
        log.claude({
            label,
            argv: result.argv,
            cwd: gameDirRelative,
            instructions,
            result,
            durationMs: deps.now() - claudeStarted,
        });

        if (result.permissionDenials?.length > 0) {
            /* It tried something it was not given -- almost always Bash, i.e.
             * it tried to build. Worth seeing, not worth failing over. */
            say(`forge: note -- the agent was denied ${result.permissionDenials.length} tool call(s); see the log`);
        }

        if (!agentChangedSomething && fingerprint(gameDir) !== scaffolded) {
            agentChangedSomething = true;
        } else if (!agentChangedSomething) {
            say(`forge: note -- that invocation changed nothing in ${gameDirRelative}`);
            log.note(
                '> **Note:** that invocation left the game byte-identical to the ' +
                'scaffolded template.',
            );
        }

        /*
         * Stop on a condition that re-invoking cannot fix -- a usage limit, a
         * bad credential, an exhausted budget. Checked BEFORE the build,
         * because the repair attempts are the scarce resource: a live run spent
         * all three of them on invocations that returned "you've hit your
         * weekly limit" in under eight seconds at $0.00 each, while the actual
         * compile error sitting in the game was an ordinary half-finished
         * rename that one real repair would very likely have cleared.
         */
        const blocked = notRepairable(result);
        if (blocked) {
            const reason =
                `${blocked}\nforge stopped after ${claudeCalls} invocation(s) rather ` +
                `than spending its remaining ${MAX_REPAIR_ATTEMPTS - repair} ` +
                'repair attempt(s) on a condition no retry can fix. The scaffolded ' +
                `game is left in ${gameDirRelative} exactly as the agent left it` +
                `${agentChangedSomething ? ' -- it may be half-edited' : ''}. Fix the ` +
                'cause and re-run with --force.';
            log.note(`\n> **Run stopped:** ${reason}`);
            log.finish({
                ok: false,
                claudeCalls,
                builds,
                totalCostUsd,
                durationMs: deps.now() - startedAt,
                reason,
            });
            throw new ForgeError(reason);
        }

        lastResultWasError = result.isError === true;
        if (result.isError) {
            /* An API error or an exhausted --max-budget-usd. Not fatal on its
             * own -- the build is the real oracle -- but it must not pass
             * unremarked, because the most likely consequence is an invocation
             * that changed nothing. */
            say('forge: note -- the agent reported an error; see the log');
            log.note('> **Note:** that invocation reported `is_error: true`.');
        }

        /*
         * The wandering check. --add-dir grants the agent write access to
         * templates/ as the price of letting it read the shared engine's
         * headers, so this is the thing that actually stops a change there --
         * an edit to templates/common would otherwise land in every game in the
         * repo.
         */
        const strayed = changesOutside({
            before: dirtyBefore,
            after: deps.gitStatusPaths({ cwd: repoRoot }),
            gameDirRelative,
        });
        if (strayed && strayed.length > 0) {
            const reason =
                `the agent changed ${strayed.length} path(s) outside ${gameDirRelative}:\n  ` +
                `${strayed.join('\n  ')}\n` +
                'Those changes are still on disk -- nothing has been reverted. Review ' +
                'them with `git diff` and discard or keep them yourself. (If another ' +
                'session is working in this checkout, they may be its changes rather ' +
                'than the agent\'s.)';
            log.note(`\n> **Run aborted:** ${reason}`);
            log.finish({
                ok: false,
                claudeCalls,
                builds,
                totalCostUsd,
                durationMs: deps.now() - startedAt,
                reason,
            });
            throw new ForgeError(reason);
        }

        say('forge: toolchain/build.sh');
        builds += 1;
        const buildStarted = deps.now();
        const build = deps.runBuild({ gameDir, repoRoot });
        lastBuildOutput = build.output;
        log.build({
            attempt: builds,
            ok: build.ok,
            durationMs: deps.now() - buildStarted,
            output: build.output,
            dolPath: build.dolPath,
        });

        if (build.ok) {
            built = true;
            say(`forge: built on attempt ${builds}`);
            break;
        }

        say(`forge: build failed (attempt ${builds} of ${MAX_REPAIR_ATTEMPTS + 1})`);

        if (repair === MAX_REPAIR_ATTEMPTS) {
            failure =
                `the game still does not compile after ${claudeCalls} claude ` +
                `invocations and ${builds} build attempts. The compiler output and ` +
                `every instruction sent are in ${repoRelative(repoRoot, log.path)}.`;
            break;
        }

        instructions = buildRepairInstructions({
            prompt,
            slug,
            buildLog: lastBuildOutput,
            attempt: repair + 1,
            maxAttempts: MAX_REPAIR_ATTEMPTS,
            conduct,
        });
    }

    if (!built) {
        log.finish({
            ok: false,
            claudeCalls,
            builds,
            totalCostUsd,
            durationMs: deps.now() - startedAt,
            reason: failure,
        });
        throw new ForgeError(failure);
    }

    /*
     * It built, but nothing was ever written. That is the dangerous success:
     * the game is the template with a new title, it compiles, it packages, and
     * nothing downstream can tell the difference. Refused here rather than
     * shipped with a warning, because the artefact would be indistinguishable
     * from a real forge afterwards -- a zip somebody could hand to a player as
     * the game they asked for.
     */
    if (!agentChangedSomething) {
        const reason =
            `the game still matches the scaffolded ${pick.name} template byte for ` +
            `byte after ${claudeCalls} invocation(s) -- the agent wrote nothing. It ` +
            'compiles, but it is not the game that was asked for, so forge will not ' +
            `package it. The agent's replies are in ${repoRelative(repoRoot, log.path)}; ` +
            'an exhausted --max-budget-usd or an API error is the usual cause.';
        log.finish({
            ok: false,
            claudeCalls,
            builds,
            totalCostUsd,
            durationMs: deps.now() - startedAt,
            reason,
        });
        throw new ForgeError(reason);
    }

    /*
     * The player-facing paragraph. Required rather than nice-to-have: a forged
     * game with no description is a zip nobody can describe to anybody, and the
     * agent is told twice to write one.
     *
     * Checked AFTER the build rather than before, because an invocation that
     * ran out of budget mid-task skips it (it is the last thing it is asked to
     * do), and in that case the repair invocation is given a chance to write it
     * before forge gives up.
     */
    const descriptionPath = join(gameDir, 'description.md');
    const description = existsSync(descriptionPath)
        ? readFileSync(descriptionPath, 'utf8')
        : null;
    if (description === null || description.trim() === '') {
        /*
         * Name the likely cause rather than implying the agent simply forgot.
         * A live run hit a session limit after 13 turns -- enough edits that the
         * build passed, but it never reached the description -- and a message
         * that only said "no description" would send somebody looking at the
         * wrong thing entirely.
         */
        const cutOff = lastResultWasError
            ? ' The last invocation reported an error, so it was probably cut off ' +
              'before it got there rather than skipping it -- check the log for a ' +
              'usage or session limit, then re-run with --force.'
            : '';
        const reason =
            `the game built, but ${gameDirRelative}/description.md is ` +
            `${description === null ? 'missing' : 'empty'}. Every forged game carries ` +
            'one paragraph of player-facing prose, and the agent is asked for it in ' +
            `both its system prompt and its instructions. Nothing is packaged without ` +
            `it.${cutOff} The agent's replies are in ${repoRelative(repoRoot, log.path)}.`;
        log.note(`\n> **Run stopped:** ${reason}`);
        log.finish({
            ok: false,
            claudeCalls,
            builds,
            totalCostUsd,
            durationMs: deps.now() - startedAt,
            reason,
        });
        throw new ForgeError(reason);
    }
    say(`forge: description.md -- ${description.trim().split(/\s+/).length} words`);

    /* The icon is generated from the TITLE, which is why the template's own
     * icon.png is never copied: it would be the wrong game's. */
    say('forge: scripts/make-icon.sh');
    const iconStarted = deps.now();
    const icon = deps.runIcon({ gameDir, title, repoRoot });
    log.script({
        name: 'scripts/make-icon.sh',
        argv: icon.argv,
        ok: icon.ok,
        durationMs: deps.now() - iconStarted,
        output: icon.output,
    });
    if (!icon.ok) {
        const reason = `make-icon.sh failed, so the game has no icon to package:\n${icon.output}`;
        log.finish({ ok: false, claudeCalls, builds, totalCostUsd, durationMs: deps.now() - startedAt, reason });
        throw new ForgeError(reason);
    }

    say('forge: scripts/package-sd.sh');
    const packageStarted = deps.now();
    const packaged = deps.runPackage({ gameDir, repoRoot });
    log.script({
        name: 'scripts/package-sd.sh',
        argv: packaged.argv,
        ok: packaged.ok,
        durationMs: deps.now() - packageStarted,
        output: packaged.output,
    });
    if (!packaged.ok) {
        const reason = `package-sd.sh failed, so there is no zip:\n${packaged.output}`;
        log.finish({ ok: false, claudeCalls, builds, totalCostUsd, durationMs: deps.now() - startedAt, reason });
        throw new ForgeError(reason);
    }

    const zipPath = packaged.zipPath ?? join(repoRoot, 'dist', `${slug}-sd.zip`);

    log.finish({
        ok: true,
        zipPath: repoRelative(repoRoot, zipPath),
        claudeCalls,
        builds,
        totalCostUsd,
        durationMs: deps.now() - startedAt,
    });

    return {
        ok: true,
        dryRun: false,
        slug,
        gameDir,
        template: pick.name,
        title,
        zipPath,
        logPath: log.path,
        claudeCalls,
        builds,
        totalCostUsd,
    };
}
