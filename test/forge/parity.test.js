/*
 * "Both paths produce the same game from the same prompt" -- the half that can
 * be proved for free.
 *
 * WHAT THIS CANNOT MEAN. Two live runs of a non-deterministic model will not
 * emit identical C, and with two different tool surfaces they should not be
 * expected to. Asserting it would mean weakening the assertion until it passed,
 * which is worth nothing.
 *
 * So the model's non-determinism is removed instead. Each path gets a stub
 * agent that makes the SAME fixed edit -- one through a fake `claude` binary on
 * PATH, one through a fake SDK driving forge's real tools in a real child
 * process -- and then the two games must be BYTE-IDENTICAL. That is a stronger
 * claim than the live one, not a weaker one: every difference between the
 * paths, in scaffolding, renaming, repair, description, packaging or
 * bookkeeping, shows up as a mismatch.
 *
 * It works because exactly one dependency differs between the two wirings.
 * Everything after the agent returns -- prepare.js, run.js, finish.js,
 * scaffold.js, game-json.js -- is literally the same code reading the same
 * ten-field contract.
 *
 * The negative control at the bottom is what keeps the equality from being
 * vacuous: perturb one stub and the fingerprints must diverge.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createLog } from '../../forge/log.js';
import { MAX_REPAIR_ATTEMPTS, forge } from '../../forge/run.js';
import { SYSTEM_PROMPT_PATH, runClaude } from '../../forge/exec.js';
import { fingerprint } from '../../forge/scaffold.js';
import { runClaudeViaSdk } from '../../forge/agent-sdk.js';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const HERE = dirname(fileURLToPath(import.meta.url));
const PROMPT = 'pong but the paddles are sharks';
const SLUG = 'pong-but-the-paddles-are-sharks';

/* The one edit both stub agents make, byte for byte. */
const EDIT_PATH = 'source/shark.c';
const EDIT_BODY = '/* a shark, added by the stub agent */\nint shark_bite(void) { return 1; }\n';
const DESCRIPTION =
    'Two hungry sharks patrol a narrow pool and the ball between them never slows down. '
    + 'Slide your shark to keep the rally alive, and slip the ball past the far side to score.';

function fakeRepo() {
    const root = mkdtempSync(join(tmpdir(), 'retroforge-parity-'));
    test.after(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, 'templates'), { recursive: true });
    cpSync(join(REPO, 'templates'), join(root, 'templates'), {
        recursive: true,
        filter: (src) => !basename(src).startsWith('.'),
    });
    cpSync(join(REPO, 'CLAUDE.md'), join(root, 'CLAUDE.md'));
    return root;
}

/*
 * A fake `claude` binary for the headless path. It does what the real one does
 * from forge's point of view: edits the game in its working directory, writes
 * description.md, and prints one JSON object.
 */
function fakeClaudeBinary(root, { body = EDIT_BODY } = {}) {
    const path = join(root, 'fake-claude');
    writeFileSync(path, `#!/usr/bin/env node
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

const target = join(process.cwd(), ${JSON.stringify(EDIT_PATH)});
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, ${JSON.stringify(body)});
writeFileSync(join(process.cwd(), 'description.md'), ${JSON.stringify(`${DESCRIPTION}\n`)});

process.stdout.write(JSON.stringify({
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: 'edited the game',
    num_turns: 7,
    total_cost_usd: 0.42,
    usage: {
        input_tokens: 2,
        output_tokens: 4,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 38924,
        server_tool_use: { web_search_requests: 0 },
        cache_creation: { ephemeral_1h_input_tokens: 38924 },
    },
    session_id: 'fake-session',
    permission_denials: [],
}));
`);
    chmodSync(path, 0o755);
    return path;
}

/*
 * Everything forge touches except the agent. Identical for both paths -- which
 * is the point: if these differed, the comparison below would be comparing two
 * harnesses rather than two agent paths.
 */
