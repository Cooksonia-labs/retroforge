/*
 * local-agent.js -- driving the AI the user already pays for, on their machine.
 *
 * Prompt 44's third way to pay. A consumer Claude or ChatGPT subscription
 * CANNOT be used from a server -- the credential is a browser login tied to a
 * person, not an API key, and the terms are about a person using a product.
 * So this mode runs the AGENT where that login already works, on the user's
 * own computer, and sends only the finished source to /api/v1 for the build.
 * Their subscription writes the game; our container compiles it.
 *
 * ARGV AS DATA, which is this directory's existing idiom -- cli/games.js's
 * `openerFor` returns `['cmd', '/c', 'start', '']` rather than shelling out,
 * for the reason stated there: the hard part is the argument list, and an
 * argument list is testable and a spawn is not. Every CLI here is a frozen
 * record with a `plan` function, so both adapters are exercised in full with
 * no CLI installed and no agent run.
 *
 * WHAT WAS MEASURED, AND WHAT WAS NOT. All of the Claude Code facts below come
 * from the binary on this machine (2.1.133) on 2026-11-14, including two that
 * cost real money or real time to establish. `codex` IS NOT INSTALLED HERE, so
 * its adapter is written to the contract in OpenAI's published documentation
 * and exercised against an injected spawn -- the argv is asserted, the
 * behaviour of the real binary is not. That is said here rather than
 * discovered later.
 *
 * FOUR THINGS ABOUT CLAUDE CODE THAT ARE NOT GUESSES:
 *
 *   1. `--bare` LOOKS IDEAL AND MUST NOT BE USED. Its own help text: "skip
 *      hooks, LSP, plugin sync, attribution, auto-memory ... and CLAUDE.md
 *      auto-discovery", which is exactly what a clean headless run wants --
 *      and then: "Anthropic auth is strictly ANTHROPIC_API_KEY or apiKeyHelper
 *      via --settings (OAuth and keychain are never read)." It would silently
 *      disable the one auth mode this entire mode exists for.
 *   2. `CLAUDE_CODE_DISABLE_CLAUDE_MDS=1` DOES THE USEFUL HALF AND KEEPS THE
 *      LOGIN. Proven by differential, not by reading a flag list, because the
 *      thing at stake is somebody's private instructions reaching an agent:
 *      a scratch directory holding a CLAUDE.md that said "the project
 *      passphrase is PINEAPPLE-7781" was asked for the passphrase twice.
 *      Without the variable: `PINEAPPLE-7781`. With it: `UNKNOWN`. And
 *      `claude auth status --json` still reported `claude.ai` / `max`, where
 *      `--bare` would have reported neither.
 *   3. A NON-FLAG ARGUMENT IS A PROMPT, NOT A SUBCOMMAND. Probing
 *      `claude "auth status"` as one argument started a full agent session and
 *      spent five minutes of real subscription credit. Every probe below uses
 *      a real subcommand or `--help`.
 *   4. `--append-system-prompt-file` AND `--system-prompt-file` EXIST BUT ARE
 *      NOT IN `--help`. Checked by passing each with no value: commander
 *      answers "argument missing" for a known option and "unknown option" for
 *      an invented one. Worth recording because forge/exec.js:168 depends on
 *      the first of them, and a reader checking `--help` would conclude the
 *      server's own forge path was broken.
 *
 * Nothing here imports anything but Node builtins and its siblings. See
 * cli/forge.js: the published package has to run on a machine with nothing
 * but Node, and test/cli/imports.test.js scans this file to make sure.
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { CliError, notConnected } from './errors.js';

/** How a CLI is authenticated, which decides who pays. */
export const AUTH_SUBSCRIPTION = 'subscription';
export const AUTH_API_KEY = 'api-key';
export const AUTH_NONE = 'none';

