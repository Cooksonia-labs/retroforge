/*
 * openai.js -- the OpenAI provider, and the one tool loop forge owns.
 *
 * THIS IS NOT THE MIRROR IMAGE OF anthropic.js, and the asymmetry is the whole
 * reason this file is long. Both Anthropic paths DRIVE AN AGENT -- Claude Code
 * via its binary or via the agent SDK -- and that agent brings its own tool
 * loop, its own turn accounting and its own spend ceiling. There is no OpenAI
 * equivalent to drive. So forge runs the loop itself, against the same
 * `forge/tools.js` handlers, and ends at the same `forge/sdk-result.js`
 * contract. The tools were already provider-free ("plain functions over an
 * explicit context object, with no reference to the SDK at all"), which is
 * what makes this possible at all.
 *
 * NO DEPENDENCY, AND THE TRANSPORT IS INJECTED. `forge/art-providers.js`
 * already set this rule for this repo -- "every provider is a pure async
 * function taking its `transport` as an argument; nothing here opens a socket
 * of its own accord" -- and it is what lets the whole loop be tested with no
 * package, no key and no network. The Responses API is plain JSON over HTTP;
 * the `openai` npm package would buy nothing and would be a fourth dependency
 * CI does not install.
 *
 * THREE THINGS OPENAI DOES NOT GIVE US, each handled honestly rather than
 * faked:
 *
 *   1. **No dollar cost.** A Responses reply reports tokens and no money.
 *      There is no cost-per-token table anywhere in this repo and prices move,
 *      so `costUsd` comes back **null** -- which `forge/usage.js` already
 *      distinguishes from zero ("null means not measured"). A hard-coded price
 *      map would go stale silently and make the usage meter lie.
 *   2. **No spend ceiling.** Claude Code takes `--max-budget-usd` and enforces
 *      it. Without prices forge cannot, so the ceiling here is a TURN count,
 *      and the result says `error_max_turns` rather than pretending a dollar
 *      limit was applied. `maxUsd` is accepted and recorded so the log is
 *      honest about being unable to honour it.
 *   3. **No session id of its own shape.** `response.id` is used, which is the
 *      nearest true thing.
 *
 * The usage field names line up better than expected: OpenAI reports
 * `input_tokens` and `output_tokens`, which are two of the four names
 * `forge/usage.js`'s TOKEN_FIELDS already reads. `input_tokens_details
 * .cached_tokens` is mapped onto `cache_read_input_tokens` so a cached prompt
 * is counted the same way on both providers.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ExecError, SYSTEM_PROMPT_PATH } from '../exec.js';
import { mapTerminalMessage } from '../sdk-result.js';
import { DESCRIBE_GAME, TOOL_NAMES, createTools } from '../tools.js';
import { functionTools } from './schema.js';

/** Where the Responses API lives. Overridable for a compatible endpoint. */
export const OPENAI_BASE = 'https://api.openai.com';

/**
 * How many model turns one run may take.
 *
 * This is the ceiling that stands in for `--max-budget-usd`, so it is the only
 * thing between a looping agent and an unbounded bill. Forty is roughly what a
 * template reskin plus a few repairs takes on the SDK path, measured by
 * `num_turns` on real replies there.
 */
export const DEFAULT_MAX_TURNS = 40;

/** Reasoning effort, which the coding models take and which forge wants high. */
export const DEFAULT_REASONING_EFFORT = 'high';

/** Thrown when the request itself could not be made or understood. */
export class OpenaiProviderError extends Error {
    constructor(message, { status = null, retryable = false } = {}) {
        super(message);
        this.name = 'OpenaiProviderError';
        this.status = status;
        this.retryable = retryable;
    }
}

/**
 * OpenAI's usage, in the field names forge/usage.js reads.
 *
 * Named-field mapping rather than a spread, for the reason forge/usage.js's
 * header records: `cache_creation` and `server_tool_use` are OBJECTS in real
 * Anthropic replies, so anything that sums values blindly poisons the total.
 * The same discipline applies here -- `input_tokens_details` is an object.
 */
