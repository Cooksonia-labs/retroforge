/*
 * The Agent SDK path: how the session is configured, and how its terminal
 * message becomes forge's result.
 *
 * THREE OF THESE OPTIONS FAIL SILENTLY WHEN WRONG, which is why the
 * configuration gets asserted at all rather than being left to the live run:
 *
 *   - a tool name without the `mcp__forge__` prefix is simply never callable,
 *     and nobody is told why;
 *   - `allowedTools` alone does not remove the built-ins, so the jail would be
 *     bypassable by the Write tool forge thought it had taken away;
 *   - a bare `systemPrompt` string REPLACES Claude Code's own instead of
 *     appending to it, which reads fine and quietly strips the harness's
 *     knowledge of its own tools.
 *
 * None of them would show up as an error. All three would show up as a worse
 * game, weeks later, with no way to tell why.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    DEFAULT_TOOL_TIMEOUT_MS,
    MCP_TOOL_NAMES,
    SERVER_NAME,
    loadSdk,
    loadZod,
    runClaudeViaSdk,
    runSdkQuery,
    sdkOptions,
    toolSchemas,
} from '../../forge/agent-sdk.js';
import { mapTerminalMessage } from '../../forge/sdk-result.js';
import { DEFAULT_BUILD_TIMEOUT_MS, SYSTEM_PROMPT_PATH, notRepairable } from '../../forge/exec.js';
import {
    DESCRIBE_GAME,
    DESCRIBE_MILESTONE,
    STUDIO_TOOL_NAMES,
    TOOL_NAMES,
} from '../../forge/tools.js';

import * as fakeSdk from './fake-sdk.mjs';
import { z as fakeZ } from './fake-zod.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FAKE_SDK_PATH = join(HERE, 'fake-sdk.mjs');
const FAKE_ZOD_PATH = join(HERE, 'fake-zod.mjs');

function scratchGame() {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'retroforge-sdk-')));
    test.after(() => rmSync(root, { recursive: true, force: true }));
    const gameDir = join(root, 'games', 'a-game');
    const common = join(root, 'templates', 'common');
    mkdirSync(join(gameDir, 'source'), { recursive: true });
    mkdirSync(common, { recursive: true });
    writeFileSync(join(gameDir, 'source', 'main.c'), 'int main(void){return 0;}\n');
    writeFileSync(join(common, 'sprite.h'), 'void sprite_integrate(void);\n');
    return { root, gameDir, common };
}

const PARAGRAPH =
    'Two hungry sharks patrol a narrow pool while the ball between them refuses to slow down. '
    + 'Slide your shark to keep the rally alive, and slip the ball past the far side to score.';

async function runFake({ gameDir, common, script, result,
    runBuild = () => ({ ok: true, output: 'ok' }), buildBudget = 4, model = null,
    art = null }) {
    fakeSdk.reset();
    const before = { script: process.env.FORGE_FAKE_SCRIPT, result: process.env.FORGE_FAKE_RESULT };
    if (script) process.env.FORGE_FAKE_SCRIPT = JSON.stringify(script);
    if (result) process.env.FORGE_FAKE_RESULT = JSON.stringify(result);
    try {
        return await runSdkQuery({
            sdk: fakeSdk,
            zod: { z: fakeZ },
            gameDir,
            instructions: 'make it sharks',
            systemPrompt: '# Role\nYou forge Wii games.',
            readRoots: common ? [common] : [],
            runBuild,
            buildBudget,
            art,
            maxUsd: 9,
            model,
        });
    } finally {
        for (const [key, value] of [['FORGE_FAKE_SCRIPT', before.script], ['FORGE_FAKE_RESULT', before.result]]) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    }
}

/* ------------------------------------------------------------------ options */

test('the allowlist is spelled with the names the server actually registers', async () => {
    /*
     * FINDING 2, in both directions. The published API reference shows a bare
     * tool name in allowedTools; the wire name is `mcp__<server>__<tool>`. A
     * bare name does not error -- the tool just never appears -- so this
     * compares the allowlist against the names the fake SDK saw registered
     * rather than against a second hand-written list, which would desync with
     * the first rename.
     */
    const { gameDir, common } = scratchGame();
    await runFake({ gameDir, common });

    const registered = fakeSdk.captured.toolDefs.map((t) => t.name);
    assert.deepEqual(registered.sort(), [...TOOL_NAMES].sort(), 'not every tool was registered');

    const expected = registered.map((name) => `mcp__${SERVER_NAME}__${name}`).sort();
    assert.deepEqual([...fakeSdk.captured.options.allowedTools].sort(), expected);
    for (const name of fakeSdk.captured.options.allowedTools) {
        assert.match(name, /^mcp__forge__/, `${name} is missing the server prefix`);
    }
    assert.deepEqual([...MCP_TOOL_NAMES].sort(), expected);
});