/**
 * How long a local forge may run before it is given up on.
 *
 * Generous, because this is somebody's own machine and their own
 * subscription: the agent is not costing the server anything and a long think
 * is not a hang. The number exists so a wedged CLI does not hold a terminal
 * forever, not to budget the work.
 */
export const DEFAULT_LOCAL_TIMEOUT_MS = 60 * 60 * 1000;

/* ------------------------------------------------------------ the adapters */

/**
 * Claude Code.
 *
 * `authMethod` is the field that distinguishes the two ways of paying, and it
 * is machine-readable, which is why this is the adapter with no heuristics in
 * it: `claude auth status --json` answers
 *
 *     {"loggedIn": true, "authMethod": "claude.ai",
 *      "apiProvider": "firstParty", "subscriptionType": "max"}
 *
 * and `claude.ai` means a subscription. An `ANTHROPIC_API_KEY` in the
 * environment reports differently, and that difference is REPORTED rather
 * than refused -- see `describeAuth`.
 */
const CLAUDE = Object.freeze({
    name: 'claude',
    label: 'Claude Code',
    binary: 'claude',
    install: 'npm i -g @anthropic-ai/claude-code',
    signIn: 'claude login',
    docs: 'https://claude.com/claude-code',

    /* A real subcommand, never bare words -- see trap 3 in the header. */
    authArgv: ['auth', 'status', '--json'],

    readAuth(stdout) {
        let parsed;
        try {
            parsed = JSON.parse(stdout);
        } catch {
            /*
             * UNREADABLE IS NOT SIGNED-OUT. A version whose output shape
             * changed would otherwise be reported as "run claude login",
             * which is advice that cannot help and sends somebody to re-auth
             * an account that was fine. Named as what it is instead.
             */
            return { kind: null, detail: 'its auth status could not be read' };
        }
        /*
         * AND "PARSED" IS NOT "UNDERSTOOD". `JSON.parse('null')` succeeds and
         * returns null, as do `'42'` and `'[]'` -- so a `?.loggedIn` read
         * alone sends every one of them down the signed-out path, which is the
         * advice this branch exists to avoid giving. A missing `loggedIn` in a
         * real object is a different thing and IS signed out.
         */
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return { kind: null, detail: 'its auth status could not be read' };
        }
        if (!parsed.loggedIn) {
            return { kind: AUTH_NONE, detail: 'it is not signed in' };
        }
        const method = typeof parsed.authMethod === 'string' ? parsed.authMethod : '';
        if (method === 'claude.ai') {
            const plan = typeof parsed.subscriptionType === 'string'
                ? parsed.subscriptionType
                : null;
            return {
                kind: AUTH_SUBSCRIPTION,
                detail: plan
                    ? `signed in to a Claude ${plan} subscription`
                    : 'signed in to a Claude subscription',
            };
        }
        return {
            kind: AUTH_API_KEY,
            /* Named, because the user is about to be told they are paying per
             * token rather than out of a subscription they already have. */
            detail: `signed in with ${method || 'an API key'}`,
        };
    },

    /**
     * The run.
     *
     * `-p` with `--output-format stream-json` so the terminal can show the
     * agent working rather than a cursor; `--verbose` because stream-json
     * requires it; `--permission-mode acceptEdits` because `-p` cannot show a
     * permission prompt and every Write would otherwise be denied -- which is
     * forge/exec.js's reasoning for the same flag on the server path, and the
     * reason the directory it runs in is a fresh scratch tree and nothing
     * else.
     *
     * `--append-system-prompt-file` rather than `--system-prompt-file`, and
     * that follows forge/exec.js:154 exactly: replacing Claude Code's own
     * system prompt would leave the agent holding Read/Write/Edit with no
     * idea how to use them well.
     */
    plan({ instructions, dir, systemPromptPath = null, maxUsd = null, model = null }) {
        const argv = ['-p', instructions];
        if (systemPromptPath) {
            argv.push('--append-system-prompt-file', systemPromptPath);
        }
        argv.push(
            '--output-format', 'stream-json',
            '--verbose',
            '--permission-mode', 'acceptEdits',
            /*
             * The agent may only touch the scratch tree. `--add-dir` is
             * additive to the cwd, so naming the cwd is not what this does --
             * it is named here because the cwd is a temp directory and the
             * alternative is relying on a default.
             */
            '--add-dir', dir,
        );
        if (model) {
            argv.push('--model', model);
        }
        if (maxUsd !== null) {
            /*
             * Honoured on the user's own bill. Passed anyway: on an API-key
             * login this is the only ceiling there is, and on a subscription
             * it is harmless.
             */
            argv.push('--max-budget-usd', String(maxUsd));
        }
        return { argv, env: CLAUDE_RUN_ENV };
    },
});