export function mapUsage(usage) {
    if (!usage || typeof usage !== 'object') {
        return null;
    }
    /*
     * `>= 0` as well as integral, matching forge/usage.js's own rule exactly:
     * "only Number.isInteger(value) && value >= 0 contributes". A test caught
     * this -- the first version accepted `output_tokens: -2`, which would have
     * SUBTRACTED from a total the usage meter and the spend cap both read.
     */
    const counted = (value) => Number.isInteger(value) && value >= 0;
    const mapped = {};
    if (counted(usage.input_tokens)) {
        mapped.input_tokens = usage.input_tokens;
    }
    if (counted(usage.output_tokens)) {
        mapped.output_tokens = usage.output_tokens;
    }
    const cached = usage.input_tokens_details?.cached_tokens;
    if (counted(cached)) {
        /*
         * Counted as a cache READ, which is the same bucket Anthropic's
         * `cache_read_input_tokens` lands in -- so "tokens" means the same
         * thing on both providers rather than one of them quietly excluding
         * cached prompt tokens.
         */
        mapped.cache_read_input_tokens = cached;
    }
    return Object.keys(mapped).length > 0 ? mapped : null;
}

/**
 * The tools this run offers, with `strict` set only where it is honest.
 *
 * OpenAI's strict mode requires every property to appear in `required`, and
 * `list_files`'s `path` is optional by design -- so strict is set per tool
 * rather than globally. Setting it globally makes the API reject the whole
 * request; leaving it off everywhere loses argument validation on the five
 * tools that could have it.
 */
export function toolsFor({ toolNames = TOOL_NAMES, describe = DESCRIBE_GAME } = {}) {
    return functionTools({ toolNames, describe }).map((tool) => ({
        ...tool,
        strict: tool.parameters.required.length
            === Object.keys(tool.parameters.properties).length,
    }));
}

/**
 * Reads a Responses reply, or throws something forge can act on.
 *
 * The status discrimination is the same shape `server/byok.js` measured for
 * Anthropic: 401/403 is the credential, 400 is THIS code's request, 429 and
 * 5xx are the provider being unavailable. Getting that backwards sends
 * somebody to regenerate a working key.
 *
 * MEASURED AGAINST THE REAL API on 2026-11-14, with no key needed:
 *
 *     no Authorization header  -> 401 invalid_request_error
 *                                 "Missing bearer or basic authentication"
 *     a bogus key              -> 401 invalid_api_key
 *                                 "Incorrect API key provided: sk-not-a***"
 *
 * So every bad credential shape is a 401 here too, exactly as byok.js found
 * for Anthropic -- which is what makes "a 400 is forge's bug" a safe thing to
 * tell somebody rather than a guess.
 */
async function readResponse(response) {
    const status = response?.status ?? 0;

    if (status === 401 || status === 403) {
        throw new OpenaiProviderError(
            'OpenAI rejected the API key (HTTP ' + status + '). The key is wrong, '
            + 'revoked, or has no access to this model.',
            { status },
        );
    }
    if (status === 429) {
        throw new OpenaiProviderError(
            'OpenAI rate-limited this account (HTTP 429).',
            { status, retryable: true },
        );
    }
    if (status >= 500) {
        throw new OpenaiProviderError(
            `OpenAI is unavailable (HTTP ${status}).`,
            { status, retryable: true },
        );
    }
    if (status === 400) {
        let detail = '';
        try {
            const body = await response.json();
            detail = body?.error?.message ? `: ${body.error.message}` : '';
        } catch {
            /* A 400 with an unreadable body is still a 400. */
        }
        throw new OpenaiProviderError(
            `OpenAI refused the request this code built (HTTP 400)${detail}. `
            + 'That is forge\'s bug, not the key\'s -- most likely a retired model id.',
            { status },
        );
    }
    if (status < 200 || status >= 300) {
        throw new OpenaiProviderError(`OpenAI answered HTTP ${status}.`, { status });
    }

    try {
        return await response.json();
    } catch (cause) {
        throw new OpenaiProviderError(
            `OpenAI's reply was not JSON: ${cause.message}`,
            { status, retryable: true },
        );
    }
}

/**
 * One forge run, through the Responses API.
 *
 * Returns forge's contract by synthesising the terminal message
 * `forge/sdk-result.js` already knows how to read -- so this provider cannot
 * invent a fifteenth field or forget the fourteenth. Everything after the
 * agent returns is then literally the same code on all three paths.
 *
 * @param {{instructions: string, systemPrompt: string, gameDir: string,
 *          handlers?: object, state?: object, toolNames?: string[],
 *          describe?: object, model: string, apiKey: string,
 *          transport?: Function, base?: string, maxTurns?: number,
 *          maxUsd?: number|null, reasoningEffort?: string,
 *          runBuild?: Function, buildBudget?: number, art?: object|null,
 *          notes?: object|null}} input
 */
