/*
 * The pipeline: match, copy, rename, invoke, build, repair, package.
 *
 * Every outside call is a fake, so these run in milliseconds with no Docker, no
 * `claude` and no API spend -- which is the only way the repair loop gets
 * exercised at all. A loop that has never repaired anything is untested code,
 * and the cases that matter most (four failures in a row, an invocation killed
 * mid-run, the agent editing the shared engine) are ones you cannot afford to
 * reach by actually forging games.
 *
 * The fake repository holds the REAL templates/, CLAUDE.md, README.md and
 * CUSTOMIZING.md, so the parsing and renaming under test runs against the
 * documents it will meet in production. Only games/ is throwaway.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createLog } from '../../forge/log.js';
import { MAX_REPAIR_ATTEMPTS, ForgeError, forge } from '../../forge/run.js';
import { ScaffoldError } from '../../forge/scaffold.js';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const DONE_WHEN = 'pong but the paddles are sharks';
const SLUG = 'pong-but-the-paddles-are-sharks';

/* Real templates, throwaway games/. mkdtemp rather than a fixed path because
 * several sessions run in this checkout at once. */
function fakeRepo() {
    const root = mkdtempSync(join(tmpdir(), 'retroforge-run-'));
    test.after(() => rmSync(root, { recursive: true, force: true }));

    mkdirSync(join(root, 'templates'), { recursive: true });
    cpSync(join(REPO, 'templates'), join(root, 'templates'), {
        recursive: true,
        /* Artifacts are the thing copyTemplate() is supposed to exclude, so the
         * fixture keeps them: a fixture cleaner than production would hide the
         * bug this guards against. */
        filter: (src) => !basename(src).startsWith('.'),
    });
    cpSync(join(REPO, 'CLAUDE.md'), join(root, 'CLAUDE.md'));
    return root;
}

/*
 * A scripted run. `builds` is the sequence of build outcomes to serve; each
 * call takes the next, and the last one repeats once the list runs out.
 */
function harness({
    repoRoot,
    builds = [true],
    /* Prompt 42's second gate. Same shape as `builds`, defaulting to a pass
     * so every test predating the gate still describes a successful forge. */
    verifies = [true],
    claudeBehaviour = null,
    gitAfter = null,
    dirtyBefore = [],
    writesCode = true,
    writesDescription = true,
}) {
    const calls = {
        claude: [],
        builds: [],
        verifies: [],
        icon: [],
        package: [],
        gitStatus: 0,
    };
    let tick = 0;

    const deps = {
        readFile: (path) => readFileSync(path, 'utf8'),
        createLog,
        /* A fixed, monotonic clock: durations appear in forge-log.md, and a
         * test comparing against the real clock would be asserting the time of
         * day. */
        now: () => new Date(Date.UTC(2026, 9, 13, 12, 0, tick++)),

        gitStatusPaths: () => {
            calls.gitStatus += 1;
            if (calls.gitStatus === 1) {
                return dirtyBefore;
            }
            return gitAfter ? gitAfter(calls.gitStatus, dirtyBefore) : dirtyBefore;
        },

        runClaude: ({ cwd, instructions }) => {
            calls.claude.push({ cwd, instructions });
            if (claudeBehaviour) {
                claudeBehaviour(calls.claude.length, cwd);
            }
            /*
             * The fake agent EDITS A FILE, because a real one does and because
             * forge refuses to package a game that is still byte-identical to
             * the template. A fake that only returned text would be a fake of
             * the failure case.
             */
            if (writesCode) {
                const mainC = join(cwd, 'source', 'main.c');
                appendFileSync(mainC, `\n/* fake agent edit ${calls.claude.length} */\n`);
            }
            /*
             * And it writes description.md, because forge now requires one and
             * a real agent is told to. A fake that skipped it would be a fake
             * of the failure case, not of a working run.
             */
            if (writesDescription) {
                writeFileSync(
                    join(cwd, 'description.md'),
                    'Two sharks guard a pool and the ball never stops. Keep the rally '
                    + 'alive, score past the far shark, and survive twelve stages of '
                    + 'faster water.\n',
                );
            }
            return {
                argv: ['claude', '-p', '<instructions>'],
                exitCode: 0,
                text: `edited the game (call ${calls.claude.length})`,
                stderr: '',
                costUsd: 0.25,
                /* A real reply carries these; a fake that omitted them would
                 * be a fake of the unparseable case. See forge/usage.js. */
                tokens: 60,
                turns: 7,
                sessionId: 'fake-session',
                permissionDenials: [],
                isError: false,
                raw: '{}',
            };
        },

        runBuild: ({ gameDir }) => {
            const ok = builds[Math.min(calls.builds.length, builds.length - 1)];
            calls.builds.push({ gameDir, ok });
            return {
                ok,
                output: ok
                    ? `linking ... ${SLUG}.elf\noutput ... ${SLUG}.dol\n-> dist/${SLUG}/boot.dol`
                    : 'main.c:142:5: error: expected \';\' before \'}\' token',
                artifactPath: ok ? `dist/${SLUG}/boot.dol` : null,
            };
        },

        /*
         * Prompt 42's second gate. `verifies` is a list like `builds` -- one
         * entry per call, the last repeating -- so a test can make the
         * compiler succeed and the VERIFIER fail, which is the whole point of
         * the gate and is a state the pipeline could not previously be in.
         *
         * Defaults to passing at [bytes], the weakest real tier, so every
         * test written before this gate existed still describes a successful
         * forge.
         */
        runVerify: ({ gameDir, target }) => {
            const ok = verifies[Math.min(calls.verifies.length, verifies.length - 1)];
            calls.verifies.push({ gameDir, target, ok });
            return {
                ok,
                tier: ok ? 'bytes' : null,
                output: ok
                    ? `verify.sh: ${SLUG} (${target}): VERIFIED [bytes] -- the artifact was parsed`
                    : `verify.sh: nothing to verify: dist/${SLUG}/boot.dol does not exist`,
            };
        },

        runIcon: ({ title }) => {
            calls.icon.push({ title });
            return { argv: ['./scripts/make-icon.sh', 'games/x', title], ok: true, output: 'icon ok' };
        },

        runPackage: () => {
            calls.package.push({});
            return {
                argv: ['./scripts/package-sd.sh', 'games/x'],
                ok: true,
                output: `package-sd.sh: dist/${SLUG}-sd.zip (1234 bytes)`,
                zipPath: join(repoRoot, 'dist', `${SLUG}-sd.zip`),
            };
        },

        stdout: () => {},
    };

    return { deps, calls };
}

function run(repoRoot, options = {}, harnessOptions = {}) {
    const { deps, calls } = harness({ repoRoot, ...harnessOptions });
    const result = forge({ prompt: DONE_WHEN, repoRoot, options, deps });
    return { result, calls };
}

/* ---- the content gate, at the front of the pipeline ---- */

