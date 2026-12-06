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

import { join } from 'node:path';

import {
    GAME_JSON, KEY_HOUSE, STATUS_FAILED, STATUS_OK, gameTreePathFor, writeGameJson,
} from './game-json.js';
import { buildRepairInstructions } from './instructions.js';
import { finishGame } from './finish.js';
import { reconcileAndReport } from './lineage.js';
import { fingerprint } from './scaffold.js';
import { prepareFromParent, prepareFromTemplate } from './prepare.js';
/* notRepairable only READS a result object -- importing exec.js spawns nothing.
 * It lives there because it encodes the shape of what `claude -p` returns. */
import { ForgeError } from './errors.js';
import { changesOutside, repoRelative } from './guards.js';
import { notRepairable } from './exec.js';
import { checkPrompt } from './gate.js';

export const MAX_REPAIR_ATTEMPTS = 3;

/* Re-exported so `import { ForgeError } from './run.js'` keeps working. */
export { ForgeError };

/*
 * The content gate, run before anything touches the disk.
 *
 * PLACED HERE, not inside prepare*(), because the slug is derived from the
 * prompt: prepareFromTemplate() creates games/<slug>/, and for a prompt we are
 * about to refuse that would mean naming a directory after it. Refusing first
 * means a rejected prompt leaves nothing behind but a line in the rejection
 * log.
 *
 * One gate covers both entry points. server/queue.js always spawns
 * `node forge/cli.js`, so the web form and a direct CLI invocation arrive at
 * the same function -- there is no second path to gate and no second copy of
 * the rule to drift.
 *
 * Skipped entirely when the caller supplied no runGate. That is how the
 * existing tests, which construct `deps` by hand, keep working without each
 * growing a stub for a question they are not asking.
 */
function gateOrThrow({ prompt, repoRoot, deps, say }) {
    if (typeof deps.runGate !== 'function') {
        return;
    }
    const { allowed, reason } = checkPrompt({
        prompt,
        repoRoot,
        runGate: deps.runGate,
        now: deps.now(),
    });
    if (!allowed) {
        throw new ForgeError(reason);
    }
    say('forge: the request passed the content gate');
}

/**
 * A fresh game from a template.
 *
 * `deps` is every call to the outside world: readFile, createLog, now,
 * gitStatusPaths, runClaude, runReview, runScript, runBuild, runIcon,
 * runPackage, and an optional stdout. forge/cli.js builds the real ones.
 *
 * @param {{prompt: string, repoRoot: string, options?: object, deps: object}} input
 */
export function forge({ prompt, repoRoot, options = {}, deps }) {
    const say = deps.stdout ?? ((line) => process.stdout.write(`${line}\n`));
    gateOrThrow({ prompt, repoRoot, deps, say });
    const startedAt = deps.now();
    return runPrepared({
        prepared: prepareFromTemplate({ prompt, repoRoot, options, deps, say }),
        prompt, repoRoot, options, deps, say, startedAt,
    });
}

/**
 * A remix: the same loop over a copy of an existing game, with the prompt
 * framed as a change request.
 *
 * @param {{parentSlug: string, prompt: string, repoRoot: string, options?: object, deps: object}} input
 */
export function remix({ parentSlug, prompt, repoRoot, options = {}, deps }) {
    const say = deps.stdout ?? ((line) => process.stdout.write(`${line}\n`));
    gateOrThrow({ prompt, repoRoot, deps, say });
    const startedAt = deps.now();
    return runPrepared({
        prepared: prepareFromParent({ parentSlug, prompt, repoRoot, options, deps, say }),
        prompt, repoRoot, options, deps, say, startedAt,
    });
}

/*
 * Writes game.json without ever becoming the reason a run failed.
 *
 * Called from a `finally`, where a throw REPLACES whatever error was already
 * propagating -- so a full disk would hide the compiler error that actually
 * mattered, and the person reading the output would chase the wrong thing. Its
 * own failure is reported and dropped.
 */