test('the built-ins are removed and the permission mode denies by default', async () => {
    /*
     * All three, because allowedTools alone is not sufficient: unlisted tools
     * still exist, and a call needing approval falls through to the permission
     * mode. Any one of these missing leaves the agent a way around the jail.
     */
    const { gameDir, common } = scratchGame();
    await runFake({ gameDir, common });
    const options = fakeSdk.captured.options;

    assert.deepEqual(options.tools, [], 'the built-in tools were not removed');
    assert.equal(options.permissionMode, 'dontAsk');
    assert.equal(options.strictMcpConfig, true, "this machine's other MCP servers were not excluded");
    assert.deepEqual(options.settingSources, [], 'personal CLAUDE.md files would be loaded');
    assert.deepEqual(options.skills, [], 'omitting skills is not skills-off');
});

test('the system prompt is APPENDED to Claude Code\'s, never substituted for it', () => {
    /*
     * The mistake Prompt 17 rejected, in its SDK spelling. A bare string reads
     * perfectly well and silently discards everything the harness knows about
     * using its own tools.
     */
    const options = sdkOptions({
        server: {}, systemPrompt: '# Role\nforge games', gameDir: '/games/x', maxUsd: 5,
    });
    assert.equal(typeof options.systemPrompt, 'object',
        'a bare string REPLACES the preset instead of appending to it');
    assert.equal(options.systemPrompt.type, 'preset');
    assert.equal(options.systemPrompt.preset, 'claude_code');
    assert.match(options.systemPrompt.append, /forge games/);
});

test('the budget, the working directory and the model are passed as given', () => {
    const withModel = sdkOptions({
        server: {}, systemPrompt: 'x', gameDir: '/games/x', maxUsd: 12, model: 'claude-opus-5',
    });
    assert.equal(withModel.maxBudgetUsd, 12);
    assert.equal(withModel.cwd, '/games/x');
    assert.equal(withModel.model, 'claude-opus-5');

    /* Absent rather than null, so the SDK uses the account's own default
     * exactly as `claude -p` does with no --model. */
    const without = sdkOptions({ server: {}, systemPrompt: 'x', gameDir: '/g', maxUsd: 5 });
    assert.ok(!('model' in without), 'a null model must not be sent as a model');
});

test('the tool server outlives a first build, and its tools are never deferred', async () => {
    /*
     * A compile is ~20s, but the first in a session may also build the 607 MB
     * toolchain image. The SDK's default tool timeout is effectively unbounded,
     * so this is insulation against an inherited MCP_TOOL_TIMEOUT -- which the
     * per-server value overrides.
     *
     * alwaysLoad matters for a different reason: without it these six can be
     * deferred behind tool search, and the agent has to go looking for the one
     * that ends the run.
     */
    const { gameDir, common } = scratchGame();
    await runFake({ gameDir, common });
    const server = fakeSdk.captured.serverOptions;

    assert.equal(server.name, SERVER_NAME);
    assert.equal(server.alwaysLoad, true);
    assert.ok(server.timeout > DEFAULT_BUILD_TIMEOUT_MS,
        `tool timeout ${server.timeout}ms must outlast a ${DEFAULT_BUILD_TIMEOUT_MS}ms build`);
    assert.equal(server.timeout, DEFAULT_TOOL_TIMEOUT_MS);
});

/* ------------------------------------------------------- driving the session */

