/*
 * forge/providers/openai.js -- the one tool loop forge owns.
 *
 * The Anthropic paths DRIVE an agent that brings its own loop. There is no
 * OpenAI equivalent, so forge runs the loop itself -- which means the things
 * Claude Code was doing for us are now forge's bugs to have. This file is
 * mostly about those:
 *
 *   - a tool result must get back to the model under its own `call_id`, or the
 *     conversation desynchronises and the model answers the wrong question;
 *   - the loop must END -- on `done`, on a turn ceiling, on an incomplete
 *     response -- because nothing else will stop it;
 *   - `costUsd` must be null rather than 0, because OpenAI reports no money
 *     and `forge/usage.js` already distinguishes "not measured" from "free";
 *   - the result must satisfy the SAME fourteen-field contract, or run.js
 *     silently treats a failure as a success.
 *
 * The transport is injected, so every one of those is exercised with no
 * package, no key and no network -- the rule forge/art-providers.js set for
 * this repo. The real tool HANDLERS are used throughout, not stubs: a loop
 * tested against fake tools would prove nothing about "identical tool-loop
 * behaviour".
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    DEFAULT_MAX_TURNS,
    OPENAI_WORKER_PATH,
    OpenaiProviderError,
    createOpenaiProvider,
    mapUsage,
    runOpenaiAgent,
    runOpenaiViaWorker,
    toolsFor,
} from '../../forge/providers/openai.js';
import { TOOL_NAMES } from '../../forge/tools.js';
import { templateRootFor } from '../../forge/game-json.js';

/** A game directory, cleaned up after. */
function scratch(t) {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-openai-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    mkdirSync(join(dir, 'source'), { recursive: true });
    return dir;
}

/** A reply in the Responses API's shape. */
const reply = (output, extra = {}) => ({
    status: 200,
    json: async () => ({
        id: 'resp_x', status: 'completed', output, ...extra,
    }),
});

const call = (name, args, id = 'c1') => ({
    type: 'function_call', name, call_id: id, arguments: JSON.stringify(args),
});
const message = (text) => ({
    type: 'message', content: [{ type: 'output_text', text }],
});

/** A transport that answers a scripted list of replies, recording requests. */
function scripted(replies) {
    const sent = [];
    const impl = async (url, options) => {
        sent.push({ url, body: JSON.parse(options.body), headers: options.headers });
        const next = replies[sent.length - 1];
        if (!next) {
            throw new Error(`the script ran out after ${sent.length} requests`);
        }
        return typeof next === 'function' ? next() : next;
    };
    impl.sent = sent;
    return impl;
}

const LONG = 'word '.repeat(80);

/* ------------------------------------------------------------- the loop */

test('a tool call runs forge\'s REAL handler and goes back under its call_id', async (t) => {
    /*
     * The `call_id` is what pairs a result with its request. Getting it wrong
     * does not error -- the model simply answers as though the tool had never
     * run, which reads as a confused model rather than a broken loop.
     */
    const dir = scratch(t);
    const transport = scripted([
        reply([call('write_file', { path: 'source/main.c', content: 'int main(){}' }, 'call_42')]),
        reply([call('done', { description: LONG }, 'call_43')]),
    ]);

    const result = await runOpenaiAgent({
        instructions: 'make a game', systemPrompt: 'you are forge', gameDir: dir,
        model: 'gpt-6.1-sol', apiKey: 'sk-test', transport,
        runBuild: () => ({ ok: true, output: 'built' }), buildBudget: 4,
    });

    /* The real handler ran: the file is on disk. */
    assert.equal(readFileSync(join(dir, 'source/main.c'), 'utf8'), 'int main(){}');
    assert.equal(result.agentState.writes, 1);
    assert.equal(result.agentState.done, true);

    /* The second request carried the output, keyed to the FIRST call's id. */
    const second = transport.sent[1].body.input;
    const output = second.find((item) => item?.type === 'function_call_output');
    assert.ok(output, 'no function_call_output was sent back');
    assert.equal(output.call_id, 'call_42');
    assert.match(output.output, /source\/main\.c/);
});

