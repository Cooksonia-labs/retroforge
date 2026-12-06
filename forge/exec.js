/*
 * exec.js -- the three things forge actually shells out to.
 *
 * Everything here touches the outside world, which is why it is one small file
 * separate from run.js: the orchestration is tested against fakes of these
 * functions, with no Docker, no `claude` and no API spend.
 *
 * The claude flags are the interesting part. They were read off
 * `claude --help` (2.1.220) rather than recalled, and the JSON field names
 * below off a real `--output-format json` run, because a field that does not
 * exist reads as `undefined` and would silently log every run as costing
 * nothing.
 */

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { totalTokens } from './usage.js';

/*
 * forge/system-prompt.md -- the agent's standing knowledge: its role, what it
 * may touch, the libogc/GRRLIB/common cheatsheet, the hardware rules and the
 * content rules. Resolved relative to this file rather than to the working
 * directory, because forge runs with cwd set to the GAME, not the repo.
 */
export const SYSTEM_PROMPT_PATH = fileURLToPath(new URL('./system-prompt.md', import.meta.url));

/*
 * forge/studio-prompt.md -- the same job for a STUDIO session, and a separate
 * file rather than a flag because the two have almost nothing in common.
 *
 * The game prompt is 21,869 bytes of "customise a Wii game template": a
 * GRRLIB 2D draw-call cheatsheet, the `request_art` contract, the REAL-GAME
 * BAR, "always update the game's identity", and an instruction to finish by
 * writing `description.md`. A studio session is forbidden from writing
 * `description.md` (DESCRIBE_MILESTONE turns it off precisely because that
 * root is a stranger's checkout), is held to its milestone's acceptance rather
 * than to the REAL-GAME BAR, and may be writing GX 3D in somebody else's
 * repository that is not a game at all.
 *
 * `request_art` IS on the studio tool list -- STUDIO_TOOL_NAMES derives from
 * TOOL_NAMES -- and studio-worker.js leaves it unwired, so it refuses
 * legibly. That makes sending its CONTRACT worse, not better: a contract
 * reads as a promise, and an agent that plans around a tool which then
 * refuses has lost the turns either way.
 *
 * So sending it the game prompt is not merely wasteful at a session's length
 * and price -- it instructs the agent to do two things the pipeline then
 * refuses, which is how a model ends up fighting its own tooling.
 *
 * FOUND BY READING WHAT A REAL SESSION WAS SENT. The studio path had no
 * systemPromptPath of its own, so it took runClaudeViaSdk's default, which is
 * the game prompt -- silently, because a wrong-but-plausible system prompt
 * produces a session that merely works less well. Nothing asserted the wiring;
 * test/forge/studio-prompt.test.js now does.
 */
export const STUDIO_PROMPT_PATH = fileURLToPath(new URL('./studio-prompt.md', import.meta.url));

/*
 * 30 minutes, from measurement rather than taste: the first live forge run's
 * creative invocation took 685 seconds -- 11.4 minutes -- over 28 turns, and
 * was still not finished (it was stopped by an account limit, not by this
 * timeout). A 15-minute ceiling would leave a genuine reskin of a 1,500-line
 * game racing the clock, and losing that race wastes the whole invocation.
 *
 * It is still a ceiling, because a wedged invocation must not hold the run open
 * for ever. Spend is bounded separately and more usefully by --max-budget-usd.
 */
export const DEFAULT_CLAUDE_TIMEOUT_MS = 30 * 60 * 1000;
/* A compile of a template is ~20s on this machine; the first one in a session
 * may also build the 607 MB toolchain image. */
export const DEFAULT_BUILD_TIMEOUT_MS = 30 * 60 * 1000;
export const DEFAULT_SCRIPT_TIMEOUT_MS = 10 * 60 * 1000;
/* A ceiling on the whole run's spend, not per invocation. */
export const DEFAULT_MAX_USD = 5;

/*
 * The reviewer is much smaller than the forger: it reads three PNGs and writes
 * a paragraph. Measured against the creative invocation, which has taken up to
 * 90 turns and $11.59, this is a different order of job -- so it gets its own
 * ceilings rather than inheriting ones sized for writing a game. Low enough
 * that a wedged reviewer cannot quietly cost more than the game did.
 */