test('the session drives the real tools: a write lands, done writes description.md', async () => {
    const { gameDir, common } = scratchGame();
    const builds = [];
    const result = await runFake({
        gameDir,
        common,
        runBuild: () => { builds.push(1); return { ok: true, output: 'linking ... a-game.elf' }; },
        script: [
            { tool: 'list_files', args: {} },
            { tool: 'read_file', args: { path: '../../templates/common/sprite.h' } },
            { tool: 'write_file', args: { path: 'source/shark.c', content: '/* sharks */\n' } },
            { tool: 'run_build', args: {} },
            { tool: 'done', args: { description: PARAGRAPH } },
        ],
    });

    assert.equal(readFileSync(join(gameDir, 'source', 'shark.c'), 'utf8'), '/* sharks */\n');
    assert.equal(readFileSync(join(gameDir, 'description.md'), 'utf8'), `${PARAGRAPH}\n`);
    assert.equal(builds.length, 1, 'run_build did not reach the injected builder');

    assert.deepEqual(result.toolCalls.map((c) => c.tool),
        ['list_files', 'read_file', 'write_file', 'run_build', 'done']);
    assert.deepEqual(result.agentState, { builds: 1, lastBuildOk: true, done: true, writes: 1 });
});

test('a refused tool call is recorded and does not end the session', async () => {
    /* The agent must be able to read the refusal and try something else; a
     * JailError escaping as an exception would kill a paid run outright. */
    const { gameDir, common } = scratchGame();
    const result = await runFake({
        gameDir,
        common,
        script: [
            { tool: 'write_file', args: { path: '../../templates/common/sprite.h', content: 'OWNED\n' } },
            { tool: 'write_file', args: { path: 'source/ok.c', content: 'fine\n' } },
            { tool: 'done', args: { description: PARAGRAPH } },
        ],
    });

    assert.equal(readFileSync(join(common, 'sprite.h'), 'utf8'), 'void sprite_integrate(void);\n');
    assert.deepEqual(result.toolCalls.map((c) => c.ok), [false, true, true]);
    assert.match(fakeSdk.captured.calls[0].text, /outside/);
    assert.equal(result.agentState.done, true, 'the session should have carried on');
});

test('the instructions are what gets sent as the prompt', async () => {
    const { gameDir, common } = scratchGame();
    await runFake({ gameDir, common });
    assert.equal(fakeSdk.captured.prompt, 'make it sharks');
});

test('a tool whose schema will not convert refuses to start, before any spend', async () => {
    /*
     * The SDK drops such a tool from the list and emits a process warning --
     * nothing else. Losing `done` would mean an agent that can never finish;
     * losing `write_file`, one that can never work. Either would read as a
     * mysteriously bad model, and the bill would arrive regardless.
     */
    const { gameDir } = scratchGame();
    let queried = false;
    const brokenSdk = {
        tool: fakeSdk.tool,
        createSdkMcpServer(options) {
            process.emitWarning(
                `tool "done" has an unconvertible input schema`,
                { code: 'CLAUDE_SDK_MCP_TOOL_SCHEMA_UNCONVERTIBLE' },
            );
            return { type: 'sdk', name: options.name };
        },
        // eslint-disable-next-line require-yield
        async *query() { queried = true; },
    };

    await assert.rejects(
        () => runSdkQuery({
            sdk: brokenSdk,
            zod: { z: fakeZ },
            gameDir,
            instructions: 'x',
            systemPrompt: 'x',
            runBuild: () => ({ ok: true, output: '' }),
            buildBudget: 4,
        }),
        (error) => {
            assert.match(error.message, /could not convert the schema/);
            assert.match(error.message, /done/, 'the message must name the tool that was dropped');
            return true;
        },
    );
    assert.equal(queried, false, 'it must refuse BEFORE the query spends anything');
});

/* ------------------------------------------------------------ result mapping */

