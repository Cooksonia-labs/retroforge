/*
 * agent-sdk.js -- the second way forge drives the agent.
 *
 * The `claude -p` path (exec.js) hands the agent Claude Code's own
 * Read/Write/Edit plus `--add-dir templates`, and enforces "stay in your own
 * directory" afterwards by diffing `git status`. This path hands it five tools
 * forge wrote -- read_file, write_file, list_files, run_build, done -- and the
 * jail is checked before every write instead of audited after the fact.
 *
 * Two things change for the better, and they are why this exists:
 *
 *   - templates/ becomes READ-ONLY by construction. The write grant disappears
 *     rather than being watched.
 *   - description.md and the build stop being hopes. `done(description)` is the
 *     only way to end the session, and the agent sees its own compiler output
 *     in-session rather than across four invocations with the context lost
 *     between them.
 *
 * WHY THIS RUNS IN A CHILD PROCESS. `query()` is an async generator and
 * run.js's loop is synchronous. The alternative was to make forge async all the
 * way up -- forge(), remix(), runPrepared(), runLoop(), cli.js and forty call
 * sites across 1,400 lines of test. That conversion is where a missed `await`
 * turns an assertion vacuous and still passes, and it would have put the
 * orchestration itself inside the diff, which is the one thing that must stay
 * identical for "both paths produce the same game" to mean anything. So the
 * async half runs in forge/sdk-worker.js and the parent spawns it exactly as it
 * spawns `claude` -- same ten-field result, same timeout, same ExecError.
 *
 * The extra process costs one node startup on a run measured in minutes and
 * dollars, and it is not even a new process boundary: the SDK itself spawns the
 * Claude Code executable and calls these tools back over a pipe. "In-process
 * tools" was always about where the tool CODE runs, not about avoiding a fork.
 *
 * Every SDK fact here was read off the installed package's own type
 * definitions (0.3.302, `node_modules/@anthropic-ai/claude-agent-sdk/
 * sdk.d.ts`) rather than recalled or taken from a doc page. Two of them
 * contradicted the published TypeScript reference; the lines are cited where
 * they matter.
 */

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { DEFAULT_BUILD_TIMEOUT_MS, DEFAULT_CLAUDE_TIMEOUT_MS, DEFAULT_MAX_USD, ExecError, SYSTEM_PROMPT_PATH } from './exec.js';
import { DESCRIBE_GAME, TOOL_DESCRIPTIONS, TOOL_NAMES, createTools } from './tools.js';
import { mapTerminalMessage } from './sdk-result.js';

export const SDK_PACKAGE = '@anthropic-ai/claude-agent-sdk';
export const WORKER_PATH = fileURLToPath(new URL('./sdk-worker.js', import.meta.url));

/*
 * The MCP server's config key, and therefore half of every tool's wire name.
 *
 * THE PUBLISHED API REFERENCE IS WRONG ABOUT THIS. Its custom-tools example
 * passes the bare name (`allowedTools: ['calculate']`); the MCP page and
 * sdk.d.ts:4745 both say the wire name is `mcp__<server>__<tool>` and that the
 * full name is what allowedTools takes. A bare name does not error -- the tool
 * is simply never callable and nobody is told why, which on this path would
 * mean an agent with no way to read, write or finish.
 */
export const SERVER_NAME = 'forge';

/** The wire name for one tool. */
export const wireName = (name) => `mcp__${SERVER_NAME}__${name}`;

/*
 * The wire names for a SET of tools. A function since Prompt 34, because the
 * studio pipeline has a seventh tool and the allowlist has to name it -- a tool
 * that is registered but not allowlisted is not callable and nobody is told
 * why, which is the same silent failure this comment block is about.
 */
export const mcpToolNames = (names = TOOL_NAMES) => names.map(wireName);

/** The default set's wire names, kept for the callers that only need those. */
export const MCP_TOOL_NAMES = mcpToolNames(TOOL_NAMES);

/*
 * The per-call ceiling for forge's own tools. run_build is the reason it is
 * this large: a compile is ~20 seconds, but the FIRST one in a session may also
 * build the 607 MB toolchain image. The SDK's default MCP tool timeout is
 * effectively unbounded, so this is not protection -- it is insulation against
 * an inherited MCP_TOOL_TIMEOUT, which the per-server value overrides
 * (sdk.d.ts:652-658). Without it, a machine with that variable set would kill a
 * legitimate first build and the agent would read it as a broken toolchain.
 */