test('the loop ends on done, and does not spend another turn', async (t) => {
    const dir = scratch(t);
    const transport = scripted([
        reply([call('done', { description: LONG })]),
        /* If the loop asked again, the script would throw. */
    ]);
    const result = await runOpenaiAgent({
        instructions: 'go', systemPrompt: 'p', gameDir: dir,
        model: 'm', apiKey: 'k', transport,
    });
    assert.equal(result.turns, 1);
    assert.equal(result.isError, false);
    assert.equal(result.exitCode, 0);
    assert.equal(transport.sent.length, 1, 'it asked again after done');
});

test('the loop ends on prose with no tool calls', async (t) => {
    const dir = scratch(t);
    const transport = scripted([reply([message('I have finished.')])]);
    const result = await runOpenaiAgent({
        instructions: 'go', systemPrompt: 'p', gameDir: dir,
        model: 'm', apiKey: 'k', transport,
    });
    assert.equal(result.text, 'I have finished.');
    assert.equal(result.isError, false);
});

test('a REFUSAL is carried through as the result text, not silently dropped', async (t) => {
    const dir = scratch(t);
    const transport = scripted([reply([{
        type: 'message', content: [{ type: 'refusal', refusal: 'I will not do that.' }],
    }])]);
    const result = await runOpenaiAgent({
        instructions: 'go', systemPrompt: 'p', gameDir: dir,
        model: 'm', apiKey: 'k', transport,
    });
    assert.equal(result.text, 'I will not do that.');
});

test('THE TURN CEILING STOPS IT, because nothing else will', async (t) => {
    /*
     * This is the ceiling that stands in for --max-budget-usd. Claude Code
     * enforces a dollar limit; forge cannot here, because OpenAI reports no
     * cost and this repo keeps no price table. So a model that keeps calling
     * tools forever is bounded by turns or not at all.
     */
    const dir = scratch(t);
    const forever = Array.from({ length: 10 }, () => () => reply([
        call('list_files', {}),
    ]));
    const transport = scripted(forever);

    const result = await runOpenaiAgent({
        instructions: 'go', systemPrompt: 'p', gameDir: dir,
        model: 'm', apiKey: 'k', transport, maxTurns: 3,
    });

    assert.equal(result.turns, 3);
    assert.equal(transport.sent.length, 3, 'it went past the ceiling');
    assert.equal(result.isError, true);
    assert.equal(result.exitCode, 1);
    /* The SAME typed reason the SDK path reports for a turn ceiling, so
     * notRepairable() treats it identically rather than needing a new entry. */
    assert.match(result.notRepairable, /ran out of turns/);
    assert.match(result.text, /all 3 turns without calling done/);
});

test('an incomplete response stops the run with its own reason', async (t) => {
    const dir = scratch(t);
    const transport = scripted([{
        status: 200,
        json: async () => ({
            id: 'r', status: 'incomplete',
            incomplete_details: { reason: 'max_output_tokens' },
            usage: { input_tokens: 5, output_tokens: 1 },
        }),
    }]);
    const result = await runOpenaiAgent({
        instructions: 'go', systemPrompt: 'p', gameDir: dir,
        model: 'm', apiKey: 'k', transport,
    });
    assert.equal(result.isError, true);
    assert.match(result.text, /stopped early: max_output_tokens/);
    /* Tokens from a run that failed are still tokens somebody paid for. */
    assert.equal(result.tokens, 6);
});

/* ------------------------------------------------------- what it reports */

test('costUsd is NULL, not zero -- OpenAI reports no money', async (t) => {
    /*
     * forge/usage.js already draws this distinction: "null means not measured,
     * zero means measured as zero". Reporting 0 would make every OpenAI run
     * look free, and the instance spend cap sums exactly this field.
     */
    const dir = scratch(t);
    const transport = scripted([reply([message('done')], {
        usage: { input_tokens: 1000, output_tokens: 200 },
    })]);
    const result = await runOpenaiAgent({
        instructions: 'go', systemPrompt: 'p', gameDir: dir,
        model: 'm', apiKey: 'k', transport,
    });
    assert.equal(result.costUsd, null);
    assert.notEqual(result.costUsd, 0);
    /* And tokens ARE measured, so the meter has something true to show. */
    assert.equal(result.tokens, 1200);
});