test('a successful result maps onto every field of the contract', () => {
    const mapped = mapTerminalMessage({
        terminal: {
            type: 'result',
            subtype: 'success',
            is_error: false,
            result: 'the sharks are in',
            num_turns: 23,
            total_cost_usd: 4.0712,
            session_id: 'abc-123',
            permission_denials: [{ tool_name: 'Bash' }],
            terminal_reason: 'completed',
        },
        toolCalls: [{ tool: 'done', detail: '31 words', ok: true }],
        state: { builds: 2, lastBuildOk: true, done: true, writes: 9 },
        stderr: 'some noise\n',
    });

    assert.equal(mapped.exitCode, 0);
    assert.equal(mapped.text, 'the sharks are in');
    assert.equal(mapped.costUsd, 4.0712);
    assert.equal(mapped.turns, 23);
    assert.equal(mapped.sessionId, 'abc-123');
    assert.equal(mapped.isError, false);
    assert.equal(mapped.notRepairable, null);
    assert.equal(mapped.permissionDenials.length, 1);
    assert.equal(mapped.stderr, 'some noise\n');
    assert.equal(mapped.toolCalls.length, 1);
    assert.deepEqual(mapped.agentState, { builds: 2, lastBuildOk: true, done: true, writes: 9 });
    assert.equal(JSON.parse(mapped.raw).session_id, 'abc-123');

    /* The numbers must be numbers, not undefined read as falsy -- a cost field
     * that silently reads undefined logs every run as having cost nothing. */
    for (const field of ['costUsd', 'turns']) {
        assert.equal(typeof mapped[field], 'number', `${field} did not survive the mapping`);
    }
});

test('an error subtype takes its text from `errors`, not from the absent `result`', () => {
    /*
     * The error variants have no `result` field at all. The headless path reads
     * `.result ?? stdout` and therefore dumps the raw JSON blob into the log
     * for exactly these subtypes -- a known defect, and the reason this is
     * asserted rather than assumed.
     */
    const mapped = mapTerminalMessage({
        terminal: {
            type: 'result',
            subtype: 'error_during_execution',
            is_error: true,
            errors: ['upstream connect error', 'retrying failed'],
            num_turns: 3,
            total_cost_usd: 0.31,
            session_id: 's',
        },
    });
    assert.equal(mapped.text, 'upstream connect error\nretrying failed');
    assert.ok(!mapped.text.includes('{'), 'a JSON blob leaked into the text');
    assert.equal(mapped.isError, true);
    assert.equal(mapped.exitCode, 1);
});

test('a budget or turn ceiling is non-repairable FROM THE TYPE, with no prose to match', () => {
    /*
     * THE POINT OF THIS WHOLE PATH, tested the only way that proves it: the
     * error text deliberately contains none of the words the headless
     * denylist looks for -- no "limit", no "budget", no "credit". Prompt 18's
     * regex would see nothing here. The typed subtype still stops the run.
     */
    for (const subtype of ['error_max_budget_usd', 'error_max_turns']) {
        const mapped = mapTerminalMessage({
            terminal: {
                type: 'result', subtype, is_error: true,
                errors: ['Internal error 500 from upstream'],
                num_turns: 14, total_cost_usd: 5.17, session_id: 's',
            },
        });
        assert.ok(mapped.notRepairable, `${subtype} should have been fatal`);
        assert.match(mapped.notRepairable, new RegExp(subtype));

        const reason = notRepairable(mapped);
        assert.ok(reason, `notRepairable() missed ${subtype}`);

        /* Prove the prose path could NOT have caught it: $5.17 over 14 turns
         * also defeats the structural test, which needs a zero spend. */
        const blind = { ...mapped, notRepairable: null };
        assert.equal(notRepairable(blind), null,
            'the premise fails: this case was catchable without the typed field');
    }
});

test('a usage limit arrives as a terminal_reason, which is the wording-proof form', () => {
    /*
     * The condition that burned three live runs in Prompts 16-18. There it was
     * a sentence that changed between runs ("weekly limit", then "session
     * limit"); here it is an enum value.
     */
    const mapped = mapTerminalMessage({
        terminal: {
            type: 'result', subtype: 'error_during_execution', is_error: true,
            terminal_reason: 'blocking_limit', errors: ['stopped'],
            num_turns: 28, total_cost_usd: 3.65, session_id: 's',
        },
    });
    assert.match(mapped.notRepairable, /usage limit/);
    assert.ok(notRepairable(mapped));
});

test('an ordinary execution error stays REPAIRABLE -- the negative control', () => {
    /*
     * Without this, a mapping that marked everything non-repairable would pass
     * the two tests above and silently delete forge's repair loop.
     */
    const mapped = mapTerminalMessage({
        terminal: {
            type: 'result', subtype: 'error_during_execution', is_error: true,
            terminal_reason: 'api_error', errors: ['transient upstream failure'],
            num_turns: 6, total_cost_usd: 1.2, session_id: 's',
        },
    });
    assert.equal(mapped.notRepairable, null, 'a transient failure must still be retried');
    assert.equal(notRepairable(mapped), null);
});