export const DEFAULT_TOOL_TIMEOUT_MS = DEFAULT_BUILD_TIMEOUT_MS + 60_000;

/**
 * The Zod raw shapes for the five tools.
 *
 * `tool()`'s third argument is a Zod raw shape and there is no documented
 * JSON-Schema form (sdk.d.ts:9905), which is the whole reason this repo -- zero
 * dependencies until now -- has two.
 *
 * @param {object} z the zod namespace
 */
export function toolSchemas(z, { describe = DESCRIBE_GAME } = {}) {
    return {
        read_file: {
            path: z.string().describe(
                'Path relative to the game directory. ../../templates/common/<file> also works, '
                + 'for the shared engine headers.',
            ),
        },
        write_file: {
            path: z.string().describe('Path relative to the game directory.'),
            content: z.string().describe('The complete new contents of the file.'),
        },
        list_files: {
            path: z.string().optional().describe(
                'A subdirectory of the game, or omit for the whole game.',
            ),
        },
        request_art: {
            name: z.string().describe(
                'Short lower-case identifier, letters digits and underscores, starting with a '
                + 'letter. Becomes data/<name>.png and the C symbol <name>_png.',
            ),
            description: z.string().describe('What the sprite is, in a few words.'),
            kind: z.enum(['creature', 'ship', 'hazard', 'prop', 'tile'])
                .describe('Which shape of thing to draw.'),
            width: z.number().describe('8, 16, 32 or 64. Textures must be power-of-two.'),
            height: z.number().describe('8, 16, 32 or 64. Textures must be power-of-two.'),
        },
        /* No arguments: forge decides what and where to build, which is what
         * keeps one build entry point and one record of the output. */
        run_build: {},
        /* No arguments either: forge finds the game in the checkout. */
        run_playtest: {},
        record_note: {
            kind: z.enum(['decision', 'constant', 'hardware'])
                .describe('decision, constant, or hardware.'),
            text: z.string().describe('One sentence, for the next session on this project.'),
        },
        done: {
            description: z.string().describe(
                'One paragraph of player-facing prose, three to six sentences, describing the '
                + 'game as it now is.',
            ),
            /*
             * The pipeline's own extra arguments, from its `describe`
             * contract. The studio pipeline requires an acceptance verdict
             * here; the game and repo pipelines have no such field, because a
             * tool argument nothing reads is an argument a model will fill in
             * anyway and be ignored on.
             *
             * Spread from the contract rather than written here, so the field
             * the schema declares and the field the handler reads are the same
             * string in one place -- see DESCRIBE_MILESTONE in tools.js.
             */
            ...(describe.extra ? describe.extra(z) : {}),
        },
    };
}

/**
 * The options for one `query()`.
 *
 * Separated from running it so the whole configuration can be asserted without
 * the package, a credential or a cent of spend -- which matters because three
 * of these fields fail SILENTLY when wrong.
 *
 * @param {{server: object, systemPrompt: string, gameDir: string, maxUsd: number,
 *           model?: string|null, toolNames?: string[]}} input
 */
export function sdkOptions({
    server, systemPrompt, gameDir, maxUsd, model = null,
    toolNames = TOOL_NAMES,
}) {
    return {
        cwd: gameDir,

        /*
         * THREE OPTIONS TO GET ONLY FORGE'S TOOLS, NOT ONE.
         *
         * `tools: []` removes every built-in. `allowedTools` alone is NOT
         * sufficient: unlisted tools still exist, and a call to one that needs
         * approval falls through to the permission mode. `dontAsk` then denies
         * everything that would otherwise prompt. So deny is the default rather
         * than the exception, and no single mistake here opens a hole.
         */
        tools: [],
        allowedTools: mcpToolNames(toolNames),
        permissionMode: 'dontAsk',

        mcpServers: { [SERVER_NAME]: server },
        /* This machine has a dozen MCP servers configured -- a browser, a
         * docs service, a deploy platform. Without this they would all be
         * offered to an agent whose entire job is one folder of C. */
        strictMcpConfig: true,

        /*
         * PRESET + APPEND, never a bare string. A bare `systemPrompt` REPLACES
         * Claude Code's own, stripping everything it knows about using its
         * tools -- the same mistake Prompt 17 rejected when it chose
         * --append-system-prompt-file over --system-prompt. forge/
         * system-prompt.md stays the single source for both paths.
         */
        systemPrompt: { type: 'preset', preset: 'claude_code', append: systemPrompt },

        /*
         * SDK isolation. `settingSources` defaults to loading everything the
         * CLI loads, and 'user' would pull in ~/.claude/CLAUDE.md -- a
         * personal working agreement about branches, retros and parallel
         * sessions -- into an agent that is writing a Wii game. 'project'
         * would pull in this repo's CLAUDE.md, 200 lines about CI and prompt
         * packs. The conduct rules the agent actually needs are already
         * assembled into its instructions by instructions.js, quoted from that
         * same file.
         *
         * This is a deliberate DIFFERENCE from the headless path, which loads
         * both: there, cwd is inside the repo and there is no way to opt out.
         */
        settingSources: [],
        /*
         * Omitting this is not "skills off" -- the CLI's own defaults still
         * apply (sdk.d.ts:2300-2302), and this machine has skills for
         * brainstorming, retros and PDF handling. An empty list hides all of
         * them.
         */
        skills: [],

        /* The ceiling, same number and same meaning as the headless path's
         * --max-budget-usd. Turns are left uncapped on both paths: a real
         * reskin took 47 of them. */
        maxBudgetUsd: maxUsd,
        ...(model ? { model } : {}),
    };
}