export async function runOpenaiAgent({
    instructions,
    systemPrompt,
    gameDir,
    toolNames = TOOL_NAMES,
    describe = DESCRIBE_GAME,
    model,
    apiKey,
    transport = fetch,
    base = OPENAI_BASE,
    maxTurns = DEFAULT_MAX_TURNS,
    maxUsd = null,
    reasoningEffort = DEFAULT_REASONING_EFFORT,
    runBuild,
    buildBudget,
    art = null,
    notes = null,
    readRoots = [],
    tools: suppliedTools = null,
    handlers: suppliedHandlers = null,
    state: suppliedState = null,
}) {
    if (!model) {
        throw new OpenaiProviderError('no model was given for the OpenAI provider');
    }
    if (!apiKey) {
        throw new OpenaiProviderError('no API key was given for the OpenAI provider');
    }

    /*
     * The SAME handlers the SDK path registers. `createTools` has no reference
     * to any SDK, so the jail, the build budget, the `done` word count and the
     * description contract are all shared rather than reimplemented -- which
     * is what "identical tool-loop behaviour" has to mean to be worth saying.
     */
    const built = suppliedHandlers
        ? { handlers: suppliedHandlers, state: suppliedState ?? {} }
        : createTools({
            gameDir, readRoots, runBuild, buildBudget, describe, art, notes,
        });
    const { handlers, state } = built;
    const tools = suppliedTools ?? toolsFor({ toolNames, describe });

    /*
     * `store: false` and the whole output replayed each turn. The alternative
     * is letting OpenAI hold the thread, which would put a forge run's source
     * code in someone else's retention window for no benefit -- forge already
     * has the transcript in its own log.
     */
    const input = [
        { role: 'developer', content: systemPrompt },
        { role: 'user', content: instructions },
    ];

    const toolCalls = [];
    const usageTotals = {};
    let turns = 0;
    let lastId = null;
    let text = '';
    let stopped = null;

    while (turns < maxTurns) {
        turns += 1;

        /* eslint-disable-next-line no-await-in-loop -- a conversation is sequential */
        const response = await transport(`${base}/v1/responses`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${apiKey}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                model,
                store: false,
                input,
                tools,
                ...(reasoningEffort ? { reasoning: { effort: reasoningEffort } } : {}),
            }),
        });

        /* eslint-disable-next-line no-await-in-loop */
        const body = await readResponse(response);
        lastId = body?.id ?? lastId;
        accumulate(usageTotals, body?.usage);

        if (body?.status && body.status !== 'completed') {
            /*
             * `incomplete` with a reason is the nearest thing OpenAI has to
             * Claude Code's typed terminal reasons, so it is carried through
             * as one rather than flattened into prose.
             */
            stopped = body.incomplete_details?.reason === 'max_output_tokens'
                ? 'max_output_tokens'
                : (body.incomplete_details?.reason ?? body.status);
            break;
        }

        const output = Array.isArray(body?.output) ? body.output : [];
        /* Every item replayed, including reasoning items -- dropping those
         * loses the model's own context between turns. */
        input.push(...output);

        const calls = output.filter((item) => item?.type === 'function_call');

        if (calls.length === 0) {
            text = textOf(body, output);
            break;
        }

        for (const call of calls) {
            const handler = handlers[call.name];
            let result;
            if (!handler) {
                /* A tool forge did not offer. Reported to the model as a tool
                 * error rather than thrown, so the run can recover -- the same
                 * choice `tools.js`'s `guarded()` makes for a jail refusal. */
                result = {
                    content: [{ type: 'text', text: `no such tool: ${call.name}` }],
                    isError: true,
                };
            } else {
                let args = {};
                try {
                    args = call.arguments ? JSON.parse(call.arguments) : {};
                } catch (cause) {
                    result = {
                        content: [{
                            type: 'text',
                            text: `your arguments were not valid JSON: ${cause.message}`,
                        }],
                        isError: true,
                    };
                }
                if (!result) {
                    /* eslint-disable-next-line no-await-in-loop */
                    result = await handler(args);
                }
            }

            const resultText = (result?.content ?? [])
                .map((part) => part?.text ?? '')
                .join('\n');
            toolCalls.push({
                tool: call.name,
                isError: result?.isError === true,
                text: resultText,
            });

            input.push({
                type: 'function_call_output',
                call_id: call.call_id,
                output: resultText,
            });
        }

        /*
         * `done` tells the agent to stop and records it in state; the SDK path
         * relies on the model then ending its own turn. Here forge owns the
         * loop, so it ends it -- otherwise a model that keeps talking after
         * `done` burns turns it cannot use.
         */
        if (state?.done) {
            text = resultTextFor(toolCalls);
            break;
        }
    }

    const hitTurnCap = turns >= maxTurns && !state?.done && !stopped;

    return mapTerminalMessage({
        terminal: {
            subtype: terminalSubtype({ stopped, hitTurnCap }),
            is_error: Boolean(stopped || hitTurnCap),
            result: text,
            ...(stopped || hitTurnCap
                ? { errors: [errorFor({ stopped, hitTurnCap, maxTurns })] }
                : {}),
            /*
             * Deliberately ABSENT, not zero. sdk-result.js reads
             * `typeof total_cost_usd === 'number' ? ... : null`, so leaving it
             * out is how this provider says "not measured" -- see the header.
             */
            usage: Object.keys(usageTotals).length > 0 ? usageTotals : null,
            num_turns: turns,
            session_id: lastId,
            ...(stopped ? { terminal_reason: stopped } : {}),
        },
        toolCalls,
        state,
        stderr: maxUsd === null ? '' : spendNotice(maxUsd, maxTurns),
    });
}