/**
 * The environment a local Claude Code run gets.
 *
 * ONE VARIABLE, AND IT IS THE WHOLE REASON THIS IS A SEPARATE CONSTANT. See
 * trap 2 in the header: without it the agent reads every CLAUDE.md it can find
 * -- the user's own `~/.claude/CLAUDE.md` included -- so a stranger's personal
 * working agreement would be appended to a game-writing agent's context, and
 * a local run would behave differently from a server run for reasons the user
 * cannot see. `--bare` would also do it and would kill the subscription login
 * this mode exists for.
 *
 * NOT a full environment: the user's PATH, their HOME and their keychain are
 * exactly what this run needs, because the credential is theirs.
 */
const CLAUDE_RUN_ENV = Object.freeze({
    CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1',
    /* The auto-memory layer, for the same reason: it is the user's notes about
     * their own work, not instructions for writing somebody's Wii game. */
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
});

/**
 * OpenAI's Codex CLI.
 *
 * NOT INSTALLED ON THE MACHINE THIS WAS WRITTEN ON, so everything here is the
 * published contract rather than a measurement, and the argv is what the tests
 * assert. Written out in full anyway: an adapter that exists is one a user
 * with codex installed can try and report on, and the alternative -- a
 * refusal saying "only Claude Code is supported" -- would be a worse product
 * for no less work.
 *
 * `codex login status` exits 0 when logged in and prints the active auth mode.
 * `codex exec` is the non-interactive form; `--json` gives newline-delimited
 * events, and `--output-last-message <file>` writes the final message out.
 */
const CODEX = Object.freeze({
    name: 'codex',
    label: 'OpenAI Codex CLI',
    binary: 'codex',
    install: 'npm i -g @openai/codex',
    signIn: 'codex login',
    docs: 'https://developers.openai.com/codex/cli',

    authArgv: ['login', 'status'],

    readAuth(stdout, { status = 0 } = {}) {
        /*
         * THE EXIT CODE IS THE ANSWER AND THE TEXT IS THE DETAIL -- the other
         * way round from Claude Code, which has `--json`. A non-zero status is
         * "not logged in"; the text says how.
         */
        if (status !== 0) {
            return { kind: AUTH_NONE, detail: 'it is not signed in' };
        }
        const text = String(stdout ?? '');
        /*
         * An API key is the thing being distinguished, so it is what is
         * matched -- and ANYTHING ELSE from a zero exit is a subscription,
         * rather than the reverse. A `codex login status` wording this does
         * not recognise then reads as "signed in", which is true, instead of
         * as "not signed in", which would refuse a working CLI.
         */
        if (/api[\s-]?key/i.test(text)) {
            return { kind: AUTH_API_KEY, detail: 'signed in with an API key' };
        }
        return {
            kind: AUTH_SUBSCRIPTION,
            detail: 'signed in to a ChatGPT subscription',
        };
    },

    plan({ instructions, dir, model = null }) {
        const argv = ['exec', '--json'];
        if (model) {
            argv.push('--model', model);
        }
        argv.push(
            /* Codex sandboxes by default and this run has to write the game.
             * The directory is a fresh temp tree holding nothing else, which
             * is what makes that acceptable -- the same bargain the Claude
             * adapter's acceptEdits makes. */
            '--cd', dir,
            '--sandbox', 'workspace-write',
        );
        /*
         * NO `--output-last-message`. It exists, and it would be the obvious
         * flag to reach for, and nothing here would read the file: what gets
         * uploaded is the tree on disk, and the agent's closing paragraph is
         * prose. A flag whose output nobody reads is a line a later reader has
         * to work out the purpose of.
         *
         * LAST, after every flag: the prompt is a positional, and one starting
         * with a dash would otherwise be read as an option.
         */
        argv.push(instructions);
        return { argv, env: {} };
    },
});