test('a refused prompt stops before anything is written to disk', () => {
    /*
     * The placement is the point, not just the refusal. The slug is derived
     * from the prompt, so a gate that ran inside prepareFromTemplate() would
     * already have created games/<slug>/ -- a directory named after the
     * request we are refusing. Nothing may exist afterwards except the
     * rejection log.
     */
    const repoRoot = fakeRepo();
    const { deps, calls } = harness({ repoRoot, builds: [true] });
    deps.runGate = () => ({
        text: "REASON: that names somebody else's character.\nVERDICT: refuse",
    });

    assert.throws(
        () => forge({ prompt: DONE_WHEN, repoRoot, options: {}, deps }),
        (error) => {
            assert.ok(error instanceof ForgeError);
            assert.match(error.message, /names somebody else's character/);
            return true;
        },
    );

    assert.equal(existsSync(join(repoRoot, 'games', SLUG)), false,
        'a refused prompt must not leave a directory named after itself');
    assert.equal(calls.claude.length, 0, 'the agent must never have been invoked');
    assert.equal(calls.builds.length, 0);
    assert.ok(existsSync(join(repoRoot, 'build', 'forge-rejections.jsonl')),
        'the refusal must be logged');
});

test('an allowed prompt passes straight through the gate', () => {
    /*
     * The control. Without it, a gate that refused everything -- or one wired
     * to the wrong branch -- would still satisfy the test above.
     */
    const repoRoot = fakeRepo();
    const { deps, calls } = harness({ repoRoot, builds: [true] });
    let asked = 0;
    deps.runGate = () => { asked += 1; return { text: 'VERDICT: allow' }; };

    const result = forge({ prompt: DONE_WHEN, repoRoot, options: {}, deps });

    assert.equal(asked, 1, 'the gate is consulted exactly once');
    assert.equal(result.ok, true);
    assert.equal(calls.claude.length, 1);
});

test('a build that works first time runs claude exactly once', () => {
    const repoRoot = fakeRepo();
    const { result, calls } = run(repoRoot, {}, { builds: [true] });

    assert.equal(result.ok, true);
    assert.equal(calls.claude.length, 1, 'no repair should have been attempted');
    assert.equal(calls.builds.length, 1);
    assert.equal(calls.icon.length, 1);
    assert.equal(calls.package.length, 1);
    assert.equal(result.zipPath, join(repoRoot, 'dist', `${SLUG}-sd.zip`));
    assert.equal(result.claudeCalls, 1);
});

test('the agent is invoked inside the game directory', () => {
    /* `claude -p` run from the repo root would give the agent the whole
     * repository as its working directory, and the instructions' talk of
     * "source/" and "this directory" would all be wrong. */
    const repoRoot = fakeRepo();
    const { calls } = run(repoRoot, {}, { builds: [true] });
    assert.equal(calls.claude[0].cwd, join(repoRoot, 'games', SLUG));
    assert.equal(calls.builds[0].gameDir, join(repoRoot, 'games', SLUG));
});

test('two failed builds then a pass: three invocations, three builds', () => {
    const repoRoot = fakeRepo();
    const { result, calls } = run(repoRoot, {}, { builds: [false, false, true] });

    assert.equal(result.ok, true);
    assert.equal(calls.claude.length, 3);
    assert.equal(calls.builds.length, 3);

    /*
     * The first call is the creative one; the two after it must carry the
     * compiler output, or the repair loop is just asking the same question
     * again and the attempts are wasted.
     *
     * MATCHED ON THE REPAIR HEADING, not on the phrase "does not compile".
     * The loose substring made this test fail on a CLAUDE.md edit: the lead
     * paragraphs are forwarded into these instructions, and a doc sentence
     * that happened to say "a standalone clone does not compile" read as
     * repair text. The heading forge/instructions.js actually emits is what
     * identifies a repair prompt, and prose cannot collide with it.
     */
    assert.ok(!/# This game does not compile/.test(calls.claude[0].instructions));
    for (const call of calls.claude.slice(1)) {
        assert.match(call.instructions, /This game does not compile/);
        assert.match(call.instructions, /expected ';' before '\}' token/);
    }
    assert.match(calls.claude[1].instructions, /repair attempt 1 of 3/);
    assert.match(calls.claude[2].instructions, /repair attempt 2 of 3/);
});

test('the last repair attempt is told it is the last, and still counts', () => {
    /*
     * Three failures then a pass uses the whole budget and succeeds -- the
     * boundary case, which is easy to get wrong by one in either direction.
     * The final invocation is warned that it is the last, because an agent on
     * its last attempt should be removing a broken feature rather than trying
     * the redesign again.
     */
    const repoRoot = fakeRepo();
    const { result, calls } = run(repoRoot, {}, { builds: [false, false, false, true] });

    assert.equal(result.ok, true, 'the budget is three repairs, and this used exactly three');
    assert.equal(calls.claude.length, 1 + MAX_REPAIR_ATTEMPTS);
    assert.equal(calls.builds.length, 1 + MAX_REPAIR_ATTEMPTS);

    const last = calls.claude[calls.claude.length - 1].instructions;
    assert.match(last, /repair attempt 3 of 3/);
    assert.match(last, /This is the last one/);

    /* And the earlier ones are not told that, or the warning means nothing. */
    assert.ok(!calls.claude[1].instructions.includes('This is the last one'));
    assert.ok(!calls.claude[2].instructions.includes('This is the last one'));
});

test('four failures stop after one creative call and three repairs', () => {
    /*
     * This pins the reading of "max 3 times" from the prompt: three REPAIR
     * invocations after the first, so four claude calls and four builds, and
     * then it gives up rather than looping.
     */
    const repoRoot = fakeRepo();
    const { deps, calls } = harness({ repoRoot, builds: [false] });

    assert.throws(
        () => forge({ prompt: DONE_WHEN, repoRoot, options: {}, deps }),
        (error) => {
            assert.ok(error instanceof ForgeError);
            assert.match(error.message, /still does not compile/);
            assert.match(error.message, /forge-log\.md/);
            return true;
        },
    );

    assert.equal(calls.claude.length, 1 + MAX_REPAIR_ATTEMPTS, 'one creative call plus three repairs');
    assert.equal(calls.builds.length, 1 + MAX_REPAIR_ATTEMPTS);
    assert.equal(calls.icon.length, 0, 'nothing should be packaged');
    assert.equal(calls.package.length, 0);

    const log = readFileSync(join(repoRoot, 'games', SLUG, 'forge-log.md'), 'utf8');
    assert.match(log, /## Result: FAILED/);
    assert.equal((log.match(/## \d+\. claude -p/g) ?? []).length, 4);
    assert.equal((log.match(/## \d+\. toolchain\/build\.sh/g) ?? []).length, 4);
});

test('an invocation that dies still leaves a log on disk', () => {
    /*
     * The case the log exists for. A killed or timed-out claude leaves nothing
     * else behind, so a log that were buffered and written at the end would
     * lose exactly the run worth investigating.
     */
    const repoRoot = fakeRepo();
    const { deps } = harness({
        repoRoot,
        builds: [true],
        claudeBehaviour: (n) => {
            if (n === 1) {
                throw new Error('claude: timed out after 900000ms');
            }
        },
    });

    assert.throws(() => forge({ prompt: DONE_WHEN, repoRoot, options: {}, deps }), /timed out/);

    const logPath = join(repoRoot, 'games', SLUG, 'forge-log.md');
    assert.ok(existsSync(logPath), 'no log was written');
    const log = readFileSync(logPath, 'utf8');
    assert.match(log, /\*\*Failed\*\* after .*timed out/);
    assert.match(log, /## Result: FAILED/);
    /* And the instructions that were in flight, so the run is reproducible. */
    assert.match(log, /Instructions as sent \(\d+ bytes\)/);
});

test('the log records every invocation and its reply', () => {
    const repoRoot = fakeRepo();
    run(repoRoot, {}, { builds: [false, true] });
    const log = readFileSync(join(repoRoot, 'games', SLUG, 'forge-log.md'), 'utf8');

    assert.equal((log.match(/## \d+\. claude -p/g) ?? []).length, 2);
    assert.match(log, /edited the game \(call 1\)/);
    assert.match(log, /edited the game \(call 2\)/);
    assert.match(log, /\$0\.2500/, 'per-invocation cost');
    assert.match(log, /7 turns/);
    assert.match(log, /## Result: FORGED/);
    assert.match(log, /\*\*Cost:\*\* \$0\.5000/, 'the run total, not one call');
    assert.match(log, /dist\/pong-but-the-paddles-are-sharks-sd\.zip/);

    /* The compiler output goes in verbatim, because it is also the input to the
     * next repair call -- the log should show what was actually passed on. */
    assert.match(log, /expected ';' before '\}' token/);
});

test('the agent editing anything outside the game directory aborts the run', () => {
    /*
     * --add-dir grants write access to templates/ as the price of letting the
     * agent read the shared engine's headers, so this check -- not the wording
     * of the instructions -- is what stops an edit there. One change to
     * templates/common lands in every game in the repo.
     */
    const repoRoot = fakeRepo();
    const { deps, calls } = harness({
        repoRoot,
        builds: [true],
        gitAfter: () => [`games/${SLUG}/source/main.c`, 'templates/common/sprite.c'],
    });

    assert.throws(
        () => forge({ prompt: DONE_WHEN, repoRoot, options: {}, deps }),
        (error) => {
            assert.ok(error instanceof ForgeError);
            assert.match(error.message, /templates\/common\/sprite\.c/);
            assert.match(error.message, /outside games\/pong-but-the-paddles-are-sharks/);
            /* Nothing is reverted: throwing away an agent's work on a guess
             * about whose change it was would be worse than reporting it. */
            assert.match(error.message, /nothing has been reverted/);
            return true;
        },
    );

    assert.equal(calls.builds.length, 0, 'it should abort before building');
    assert.match(readFileSync(join(repoRoot, 'games', SLUG, 'forge-log.md'), 'utf8'),
        /Run aborted/);
});

test('a change the agent could not have made does NOT abort the run', () => {
    /*
     * Transcribed from a real false positive. A live run was aborted after
     * eighteen minutes and blamed the agent for eight changed files in forge/
     * -- which I had edited, in another terminal, while the run was in flight.
     *
     * The agent's writable set is exactly its own directory plus whatever
     * --add-dir grants, and forge grants only templates/. It has no Bash. So a
     * change under forge/, test/ or docs/ is not evidence about the agent, and
     * on a machine where parallel sessions are normal and a run takes twenty
     * minutes, treating it as evidence makes the guard fire on almost every
     * real run.
     */
    const repoRoot = fakeRepo();
    const { deps, calls } = harness({
        repoRoot,
        builds: [true],
        gitAfter: () => [
            `games/${SLUG}/source/main.c`,
            'forge/run.js',
            'forge/guards.js',
            'test/forge/run.test.js',
            'CHANGELOG.md',
        ],
    });

    const result = forge({ prompt: DONE_WHEN, repoRoot, options: {}, deps });
    assert.equal(result.ok, true, 'another session editing forge/ must not abort a run');
    assert.equal(calls.builds.length, 1);
});

test('a change under templates/ still aborts, because the agent CAN write there', () => {
    /* The other half: narrowing the guard must not disable it. templates/ is
     * the one directory --add-dir opens, and a change there lands in every
     * game in the repo. */
    const repoRoot = fakeRepo();
    const { deps } = harness({
        repoRoot,
        builds: [true],
        gitAfter: () => [`games/${SLUG}/source/main.c`, 'templates/common/sprite.c'],
    });

    assert.throws(
        () => forge({ prompt: DONE_WHEN, repoRoot, options: {}, deps }),
        (error) => {
            assert.match(error.message, /templates\/common\/sprite\.c/);
            return true;
        },
    );
});

test('a tree already dirty outside the game directory does NOT abort', () => {
    /*
     * The half that proves the baseline works rather than the guard firing on
     * any dirty tree. Several sessions work in this checkout at once, so
     * uncommitted changes elsewhere are normal and routinely predate the run.
     * Without this case the guard above would pass just as happily against an
     * implementation that aborted whenever `git status` was non-empty -- which
     * would make forge unusable on this machine.
     */
    const repoRoot = fakeRepo();
    const dirtyBefore = ['templates/common/sprite.c', 'docs/ARCHITECTURE.md'];
    const { deps, calls } = harness({
        repoRoot,
        builds: [true],
        dirtyBefore,
        gitAfter: (_n, before) => [...before, `games/${SLUG}/source/main.c`].sort(),
    });

    const result = forge({ prompt: DONE_WHEN, repoRoot, options: {}, deps });
    assert.equal(result.ok, true, 'pre-existing dirt must not look like the agent wandering');
    assert.equal(calls.builds.length, 1);
});

test('an unreadable git status turns the guard off loudly', () => {
    /*
     * A guard that cannot run must say so. Treating "cannot tell" as "nothing
     * changed" is how a check keeps reporting green after it has stopped
     * looking at anything.
     */
    const repoRoot = fakeRepo();
    const { deps } = harness({ repoRoot, builds: [true] });
    deps.gitStatusPaths = () => null;

    const said = [];
    deps.stdout = (line) => said.push(line);

    const result = forge({ prompt: DONE_WHEN, repoRoot, options: {}, deps });
    assert.equal(result.ok, true);
    assert.ok(said.some((l) => /guard is off/.test(l)), `stdout was ${JSON.stringify(said)}`);
    assert.match(readFileSync(join(repoRoot, 'games', SLUG, 'forge-log.md'), 'utf8'),
        /guard is OFF for this run/);
});

test('an existing game is refused, and --force replaces it', () => {
    const repoRoot = fakeRepo();
    run(repoRoot, {}, { builds: [true] });

    assert.throws(() => run(repoRoot, {}, { builds: [true] }), ScaffoldError);
    assert.throws(() => run(repoRoot, {}, { builds: [true] }), /--force/);

    const { result } = run(repoRoot, { force: true }, { builds: [true] });
    assert.equal(result.ok, true);
});

test('--force starts a fresh log rather than appending to the old run', () => {
    const repoRoot = fakeRepo();
    run(repoRoot, {}, { builds: [false, true] });
    run(repoRoot, { force: true }, { builds: [true] });

    const log = readFileSync(join(repoRoot, 'games', SLUG, 'forge-log.md'), 'utf8');
    assert.equal((log.match(/# Forge log:/g) ?? []).length, 1, 'two runs in one log');
    assert.equal((log.match(/## \d+\. claude -p/g) ?? []).length, 1);
});

test('--template is obeyed and recorded', () => {
    const repoRoot = fakeRepo();
    const { result, calls } = run(repoRoot, { template: 'platformer' }, { builds: [true] });

    assert.equal(result.template, 'platformer');
    assert.ok(existsSync(join(repoRoot, 'games', SLUG, 'source', 'physics.c')),
        'platformer sources are missing');
    assert.match(calls.claude[0].instructions, /platformer/);
    assert.match(readFileSync(join(repoRoot, 'games', SLUG, 'forge-log.md'), 'utf8'), /--template/);
});

test('--dry-run scaffolds and stops before spending anything', () => {
    const repoRoot = fakeRepo();
    const { result, calls } = run(repoRoot, { dryRun: true }, { builds: [true] });

    assert.equal(result.ok, true);
    assert.equal(result.dryRun, true);
    assert.equal(calls.claude.length, 0, 'a dry run must not invoke the agent');
    assert.equal(calls.builds.length, 0);
    assert.equal(calls.package.length, 0);

    /* It still has to produce the real artefacts of the steps it did run, or it
     * is not exercising them. */
    assert.ok(existsSync(join(repoRoot, 'games', SLUG, 'Makefile')));
    assert.ok(result.instructions.includes(DONE_WHEN));
    assert.match(readFileSync(result.logPath, 'utf8'), /Dry run/);
});

test('the scaffolded game is renamed before the agent ever sees it', () => {
    /*
     * The agent is told the rename is done and not to redo it, so it has to
     * actually be done -- otherwise the instructions are lying and the game
     * ships with the template's title.
     */
    const repoRoot = fakeRepo();
    run(repoRoot, {}, { builds: [true] });
    const gameDir = join(repoRoot, 'games', SLUG);

    assert.match(readFileSync(join(gameDir, 'Makefile'), 'utf8'),
        new RegExp(`^TARGET\\s*:=\\s*${SLUG}$`, 'm'));
    assert.match(readFileSync(join(gameDir, 'meta.xml'), 'utf8'),
        /<name>PONG PADDLES SHARKS<\/name>/);
    /* theme.h, not config.h: Prompt 46 moved the title out of top-down's
     * config.h and into the console-independent half, so one reskin reaches
     * every console a multi-target game selected. */
    assert.match(readFileSync(join(gameDir, 'source', 'theme.h'), 'utf8'),
        /#define GAME_TITLE "PONG PADDLES SHARKS"/);
});

test('no build artifact is ever copied into a new game', () => {
    /* The finding this whole file exists downstream of: a copied .dol is a file
     * build.sh will accept as the game's output, so a run that compiled nothing
     * could package an unmodified template. */
    const repoRoot = fakeRepo();
    run(repoRoot, {}, { builds: [true] });

    const gameDir = join(repoRoot, 'games', SLUG);
    assert.ok(!existsSync(join(gameDir, 'top-down.dol')));
    assert.ok(!existsSync(join(gameDir, `${SLUG}.dol`)));
    assert.ok(!existsSync(join(gameDir, 'build')));
    assert.ok(!existsSync(join(gameDir, 'icon.png')));
});

test('a failed icon or package step fails the run instead of claiming success', () => {
    for (const broken of ['runIcon', 'runPackage']) {
        const repoRoot = fakeRepo();
        const { deps } = harness({ repoRoot, builds: [true] });
        const original = deps[broken];
        deps[broken] = (args) => ({ ...original(args), ok: false, output: `${broken} blew up` });

        assert.throws(
            () => forge({ prompt: DONE_WHEN, repoRoot, options: {}, deps }),
            (error) => {
                assert.ok(error instanceof ForgeError, `${broken}: ${error.constructor.name}`);
                assert.match(error.message, /blew up/);
                return true;
            },
        );
        assert.match(readFileSync(join(repoRoot, 'games', SLUG, 'forge-log.md'), 'utf8'),
            /## Result: FAILED/);
    }
});

test('an agent that writes nothing fails the run instead of shipping the template', () => {
    /*
     * The dangerous success. A copied template compiles perfectly, so an
     * invocation that errored, exhausted --max-budget-usd or simply did nothing
     * leaves a game that BUILDS and PACKAGES -- and the zip would be
     * indistinguishable afterwards from a real forge, something somebody could
     * hand to a player as the game they asked for. The build passing is not
     * evidence that any work was done.
     */
    const repoRoot = fakeRepo();
    const { deps, calls } = harness({ repoRoot, builds: [true], writesCode: false });

    assert.throws(
        () => forge({ prompt: DONE_WHEN, repoRoot, options: {}, deps }),
        (error) => {
            assert.ok(error instanceof ForgeError);
            assert.match(error.message, /byte for byte/);
            assert.match(error.message, /the agent wrote nothing/);
            assert.match(error.message, /max-budget-usd/, 'the likely cause should be named');
            return true;
        },
    );

    /* It must get as far as building -- the point is that building succeeded
     * and was still not enough -- but must not package. */
    assert.equal(calls.builds.length, 1);
    assert.equal(calls.builds[0].ok, true, 'the premise: the untouched template builds');
    assert.equal(calls.package.length, 0, 'it packaged an untouched template');
    assert.equal(calls.icon.length, 0);
    assert.match(readFileSync(join(repoRoot, 'games', SLUG, 'forge-log.md'), 'utf8'),
        /byte-identical to the scaffolded template/);
});

test('a single edit anywhere in the game is enough to count as work', () => {
    /*
     * The other side of the guard. Without this, the check above would also
     * pass against an implementation that refused every run -- and the
     * fingerprint has to ignore forge-log.md, which is written during the run
     * and would otherwise make every game look modified.
     */
    const repoRoot = fakeRepo();
    const { deps } = harness({
        repoRoot,
        builds: [true],
        writesCode: false,
        claudeBehaviour: (n, cwd) => {
            if (n === 1) {
                appendFileSync(join(cwd, 'source', 'config.h'), '\n/* one edit */\n');
            }
        },
    });

    const result = forge({ prompt: DONE_WHEN, repoRoot, options: {}, deps });
    assert.equal(result.ok, true);
});

test('a usage limit stops the run instead of burning the repair budget', () => {
    /*
     * Transcribed from a real failure. The account hit its weekly limit partway
     * through the first invocation -- which had already run 28 turns and $3.65
     * and was cut off mid-rename -- and forge then spent all three repair
     * attempts on invocations that returned the limit message in under eight
     * seconds at $0.00 and one turn each. The compile error waiting in the game
     * was an ordinary half-finished rename (config.h renamed, enemy.c still
     * naming BOSS_SIZE) that one real repair would very likely have cleared.
     * The budget that would have fixed the game was burned against a wall.
     */
    const repoRoot = fakeRepo();
    const { deps, calls } = harness({ repoRoot, builds: [false] });
    const original = deps.runClaude;
    deps.runClaude = (args) => ({
        ...original(args),
        exitCode: 1,
        text: "You've hit your weekly limit · resets Oct 16 at 9am (America/Moncton)",
        costUsd: 0,
        turns: 1,
        isError: true,
    });

    assert.throws(
        () => forge({ prompt: DONE_WHEN, repoRoot, options: {}, deps }),
        (error) => {
            assert.ok(error instanceof ForgeError);
            assert.match(error.message, /weekly limit/, 'the cause should be quoted back');
            assert.match(error.message, /no retry can fix/);
            assert.match(error.message, /--force/, 'it should say how to resume');
            return true;
        },
    );

    assert.equal(calls.claude.length, 1, 'it must not spend a second invocation');
    assert.equal(calls.builds.length, 0, 'it must not even build');
    assert.match(readFileSync(join(repoRoot, 'games', SLUG, 'forge-log.md'), 'utf8'),
        /Run stopped/);
});

test('the refusal match generalises across limit wordings', () => {
    /*
     * Transcribed from the SECOND live failure, which is the point. The first
     * version of notRepairable() listed the literal phrase "hit your weekly
     * limit" -- the one wording a live run had produced. The very next run
     * returned "You've hit your session limit", with real cost and 13 turns, so
     * neither the phrase list nor the structural test fired: forge built the
     * game and then blamed the agent for not writing a description it had been
     * cut off before reaching.
     *
     * So the pattern now matches the SHAPE, "hit your <anything> limit". These
     * cases exist to stop it regressing to an enumeration -- `monthly` and
     * `daily` have never been observed and must still be caught.
     */
    const stoppers = [
        "You've hit your session limit · resets 1:50am (America/Halifax)",
        "You've hit your weekly limit · resets Oct 16 at 9am",
        "You've hit your monthly limit",
        'Your daily limit reached',
        'Your credit balance is too low to continue',
        'Invalid API key',
    ];
    for (const text of stoppers) {
        const repoRoot = fakeRepo();
        const { deps, calls } = harness({ repoRoot, builds: [true] });
        const original = deps.runClaude;
        /* Real cost and many turns, so ONLY the text can catch it -- exactly
         * the case the structural test cannot see. */
        deps.runClaude = (args) => ({
            ...original(args), exitCode: 1, text, costUsd: 1.66, turns: 13, isError: true,
        });

        assert.throws(
            () => forge({ prompt: DONE_WHEN, repoRoot, options: {}, deps }),
            (error) => {
                assert.match(error.message, /no retry can fix/, `not caught: ${text}`);
                return true;
            },
            `"${text}" should stop the run`,
        );
        assert.equal(calls.builds.length, 0, `built anyway for: ${text}`);
    }
});

test('an ordinary reply with "limit" in it is not mistaken for a refusal', () => {
    /*
     * The control for the generalised pattern. A reskin that legitimately
     * mentions a limit -- these games are full of clamps and caps -- must not
     * be read as the agent being refused, or the pattern has become a liability
     * and the repair loop silently stops working.
     */
    for (const text of [
        'I raised the enemy speed limit and clamped the score to its limit.',
        'The stage limit is now 12 and the rate of spawning rises each stage.',
    ]) {
        const repoRoot = fakeRepo();
        const { deps } = harness({ repoRoot, builds: [true] });
        const original = deps.runClaude;
        deps.runClaude = (args) => ({ ...original(args), text });

        const result = forge({ prompt: DONE_WHEN, repoRoot, options: {}, deps });
        assert.equal(result.ok, true, `wrongly refused: ${text}`);
    }
});

test('a missing description after an agent error names being cut off', () => {
    /* The diagnosis half. "No description" alone sends somebody looking at the
     * agent's prose habits rather than at a usage limit. */
    const repoRoot = fakeRepo();
    const { deps } = harness({ repoRoot, builds: [true], writesDescription: false });
    const original = deps.runClaude;
    /* is_error, but no recognisable refusal text -- so the run proceeds, builds,
     * and then trips the description gate. */
    deps.runClaude = (args) => ({ ...original(args), isError: true, text: 'stopped early' });

    assert.throws(
        () => forge({ prompt: DONE_WHEN, repoRoot, options: {}, deps }),
        (error) => {
            assert.match(error.message, /description\.md is missing/);
            assert.match(error.message, /probably cut off/);
            assert.match(error.message, /usage or session limit/);
            return true;
        },
    );
});

test('an invocation that spent nothing and took one turn is not retried', () => {
    /*
     * The structural half, which keeps working when the wording changes -- a
     * phrase list cannot catch the next phrasing. No cost and no turns means no
     * model work happened, whatever the stated reason.
     */
    const repoRoot = fakeRepo();
    const { deps, calls } = harness({ repoRoot, builds: [false] });
    const original = deps.runClaude;
    deps.runClaude = (args) => ({
        ...original(args),
        exitCode: 1,
        text: 'some entirely new refusal nobody has seen before',
        costUsd: 0,
        turns: 1,
    });

    assert.throws(
        () => forge({ prompt: DONE_WHEN, repoRoot, options: {}, deps }),
        (error) => {
            assert.match(error.message, /spent nothing and taken 1 turn/);
            return true;
        },
    );
    assert.equal(calls.claude.length, 1);
});

test('a normal failed build is still repaired, so the abort is not over-eager', () => {
    /*
     * The control. Without it, both cases above would also pass against an
     * implementation that treated every imperfect invocation as unrepairable --
     * which would disable the repair loop entirely, the one feature this prompt
     * is about.
     */
    const repoRoot = fakeRepo();
    const { result, calls } = run(repoRoot, {}, { builds: [false, true] });
    assert.equal(result.ok, true);
    assert.equal(calls.claude.length, 2, 'the repair invocation must still happen');
});

test('a run with no description.md fails after building, and packages nothing', () => {
    /*
     * Half of this prompt's done-when. The game compiles, so every earlier gate
     * is satisfied -- this is the one that notices the agent skipped the last
     * thing it was asked for, which is exactly what an invocation that ran out
     * of budget does, since description.md is written last.
     */
    const repoRoot = fakeRepo();
    const { deps, calls } = harness({ repoRoot, builds: [true], writesDescription: false });

    assert.throws(
        () => forge({ prompt: DONE_WHEN, repoRoot, options: {}, deps }),
        (error) => {
            assert.ok(error instanceof ForgeError);
            assert.match(error.message, /description\.md is missing/);
            assert.match(error.message, /Nothing is packaged without it/);
            return true;
        },
    );

    assert.equal(calls.builds.length, 1, 'it should get as far as building');
    assert.equal(calls.builds[0].ok, true, 'the premise: the build succeeded');
    assert.equal(calls.package.length, 0, 'it packaged a game with no description');
    assert.equal(calls.icon.length, 0);
    assert.match(readFileSync(join(repoRoot, 'games', SLUG, 'forge-log.md'), 'utf8'),
        /Run stopped/);
});

test('an empty or whitespace-only description.md fails too', () => {
    /* Or the check is satisfied by `touch description.md`, which is not a
     * description. */
    for (const content of ['', '   \n\t\n']) {
        const repoRoot = fakeRepo();
        const { deps } = harness({ repoRoot, builds: [true], writesDescription: false });
        const original = deps.runClaude;
        deps.runClaude = (args) => {
            const result = original(args);
            writeFileSync(join(args.cwd, 'description.md'), content);
            return result;
        };
        assert.throws(
            () => forge({ prompt: DONE_WHEN, repoRoot, options: {}, deps }),
            (error) => {
                assert.match(error.message, /description\.md is empty/);
                return true;
            },
            `content ${JSON.stringify(content)} should have failed`,
        );
    }
});

test('a description written by the repair invocation still counts', () => {
    /*
     * The realistic recovery path, and the reason the check is after the build
     * rather than after each invocation: the creative call runs out of room
     * before writing the description, the build fails for an unrelated reason,
     * and the repair call -- which is told to check for it -- writes it.
     */
    const repoRoot = fakeRepo();
    const { deps, calls } = harness({ repoRoot, builds: [false, true], writesDescription: false });
    const original = deps.runClaude;
    deps.runClaude = (args) => {
        const result = original(args);
        if (calls.claude.length === 2) {
            writeFileSync(join(args.cwd, 'description.md'), 'A late but real paragraph.\n');
        }
        return result;
    };

    const result = forge({ prompt: DONE_WHEN, repoRoot, options: {}, deps });
    assert.equal(result.ok, true);
    assert.equal(calls.claude.length, 2);
    assert.equal(calls.package.length, 1);
});

test('the log records that the system prompt went in', () => {
    /*
     * The other half of the done-when, and recorded as a FACT rather than left
     * to be inferred from the command line: which version of the brain forged
     * this game is answerable later only if the hash is written down.
     */
    const repoRoot = fakeRepo();
    run(repoRoot, {}, { builds: [true] });
    const log = readFileSync(join(repoRoot, 'games', SLUG, 'forge-log.md'), 'utf8');

    assert.match(log, /\*\*System prompt:\*\*/);
    assert.match(log, /forge\/system-prompt\.md/);
    assert.match(log, /\d{4,} bytes/, 'the size should be recorded');
    assert.match(log, /sha256 [0-9a-f]{16}/, 'the hash should be recorded');
});

test('an empty system prompt fails the run before any invocation', () => {
    /* Forging with no brain would produce a game built with none of the
     * hardware or content rules -- and it would still compile. */
    const repoRoot = fakeRepo();
    const { deps, calls } = harness({ repoRoot, builds: [true] });
    const realRead = deps.readFile;
    deps.readFile = (path) => (path.endsWith('system-prompt.md') ? '   \n' : realRead(path));

    assert.throws(() => forge({ prompt: DONE_WHEN, repoRoot, options: {}, deps }), ForgeError);
    assert.equal(calls.claude.length, 0, 'it must not spend an invocation');
});

test('an agent error is recorded but does not fail the run on its own', () => {
    /* The build is the real oracle, so is_error alone is a note rather than a
     * verdict -- but it must not pass unremarked, because its most likely
     * consequence is an invocation that changed nothing. */
    const repoRoot = fakeRepo();
    const { deps } = harness({ repoRoot, builds: [true] });
    const original = deps.runClaude;
    deps.runClaude = (args) => ({ ...original(args), isError: true });

    const said = [];
    deps.stdout = (line) => said.push(line);

    const result = forge({ prompt: DONE_WHEN, repoRoot, options: {}, deps });
    assert.equal(result.ok, true);
    assert.ok(said.some((l) => /reported an error/.test(l)), JSON.stringify(said));
    assert.match(readFileSync(join(repoRoot, 'games', SLUG, 'forge-log.md'), 'utf8'),
        /is_error.*true/);
});

/* ---- Prompt 42's second gate: compiling is not the bar ---- */

test('a game that COMPILES but does not VERIFY is auto-marked failed', () => {
    /*
     * Prompt 42's done-when, and a state the pipeline could not previously be
     * in: every console's build returns zero and the verifier refuses the
     * artifact. Before this gate that was a `status: "ok"` game -- the
     * compiler was happy, so forge was.
     *
     * The prompt's words are "a game that boots black", and that is NOT what
     * is detected here and must not be claimed: verify.sh's best tier on the
     * Wii is [bytes] -- the artifact parsed, nothing watched it run. What this
     * asserts is that `ok` now means "passed its console's strongest
     * available check" rather than "it compiled", which is a real tightening
     * and an honest one. forge/exec.js's verifyGame header has the tier table.
     *
     * Written with harness() + assert.throws rather than run(), because a
     * terminal failure PROPAGATES out of forge() -- the shape every other
     * unrepairable case in this file uses.
     */
    const repoRoot = fakeRepo();
    const { deps, calls } = harness({ repoRoot, builds: [true], verifies: [false] });

    assert.throws(
        () => forge({ prompt: DONE_WHEN, repoRoot, options: {}, deps }),
        (error) => {
            assert.ok(error instanceof ForgeError);
            assert.match(error.message, /compiled but did not VERIFY/);
            assert.match(error.message, /Compiling is not the bar/);
            /* The reproduction command, so the first thing they can do is see
             * it for themselves. "the user is told so" is half the done-when. */
            assert.match(error.message, /\.\/scripts\/verify\.sh /);
            /* And the verifier's OWN output, not a paraphrase of it. */
            assert.match(error.message, /nothing to verify/);
            return true;
        },
    );

    /* The build SUCCEEDED -- this is not a compile failure wearing a new hat. */
    assert.equal(calls.builds.length, 1);
    assert.equal(calls.builds[0].ok, true);
    /* And the verifier was consulted, once, for the one console. */
    assert.equal(calls.verifies.length, 1);
    assert.equal(calls.verifies[0].target, 'wii');

    /*
     * A VERIFY FAILURE DOES NOT BURN A REPAIR ATTEMPT, deliberately, and this
     * is the assertion that pins it. A failed compile hands the agent output
     * with line numbers and is worth another attempt; a failed verify is a
     * header mismatch or a liveness timeout the agent cannot read. So the
     * verifier runs after the repair loop has succeeded, and one claude call
     * is all this run gets.
     */
    assert.equal(calls.claude.length, 1, 'the agent was not asked to repair a verify failure');

    const record = JSON.parse(readFileSync(join(repoRoot, 'games', SLUG, 'game.json'), 'utf8'));
    assert.equal(record.status, 'failed', 'and game.json says so, automatically');
});

test('a run that verifies IS ok, and every console is checked', () => {
    /*
     * The positive control. Without it every assertion above would pass on a
     * pipeline that had simply stopped marking anything ok -- which is the
     * failure mode a new gate most easily introduces.
     */
    const repoRoot = fakeRepo();
    const { deps, calls } = harness({ repoRoot, builds: [true], verifies: [true] });

    const result = forge({ prompt: DONE_WHEN, repoRoot, options: {}, deps });

    assert.equal(result.ok, true);
    assert.equal(calls.verifies.length, 1, 'the verifier ran');
    const record = JSON.parse(readFileSync(join(repoRoot, 'games', SLUG, 'game.json'), 'utf8'));
    assert.equal(record.status, 'ok');
});

test('a successful run records every field accurately', () => {
    const repoRoot = fakeRepo();
    const { result } = run(repoRoot, {}, { builds: [true] });

    const record = JSON.parse(readFileSync(join(repoRoot, 'games', SLUG, 'game.json'), 'utf8'));
    assert.deepEqual(record, {
        slug: SLUG,
        title: 'PONG PADDLES SHARKS',
        prompt: DONE_WHEN,
        template: 'top-down',
        /* ['wii'] with nothing asked for, and that default lives in exactly
         * one place -- writeGameJson's parameter list. The CLI's own --target
         * default is null rather than 'wii' so that a REMIX can tell "nobody
         * asked" from "somebody chose", which is what lets it inherit its
         * parent's consoles. A LIST since Prompt 46, written by the same
         * seam: run.js still hands writeGameJson one `target` and the writer
         * normalises it, which is what lets the call sites migrate one
         * commit at a time. */
        targets: ['wii'],
        parent: null,
        /* The harness clock starts at 12:00:00 and ticks a second per call, so
         * createdAt is the RUN'S START rather than the moment of writing. */
        createdAt: '2026-10-13T12:00:00Z'.replace('Z', '.000Z'),
        status: 'ok',
        /* Zero, and present rather than absent: nothing has been remixed from
         * this game yet, and a missing field would pin the gallery to the
         * derived fallback forever. */
        remixCount: 0,
        /*
         * Both null, because this run came through the CLI path with no flags.
         * The CLI invents no identity -- there is no session to read one from
         * -- so a game forged from a terminal is unowned and its visibility is
         * unset, which readers take as public exactly as they do for every
         * record written before these fields existed.
         */
        owner: null,
        visibility: null,
        /*
         * The harness's fake agent returns costUsd 0.25 and tokens 60 per
         * invocation, and this run made one call -- so these are the agent's
         * numbers arriving in the record, which is the whole of Prompt 28's
         * first half. The accumulation across a repair loop, and the fact
         * that a FAILED run still records what it spent, get their own tests.
         */
        costUsd: 0.25,
        tokens: 60,
        /*
         * 'house', because this run came through the CLI with no key of its
         * own. Prompt 37's reading: a run with no stored user key is paid for
         * by whoever's ANTHROPIC_API_KEY the process inherited, which is the
         * operator's -- and it is that word, rather than the absence of a
         * field, that decides whether the run counts against the free tier's
         * day and the instance's month.
         */
        keySource: 'house',
        /*
         * Prompt 43, and `null` is the only value a forge run may ever write
         * here. A hardware stamp is a person's report of a game running on a
         * real console, and nothing in this pipeline can witness that -- so
         * the forge path must not be able to produce one even by accident.
         * This assertion is what says so: a run that somehow stamped itself
         * would be claiming a hardware test that never happened, and the
         * gallery would show the badge. `forge verify --hardware` is the only
         * writer.
         */
        hardwareTested: null,
    });
    assert.equal(result.ok, true);
});

test('an owner and a visibility reach the record when the caller supplies them', () => {
    /* The server's path: it always passes both, and this is the only thing
     * between that and a record that claims nobody owns the game. */
    const repoRoot = fakeRepo();
    run(repoRoot, { owner: 'test:alice', visibility: 'private' }, { builds: [true] });

    const record = JSON.parse(readFileSync(join(repoRoot, 'games', SLUG, 'game.json'), 'utf8'));
    assert.equal(record.owner, 'test:alice');
    assert.equal(record.visibility, 'private');
});

test('a keySource reaches the record, which is the only way it can be known', () => {
    /*
     * Prompt 37, and the gap test/server/done-when.test.js found: the child
     * CANNOT work this out for itself. An API key in the environment looks
     * identical whoever it belongs to, so unless the server says so in argv
     * every record reads `house` -- and the free-tier counter and the monthly
     * cap both key off that field, so the user would be billed twice and the
     * operator's cap would absorb a run it never paid for.
     *
     * Both directions, because the default is the one that matters most: it
     * is what every CLI run and every pre-Prompt-37 record is.
     */
    const byok = fakeRepo();
    run(byok, { owner: 'test:alice', keySource: 'byok' }, { builds: [true] });
    assert.equal(
        JSON.parse(readFileSync(join(byok, 'games', SLUG, 'game.json'), 'utf8')).keySource,
        'byok',
    );

    const house = fakeRepo();
    run(house, { owner: 'test:alice' }, { builds: [true] });
    assert.equal(
        JSON.parse(readFileSync(join(house, 'games', SLUG, 'game.json'), 'utf8')).keySource,
        'house',
        'a run from a terminal has no stored key and is the house\'s',
    );
});

test('a failed run still records who asked for it', () => {
    /*
     * A failed game keeps its folder, its log and its page -- and its page
     * shows the prompt. If a failure dropped the owner, that page would be
     * world-readable for a game somebody wanted private, which is the worst
     * version of this bug because the build-failed state is the one people
     * share when asking for help.
     */
    const repoRoot = fakeRepo();
    /* A build that never succeeds throws; the record is written from the
     * `finally` on the way out, which is the whole point of writing it there. */
    assert.throws(
        () => run(repoRoot, { owner: 'test:alice', visibility: 'private' }, { builds: [false] }),
        /does not compile/,
    );

    const record = JSON.parse(readFileSync(join(repoRoot, 'games', SLUG, 'game.json'), 'utf8'));
    assert.equal(record.status, 'failed');
    assert.equal(record.owner, 'test:alice');
    assert.equal(record.visibility, 'private');
});

test('every distinct failure path still leaves status "failed"', () => {
    /*
     * THE load-bearing test of this prompt. game.json is written from a
     * `finally` precisely so that no failure path can skip it -- there are ten
     * throw sites and more will be added. Driving one failure and finding a
     * record proves nothing about the other nine, so this drives five
     * genuinely different ones.
     */
    const scenarios = {
        'build never succeeds': { builds: [false] },
        'no description.md': { builds: [true], writesDescription: false },
        'agent wrote nothing': { builds: [true], writesCode: false, writesDescription: false },
        'agent edited templates/': {
            builds: [true],
            gitAfter: () => [`games/${SLUG}/source/main.c`, 'templates/common/sprite.c'],
        },
    };

    for (const [name, harnessOptions] of Object.entries(scenarios)) {
        const repoRoot = fakeRepo();
        const { deps } = harness({ repoRoot, ...harnessOptions });
        assert.throws(() => forge({ prompt: DONE_WHEN, repoRoot, options: {}, deps }),
            ForgeError, `${name}: expected the run to fail`);

        const gameDir = join(repoRoot, 'games', SLUG);
        const jsonPath = join(gameDir, 'game.json');

        assert.ok(existsSync(jsonPath), `${name}: no game.json was written`);
        const record = JSON.parse(readFileSync(jsonPath, 'utf8'));
        assert.equal(record.status, 'failed', `${name}: status`);
        /* Still accurate, not just marked -- a failed run's record is the only
         * machine-readable account of what was attempted. */
        assert.equal(record.slug, SLUG, `${name}: slug`);
        assert.equal(record.prompt, DONE_WHEN, `${name}: prompt`);
        assert.equal(record.template, 'top-down', `${name}: template`);

        /* "Failed runs keep their folder + log but are marked." */
        assert.ok(existsSync(join(gameDir, 'Makefile')), `${name}: folder was removed`);
        assert.ok(existsSync(join(gameDir, 'forge-log.md')), `${name}: log was removed`);
    }
});

test('a usage-limit abort also leaves a record', () => {
    /* A separate case because it aborts BEFORE the build, through a different
     * branch than any of the above. */
    const repoRoot = fakeRepo();
    const { deps } = harness({ repoRoot, builds: [true] });
    const original = deps.runClaude;
    deps.runClaude = (args) => ({
        ...original(args), exitCode: 1, text: "You've hit your weekly limit", costUsd: 0, turns: 1,
    });

    assert.throws(() => forge({ prompt: DONE_WHEN, repoRoot, options: {}, deps }), ForgeError);
    const record = JSON.parse(readFileSync(join(repoRoot, 'games', SLUG, 'game.json'), 'utf8'));
    assert.equal(record.status, 'failed');
});

test('a failure before the game exists leaves no record at all', () => {
    /*
     * The negative control. Without it, "every run writes a record" could be
     * satisfied by writing one unconditionally -- including for prompts that
     * never became a game, which would put phantom entries in `forge list`.
     */
    const repoRoot = fakeRepo();
    const { deps } = harness({ repoRoot, builds: [true] });

    /* A prompt with no letters or digits cannot become a directory name. */
    assert.throws(() => forge({ prompt: '???', repoRoot, options: {}, deps }));
    assert.ok(!existsSync(join(repoRoot, 'games', '???')));

    /* And an existing game refused without --force must not be re-stamped. */
    run(repoRoot, {}, { builds: [true] });
    const before = readFileSync(join(repoRoot, 'games', SLUG, 'game.json'), 'utf8');
    assert.throws(() => run(repoRoot, {}, { builds: [true] }), ScaffoldError);
    assert.equal(readFileSync(join(repoRoot, 'games', SLUG, 'game.json'), 'utf8'), before,
        "a refused overwrite must not touch the existing game's record");
});

test('a dry run leaves no record, because it is not a run', () => {
    /* It deliberately stops before forging anything, so a record claiming
     * either outcome would be a lie. `forge list` shows the directory as
     * having none, which is the truth. */
    const repoRoot = fakeRepo();
    const { result } = run(repoRoot, { dryRun: true }, { builds: [true] });
    assert.equal(result.dryRun, true);
    assert.ok(!existsSync(join(repoRoot, 'games', SLUG, 'game.json')));
});

test('a failure to write the record does not mask the real error', () => {
    /*
     * The `finally` runs while an error is already propagating, and a throw
     * from inside it REPLACES that error. A full disk would hide the compiler
     * failure that actually mattered and send somebody chasing the wrong
     * thing.
     */
    const repoRoot = fakeRepo();
    const { deps } = harness({ repoRoot, builds: [false] });
    const said = [];
    deps.stdout = (line) => said.push(line);
    deps.writeGameJson = () => { throw new Error('ENOSPC: no space left on device'); };

    assert.throws(
        () => forge({ prompt: DONE_WHEN, repoRoot, options: {}, deps }),
        (error) => {
            assert.match(error.message, /still does not compile/,
                'the build failure must survive, not the disk error');
            assert.ok(!/ENOSPC/.test(error.message));
            return true;
        },
    );
    /* But it must not be silent about it either. */
    assert.ok(said.some((l) => /could not write game\.json/.test(l)), JSON.stringify(said));
});

test('a successful run that cannot write its record still reports the write failure', () => {
    /* The other side: on success there is no in-flight error to protect, so
     * the warning is the only signal that the record is missing. */
    const repoRoot = fakeRepo();
    const { deps } = harness({ repoRoot, builds: [true] });
    const said = [];
    deps.stdout = (line) => said.push(line);
    deps.writeGameJson = () => { throw new Error('EACCES'); };

    const result = forge({ prompt: DONE_WHEN, repoRoot, options: {}, deps });
    assert.equal(result.ok, true, 'the game was still forged and packaged');
    assert.ok(said.some((l) => /could not write game\.json/.test(l)));
});

test('the icon is made from the title, not the slug', () => {
    /* make-icon.sh derives the background colour from the title it is given, so
     * passing the slug would both mislabel the icon and change its colour. */
    const repoRoot = fakeRepo();
    const { calls } = run(repoRoot, {}, { builds: [true] });
    assert.equal(calls.icon[0].title, 'PONG PADDLES SHARKS');
});

test('a FAILED run still records what it spent', () => {
    /*
     * THE REASON THE ACCUMULATOR MOVED, and the assertion that makes the move
     * worth making.
     *
     * Cost used to be a local inside runLoop. game.json is written by a
     * `finally` in runPrepared, which could not see it -- and on the eight
     * abort paths runLoop never returns at all. So the only runs that could
     * have recorded a cost were the ones that finished.
     *
     * That is the wrong half. A run that failed spent the money too, and a
     * monthly spend cap fed only by successful runs under-reports exactly
     * when things are going wrong: four failed repairs cost four invocations
     * and would have registered as nothing at all.
     */
    const repoRoot = fakeRepo();
    assert.throws(
        () => run(repoRoot, {}, { builds: [false] }),
        /does not compile/,
    );

    const record = JSON.parse(readFileSync(join(repoRoot, 'games', SLUG, 'game.json'), 'utf8'));
    assert.equal(record.status, 'failed');
    /*
     * Four invocations at 0.25 and 60 -- one creative call plus
     * MAX_REPAIR_ATTEMPTS repairs, every one of them paid for.
     */
    assert.equal(record.costUsd, 0.25 * (MAX_REPAIR_ATTEMPTS + 1));
    assert.equal(record.tokens, 60 * (MAX_REPAIR_ATTEMPTS + 1));
});

test('cost accumulates across the repair loop rather than reporting the last call', () => {
    /* One repair, so two invocations. A record showing 0.25 would mean the
     * accumulator was being overwritten instead of added to -- which looks
     * identical on a run that needed no repairs. */
    const repoRoot = fakeRepo();
    run(repoRoot, {}, { builds: [false, true] });

    const record = JSON.parse(readFileSync(join(repoRoot, 'games', SLUG, 'game.json'), 'utf8'));
    assert.equal(record.status, 'ok');
    assert.equal(record.costUsd, 0.5);
    assert.equal(record.tokens, 120);
});

test('a dry run records no cost, because it is not a run', () => {
    /* It stops before the first agent call, so there is nothing to measure --
     * and null is the absence of a measurement rather than a zero. A dry run
     * leaves no record at all, so the assertion is that nothing appeared. */
    const repoRoot = fakeRepo();
    run(repoRoot, { dryRun: true }, { builds: [true] });
    assert.equal(existsSync(join(repoRoot, 'games', SLUG, 'game.json')), false);
});