function recordGameJson({ say, deps, dir, record }) {
    try {
        return (deps.writeGameJson ?? writeGameJson)({ dir, ...record });
    } catch (cause) {
        say(`forge: WARNING -- could not write ${GAME_JSON}: ${cause.message}`);
        return null;
    }
}

/*
 * Everything after the game exists on disk: invoke, build, repair, describe,
 * package. Identical for a forge and a remix, which is the point of the
 * prepare/run split.
 */
function runPrepared({ prepared, prompt, repoRoot, options, deps, say, startedAt }) {
    /* Only what the record needs; the other six were never read here. */
    const { slug, title, gameDir, template, targets, parent } = prepared;

    /*
     * WHAT THIS RUN SPENT, AND WHY IT IS DECLARED HERE RATHER THAN IN runLoop.
     *
     * Prompt 28 puts cost and tokens in game.json, and game.json is written
     * by the `finally` below. runLoop's own `totalCostUsd` cannot reach it:
     * it is a local, and on the EIGHT abort paths runLoop never returns at
     * all. A cap fed only by runs that finished would under-report exactly
     * when things are going wrong -- a failed run spent the money too.
     *
     * So it is a mutable object the `finally` closes over and runLoop adds to.
     * That is a deliberate exception to this file's otherwise functional
     * style, and the alternative was threading a return value out of eight
     * throw sites, which is the shape of bug the `finally` exists to prevent.
     *
     * Null until something is actually measured. Zero is a measurement;
     * null is the absence of one, and a dry run must record neither.
     */
    const spend = { costUsd: null, tokens: null };

    /*
     * THE RECORD IS WRITTEN IN A `finally`, NOT AT EACH EXIT.
     *
     * There are ten throw sites below and more will be added. Writing
     * game.json at each one means the next failure path anyone adds silently
     * skips it -- and "every run leaves a record, including the failures" is
     * the whole requirement. A `finally` cannot be forgotten and cannot be
     * bypassed, including by the rethrow of a killed invocation.
     *
     * It starts HERE, after prepare, on purpose: a failure before the game
     * directory exists (an unusable prompt, an unparseable catalog, a refused
     * overwrite) has no game to mark, and creating a folder just to mark it
     * failed would put a game in `forge list` that nobody asked for.
     */
    let status = STATUS_FAILED;
    let wasDryRun = false;
    try {
        const result = runLoop({
            prepared, prompt, repoRoot, options, deps, say, startedAt, spend,
        });
        /*
         * A --dry-run deliberately stops before forging anything, so it is not
         * a run that produced a game and must not leave a record claiming
         * either outcome. `forge list` shows such a directory as having no
         * record, which is the truth.
         */
        wasDryRun = result.dryRun === true;
        /* The only place this is set. Every other exit -- ten throw sites and
         * counting -- leaves it FAILED, which is what the finally records. */
        status = STATUS_OK;
        return result;
    } finally {
        if (!wasDryRun) {
            recordGameJson({
                say,
                deps,
                dir: gameDir,
                record: {
                    slug,
                    title,
                    prompt,
                    template,
                    /* From `prepared`, not from options: a remix inherits
                     * its parent's consoles, and prepare.js is where that is
                     * decided. The opposite of `visibility` below, and for
                     * the opposite reason -- a console is a fact about the
                     * game, an owner is a fact about the request.
                     *
                     * The LIST, not the primary. One multi-target forge is one
                     * run against the daily cap and one game.json, and this is
                     * the field that makes the record say which consoles it
                     * was for -- writeGameJson refuses an empty or unknown
                     * one by name. */
                    targets,
                    parent,
                    /* The run's start, not the moment of writing: this is when
                     * the game was created, and the write happens whenever the
                     * run happens to end. */
                    createdAt: startedAt,
                    status,
                    /*
                     * READ FROM options, NOT FROM `prepared`, and that is the
                     * whole implementation of "a remix of someone's public
                     * game is the remixer's own and starts private too".
                     *
                     * `template` and `parent` come through `prepared` because
                     * a preparer DERIVES them -- prepareFromParent reads the
                     * parent's record to inherit its template. Ownership is
                     * not derived from anything: it is whoever asked for this
                     * run. Routing it through `prepared` would put it next to
                     * the one field that IS inherited from the parent, which
                     * is exactly the mistake that would make a remix belong to
                     * the person who wrote the original.
                     */
                    owner: options.owner ?? null,
                    visibility: options.visibility ?? null,
                    /*
                     * Read off the accumulator, so a run that threw on its
                     * fourth repair still records what it had spent by then.
                     */
                    costUsd: spend.costUsd,
                    tokens: spend.tokens,
                    /*
                     * WHICH KEY PAID, from options like `owner` and for the
                     * same reason: it is a fact about the request, not about
                     * the game. The server resolves it from the caller's
                     * stored key and passes --key-source; a run from a
                     * terminal has no stored key and defaults to the house.
                     *
                     * It is in the record because two counters read it --
                     * forgeRunsPerUserPerDay and monthlySpendCapUsdCents --
                     * and `costUsd` one line up is meaningless without it: a
                     * dollar the user paid Anthropic and a dollar the
                     * operator paid are the same number and different facts.
                     */
                    keySource: options.keySource ?? KEY_HOUSE,
                },
            });
            /*
             * AFTER the record, and the order is load-bearing: the pass counts
             * `parent` fields on disk, so a child whose record is not written
             * yet does not exist and its parent stays one short. Unconditional
             * rather than `if (parent)` -- a fresh forge bumps nobody, but the
             * pass writes nothing when nothing is wrong, so running it anyway
             * costs one directory listing and repairs a hand-edited tree.
             */
            reconcileAndReport({ repoRoot, deps, say });
        }
    }
}