/**
 * Every CLI this can drive, in preference order.
 *
 * Claude Code first because it is the one measured here, and because the
 * server's own two agent paths are Claude Code -- so a `--local` run through
 * it produces a game by the same route as a run on the house key, which is
 * the closest this mode gets to "the same game comes out".
 */
export const LOCAL_AGENTS = Object.freeze([CLAUDE, CODEX]);

/** One adapter by name, or a refusal naming the set. */
export function agentNamed(name) {
    const found = LOCAL_AGENTS.find((agent) => agent.name === name);
    if (!found) {
        throw new CliError(
            `"${name}" is not a local agent forge knows how to drive. `
            + `Valid: ${LOCAL_AGENTS.map((a) => a.name).join(', ')}.`,
        );
    }
    return found;
}

/* ------------------------------------------------------------- detection */

/**
 * Is this CLI on the PATH, and what does it say about its login?
 *
 * `spawnSync` rather than `which`: a tool can be on the PATH and not run --
 * a broken npm link, a shim for a version that was removed -- and "it is
 * installed" is not the question. The question is whether it answers.
 *
 * @param {object} agent one of LOCAL_AGENTS
 * @param {{spawnImpl?: Function}} options
 * @returns {{agent: object, present: boolean, kind: string|null, detail: string}}
 */
export function probeAgent(agent, { spawnImpl = spawnSync } = {}) {
    let result;
    try {
        result = spawnImpl(agent.binary, agent.authArgv, {
            encoding: 'utf8',
            /*
             * NO STDIN. Measured: `claude -p` waits on stdin and warns "no
             * stdin data received in 3s" before proceeding, so a probe that
             * inherited a terminal's stdin would hang for three seconds per
             * CLI and a probe that inherited a pipe could hang for longer.
             */
            stdio: ['ignore', 'pipe', 'pipe'],
            timeout: 30_000,
        });
    } catch (cause) {
        /* spawnSync does not throw for a missing binary -- it returns an
         * error -- so reaching here means something stranger, and it is
         * reported rather than rounded to "not installed". */
        return {
            agent, present: false, kind: null, detail: `it could not be run (${cause.message})`,
        };
    }

    if (result?.error?.code === 'ENOENT') {
        return { agent, present: false, kind: null, detail: 'it is not installed' };
    }
    if (result?.error) {
        return {
            agent,
            present: false,
            kind: null,
            detail: `it could not be run (${result.error.message})`,
        };
    }

    const auth = agent.readAuth(result.stdout ?? '', { status: result.status ?? 0 });
    return { agent, present: true, ...auth };
}

/**
 * The CLI a local run should use, or a refusal that says what to do.
 *
 * FOUR REFUSALS, each naming its own fix, because "no agent found" is four
 * different problems and three of them are one command away from solved.
 *
 * AN API-KEY LOGIN IS ALLOWED, and that is the judgement call here. This mode
 * is advertised as "your subscription", so refusing an API-key login would be
 * defensible -- and it would be a worse product: the user still pays, the run
 * still works, and the alternative is telling somebody with a working CLI that
 * they cannot use it. It is REPORTED instead, in those words, because somebody
 * who thinks they are spending a subscription and is spending per-token
 * credit is owed the difference.
 *
 * @param {{tool?: string|null, spawnImpl?: Function}} options
 */