export const DEFAULT_REVIEW_TIMEOUT_MS = 5 * 60 * 1000;
export const DEFAULT_REVIEW_MAX_USD = 1;

/*
 * The content gate is smaller again: no tools, one turn, two lines back.
 *
 * MEASURED, because "cheap" deserves a number rather than an adjective.
 * Six real calls on Haiku: $0.026 to $0.049 each, 20 to 45 seconds each.
 *
 * Those are worse than they look like they should be, and the reason is worth
 * writing down: almost none of it is the gate's own question, which is a few
 * hundred tokens. It is the ~6,000-token cache write for Claude Code's own
 * system prompt, which `claude -p` sends on every invocation whatever else you
 * do. The same two lines through the Messages API would be a fraction of a
 * cent and about a second.
 *
 * SO WHY THIS PATH. Because the Messages API needs an ANTHROPIC_API_KEY and
 * there is none here -- that is not an oversight, it is the design: both agent
 * paths ride the `claude` CLI's own login, which is why forge works on a
 * machine with no key at all (agent-sdk.js's own error message promises
 * exactly that). A gate that only works where a key has been provisioned would
 * be a gate that silently does not run. See the header of gate.js.
 *
 * In proportion: against a build's $5 ceiling and 13-25 minutes, the gate is
 * about one percent of the money and three percent of the wall clock. If an
 * API key ever exists here, moving this one call to the Messages API is the
 * obvious win and the numbers above are what to beat.
 *
 * The ceilings are roughly five times the measured worst case -- enough that
 * normal variance never trips them, small enough that a gate which started
 * looping stops long before it is interesting.
 */
export const DEFAULT_GATE_TIMEOUT_MS = 3 * 60 * 1000;
export const DEFAULT_GATE_MAX_USD = 0.25;
export const DEFAULT_GATE_MODEL = 'claude-haiku-4-5';

export class ExecError extends Error {}

/*
 * The tools the forge agent gets. Bash is MISSING ON PURPOSE: forge owns the
 * build loop, so there is exactly one path to a compiler and exactly one place
 * the compiler's output is recorded. An agent that could run make would also be
 * able to iterate without forge noticing, and forge-log.md would stop being a
 * record of what happened.
 */
export const AGENT_TOOLS = ['Read', 'Write', 'Edit', 'Glob', 'Grep'];

function numberOr(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : fallback;
}

/**
 * Builds the argv for one `claude -p` call. Separate from running it so the
 * command can be logged and asserted without a subprocess.
 */
export function claudeArgv({
    instructions,
    templatesDir,
    maxUsd,
    model = null,
    systemPromptPath = SYSTEM_PROMPT_PATH,
    /* The forger's set by default; the reviewer passes REVIEW_TOOLS. */
    tools = AGENT_TOOLS,
    extra = [],
}) {
    const argv = ['-p', instructions];

    /*
     * APPEND, not replace. --system-prompt would discard Claude Code's own
     * system prompt along with everything it knows about using its tools --
     * the agent would still have Read/Write/Edit and no idea how to use
     * them well. The -file form keeps the prompt on disk (so it is a
     * reviewable artefact, and a gated one) and keeps the logged command
     * line short enough to read.
     *
     * Conditional because the content gate passes null. That call writes no
     * game and makes no edits, so forge/system-prompt.md would be ~1,800
     * tokens of game-writing instruction attached to a yes/no question --
     * paid for on every forge, and more likely to muddy a classifier than
     * help it.
     */
    if (systemPromptPath) {
        argv.push('--append-system-prompt-file', systemPromptPath);
    }

    argv.push(
        /* A single JSON object on stdout: the reply text plus cost, turns and
         * permission denials. Prompt 28 wants the cost in game.json later. */
        '--output-format', 'json',
        /* -p cannot show a permission prompt, so without this every Edit is
         * denied and the agent returns having changed nothing. */
        '--permission-mode', 'acceptEdits',
        '--tools', tools.join(','),
        '--max-budget-usd', String(maxUsd),
    );

    /*
     * Read access to the shared engine's headers. CLAUDE.md forbids coding
     * against a libogc/GRRLIB signature from memory, and these headers are the
     * only cure -- the agent cannot do the job without them.
     *
     * This also grants WRITE access to templates/, which the instructions
     * forbid and which run.js enforces afterwards by diffing git status
     * against a baseline taken before the run. The guard is the check, not the
     * instruction.
     *
     * Omitted entirely when no directory is given, which is how the reviewer
     * runs: it has nothing to read outside the game it is looking at, so the
     * grant would be a hole for no benefit.
     */
    if (templatesDir) {
        argv.push('--add-dir', templatesDir);
    }
    if (model) {
        argv.push('--model', model);
    }
    return argv.concat(extra);
}