/** Sums usage across turns, by name, skipping anything that is not an integer. */
function accumulate(totals, usage) {
    const mapped = mapUsage(usage);
    if (!mapped) {
        return;
    }
    for (const [field, value] of Object.entries(mapped)) {
        totals[field] = (totals[field] ?? 0) + value;
    }
}

/** The assistant's final prose, from whichever shape carries it. */
function textOf(body, output) {
    if (typeof body?.output_text === 'string' && body.output_text !== '') {
        return body.output_text;
    }
    const message = output.find((item) => item?.type === 'message');
    const parts = message?.content ?? [];
    const refusal = parts.find((part) => part?.type === 'refusal');
    if (refusal) {
        return refusal.refusal ?? '';
    }
    return parts.map((part) => part?.text ?? '').join('\n');
}

/** What to report when the run ended on `done` rather than on prose. */
function resultTextFor(toolCalls) {
    const done = [...toolCalls].reverse().find((call) => call.tool === 'done');
    return done?.text ?? '';
}

function terminalSubtype({ stopped, hitTurnCap }) {
    if (hitTurnCap) {
        /* The SAME subtype the SDK path reports for a turn ceiling, so
         * notRepairable() treats it identically rather than needing a fourth
         * entry in its table. */
        return 'error_max_turns';
    }
    if (stopped) {
        return 'error_during_execution';
    }
    return 'success';
}

function errorFor({ stopped, hitTurnCap, maxTurns }) {
    if (hitTurnCap) {
        return `the agent used all ${maxTurns} turns without calling done`;
    }
    return `the model stopped early: ${stopped}`;
}

/**
 * The one thing forge has to admit it cannot do here.
 *
 * Written into `stderr`, which lands in forge-log.md, because a run that
 * silently ignored a spend ceiling the operator set would be the worst of the
 * three options -- worse than refusing and worse than honouring it.
 */
function spendNotice(maxUsd, maxTurns) {
    return `note: FORGE_MAX_USD=${maxUsd} cannot be enforced on the OpenAI provider -- `
        + 'the Responses API reports tokens and no cost, and this repo keeps no '
        + `price table. The ceiling applied was ${maxTurns} model turns.\n`;
}

/* ------------------------------------------------- the synchronous half */

const HERE = dirname(fileURLToPath(import.meta.url));
export const OPENAI_WORKER_PATH = join(HERE, 'openai-worker.js');

/** 30 minutes, the same ceiling the other two paths get. */
export const DEFAULT_OPENAI_TIMEOUT_MS = 30 * 60 * 1000;

const numberOr = (value, fallback) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

/**
 * One OpenAI forge run, synchronously, through a worker process.
 *
 * DELIBERATELY THE SAME SHAPE as exec.js's `runClaude` and agent-sdk.js's
 * `runClaudeViaSdk` -- synchronous, one fourteen-field object, `ExecError` when
 * the process itself could not run -- because run.js consumes all three
 * interchangeably and must not know which it has.
 *
 * THE KEY GOES THROUGH THE ENVIRONMENT. It is not written into the request
 * file and not put on the argv: argv lands in `ps`, and a temp file outlives a
 * process that dies before cleaning up. `server/metering.js` made the same
 * call for the Anthropic path and `test/server/forge-env.test.js` states the
 * failure it prevents -- "nothing fails, nothing logs, and the money moves."
 */