export function detectLocalAgent({ tool = null, spawnImpl = spawnSync } = {}) {
    const wanted = tool ? [agentNamed(tool)] : LOCAL_AGENTS;
    const probes = wanted.map((agent) => probeAgent(agent, { spawnImpl }));

    const usable = probes.find(
        (probe) => probe.present
            && (probe.kind === AUTH_SUBSCRIPTION || probe.kind === AUTH_API_KEY),
    );
    if (usable) {
        return usable;
    }

    /*
     * Nothing usable. The message is built from what was actually found, so
     * "install Claude Code" is never printed at somebody who has it installed
     * and signed out -- which is the refusal that makes a person doubt the
     * tool rather than fix the problem.
     */
    const present = probes.filter((probe) => probe.present);
    if (present.length === 0) {
        const lines = wanted.map(
            (agent) => `  ${agent.label}:  ${agent.install}    then: ${agent.signIn}`,
        );
        throw notConnected(
            '--local runs the AI on YOUR machine, and no agent CLI was found.\n'
            + `${lines.join('\n')}\n`
            + 'Either one works. Without --local, forge uses the server\'s key and '
            + 'its free tier.',
        );
    }

    /* Installed and not usable: say which, and what each one needs. */
    const lines = present.map(
        (probe) => `  ${probe.agent.label}: ${probe.detail} -- run \`${probe.agent.signIn}\``,
    );
    throw notConnected(
        `--local found an agent CLI, but cannot use it:\n${lines.join('\n')}`,
    );
}

/**
 * One line a person can act on, for the top of a local run.
 *
 * SAYS WHO PAYS, in the words the account page uses, because that is the whole
 * point of Prompt 44 and the one thing a user cannot find out by looking.
 */
export function describeAuth(probe) {
    const where = `${probe.agent.label} on this machine`;
    if (probe.kind === AUTH_API_KEY) {
        return `${where}: ${probe.detail}. That bills your API account per token, `
            + 'not a subscription you already pay for.';
    }
    return `${where}: ${probe.detail}. The agent runs here and costs you nothing `
        + 'beyond that subscription; only the build runs on the server.';
}

/* ------------------------------------------------------------- the run */

/**
 * A fresh directory for one local forge, OUTSIDE any checkout.
 *
 * `os.tmpdir()` rather than `./`, and that is not tidiness. Claude Code
 * discovers CLAUDE.md by walking UP from the working directory, so a scratch
 * tree inside a repository inherits that repository's instructions -- and the
 * one place a forge user is most likely to run this is inside a project.
 * `CLAUDE_CODE_DISABLE_CLAUDE_MDS` covers it too; this is the second lock on
 * the same door, because the failure is silent and it is somebody else's
 * prompt reaching an agent.
 */
export function localScratchDir(slug = 'forge', { root = tmpdir() } = {}) {
    const safe = String(slug).replace(/[^a-z0-9-]/gi, '').slice(0, 40) || 'forge';
    return mkdtempSync(join(root, `forge-local-${safe}-`));
}

/**
 * Runs the agent and streams what it says.
 *
 * Returns when the CLI exits. The RESULT IS THE DIRECTORY, not the agent's
 * final message: what gets uploaded is the files on disk, and a well-behaved
 * agent's closing paragraph is prose. `onEvent` gets each parsed JSON line so
 * the caller can print progress; a line that does not parse is handed over as
 * text rather than dropped, because a CLI printing a warning to stdout should
 * not look like silence.
 *
 * @param {{probe: object, instructions: string, dir: string,
 *          systemPromptPath?: string|null, maxUsd?: number|null,
 *          model?: string|null, timeoutMs?: number, onEvent?: Function,
 *          spawnImpl?: Function, env?: object}} input
 */