/**
 * Runs one agent session over the SDK and returns forge's result contract.
 *
 * The SDK module and zod arrive as arguments rather than as imports so this is
 * testable with neither installed and with no credential.
 *
 * @returns {Promise<object>} the ten-field contract, plus toolCalls
 */
export async function runSdkQuery({
    /*
     * Prompt 35: called with every tool call AS IT HAPPENS, for the live
     * session log. `toolCalls` below is only readable once the session is
     * over, which is ninety minutes too late to watch.
     */
    onToolCall = null,
    sdk,
    zod,
    gameDir,
    instructions,
    systemPrompt,
    readRoots = [],
    runBuild,
    buildBudget,
    /* Prompt 57: required exactly when `toolNames` offers run_playtest. */
    runPlaytest = null,
    playtestBudget = 0,
    maxUsd = DEFAULT_MAX_USD,
    model = null,
    toolTimeoutMs = DEFAULT_TOOL_TIMEOUT_MS,
    art = null,
    /* What done() asks for and whether it writes a file. Defaults to the game
     * contract; forge/repo-worker.js passes DESCRIBE_CHANGE. */
    describe = DESCRIBE_GAME,
    /*
     * WHICH TOOLS. Defaults to the six so every existing caller is unchanged;
     * forge/studio-worker.js passes STUDIO_TOOL_NAMES. A new tool SET rather
     * than a mode flag is the rule forge/agent-sdk.js's header states and
     * Prompt 32 followed -- the set decides the allowlist, the registered
     * tools and whether createTools builds a note sink, and those three cannot
     * be allowed to disagree.
     */
    toolNames = TOOL_NAMES,
}) {
    const z = zod?.z ?? zod;
    /*
     * A tool set that names run_playtest with nothing to run it would register
     * a tool whose handler does not exist, and the failure would surface as a
     * crash inside the SDK mid-session. Refused here, before anything is spent.
     */
    if (toolNames.includes('run_playtest') && typeof runPlaytest !== 'function') {
        throw new Error('internal: run_playtest is in the tool set but no runPlaytest was given');
    }
    const toolCalls = [];
    const recorded = [];
    const { handlers, state } = createTools({
        gameDir,
        readRoots,
        runBuild,
        buildBudget,
        record: (call) => {
            toolCalls.push(call);
            /*
             * Never let the log break the session. A full disk or a deleted
             * directory must not turn a working agent run into a crash: the
             * log is a convenience, the session is the work.
             */
            try {
                onToolCall?.(call);
            } catch {
                /* ignored on purpose; see above */
            }
        },
        art,
        describe,
        /* Only the studio pipeline asks for a note sink, and only then does
         * record_note exist. See createTools. */
        notes: toolNames.includes('record_note') ? (n) => recorded.push(n) : null,
        runPlaytest: toolNames.includes('run_playtest') ? runPlaytest : null,
        playtestBudget,
    });

    const schemas = toolSchemas(z, { describe });
    const tools = toolNames.map((name) => sdk.tool(
        name,
        TOOL_DESCRIPTIONS[name],
        schemas[name],
        (args) => Promise.resolve(handlers[name](args)),
    ));

    /*
     * A tool whose schema will not convert to JSON Schema is DROPPED from the
     * server's list with nothing but a process warning (sdk.d.ts:626-630). That
     * is the worst failure shape on this path: lose `done` and the agent can
     * never finish; lose `write_file` and it can never work. So the warning is
     * caught and turned into a refusal to start, before any spend.
     */
    const unconvertible = [];
    const onWarning = (warning) => {
        if (warning?.code === 'CLAUDE_SDK_MCP_TOOL_SCHEMA_UNCONVERTIBLE') {
            unconvertible.push(warning.message);
        }
    };
    process.on('warning', onWarning);
    let server;
    try {
        server = sdk.createSdkMcpServer({
            name: SERVER_NAME,
            version: '1.0.0',
            tools,
            /* Otherwise the five tools can be deferred behind tool search and
             * the agent has to go looking for the one that ends the run. */
            alwaysLoad: true,
            timeout: toolTimeoutMs,
        });
        /* The warning is emitted asynchronously; give it a tick to land. */
        await new Promise((resolve) => setImmediate(resolve));
    } finally {
        process.off('warning', onWarning);
    }
    if (unconvertible.length > 0) {
        throw new ExecError(
            `the SDK could not convert the schema for ${unconvertible.length} forge tool(s), `
            + `so they would be missing from the session:\n  ${unconvertible.join('\n  ')}`,
        );
    }

    const options = sdkOptions({ server, systemPrompt, gameDir, maxUsd, model, toolNames });
    const stderrChunks = [];

    let terminal = null;
    for await (const message of sdk.query({
        prompt: instructions,
        options: { ...options, stderr: (data) => stderrChunks.push(data) },
    })) {
        /*
         * The LAST result wins. Exactly one result is emitted per turn and it
         * carries the RUNNING cost total, so summing across results would
         * double-count (sdk.d.ts:5919-5921).
         */
        if (message?.type === 'result') {
            terminal = message;
        }
    }

    return {
        ...mapTerminalMessage({ terminal, toolCalls, state, stderr: stderrChunks.join('') }),
        /*
         * The notes, carried out of the session so the PARENT can write them.
         * Always an array, empty when the pipeline has no record_note -- an
         * absent field would make "this session recorded nothing" and "this
         * pipeline cannot record" the same thing to a caller, and only one of
         * those is worth telling the operator about.
         */
        notes: recorded,
        acceptanceMet: state.acceptanceMet,
        /* Prompt 57: every play-test this session ran, in order. Always an
         * array, for the same reason `notes` is. */
        playtests: state.playtests,
        /*
         * THE TOOLS THIS SESSION ACTUALLY HAD, reported by the process that
         * registered them -- the same principle as `pipeline`, and for a
         * sharper reason. runClaudeViaSdk logs a pseudo-argv in place of a
         * command line, and it cannot know the tool set: the WORKER chooses
         * that. Built from the default constant, the log claimed the six-tool
         * game set for every studio session, so the one record an operator
         * reads would have said record_note was never offered.
         */
        toolNames: mcpToolNames(toolNames),
    };
}