function sharedDeps(repoRoot, calls) {
    let tick = 0;
    return {
        readFile: (path) => readFileSync(path, 'utf8'),
        createLog,
        /*
         * A fixed clock, and the fixture leans on it: scaffold.js stamps
         * meta.xml's <release_date> from this, and meta.xml IS inside the
         * fingerprint. Two real runs seconds apart therefore differ in that one
         * line whatever path they took -- which the smoke script found on its
         * first run and which it normalises before diffing. Here both paths get
         * the same frozen clock, so the comparison stays about the code rather
         * than about the time of day.
         */
        now: () => new Date(Date.UTC(2026, 9, 13, 12, 0, tick++)),
        gitStatusPaths: () => [],
        runBuild: ({ gameDir }) => {
            calls.builds.push(gameDir);
            return {
                ok: true,
                output: `linking ... ${SLUG}.elf\n-> dist/${SLUG}/boot.dol`,
                artifactPath: `dist/${SLUG}/boot.dol`,
            };
        },
        /* Prompt 42's second gate -- see the note in remix.test.js. */
        runVerify: ({ gameDir, target }) => {
            calls.verifies.push(gameDir);
            return { ok: true, tier: 'bytes', output: `VERIFIED [bytes] ${target}` };
        },
        runIcon: ({ title }) => {
            calls.icon.push(title);
            return { argv: ['./scripts/make-icon.sh'], ok: true, output: 'icon ok' };
        },
        runPackage: () => {
            calls.package.push(1);
            return {
                argv: ['./scripts/package-sd.sh'],
                ok: true,
                output: `package-sd.sh: dist/${SLUG}-sd.zip (1234 bytes)`,
                zipPath: join(repoRoot, 'dist', `${SLUG}-sd.zip`),
            };
        },
        stdout: () => {},
    };
}

/** One forge run over the headless path, against a fake `claude` on disk. */
function forgeHeadless({ body } = {}) {
    const repoRoot = fakeRepo();
    const calls = { builds: [], verifies: [], icon: [], package: [] };
    const claudeCmd = fakeClaudeBinary(repoRoot, { body });

    const result = forge({
        prompt: PROMPT,
        repoRoot,
        options: {},
        deps: {
            ...sharedDeps(repoRoot, calls),
            runnerLabel: 'claude -p',
            runClaude: ({ cwd, instructions }) => runClaude({
                cwd,
                instructions,
                templatesDir: join(repoRoot, 'templates'),
                env: { ...process.env, FORGE_CLAUDE_CMD: claudeCmd },
            }),
        },
    });
    return { repoRoot, result, calls, gameDir: join(repoRoot, 'games', SLUG) };
}

/** The same run over the Agent SDK path, against the fake SDK in a child. */
function forgeViaSdk({ body = EDIT_BODY } = {}) {
    const repoRoot = fakeRepo();
    const calls = { builds: [], verifies: [], icon: [], package: [] };

    const result = forge({
        prompt: PROMPT,
        repoRoot,
        options: {},
        deps: {
            ...sharedDeps(repoRoot, calls),
            runnerLabel: 'agent-sdk',
            runClaude: ({ cwd, instructions }) => runClaudeViaSdk({
                cwd,
                instructions,
                repoRoot,
                readRoots: [join(repoRoot, 'templates', 'common')],
                buildBudget: MAX_REPAIR_ATTEMPTS + 1,
                systemPromptPath: SYSTEM_PROMPT_PATH,
                env: {
                    ...process.env,
                    FORGE_SDK_MODULE: join(HERE, 'fake-sdk.mjs'),
                    FORGE_ZOD_MODULE: join(HERE, 'fake-zod.mjs'),
                    FORGE_FAKE_SCRIPT: JSON.stringify([
                        { tool: 'list_files', args: {} },
                        { tool: 'write_file', args: { path: EDIT_PATH, content: body } },
                        { tool: 'done', args: { description: DESCRIPTION } },
                    ]),
                },
            }),
        },
    });
    return { repoRoot, result, calls, gameDir: join(repoRoot, 'games', SLUG) };
}

function gameJson(gameDir) {
    return JSON.parse(readFileSync(join(gameDir, 'game.json'), 'utf8'));
}

/* `Instructions as sent (N bytes)` -- both paths log the full instruction text,
 * so the logs themselves are the evidence that the two agents were asked the
 * same question. */
function instructionBytes(gameDir) {
    const log = readFileSync(join(gameDir, 'forge-log.md'), 'utf8');
    return [...log.matchAll(/Instructions as sent \((\d+) bytes\)/g)].map((m) => Number(m[1]));
}