test('tokens are summed across turns, cached prompt tokens included', async (t) => {
    const dir = scratch(t);
    const transport = scripted([
        reply([call('list_files', {})], {
            usage: {
                input_tokens: 100, output_tokens: 10,
                input_tokens_details: { cached_tokens: 90 },
            },
        }),
        reply([message('ok')], { usage: { input_tokens: 200, output_tokens: 20 } }),
    ]);
    const result = await runOpenaiAgent({
        instructions: 'go', systemPrompt: 'p', gameDir: dir,
        model: 'm', apiKey: 'k', transport,
    });
    /* 100+10+90 then 200+20. The cached bucket is counted, because Anthropic's
     * equivalent is -- otherwise "tokens" would mean two different things. */
    assert.equal(result.tokens, 420);
    assert.equal(result.turns, 2);
});

test('mapUsage reads named fields and cannot be poisoned by an object', () => {
    assert.deepEqual(mapUsage({ input_tokens: 3, output_tokens: 4 }),
        { input_tokens: 3, output_tokens: 4 });
    assert.deepEqual(
        mapUsage({ input_tokens: 1, input_tokens_details: { cached_tokens: 9 } }),
        { input_tokens: 1, cache_read_input_tokens: 9 },
    );
    /* `input_tokens_details` is an OBJECT. Anything that summed values blindly
     * would turn the total into NaN -- forge/usage.js's own lesson. */
    assert.deepEqual(mapUsage({ input_tokens: 1, output_tokens_details: { reasoning_tokens: 5 } }),
        { input_tokens: 1 });
    /* Non-integers contribute nothing rather than corrupting the sum. */
    assert.deepEqual(mapUsage({ input_tokens: 1.5, output_tokens: -2 }), null);
    assert.equal(mapUsage(null), null);
    assert.equal(mapUsage('lots'), null);
});

test('the contract has the same fourteen fields as the other paths', async (t) => {
    const dir = scratch(t);
    const transport = scripted([reply([message('ok')])]);
    const result = await runOpenaiAgent({
        instructions: 'go', systemPrompt: 'p', gameDir: dir,
        model: 'm', apiKey: 'k', transport,
    });
    assert.deepEqual(Object.keys(result).sort(), [
        'agentState', 'argv', 'costUsd', 'exitCode', 'isError', 'notRepairable',
        'permissionDenials', 'raw', 'sessionId', 'stderr', 'text', 'tokens',
        'toolCalls', 'turns',
    ]);
    assert.equal(result.sessionId, 'resp_x');
});

/* ------------------------------------------------------- the HTTP refusals */

test('each HTTP status gets the right blame', async (t) => {
    const dir = scratch(t);
    const cases = [
        [401, /rejected the API key/, false],
        [403, /rejected the API key/, false],
        [429, /rate-limited/, true],
        [500, /unavailable/, true],
        [503, /unavailable/, true],
    ];
    for (const [status, expected, retryable] of cases) {
        await assert.rejects(() => runOpenaiAgent({
            instructions: 'go', systemPrompt: 'p', gameDir: dir,
            model: 'm', apiKey: 'k',
            transport: async () => ({ status, json: async () => ({}) }),
        }), (error) => {
            assert.ok(error instanceof OpenaiProviderError, `${status}`);
            assert.match(error.message, expected, `${status}`);
            assert.equal(error.retryable, retryable, `${status} retryable`);
            return true;
        }, String(status));
    }
});

test('a 400 blames THIS code, not the key', async (t) => {
    /*
     * The same discrimination server/byok.js measured for Anthropic: every bad
     * key shape answers 401, so a 400 means the request was wrong -- most
     * likely a retired model id. Telling somebody their key is bad when the
     * model was renamed sends them to regenerate a working credential.
     */
    const dir = scratch(t);
    await assert.rejects(() => runOpenaiAgent({
        instructions: 'go', systemPrompt: 'p', gameDir: dir,
        model: 'gpt-retired', apiKey: 'k',
        transport: async () => ({
            status: 400,
            json: async () => ({ error: { message: 'unknown model' } }),
        }),
    }), (error) => {
        assert.match(error.message, /forge's bug, not the key's/);
        assert.match(error.message, /retired model id/);
        assert.match(error.message, /unknown model/);
        return true;
    });
});