/*
 * Invoke, build, repair, then hand off to finishGame(). Module-level rather
 * than nested in runPrepared() so that `status` has exactly one assignment,
 * made by the caller when this returns normally -- a closure that set it from
 * the inside could be made to lie by any early return added later.
 */
function runLoop({ prepared, prompt, repoRoot, options, deps, say, startedAt, spend }) {
    /* One entry per console, filled by the fan-out below. The RESULT per
     * target rather than a count, because "ok" means every selected console
     * passed and the game page shows a row for each. */
    const perTargetBuilds = new Map();
    const {
        slug, title, gameDir, gameDirRelative, template, target, targets, parent,
        copiedFiles, dirtyBefore, conduct, pick, systemPrompt,
    } = prepared;

    const log = deps.createLog({ path: join(gameDir, 'forge-log.md'), now: deps.now });
    log.start({
        prompt,
        slug,
        templateName: pick.name,
        pick,
        templateFiles: copiedFiles.length,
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

    let instructions = prepared.instructions;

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
            template,
            instructions,
            logPath: log.path,
            claudeCalls: 0,
            builds: 0,
        };
    }

    let claudeCalls = 0;
    let builds = 0;
    /*
     * A view onto runPrepared's accumulator rather than a local of its own.
     * `totalCostUsd` stays a local name because eight log.finish() calls read
     * it, but every write goes through add() so the `finally` that writes
     * game.json sees the same number this function logs.
     */
    let totalCostUsd = 0;
    let totalTokensUsed = null;
    const add = (result) => {
        totalCostUsd += result?.costUsd ?? 0;
        spend.costUsd = totalCostUsd;
        if (typeof result?.tokens === 'number') {
            totalTokensUsed = (totalTokensUsed ?? 0) + result.tokens;
            spend.tokens = totalTokensUsed;
        }
    };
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

    /* Which agent path is wired in -- named, not assumed: a log claiming
     * `claude -p` for an SDK run is a lie no test would catch. */
    const runner = deps.runnerLabel ?? 'claude -p';

    for (let repair = 0; repair <= MAX_REPAIR_ATTEMPTS; repair += 1) {
        const label = repair === 0 ? 'initial' : `repair ${repair} of ${MAX_REPAIR_ATTEMPTS}`;
        say(`forge: ${runner} (${label})`);

        claudeCalls += 1;
        const claudeStarted = deps.now();
        let result;
        try {
            result = deps.runClaude({ cwd: gameDir, instructions, repoRoot, target });
        } catch (error) {
            /* Logged before rethrowing: a killed invocation is exactly the case
             * where forge-log.md is the only evidence there is. */
            log.claude({
                label,
                via: runner,
                argv: [runner, '<not captured>'],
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

        add(result);
        log.claude({
            label,
            via: runner,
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

        /*
         * THE FAN-OUT, AND IT IS INSIDE THE REPAIR LOOP ON PURPOSE.
         *
         * Every selected console is built on every attempt, so a game that
         * compiles for the Wii and fails for the GBA gets REPAIRED rather than
         * reported. Building the extra consoles only after the primary had
         * settled would have made their failures unfixable -- the agent would
         * already have been paid and dismissed.
         *
         * OVER TARGETS AND NOT OVER TREES, which matters for exactly one pair:
         * wii and gc share a directory, and building it once for the Wii does
         * not produce a GameCube binary. build.sh's own target stamp cleans the
         * objects when the console changes, which is what makes two builds of
         * one directory safe -- the same thing scripts/smoke.sh does to the
         * template.
         *
         * STOPS AT THE FIRST FAILURE rather than collecting all of them. The
         * repair instructions carry ONE compiler output and the agent is told
         * to read the first error; handing it two consoles' cascades would bury
         * the cause it is meant to find. A console that fails for its own
         * reason surfaces on the next attempt.
         */
        say(`forge: toolchain/build.sh (${targets.length > 1 ? `${targets.length} consoles` : target})`);
        builds += 1;
        const buildStarted = deps.now();
        let build = null;
        let failedTarget = null;
        for (const one of targets) {
            if (targets.length > 1) {
                say(`forge:   ${one}`);
            }
            build = deps.runBuild({
                gameDir: gameTreePathFor(gameDir, one, targets),
                repoRoot,
                target: one,
            });
            perTargetBuilds.set(one, build);
            if (!build.ok) {
                failedTarget = one;
                break;
            }
        }
        lastBuildOutput = build.output;
        log.build({
            attempt: builds,
            ok: build.ok,
            durationMs: deps.now() - buildStarted,
            output: build.output,
            artifactPath: build.artifactPath,
            target: failedTarget ?? null,
        });

        if (build.ok) {
            /*
             * EVERY console passed, which is what `ok` means for a
             * multi-target game -- requirement 3. This is not an extra check:
             * the loop above BREAKS on the first failure, so reaching here
             * with build.ok means it ran to completion and every target
             * returned ok. Asserted rather than left implied, because the day
             * somebody makes that loop collect failures instead of breaking,
             * `build` becomes the LAST result and this flag would start
             * meaning "the last console passed".
             */
            const failed = [...perTargetBuilds].filter(([, r]) => !r.ok).map(([t]) => t);
            if (failed.length > 0 || perTargetBuilds.size !== targets.length) {
                throw new ForgeError(
                    `internal: the build loop reported success with ${failed.length} `
                    + `failed target(s) (${failed.join(', ') || 'none'}) and `
                    + `${perTargetBuilds.size} of ${targets.length} attempted. A game `
                    + 'is ok only when every console its creator picked passed.',
                );
            }
            built = true;
            say(targets.length > 1
                ? `forge: built for ${targets.join(', ')} on attempt ${builds}`
                : `forge: built on attempt ${builds}`);

            /*
             * PROMPT 42's SECOND GATE: compiling is not the bar.
             *
             * Every console built, which until now was the whole of `ok`.
             * That says the compiler was happy and nothing else -- a .dol
             * with a wrong entry point, a .gba whose header does not
             * checksum, a .nds no emulator will mount all compile perfectly.
             * So every target's artifact now goes through the same
             * scripts/verify.sh a golden game and an imported project get,
             * and a failure throws, which leaves `status` FAILED in the
             * caller's `finally`.
             *
             * IT RUNS AFTER THE REPAIR LOOP HAS SUCCEEDED, not inside it, and
             * that placement is the decision worth defending. A failed build
             * hands the agent compiler output with line numbers and is worth
             * another attempt; a failed verify is a liveness timeout or a
             * header mismatch that the agent cannot read and usually cannot
             * fix. forge/exec.js's verifyGame header has the full argument.
             *
             * WHAT IT DOES NOT PROVE is a picture. verify.sh's best tier on
             * four consoles is [bytes] -- the artifact parsed, nothing
             * watched it run -- and the only gate here that can see a frame
             * is SameBoy, whose template does not build. So this tightens
             * `ok` from "it compiled" to "it passed its console's strongest
             * available check", which is real and is not the same as "it is
             * not a black screen".
             */
            const verdicts = new Map();
            const unverified = [];
            for (const one of targets) {
                const verdict = deps.runVerify({
                    gameDir: gameTreePathFor(gameDir, one, targets),
                    repoRoot,
                    target: one,
                });
                verdicts.set(one, verdict);
                if (!verdict.ok) {
                    unverified.push(one);
                } else {
                    say(`forge: verified ${one} [${verdict.tier ?? 'no tier reported'}]`);
                }
            }

            if (unverified.length > 0) {
                /*
                 * The tail of the first failure, because that is the only
                 * verifier output anyone gets and a game marked failed with
                 * no reason is the complaint this gate would otherwise
                 * generate.
                 */
                const first = verdicts.get(unverified[0]);
                lastBuildOutput = first.output ?? lastBuildOutput;
                throw new ForgeError(
                    `the game compiled but did not VERIFY on `
                    + `${unverified.join(', ')}. Compiling is not the bar -- an `
                    + 'artifact can build cleanly and still be one no console or '
                    + 'emulator will accept, so this run is recorded as failed.\n\n'
                    + `${(first.output ?? '').trim().split('\n').slice(-12).join('\n')}\n\n`
                    + 'Run it yourself with:\n'
                    + `    ./scripts/verify.sh ${gameDirRelative} ${unverified[0]}`,
                );
            }
            break;
        }

        say(`forge: build failed for ${failedTarget} `
            + `(attempt ${builds} of ${MAX_REPAIR_ATTEMPTS + 1})`);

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
     * Description, icon, package. `fail` does both halves of a failure -- the
     * log summary with this run's counts and cost, then the throw -- so the
     * bookkeeping stays here where those numbers are.
     */
    const fail = (reason) => {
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
    };

    /*
     * `review` IS destructured now, and that is a bug fix rather than a
     * tidy-up. finishGame can make three more paid calls -- a review, a
     * revision through the full forger, and a second review -- and
     * accumulates them into its own `outcome.costUsd`. This line used to take
     * only `zipPath`, so every penny of that was dropped on the floor and the
     * run's recorded cost under-reported every reviewed game.
     */
    const { zipPath, review } = finishGame({
        repoRoot,
        gameDir,
        gameDirRelative,
        slug,
        title,
        /* The revision inside this rebuilds the game, and it has to rebuild
         * it for the console it was built for. */
        target,
        /* And package for EVERY console the creator picked. A game is "ok"
         * only when all of them passed, so a zip missing for one of three is
         * not a partial success -- it is a download that 404s. */
        targets,
        logPath: repoRelative(repoRoot, log.path),
        lastResultWasError,
        /* The self-review needs the request; a revision needs the rules. */
        prompt,
        conduct,
        deps,
        say,
        log,
        fail,
    });

    /*
     * Folded in before the log and the record, so both report the run's whole
     * spend rather than the build half of it. No single number in this repo
     * equalled a run's real cost before this line.
     */
    add({ costUsd: review?.costUsd ?? 0, tokens: review?.tokens ?? null });

    log.finish({
        ok: true,
        zipPath: repoRelative(repoRoot, zipPath),
        claudeCalls,
        builds,
        totalCostUsd,
        totalTokens: totalTokensUsed,
        durationMs: deps.now() - startedAt,
    });

    return {
        ok: true,
        dryRun: false,
        slug,
        gameDir,
        template,
        parent,
        title,
        zipPath,
        logPath: log.path,
        claudeCalls,
        builds,
        totalCostUsd,
        totalTokens: totalTokensUsed,
    };
}