/**
 * Runs one `claude -p` to completion.
 *
 * @returns {{
 *   argv: string[], exitCode: number, text: string, stderr: string,
 *   costUsd: number|null, tokens: number|null, turns: number|null,
 *   sessionId: string|null,
 *   permissionDenials: object[], isError: boolean, raw: string,
 * }}
 */
export function runClaude({
    cwd,
    instructions,
    templatesDir,
    env = process.env,
    timeoutMs = numberOr(env.FORGE_CLAUDE_TIMEOUT_MS, DEFAULT_CLAUDE_TIMEOUT_MS),
    maxUsd = numberOr(env.FORGE_MAX_USD, DEFAULT_MAX_USD),
    model = env.FORGE_MODEL || null,
    tools = AGENT_TOOLS,
    systemPromptPath = SYSTEM_PROMPT_PATH,
}) {
    /* Overridable so the repair loop can be exercised end to end against a
     * stub that fails once and then fixes itself -- a repair path that has
     * never repaired anything is untested code. */
    const command = env.FORGE_CLAUDE_CMD || 'claude';

    /*
     * Checked here rather than left to claude, which would refuse the whole
     * invocation. The failure is the same either way; this one names forge's
     * own file so it is obvious the repo is broken rather than the request.
     */
    if (systemPromptPath && !existsSync(systemPromptPath)) {
        throw new ExecError(
            `the forge agent's system prompt is missing: ${systemPromptPath}. ` +
            'Every run prepends it, so there is nothing sensible to do without it.',
        );
    }

    const argv = claudeArgv({
        instructions, templatesDir, maxUsd, model, tools, systemPromptPath,
    });

    const proc = spawnSync(command, argv, {
        cwd,
        encoding: 'utf8',
        timeout: timeoutMs,
        killSignal: 'SIGTERM',
        /* The instructions can be ~25 KB and the reply unbounded; the default
         * 1 MB cap would truncate a long reply into invalid JSON. */
        maxBuffer: 64 * 1024 * 1024,
        env,
    });

    if (proc.error) {
        const why = proc.error.code === 'ETIMEDOUT'
            ? `timed out after ${timeoutMs}ms`
            : proc.error.message;
        throw new ExecError(`${command}: ${why}`);
    }

    const stdout = proc.stdout ?? '';
    const parsed = parseClaudeJson(stdout);

    return {
        argv: [command, ...redactInstructions(argv)],
        exitCode: proc.status ?? -1,
        text: claudeText(parsed, stdout),
        stderr: proc.stderr ?? '',
        costUsd: typeof parsed?.total_cost_usd === 'number' ? parsed.total_cost_usd : null,
        /* Prompt 28. One reader for both paths -- see forge/usage.js on why
         * the cache buckets are in the total. */
        tokens: totalTokens(parsed?.usage),
        turns: typeof parsed?.num_turns === 'number' ? parsed.num_turns : null,
        sessionId: parsed?.session_id ?? null,
        permissionDenials: Array.isArray(parsed?.permission_denials)
            ? parsed.permission_denials
            : [],
        isError: parsed ? parsed.is_error === true : (proc.status ?? -1) !== 0,
        raw: stdout,
    };
}

/*
 * Phrases that mean "the agent was refused before it could work". Kept as a
 * SECONDARY signal only, because a denylist of wordings cannot catch the next
 * wording -- the structural test in notRepairable() is the primary one. These
 * exist to turn a correct abort into a message that names the actual problem.
 */