test('a missing model or key is refused before any request', async (t) => {
    const dir = scratch(t);
    let called = false;
    const transport = async () => { called = true; return reply([]); };

    await assert.rejects(() => runOpenaiAgent({
        instructions: 'g', systemPrompt: 'p', gameDir: dir, apiKey: 'k', transport,
    }), /no model was given/);
    await assert.rejects(() => runOpenaiAgent({
        instructions: 'g', systemPrompt: 'p', gameDir: dir, model: 'm', transport,
    }), /no API key was given/);
    assert.equal(called, false, 'it opened a socket without a key');
});

/* ----------------------------------------------- the request it builds */

test('the key is a Bearer header and store is false', async (t) => {
    const dir = scratch(t);
    const transport = scripted([reply([message('ok')])]);
    await runOpenaiAgent({
        instructions: 'go', systemPrompt: 'the system prompt', gameDir: dir,
        model: 'gpt-6.1-sol', apiKey: 'sk-secret', transport,
    });
    const { body, headers, url } = transport.sent[0];
    assert.equal(url, 'https://api.openai.com/v1/responses');
    assert.equal(headers.Authorization, 'Bearer sk-secret');
    /*
     * `store: false` keeps a forge run's source out of somebody else's
     * retention window -- forge already has the transcript in its own log.
     */
    assert.equal(body.store, false);
    assert.equal(body.model, 'gpt-6.1-sol');
    assert.equal(body.reasoning.effort, 'high');
    /* The system prompt goes in as a developer message, and the instructions
     * as the user turn. */
    assert.deepEqual(body.input[0], { role: 'developer', content: 'the system prompt' });
    assert.equal(body.input[1].role, 'user');
});

test('every forge tool is offered, and strict only where it is honest', () => {
    const tools = toolsFor();
    assert.deepEqual(tools.map((tool) => tool.name), [...TOOL_NAMES]);

    /*
     * OpenAI's strict mode requires every property in `required`.
     * `list_files`'s `path` is optional by design, so strict there makes the
     * API reject the whole request; strict nowhere loses validation on the
     * tools that could have it.
     */
    const listFiles = tools.find((tool) => tool.name === 'list_files');
    assert.equal(listFiles.strict, false, 'strict on a tool with an optional argument');
    const writeFile = tools.find((tool) => tool.name === 'write_file');
    assert.equal(writeFile.strict, true, 'write_file could be strict and is not');
    /* Not vacuous in either direction. */
    assert.ok(tools.some((tool) => tool.strict === true));
    assert.ok(tools.some((tool) => tool.strict === false));
});

/* ------------------------------------------------- the tools' own refusals */

test('a jailed write is refused and the run CONTINUES', async (t) => {
    /*
     * The same behaviour the SDK path has, and it comes free from using the
     * real handlers: `tools.js`'s `guarded()` turns a jail refusal into a tool
     * error the model can read rather than an exception that kills the run.
     */
    const dir = scratch(t);
    const transport = scripted([
        reply([call('write_file', { path: '../../etc/passwd', content: 'x' })]),
        reply([call('done', { description: LONG })]),
    ]);
    const result = await runOpenaiAgent({
        instructions: 'go', systemPrompt: 'p', gameDir: dir,
        model: 'm', apiKey: 'k', transport,
    });
    assert.equal(result.isError, false, 'a jail refusal killed the run');
    assert.equal(result.agentState.writes, 0);
    const refused = result.toolCalls.find((c) => c.tool === 'write_file');
    assert.equal(refused.isError, true);
    assert.equal(result.toolCalls.at(-1).tool, 'done');
});