/**
 * Imports the SDK, or explains how to proceed without it.
 *
 * Lazy because CI runs `make test` with no install step: a static import would
 * turn every test red at `node --test`, and --headless has to stay usable on a
 * machine with neither the package nor a key.
 */
export async function loadSdk({ specifier = SDK_PACKAGE } = {}) {
    try {
        return await import(specifier);
    } catch (cause) {
        throw new ExecError(
            `${specifier} could not be loaded: ${cause.message}\n`
            + `Install it with \`npm install\`, or re-run with --headless to use the `
            + '`claude -p` path, which needs neither this package nor an API key.',
        );
    }
}

/** zod, which `tool()` needs for its schemas and the SDK does not re-export. */
export async function loadZod({ specifier = 'zod' } = {}) {
    try {
        return await import(specifier);
    } catch (cause) {
        throw new ExecError(
            `zod could not be loaded: ${cause.message}\n`
            + 'The SDK\'s tool() takes a Zod schema and does not re-export zod, so the SDK '
            + 'path needs it. Install it with `npm install`, or re-run with --headless.',
        );
    }
}

/**
 * The parent half: runs one agent session by spawning forge/sdk-worker.js.
 *
 * Deliberately the same SHAPE as exec.js's runClaude -- synchronous, one
 * ten-field object, ExecError when the process itself could not run -- because
 * run.js consumes the two interchangeably and must not know which it has.
 */