export function runOpenaiViaWorker({
    cwd,
    instructions,
    repoRoot,
    readRoots = [],
    buildBudget,
    target = null,
    env = process.env,
    apiKey = env.OPENAI_API_KEY,
    timeoutMs = numberOr(env.FORGE_CLAUDE_TIMEOUT_MS, DEFAULT_OPENAI_TIMEOUT_MS),
    maxUsd = numberOr(env.FORGE_MAX_USD, null),
    maxTurns = numberOr(env.FORGE_OPENAI_MAX_TURNS, DEFAULT_MAX_TURNS),
    model,
    base = env.FORGE_OPENAI_BASE || null,
    systemPromptPath = SYSTEM_PROMPT_PATH,
    workerPath = OPENAI_WORKER_PATH,
    spawnImpl = spawnSync,
}) {
    if (!apiKey) {
        throw new ExecError(
            'the OpenAI provider needs OPENAI_API_KEY. A run on a user\'s own key '
            + 'gets it from their stored record; a local run needs it in the '
            + 'environment.',
        );
    }

    const scratch = mkdtempSync(join(tmpdir(), 'forge-openai-'));
    const requestPath = join(scratch, 'request.json');
    const replyPath = join(scratch, 'reply.json');

    try {
        writeFileSync(requestPath, JSON.stringify({
            gameDir: cwd,
            repoRoot,
            instructions,
            readRoots,
            buildBudget,
            target,
            maxUsd,
            maxTurns,
            model,
            base,
            systemPromptPath,
        }));

        const argv = [workerPath, requestPath, replyPath];
        const proc = spawnImpl(process.execPath, argv, {
            cwd: repoRoot,
            encoding: 'utf8',
            timeout: timeoutMs,
            killSignal: 'SIGTERM',
            maxBuffer: 64 * 1024 * 1024,
            /* The key, and only here. */
            env: { ...env, OPENAI_API_KEY: apiKey },
        });

        if (proc.error) {
            const why = proc.error.code === 'ETIMEDOUT'
                ? `timed out after ${timeoutMs}ms`
                : proc.error.message;
            throw new ExecError(`the OpenAI session could not be run: ${why}`);
        }

        let reply;
        try {
            reply = JSON.parse(readFileSync(replyPath, 'utf8'));
        } catch (cause) {
            throw new ExecError(
                `the OpenAI worker left no readable reply (${cause.message}). `
                + `It exited ${proc.status}.`,
            );
        }
        if (reply.failed) {
            throw new ExecError(reply.failed);
        }

        return {
            ...reply,
            /*
             * A pseudo-argv, because there is no command line -- the same thing
             * agent-sdk.js synthesises, and for the same reason: forge-log.md's
             * reader expects to see what ran.
             */
            argv: ['openai', `--model ${model}`, `--max-turns ${maxTurns}`],
        };
    } finally {
        try {
            rmSync(scratch, { recursive: true, force: true });
        } catch {
            /* A temp directory that will not delete is not a failed forge. */
        }
    }
}

/**
 * The OpenAI provider, in the shape createProvider returns.
 *
 * No `headless` dimension: there is one way to run this, because forge owns
 * the loop. That asymmetry with Anthropic is real and is not papered over.
 */
export function createOpenaiProvider({
    repoRoot,
    templateRootFor,
    maxRepairAttempts,
    /*
     * Resolved by the FACTORY and passed in, not looked up here. index.js owns
     * the model map and imports this file, so reading the map from here would
     * be a circular import -- and a provider that resolves its own model is a
     * second place for FORGE_MODEL to be honoured differently.
     */
    model,
    env = process.env,
    /* Injected for the same reason run.js takes runBuild: the arguments this
     * builds are the per-target grant Prompt 30 got wrong, and a test that
     * has to spawn real node cannot see them. */
    spawnImpl = undefined,
}) {
    return {
        name: 'openai',
        label: 'openai',
        runAgent: ({ cwd, instructions, target }) => runOpenaiViaWorker({
            ...(spawnImpl ? { spawnImpl } : {}),
            cwd,
            instructions,
            target,
            repoRoot,
            env,
            model,
            /*
             * The same read grant the SDK path gets: READ-ONLY, and only the
             * shared engine's own directory for this console. A sibling
             * template is somebody else's game -- and getting this per-target
             * is Prompt 30's lesson, which applies to every provider and not
             * just the one that learned it.
             */
            readRoots: [join(repoRoot, templateRootFor(target ?? null), 'common')],
            /* The same number of compiles, so no provider can out-iterate
             * another. */
            buildBudget: maxRepairAttempts + 1,
        }),
    };
}