const REFUSAL_PATTERNS = [
    /*
     * The SHAPE, not the instance. The first version of this listed
     * "hit your weekly limit" because that is the wording one live run
     * produced -- and the very next run produced "You've hit your session
     * limit", which the list missed, so forge built the game and then blamed
     * the agent for not writing a description it had been cut off before
     * reaching. Enumerating which word goes in the middle was the bug; the
     * middle is the part that varies.
     */
    /hit your \w+ limit/,
    /\b\w+ limit (?:reached|exceeded)/,
    /rate limit/,
    /credit balance is too low/,
    /invalid api key/,
    /authentication_error/,
    /please run \/login/,
    /exceeded your budget/,
    /max budget/,
];

/**
 * Whether a claude result is a condition that re-invoking cannot fix.
 *
 * Learned from a live run: the account hit its weekly limit mid-task, and forge
 * then spent all three repair attempts on invocations that returned the limit
 * message in under eight seconds at $0.00 and one turn each. The compile error
 * waiting to be fixed was an ordinary half-finished rename that a single real
 * repair would almost certainly have cleared -- so the budget that would have
 * fixed the game was burned against a wall.
 *
 * Two signals, deliberately in this order:
 *
 *  - STRUCTURAL: a non-zero exit having spent nothing and taken no more than
 *    one turn. No model work happened, whatever the reason, so the next
 *    invocation will do the same. This keeps working when the wording changes.
 *  - TEXTUAL: a known refusal phrase, which also catches the case the
 *    structural test cannot -- an invocation cut off AFTER doing real work,
 *    like the one above that ran 28 turns and $3.65 before being stopped.
 *
 * @returns {string|null} why it cannot be repaired, or null if it can
 */
export function notRepairable(result) {
    /*
     * A runner that KNOWS, said so. The Agent SDK path reads this condition off
     * a typed enum -- subtype `error_max_budget_usd`, terminal_reason
     * `blocking_limit` -- so it needs none of the guesswork below. Checked
     * first because it is the only signal here that cannot be wrong about a
     * wording it has never seen.
     */
    if (typeof result.notRepairable === 'string' && result.notRepairable !== '') {
        return result.notRepairable;
    }

    const text = `${result.text ?? ''}\n${result.stderr ?? ''}`.toLowerCase();

    if (REFUSAL_PATTERNS.some((p) => p.test(text))) {
        return `the agent was refused: "${(result.text ?? '').trim().split('\n')[0]}"`;
    }

    if (result.exitCode !== 0 && (result.costUsd ?? 0) === 0 && (result.turns ?? 0) <= 1) {
        return (
            `the agent exited ${result.exitCode} having spent nothing and taken ` +
            `${result.turns ?? 0} turn(s), so no model work happened. Re-invoking ` +
            'would do the same.'
        );
    }

    return null;
}

/**
 * The readable half of a `claude -p --output-format json` reply.
 *
 * `result` is on the SUCCESS subtype only; the error subtypes
 * (error_during_execution, error_max_turns, error_max_budget_usd) carry
 * `errors[]` instead and no `result` at all. Reading `.result ?? stdout` -- what
 * this did until Prompt 19 -- therefore fell through to the whole JSON object
 * on exactly the failures somebody needs to read, and forge-log.md recorded a
 * blob where the explanation should be. Confirmed against the SDK's type
 * definitions, which describe the same message shape both paths produce.
 */
function claudeText(parsed, stdout) {
    if (!parsed) {
        /* Not JSON at all: crashed, killed, or a different --output-format.
         * Whatever came out is the best there is. */
        return stdout.trim();
    }
    if (typeof parsed.result === 'string') {
        return parsed.result;
    }
    if (Array.isArray(parsed.errors) && parsed.errors.length > 0) {
        return parsed.errors.join('\n');
    }
    /* JSON, but neither field. Name the subtype rather than printing the
     * object, so the log says what happened in one line. */
    return parsed.subtype
        ? `the agent stopped: ${parsed.subtype}`
        : stdout.trim();
}

/*
 * A crashed or killed claude prints something that is not JSON, and that is
 * information rather than an error -- the caller still wants the exit code and
 * whatever came out. Returns null instead of throwing.
 */
function parseClaudeJson(stdout) {
    const text = stdout.trim();
    if (!text.startsWith('{')) {
        return null;
    }
    try {
        return JSON.parse(text);
    } catch {
        return null;
    }
}