test('a session that returns no result at all is a failure, not an empty success', () => {
    /* An empty success would let forge build and package the untouched
     * template and report it as the game that was asked for. */
    const mapped = mapTerminalMessage({ terminal: null, state: { builds: 0, lastBuildOk: false, done: false, writes: 0 } });
    assert.equal(mapped.isError, true);
    assert.equal(mapped.exitCode, -1);
    assert.equal(mapped.costUsd, null);
    assert.ok(notRepairable(mapped));
    assert.equal(mapped.agentState.done, false);
});

/* ------------------------------------------------------- missing dependencies */

test('a missing package explains itself and names --headless', async () => {
    /* CI has no install step and this machine may have no key. The fallback is
     * one flag, so the error has to say which flag. */
    for (const load of [loadSdk, loadZod]) {
        await assert.rejects(
            () => load({ specifier: 'this-package-does-not-exist-anywhere' }),
            (error) => {
                assert.match(error.message, /--headless/);
                assert.match(error.message, /could not be loaded/);
                return true;
            },
        );
    }
});

/* ------------------------------------------------- the real package, if present */

test('the REAL SDK converts every schema forge declares', async (t) => {
    /*
     * The one thing the fake zod is structurally blind to: a schema the SDK
     * cannot turn into JSON Schema is dropped from the tool list with only a
     * process warning. `run_build: {}` -- an empty shape -- is the obvious
     * candidate. Skipped where the packages are absent so CI stays
     * install-free, and run wherever they are, which is any machine that can
     * actually use this path.
     */
    let sdk;
    let zod;
    try {
        sdk = await loadSdk();
        zod = await loadZod();
    } catch (error) {
        t.skip(`the SDK or zod is not installed here: ${error.message.split('\n')[0]}`);
        return;
    }

    const z = zod.z ?? zod;

    /*
     * BOTH PIPELINES' SCHEMAS, since Prompt 34. Checking only the game set
     * would have left the studio set's two additions unconverted by anything:
     * record_note, and done's boolean acceptance verdict, which only exists
     * when the describe contract supplies it. The verdict is the one that
     * matters -- if the SDK dropped done, a studio session could never finish.
     */
    const pipelines = [
        { label: 'game', names: TOOL_NAMES, describe: DESCRIBE_GAME },
        { label: 'studio', names: STUDIO_TOOL_NAMES, describe: DESCRIBE_MILESTONE },
    ];

    /*
     * The anti-vacuity check, FIRST. A field that is absent converts perfectly,
     * so "the SDK accepted the studio schemas" proves nothing unless the studio
     * done schema really carries the extra argument.
     */
    const studioDone = toolSchemas(z, { describe: DESCRIBE_MILESTONE }).done;
    assert.ok(studioDone.acceptance_met, 'the studio done schema has no acceptance_met to convert');
    assert.equal(
        toolSchemas(z, { describe: DESCRIBE_GAME }).done.acceptance_met,
        undefined,
        'the game done schema must not carry a field nothing reads',
    );

    for (const { label, names, describe } of pipelines) {
        const warnings = [];
        const onWarning = (w) => { if (w?.code === 'CLAUDE_SDK_MCP_TOOL_SCHEMA_UNCONVERTIBLE') warnings.push(w.message); };
        process.on('warning', onWarning);
        try {
            const schemas = toolSchemas(z, { describe });
            const tools = names.map((name) => sdk.tool(name, `the ${name} tool`, schemas[name], async () => ({
                content: [{ type: 'text', text: 'ok' }],
            })));
            sdk.createSdkMcpServer({ name: SERVER_NAME, version: '1.0.0', tools, alwaysLoad: true });
            await new Promise((resolve) => setImmediate(resolve));
        } finally {
            process.off('warning', onWarning);
        }

        assert.deepEqual(
            warnings, [],
            `the real SDK refused one of forge's ${label} schemas`,
        );
    }
});