export function runClaudeViaSdk({
    /* Prompt 35: forwarded to the worker; null means no live log. */
    sessionLogPath = null,
    cwd,
    instructions,
    repoRoot,
    readRoots = [],
    buildBudget,
    /* Prompt 57: forwarded to the worker; only the studio worker reads it. */
    playtestBudget = 0,
    target = null,
    env = process.env,
    timeoutMs = numberOr(env.FORGE_CLAUDE_TIMEOUT_MS, DEFAULT_CLAUDE_TIMEOUT_MS),
    maxUsd = numberOr(env.FORGE_MAX_USD, DEFAULT_MAX_USD),
    model = env.FORGE_MODEL || null,
    systemPromptPath = SYSTEM_PROMPT_PATH,
    /*
     * Which worker holds the session. Defaults to the game one, so every
     * existing caller is unchanged.
     *
     * Prompt 32 needs a different tool set -- a task in somebody's own
     * repository must not be offered `run_build` (which would run a Wii
     * cross-compiler against their source tree) or `request_art`. That is a
     * difference in TOOL WIRING, which lives in the worker, so the clean seam
     * is which worker to spawn rather than a mode flag threaded through
     * sdk-worker.js's game pipeline. See forge/repo-worker.js.
     */
    workerPath = WORKER_PATH,
}) {
    /*
     * Request and reply go through FILES, not stdout. The SDK's child process
     * writes to stdout and stderr of its own accord, and one stray line would
     * turn the reply into unparseable JSON -- the parent would then report a
     * crash for a session that actually worked.
     */
    const scratch = mkdtempSync(join(tmpdir(), 'forge-sdk-'));
    const requestPath = join(scratch, 'request.json');
    const replyPath = join(scratch, 'reply.json');

    try {
        writeFileSync(requestPath, JSON.stringify({
            gameDir: cwd,
            repoRoot,
            instructions,
            readRoots,
            buildBudget,
            playtestBudget,
            target,
            maxUsd,
            model,
            systemPromptPath,
            /*
             * Prompt 35: where the CHILD writes a live session log, if the
             * caller wants one. It has to travel through here because
             * spawnSync blocks the parent for the whole session -- the parent
             * cannot report progress it is not awake to see.
             */
            sessionLogPath,
        }));

        const argv = [workerPath, requestPath, replyPath];
        const proc = spawnSync(process.execPath, argv, {
            cwd: repoRoot,
            encoding: 'utf8',
            timeout: timeoutMs,
            killSignal: 'SIGTERM',
            maxBuffer: 64 * 1024 * 1024,
            env,
        });

        if (proc.error) {
            const why = proc.error.code === 'ETIMEDOUT'
                ? `timed out after ${timeoutMs}ms`
                : proc.error.message;
            throw new ExecError(`the agent session could not be run: ${why}`);
        }

        let reply;
        try {
            reply = JSON.parse(readFileSync(replyPath, 'utf8'));
        } catch {
            /*
             * No reply at all: the worker died before it could write one. Its
             * stderr is the only evidence, so it goes in the message rather
             * than being swallowed into a generic failure.
             */
            throw new ExecError(
                `the agent session exited ${proc.status} without writing a result.\n`
                + `${(proc.stderr ?? '').trim() || '(no stderr)'}`,
            );
        }

        /* The worker's own failure -- a missing package, a missing key, a
         * schema it could not convert -- reported as this process's. */
        if (reply.failed) {
            throw new ExecError(reply.failed);
        }

        return {
            ...reply,
            /* Logged in place of a command line: there is no command line. The
             * instructions go in the log under their own heading either way. */
            argv: [
                /* reply.toolNames when the worker said; the default set
                 * otherwise, which is what a worker predating this field
                 * registers anyway. */
                'agent-sdk', `--tools ${(reply.toolNames ?? MCP_TOOL_NAMES).join(',')}`,
                `--max-budget-usd ${maxUsd}`,
                ...(model ? [`--model ${model}`] : []),
                `<${Buffer.byteLength(instructions, 'utf8')} bytes of instructions>`,
            ],
            stderr: `${reply.stderr ?? ''}${proc.stderr ?? ''}`,
        };
    } finally {
        rmSync(scratch, { recursive: true, force: true });
    }
}

function numberOr(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : fallback;
}