/* The instructions are ~25 KB and go in forge-log.md under their own heading;
 * repeating them inside the logged command line would make it unreadable. */
function redactInstructions(argv) {
    return argv.map((arg, i) =>
        argv[i - 1] === '-p' ? `<${Buffer.byteLength(arg, 'utf8')} bytes of instructions>` : arg);
}

/**
 * Runs a repo script and returns its combined output.
 *
 * Combined on purpose: toolchain/build.sh prints the compiler log to stdout on
 * success and the failing tail to STDERR on failure (build.sh:91-101), and the
 * failing tail is exactly what the next repair invocation needs. Reading only
 * stdout would hand the agent an empty log.
 *
 * @returns {{argv: string[], ok: boolean, exitCode: number, output: string}}
 */
export function runScript({ command, args, cwd, timeoutMs = DEFAULT_SCRIPT_TIMEOUT_MS, env = process.env }) {
    const proc = spawnSync(command, args, {
        cwd,
        encoding: 'utf8',
        timeout: timeoutMs,
        killSignal: 'SIGTERM',
        maxBuffer: 64 * 1024 * 1024,
        env,
    });

    const output = `${proc.stdout ?? ''}${proc.stderr ?? ''}`;

    if (proc.error) {
        const why = proc.error.code === 'ETIMEDOUT'
            ? `timed out after ${timeoutMs}ms`
            : proc.error.message;
        return {
            argv: [command, ...args],
            ok: false,
            exitCode: -1,
            output: `${output}\n${command}: ${why}`.trim(),
        };
    }

    return {
        argv: [command, ...args],
        ok: proc.status === 0,
        exitCode: proc.status ?? -1,
        output,
    };
}

/*
 * The reviewer's tools: Read and nothing else.
 *
 * It looks at PNGs and writes a paragraph. No Write, no Edit, and no --add-dir:
 * a reviewer that can edit the thing it is reviewing can "fix" a problem
 * instead of reporting it, and forge would then have a verdict with no idea
 * what changed to earn it. The revise pass is a separate invocation through the
 * normal path, which on the Agent SDK path keeps it inside the jail.
 */
export const REVIEW_TOOLS = ['Read'];

/**
 * One read-only `claude -p`, for looking rather than building.
 *
 * Same ten-field contract and the same argv builder as runClaude, so the log
 * and notRepairable() treat it identically -- it differs only in what it is
 * allowed to touch.
 */
export function runClaudeReadOnly({
    cwd,
    instructions,
    env = process.env,
    timeoutMs = numberOr(env.FORGE_REVIEW_TIMEOUT_MS, DEFAULT_REVIEW_TIMEOUT_MS),
    maxUsd = numberOr(env.FORGE_REVIEW_MAX_USD, DEFAULT_REVIEW_MAX_USD),
    model = env.FORGE_MODEL || null,
}) {
    return runClaude({
        cwd,
        instructions,
        /* Not passed: there is no --add-dir for a reviewer. The frames are
         * inside the game directory, which is already its cwd. */
        templatesDir: null,
        env,
        timeoutMs,
        maxUsd,
        model,
        tools: REVIEW_TOOLS,
    });
}

/*
 * The gate gets NO tools at all -- not even Read.
 *
 * It is answering a question about a sentence it was handed. There is nothing
 * on disk it needs and nothing it should be able to look at: at the moment it
 * runs, the game directory does not exist yet, and the only other thing in
 * reach would be this repository. A tool here would be a capability with no
 * job.
 */
export const GATE_TOOLS = [];

/**
 * One tool-less `claude -p`, for deciding whether to build a prompt at all.
 *
 * Same ten-field contract and the same argv builder as runClaude, so a gate
 * call logs and fails like every other invocation -- it differs in having no
 * tools, no system-prompt file, a tiny budget and a cheap model.
 */