test('the art engine reaches the tools, not just runSdkQuery', async () => {
    /*
     * THE WIRING TEST. runSdkQuery took an `art` option and dropped it on
     * the floor: it was never passed to createTools, so request_art refused
     * on every real run while every unit test -- which hands createTools the
     * engine directly -- stayed green. Only a full forge run found it.
     *
     * Asserting through the tool, rather than on an internal, because what
     * matters is that the agent can actually use it.
     */
    const asked = [];
    const art = {
        generate(request) {
            asked.push(request.name);
            return {
                path: `${request.gameDir}/data/${request.name}.png`,
                symbol: `${request.name}_png`,
                header: `${request.name}_png.h`,
                provider: 'procedural',
                fellBack: false,
                reason: null,
            };
        },
    };

    const { gameDir, common } = scratchGame();
    const result = await runFake({
        gameDir,
        common,
        art,
        script: [
            { tool: 'request_art', args: { name: 'diver', kind: 'creature', width: 32, height: 32, description: 'a diver' } },
            { tool: 'done', args: { description: 'A diver drifts through a lightless trench while jellyfish pulse past. Keep the lamp burning and climb back before the air runs out. Twelve depths and a best time on the SD card.' } },
        ],
    });

    assert.deepEqual(asked, ['diver'], 'request_art never reached the art engine');
    assert.ok(!result.isError, 'the session failed');
});

/* --------------------------------------------------- the worker, end to end */

test('the worker round trip returns the contract through a real process', () => {
    /*
     * The seam the in-process tests cannot see: spawn, request file, tool
     * execution in the child, reply file, parse. Driven by the fakes on disk,
     * so it needs no package and no credential and still exercises the real
     * process boundary and the real jail.
     *
     * run_build is left out of the script on purpose -- in the worker it is the
     * real toolchain/build.sh, which wants Docker. Its own behaviour is covered
     * in tools.test.js against an injected builder.
     */
    const { root, gameDir, common } = scratchGame();

    const result = runClaudeViaSdk({
        cwd: gameDir,
        instructions: 'make the paddles sharks',
        repoRoot: root,
        readRoots: [common],
        buildBudget: 4,
        systemPromptPath: SYSTEM_PROMPT_PATH,
        env: {
            ...process.env,
            FORGE_SDK_MODULE: FAKE_SDK_PATH,
            FORGE_ZOD_MODULE: FAKE_ZOD_PATH,
            FORGE_FAKE_SCRIPT: JSON.stringify([
                { tool: 'write_file', args: { path: 'source/shark.c', content: '/* sharks */\n' } },
                { tool: 'write_file', args: { path: '/etc/passwd', content: 'OWNED\n' } },
                { tool: 'done', args: { description: PARAGRAPH } },
            ]),
        },
    });

    /* The work really happened, in the child, inside the jail. */
    assert.equal(readFileSync(join(gameDir, 'source', 'shark.c'), 'utf8'), '/* sharks */\n');
    assert.equal(readFileSync(join(gameDir, 'description.md'), 'utf8'), `${PARAGRAPH}\n`);

    /* And the contract survived the trip. */
    assert.equal(result.exitCode, 0);
    assert.equal(result.isError, false);
    assert.equal(result.costUsd, 0.42);
    assert.equal(result.turns, 7);
    assert.equal(result.sessionId, 'fake-session');
    assert.equal(result.notRepairable, null);
    assert.deepEqual(result.toolCalls.map((c) => c.ok), [true, false, true]);
    assert.equal(result.agentState.done, true);
    assert.equal(result.agentState.writes, 1, 'the refused write must not count');

    /* The log needs something in place of a command line. */
    assert.match(result.argv.join(' '), /^agent-sdk /);
    assert.match(result.argv.join(' '), /mcp__forge__done/);
    assert.match(result.argv.join(' '), /bytes of instructions/);
});

test('the worker reports a missing dependency as forge\'s own failure', () => {
    /* Not as a node stack trace: the actionable half is "re-run with
     * --headless", and that has to survive the process boundary. */
    const { root, gameDir } = scratchGame();
    assert.throws(
        () => runClaudeViaSdk({
            cwd: gameDir,
            instructions: 'x',
            repoRoot: root,
            buildBudget: 4,
            systemPromptPath: SYSTEM_PROMPT_PATH,
            env: { ...process.env, FORGE_SDK_MODULE: '/nonexistent/sdk.mjs', FORGE_ZOD_MODULE: FAKE_ZOD_PATH },
        }),
        (error) => {
            assert.match(error.message, /--headless/);
            return true;
        },
    );
    assert.ok(!existsSync(join(gameDir, 'description.md')));
});