test('both paths forge the same game, byte for byte', () => {
    const headless = forgeHeadless();
    const sdk = forgeViaSdk();

    /* Both actually worked. An equality between two failures would also pass. */
    assert.equal(headless.result.ok, true);
    assert.equal(sdk.result.ok, true);
    assert.equal(headless.result.claudeCalls, 1);
    assert.equal(sdk.result.claudeCalls, 1);
    assert.equal(headless.result.builds, 1);
    assert.equal(sdk.result.builds, 1);

    /* THE DONE-WHEN. fingerprint() covers every file in the game except the
     * three forge itself writes -- so this is the generated game, compared
     * byte for byte. */
    assert.equal(
        fingerprint(sdk.gameDir),
        fingerprint(headless.gameDir),
        'the two paths produced different games',
    );

    /* description.md is excluded from the fingerprint (forge writes it), so it
     * is compared on its own -- it is the one artefact the two paths produce by
     * genuinely different mechanisms: a file the agent wrote directly on one
     * side, the argument of done() on the other. */
    assert.equal(
        readFileSync(join(sdk.gameDir, 'description.md'), 'utf8'),
        readFileSync(join(headless.gameDir, 'description.md'), 'utf8'),
    );

    /* And the record. createdAt is the run's own start time, so it is the one
     * field that must differ between two runs; everything else must not. */
    const a = gameJson(headless.gameDir);
    const b = gameJson(sdk.gameDir);
    assert.deepEqual(Object.keys(b), Object.keys(a));
    assert.deepEqual({ ...b, createdAt: null }, { ...a, createdAt: null });
    assert.equal(a.status, 'ok');
    assert.equal(b.status, 'ok');

    /* The same question was asked, which is what makes equal answers meaningful
     * rather than coincidental. */
    assert.deepEqual(instructionBytes(sdk.gameDir), instructionBytes(headless.gameDir));
    assert.ok(instructionBytes(sdk.gameDir)[0] > 5000, 'the instructions look too small to be real');
});

test('the log names which path ran, and the SDK log carries the tool calls', () => {
    /*
     * The one place the two are SUPPOSED to differ. A log that said `claude -p`
     * for an SDK run would be a lying sentence with no gate in front of it --
     * it compiles, it passes, and it misleads whoever reads it months later.
     */
    const headless = forgeHeadless();
    const sdk = forgeViaSdk();

    const headlessLog = readFileSync(join(headless.gameDir, 'forge-log.md'), 'utf8');
    const sdkLog = readFileSync(join(sdk.gameDir, 'forge-log.md'), 'utf8');

    assert.match(headlessLog, /## 1\. claude -p -- initial/);
    assert.match(sdkLog, /## 1\. agent-sdk -- initial/);
    assert.ok(!sdkLog.includes('claude -p -- initial'));

    /* Per-tool evidence, which the headless path cannot produce: there, forge
     * sees only the agent's closing summary. */
    assert.match(sdkLog, /\*\*Tool calls \(3\):\*\*/);
    assert.match(sdkLog, /\| `write_file` \| source\/shark\.c/);
    assert.match(sdkLog, /called `done`/);
    assert.ok(!headlessLog.includes('Tool calls ('));
});

test('the SDK path wrote the game through its own jailed tools, not through Write', () => {
    /*
     * Proof the equality above was not reached by accident: the file exists
     * because forge's write_file put it there, inside the jail, and the shared
     * engine the agent could READ was not modified.
     */
    const sdk = forgeViaSdk();
    assert.equal(readFileSync(join(sdk.gameDir, EDIT_PATH), 'utf8'), EDIT_BODY);
    assert.equal(
        readFileSync(join(sdk.repoRoot, 'templates', 'common', 'sprite.h'), 'utf8'),
        readFileSync(join(REPO, 'templates', 'common', 'sprite.h'), 'utf8'),
        'the shared engine was modified',
    );
});

test('NEGATIVE CONTROL: a different edit makes the fingerprints diverge', () => {
    /*
     * Without this, a fingerprint() that returned a constant -- or a comparison
     * of two empty directories -- would pass every assertion above. The
     * equality has to be capable of failing.
     */
    const headless = forgeHeadless();
    const perturbed = forgeViaSdk({ body: `${EDIT_BODY}/* one extra line */\n` });

    assert.notEqual(
        fingerprint(perturbed.gameDir),
        fingerprint(headless.gameDir),
        'fingerprint() cannot tell two different games apart, so the equality proves nothing',
    );

    /* And the same stub on both paths still matches, so the divergence above is
     * the edit rather than the path. */
    assert.equal(fingerprint(forgeViaSdk().gameDir), fingerprint(headless.gameDir));
});