export function runClaudeGate({
    cwd,
    instructions,
    env = process.env,
    timeoutMs = numberOr(env.FORGE_GATE_TIMEOUT_MS, DEFAULT_GATE_TIMEOUT_MS),
    maxUsd = numberOr(env.FORGE_GATE_MAX_USD, DEFAULT_GATE_MAX_USD),
    /*
     * Not env.FORGE_MODEL. That knob picks the model that WRITES the game, and
     * inheriting it here would silently move the gate onto Opus the moment
     * somebody tuned the forger -- paying Opus prices for a two-line answer.
     */
    model = env.FORGE_GATE_MODEL || DEFAULT_GATE_MODEL,
}) {
    return runClaude({
        cwd,
        instructions,
        templatesDir: null,
        env,
        timeoutMs,
        maxUsd,
        model,
        tools: GATE_TOOLS,
        systemPromptPath: null,
    });
}

/**
 * One build of one game, always through toolchain/build.sh.
 *
 * Lives here rather than in cli.js because TWO callers need it and they must
 * not drift: forge's own repair loop, and the `run_build` tool on the Agent SDK
 * path, where the agent compiles its own work mid-session. Two copies of this
 * would mean the agent and forge could be compiling with different flags, and
 * the one place that would show up is a game that builds for the agent and
 * fails for forge.
 *
 * @returns {{argv: string[], ok: boolean, exitCode: number, output: string, artifactPath: string|null}}
 */
export function buildGame({
    gameDir, repoRoot, target = null, env = process.env,
    timeoutMs = DEFAULT_BUILD_TIMEOUT_MS,
}) {
    const result = runScript({
        /* CLAUDE.md's first convention is one build entry point, so that a
         * build is identical on a laptop and in CI. The game is passed as a
         * path relative to the repo root because build.sh derives the game's
         * name from the directory's basename.
         *
         * --target is OMITTED when nothing asked for one, rather than passed
         * as 'wii'. build.sh already defaults to wii, and the argv is what
         * the log shows an agent: a flag that appears only when somebody
         * chose it says more than one that is always there. */
        command: './toolchain/build.sh',
        args: target ? ['--target', target, gameDir] : [gameDir],
        cwd: repoRoot,
        timeoutMs,
        /*
         * Wider than build.sh's 80-line default for a human at a terminal.
         * That tail is the only compiler output anyone gets -- the full log is
         * a tempfile deleted on exit -- and `tail` keeps the LAST n lines, so
         * one bad #include producing a cascade of knock-on errors would push
         * the real cause off the top. The repair instructions tell the agent to
         * read the first error; this is what makes the first error present to
         * read.
         */
        env: { ...env, LOG_TAIL_LINES: env.LOG_TAIL_LINES ?? '400' },
    });

    /*
     * THE BUILT ARTIFACT, whatever shape this console's is.
     *
     * Named `artifactPath` and not `dolPath` since Prompt 30: a PlayStation 1
     * build produces a .cue (beside a .bin), and a field called `dolPath`
     * holding a path to a .cue is a lie in a field name. The two consoles
     * that do produce a .dol are unaffected.
     *
     * The alternation is anchored on the `-> ` that build.sh prints, so this
     * reads the ONE line build.sh commits to rather than scanning the whole
     * compiler log for anything that looks like a path.
     *
     * NINE CONSOLES, EIGHT EXTENSIONS. wii and gc share .dol; ps1 is .cue (the
     * half of its pair an emulator is pointed at); gba is .gba; genesis is
     * .gen; n64 is .z64; nds is .nds; dreamcast is .elf (the half an EMULATOR
     * is pointed at, with 1ST_READ.BIN beside it for a disc -- the same
     * pick-one-of-a-pair the PlayStation needs); psp is .PBP, and that
     * capital is not a typo -- custom firmware
     * looks for the literal filename EBOOT.PBP, so build.sh copies it under
     * exactly that name and this has to match it. A lowercase alternation
     * would silently return null for every PSP build, which is the shape of
     * bug this comment block already exists to describe.
     *
     * .gen AND NOT .bin for the Genesis, which is the other half of the same
     * hazard: ps1's pair is a .cue beside a .bin, so a Genesis .bin would make
     * this alternation ambiguous between two consoles and the WRONG one could
     * match first. toolchain/build.sh's genesis branch states the full reason.
     *
     * .z64 AND NOT .n64 for the Nintendo 64, which is the same hazard a third
     * time and the sharpest case of it: .z64, .n64 and .v64 are the SAME ROM
     * in three byte orders, and only .z64 is the one the console reads. An
     * alternation that accepted all three would hand an emulator a file it
     * cannot boot while this function reported success.
     */
    const found = result.output.match(
        /-> (dist\/\S+\.(?:dol|cue|gba|gen|z64|nds|elf|PBP))/);
    return { ...result, artifactPath: found ? found[1] : null };
}