test('a tool forge does not offer is an error the model can read', async (t) => {
    const dir = scratch(t);
    const transport = scripted([
        reply([call('rm_rf', { path: '/' })]),
        reply([call('done', { description: LONG })]),
    ]);
    const result = await runOpenaiAgent({
        instructions: 'go', systemPrompt: 'p', gameDir: dir,
        model: 'm', apiKey: 'k', transport,
    });
    const bad = result.toolCalls.find((c) => c.tool === 'rm_rf');
    assert.equal(bad.isError, true);
    assert.match(bad.text, /no such tool: rm_rf/);
    assert.equal(result.isError, false);
});

test('arguments that are not JSON are reported, not thrown', async (t) => {
    const dir = scratch(t);
    const transport = scripted([
        reply([{ type: 'function_call', name: 'write_file', call_id: 'c', arguments: '{oops' }]),
        reply([call('done', { description: LONG })]),
    ]);
    const result = await runOpenaiAgent({
        instructions: 'go', systemPrompt: 'p', gameDir: dir,
        model: 'm', apiKey: 'k', transport,
    });
    const bad = result.toolCalls[0];
    assert.equal(bad.isError, true);
    assert.match(bad.text, /not valid JSON/);
});

/* ------------------------------------------------ the synchronous half */

test('the spend ceiling forge CANNOT honour is said out loud', async (t) => {
    /*
     * A run that silently ignored FORGE_MAX_USD would be the worst of the
     * three options -- worse than refusing, worse than honouring it. It lands
     * in stderr, which lands in forge-log.md.
     */
    const dir = scratch(t);
    const transport = scripted([reply([message('ok')])]);
    const result = await runOpenaiAgent({
        instructions: 'go', systemPrompt: 'p', gameDir: dir,
        model: 'm', apiKey: 'k', transport, maxUsd: 5, maxTurns: 12,
    });
    assert.match(result.stderr, /FORGE_MAX_USD=5 cannot be enforced/);
    assert.match(result.stderr, /reports tokens and no cost/);
    assert.match(result.stderr, /ceiling applied was 12 model turns/);

    /* And with no ceiling set there is nothing to apologise for. */
    const quiet = await runOpenaiAgent({
        instructions: 'go', systemPrompt: 'p', gameDir: dir,
        model: 'm', apiKey: 'k', transport: scripted([reply([message('ok')])]),
    });
    assert.equal(quiet.stderr, '');
});

test('the worker gets the key through the ENVIRONMENT, never the request file', (t) => {
    /*
     * The request is JSON in a temp directory. A credential written there
     * outlives the call if the process dies before its `finally` -- and
     * server/metering.js already chose env over argv for the Anthropic path
     * because "argv lands in ps". A file is worse than argv, not better.
     */
    const dir = scratch(t);
    let seen = null;
    const spawnImpl = (bin, argv, options) => {
        seen = { bin, argv, options, request: JSON.parse(readFileSync(argv[1], 'utf8')) };
        writeFileSync(argv[2], JSON.stringify({
            argv: [], exitCode: 0, text: 'ok', stderr: '', costUsd: null, tokens: 1,
            turns: 1, sessionId: 'r', permissionDenials: [], isError: false,
            notRepairable: null, toolCalls: [], agentState: null, raw: '{}',
        }));
        return { status: 0, stdout: '', stderr: '' };
    };

    const result = runOpenaiViaWorker({
        cwd: dir, instructions: 'go', repoRoot: '/repo', model: 'm',
        apiKey: 'sk-secret', env: { PATH: '/usr/bin' }, spawnImpl,
    });

    /* The key is in the child's environment... */
    assert.equal(seen.options.env.OPENAI_API_KEY, 'sk-secret');
    /* ...and NOWHERE in the request file or the argv. */
    assert.ok(!('apiKey' in seen.request));
    assert.ok(!JSON.stringify(seen.request).includes('sk-secret'),
        'the key was written into the request file');
    assert.ok(!seen.argv.join(' ').includes('sk-secret'),
        'the key was put on the argv, where ps can read it');

    /* A pseudo-argv, because there is no command line -- the same thing
     * agent-sdk.js synthesises, for forge-log.md's reader. */
    assert.deepEqual(result.argv, ['openai', '--model m', '--max-turns 40']);
    assert.equal(result.exitCode, 0);
});