export async function runLocalAgent({
    probe,
    instructions,
    dir,
    systemPromptPath = null,
    maxUsd = null,
    model = null,
    timeoutMs = DEFAULT_LOCAL_TIMEOUT_MS,
    onEvent = () => {},
    spawnImpl = spawn,
    env = process.env,
}) {
    if (!instructions || typeof instructions !== 'string') {
        throw new CliError('a local forge needs instructions to give the agent.');
    }
    if (!dir || !existsSync(dir)) {
        throw new CliError(`the local forge directory does not exist: ${dir}`);
    }

    const { argv, env: extra } = probe.agent.plan({
        instructions, dir, systemPromptPath, maxUsd, model,
    });

    const child = spawnImpl(probe.agent.binary, argv, {
        cwd: dir,
        /*
         * The user's own environment, plus the adapter's. Theirs first,
         * because the credential is in it -- a login in the keychain, a
         * CLAUDE_CODE_OAUTH_TOKEN, an OPENAI_API_KEY. This is the exact
         * opposite of server/metering.js:forgeEnv, which strips all of that,
         * and the reason is the same fact seen from the other side: there the
         * credential belongs to the operator and must not leak into a user's
         * run; here it belongs to the user and is the point.
         */
        env: { ...env, ...extra },
        /* No stdin: see probeAgent. The agent has nothing to read. */
        stdio: ['ignore', 'pipe', 'pipe'],
    });

    return new Promise((resolve, reject) => {
        let settled = false;
        let stderr = '';
        let pending = '';

        const timer = timeoutMs > 0
            ? setTimeout(() => {
                if (settled) {
                    return;
                }
                settled = true;
                child.kill('SIGTERM');
                reject(new CliError(
                    `${probe.agent.label} did not finish within `
                    + `${Math.round(timeoutMs / 60000)} minutes. The scratch directory is `
                    + `left at ${dir} so nothing it wrote is lost.`,
                ));
            }, timeoutMs)
            : null;

        const finish = (fn, value) => {
            if (settled) {
                return;
            }
            settled = true;
            if (timer) {
                clearTimeout(timer);
            }
            fn(value);
        };

        child.stdout?.setEncoding('utf8');
        child.stdout?.on('data', (chunk) => {
            pending += chunk;
            /*
             * NEWLINE-DELIMITED JSON, SPLIT ON NEWLINES AND NOT ON CHUNKS. A
             * stream event can arrive in two reads and two events can arrive
             * in one, so a parser keyed off the chunk boundary drops the
             * first long message it meets -- and the agent's longest messages
             * are the interesting ones.
             */
            const lines = pending.split('\n');
            pending = lines.pop() ?? '';
            for (const line of lines) {
                if (line.trim() === '') {
                    continue;
                }
                try {
                    onEvent(JSON.parse(line));
                } catch {
                    onEvent({ type: 'text', text: line });
                }
            }
        });

        child.stderr?.setEncoding('utf8');
        child.stderr?.on('data', (chunk) => {
            /* Kept, not printed: a CLI's stderr is full of warnings that are
             * not failures, and it is only worth showing if the run fails. */
            stderr = `${stderr}${chunk}`.slice(-4000);
        });

        child.on('error', (cause) => finish(reject, new CliError(
            `${probe.agent.label} could not be started: ${cause.message}`,
        )));

        child.on('close', (code) => {
            if (pending.trim() !== '') {
                try {
                    onEvent(JSON.parse(pending));
                } catch {
                    onEvent({ type: 'text', text: pending });
                }
            }
            if (code === 0) {
                finish(resolve, { dir, stderr });
                return;
            }
            finish(reject, new CliError(
                `${probe.agent.label} exited ${code}. The scratch directory is left at `
                + `${dir}, so you can look at what it wrote.`
                + (stderr.trim() ? `\n${stderr.trim()}` : ''),
            ));
        });
    });
}