/*
 * scripts/verify.sh over a built game -- Prompt 42's second gate.
 *
 * COMPILING IS NOT THE BAR. forge used to mark a run `ok` the moment every
 * console's build returned zero, which says the compiler was happy and
 * nothing else: a .dol whose entry point is wrong, a .gba whose header does
 * not checksum, a .nds no emulator will mount all compile perfectly. So the
 * status now waits on the same verifier a golden game and an imported project
 * get.
 *
 * WHAT IT CAN AND CANNOT PROVE, because the prompt's words for this are "a
 * game that boots black" and that is NOT what this establishes on eight of
 * the nine consoles. verify.sh reports a TIER, and the tiers mean different
 * things:
 *
 *     bytes   the artifact was parsed by its own oracle. wii, gc, ps1,
 *             dreamcast -- nothing watched it run.
 *     load    an emulator parsed and accepted it. n64, which no emulator
 *             here can actually execute.
 *     boot    an emulator RAN it for a boot window. gba, psp, genesis, nds
 *             -- liveness, not output.
 *
 * None of those is a picture. The one gate in this repository that can see a
 * frame is SameBoy, and the Game Boy template does not build (no soft-float
 * for the sm83). So "boots black" is detectable nowhere today, and this
 * function does not claim otherwise -- it claims the artifact passed its
 * console's strongest available check, which is a real tightening of `ok` and
 * an honest description of one.
 *
 * NO REPAIR ATTEMPT, deliberately. A failed BUILD feeds the agent its
 * compiler output and lets it try again; a failed verify marks the game
 * failed and stops. The prompt asks for exactly that -- "a FAILED forge,
 * automatically, and the user is told so" -- and the repair loop's budget is
 * better spent on errors that come with a line number than on a liveness
 * timeout the agent cannot read.
 */
export function verifyGame({
    gameDir, repoRoot, target, env = process.env,
    timeoutMs = DEFAULT_BUILD_TIMEOUT_MS,
}) {
    const result = runScript({
        command: './scripts/verify.sh',
        args: [gameDir, target],
        cwd: repoRoot,
        timeoutMs,
        env,
    });

    /*
     * The tier is read out of verify.sh's own verdict line rather than
     * inferred from the console, because the tier a console reaches is a
     * property of what is installed and can DEGRADE -- an emulator image
     * missing from a machine turns a [boot] into a [bytes] with a zero exit
     * either way. Reporting the tier is what lets a caller notice that.
     */
    const tier = /VERIFIED \[([a-z]+)\]/.exec(result.output ?? '')?.[1] ?? null;

    return { ok: result.ok, tier, output: result.output };
}


/**
 * `git status --porcelain`, as a list of paths.
 *
 * Used to take a BASELINE before the agent runs and compare after, so that a
 * tree already dirty from another session -- which is normal on this machine --
 * does not read as the agent having edited the shared engine.
 *
 * @returns {string[]} repo-relative paths with any pending change
 */
export function gitStatusPaths({ cwd }) {
    const proc = spawnSync('git', ['status', '--porcelain', '--untracked-files=all'], {
        cwd,
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
    });

    /* Not a git checkout, or git is missing. Reported as null rather than as an
     * empty list: "nothing changed" and "cannot tell what changed" must not
     * look the same to the caller. */
    if (proc.error || proc.status !== 0) {
        return null;
    }

    return (proc.stdout ?? '')
        .split('\n')
        .filter((line) => line.trim() !== '')
        .map((line) => {
            /* XY<space>path, and a rename is "R  old -> new". */
            const path = line.slice(3);
            const arrow = path.indexOf(' -> ');
            return arrow === -1 ? path : path.slice(arrow + 4);
        })
        .map((path) => path.replace(/^"(.*)"$/, '$1'))
        .sort();
}