test('no key at all is refused before a process is spawned', (t) => {
    const dir = scratch(t);
    let spawned = false;
    assert.throws(() => runOpenaiViaWorker({
        cwd: dir, instructions: 'go', repoRoot: '/repo', model: 'm',
        env: {}, spawnImpl: () => { spawned = true; return { status: 0 }; },
    }), /needs OPENAI_API_KEY/);
    assert.equal(spawned, false);
});

test('a worker that leaves no reply is a named failure', (t) => {
    const dir = scratch(t);
    assert.throws(() => runOpenaiViaWorker({
        cwd: dir, instructions: 'go', repoRoot: '/repo', model: 'm', apiKey: 'k',
        env: {}, spawnImpl: () => ({ status: 7, stdout: '', stderr: '' }),
    }), (error) => {
        assert.match(error.message, /left no readable reply/);
        assert.match(error.message, /exited 7/);
        return true;
    });
});

test('a worker that reports its own failure is rethrown as forge\'s sentence', (t) => {
    const dir = scratch(t);
    assert.throws(() => runOpenaiViaWorker({
        cwd: dir, instructions: 'go', repoRoot: '/repo', model: 'm', apiKey: 'k',
        env: {}, spawnImpl: (bin, argv) => {
            writeFileSync(argv[2], JSON.stringify({ failed: 'the model was retired' }));
            return { status: 0 };
        },
    }), /the model was retired/);
});

test('a timeout says so rather than reporting an empty reply', (t) => {
    const dir = scratch(t);
    assert.throws(() => runOpenaiViaWorker({
        cwd: dir, instructions: 'go', repoRoot: '/repo', model: 'm', apiKey: 'k',
        env: {}, timeoutMs: 1234,
        spawnImpl: () => ({ error: Object.assign(new Error('x'), { code: 'ETIMEDOUT' }) }),
    }), /could not be run: timed out after 1234ms/);
});

/* --------------------------------------------------------- the provider */

test('the provider grants the per-target engine directory', (t) => {
    /*
     * Prompt 30's lesson applies to every provider, not just the one that
     * learned it: a PS1 game's shared engine is in templates-ps1/, so granting
     * templates/ hands the agent GRRLIB headers for a machine with no GRRLIB.
     */
    const dir = scratch(t);
    const seen = [];
    const spawnImpl = (bin, argv) => {
        seen.push(JSON.parse(readFileSync(argv[1], 'utf8')));
        writeFileSync(argv[2], JSON.stringify({ exitCode: 0, isError: false }));
        return { status: 0 };
    };
    const provider = createOpenaiProvider({
        repoRoot: '/repo', templateRootFor, maxRepairAttempts: 3,
        model: 'gpt-6.1-sol', env: { OPENAI_API_KEY: 'k' }, spawnImpl,
    });
    assert.equal(provider.name, 'openai');
    assert.equal(provider.label, 'openai');

    for (const target of ['wii', 'ps1', 'dreamcast']) {
        provider.runAgent({ cwd: dir, instructions: 'go', target });
    }
    const roots = seen.map((request) => request.readRoots[0]);
    assert.deepEqual(roots, [
        join('/repo', templateRootFor('wii'), 'common'),
        join('/repo', templateRootFor('ps1'), 'common'),
        join('/repo', templateRootFor('dreamcast'), 'common'),
    ]);
    /* They really differ, or the assertion above holds for a fixed path. */
    assert.equal(new Set(roots).size, 3);
    /* And the build budget matches the other paths, so no provider can
     * out-iterate another. */
    assert.equal(seen[0].buildBudget, 4);
});

test('the worker script is where the parent thinks it is', () => {
    /* A wrong path here is a spawn that fails at run time with ENOENT, long
     * after the request was built. */
    assert.match(OPENAI_WORKER_PATH, /forge\/providers\/openai-worker\.js$/);
    assert.ok(readFileSync(OPENAI_WORKER_PATH, 'utf8').startsWith('#!/usr/bin/env node'));
    assert.equal(DEFAULT_MAX_TURNS, 40);
});
