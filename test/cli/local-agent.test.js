/*
 * local-agent.test.js -- driving the AI the user already pays for.
 *
 * NO CLI INSTALLED AND NO AGENT RUN. `spawnImpl` is injected throughout, which
 * is what makes both adapters testable: `codex` is not installed on the
 * machine this was written on, and `claude` is -- but a test that started it
 * would spend real subscription credit, which the probe that cost five minutes
 * of it already demonstrated is easy to do by accident.
 *
 * So what is asserted here is the ARGUMENT LIST and the REFUSALS, which is
 * where this kind of code actually goes wrong. cli/games.js:openerFor makes
 * the same bargain for the same reason: "the hard part is the argument list,
 * and an argument list is testable and a spawn is not."
 *
 * Two things carry real weight:
 *
 *   - `--bare` MUST NOT APPEAR. It is the flag a reader would add, it looks
 *     exactly right, and it silently disables the subscription login this
 *     whole mode exists for. A test asserts its absence by name.
 *   - CLAUDE.md DISCOVERY MUST BE OFF. Otherwise a stranger's personal
 *     `~/.claude/CLAUDE.md` is appended to a game-writing agent's context and
 *     a local run behaves differently from a server run for reasons the user
 *     cannot see.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';

import {
    AUTH_API_KEY,
    AUTH_NONE,
    AUTH_SUBSCRIPTION,
    LOCAL_AGENTS,
    agentNamed,
    describeAuth,
    detectLocalAgent,
    localScratchDir,
    probeAgent,
    runLocalAgent,
} from '../../cli/local-agent.js';
import { CliError, EXIT_NOT_CONNECTED } from '../../cli/errors.js';

const claude = LOCAL_AGENTS.find((agent) => agent.name === 'claude');
const codex = LOCAL_AGENTS.find((agent) => agent.name === 'codex');

/** The real shape of `claude auth status --json`, from this machine. */
const CLAUDE_SUBSCRIPTION = JSON.stringify({
    loggedIn: true,
    authMethod: 'claude.ai',
    apiProvider: 'firstParty',
    email: 'someone@example.invalid',
    orgName: 'An Org',
    subscriptionType: 'max',
});

/** A spawnSync that answers for the binaries it is told about. */
const fakeSpawnSync = (answers) => (binary, argv, options) => {
    const reply = answers[binary];
    if (!reply) {
        /* What spawnSync really does for a missing binary: it RETURNS an
         * error, it does not throw. Getting that wrong would make "not
         * installed" look like a crash. */
        return { error: Object.assign(new Error('spawnSync ENOENT'), { code: 'ENOENT' }) };
    }
    return { status: 0, stdout: '', stderr: '', ...reply, argv, options };
};

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-localagent-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

/* --------------------------------------------------- the argument list */

test('THE CLAUDE RUN NEVER PASSES --bare', () => {
    /*
     * The trap this file exists for. `--bare`'s own help text sells it as
     * exactly what a headless run wants -- "skip hooks, LSP, plugin sync,
     * attribution, auto-memory ... and CLAUDE.md auto-discovery" -- and then
     * says: "Anthropic auth is strictly ANTHROPIC_API_KEY or apiKeyHelper via
     * --settings (OAuth and keychain are never read)."
     *
     * A subscription login is OAuth. So the flag that looks like the right
     * answer turns this mode off, and the failure is not a crash: the CLI
     * would report no credential and the user would be told to sign in to an
     * account they are already signed in to.
     */
    const { argv } = claude.plan({ instructions: 'a diver', dir: '/tmp/forge' });
    assert.equal(argv.includes('--bare'), false,
        '--bare disables the subscription login this mode exists for');
    /* Nor by the back door: the variable --bare sets. */
    const { env } = claude.plan({ instructions: 'a diver', dir: '/tmp/forge' });
    assert.equal(Object.hasOwn(env, 'CLAUDE_CODE_SIMPLE'), false);
});

test('CLAUDE.md DISCOVERY IS OFF, by the variable that keeps the login', () => {
    /*
     * Proven by differential against the real binary before this was written,
     * because the thing at stake is somebody's private instructions reaching
     * an agent: a scratch directory whose CLAUDE.md said "the project
     * passphrase is PINEAPPLE-7781" was asked for the passphrase twice.
     * Without the variable the agent answered PINEAPPLE-7781; with it,
     * UNKNOWN. And `claude auth status --json` still said claude.ai / max.
     */
    const { env } = claude.plan({ instructions: 'a diver', dir: '/tmp/forge' });
    assert.equal(env.CLAUDE_CODE_DISABLE_CLAUDE_MDS, '1');
    assert.equal(env.CLAUDE_CODE_DISABLE_AUTO_MEMORY, '1');
});

test('the prompt goes to -p, and the system prompt is APPENDED', () => {
    /*
     * `--append-system-prompt-file`, not `--system-prompt-file`, which is
     * forge/exec.js:154's decision and its reasoning: replacing Claude Code's
     * own system prompt discards everything it knows about using its tools,
     * leaving an agent with Read/Write/Edit and no idea how to use them well.
     *
     * A local run must get the SAME instructions as a server run, so this
     * being the same flag as the server path's is the point rather than a
     * coincidence.
     */
    const { argv } = claude.plan({
        instructions: 'a lone diver in a sunken city',
        dir: '/tmp/forge',
        systemPromptPath: '/repo/forge/system-prompt.md',
    });
    assert.equal(argv[0], '-p');
    assert.equal(argv[1], 'a lone diver in a sunken city');
    assert.equal(argv.includes('--append-system-prompt-file'), true);
    assert.equal(argv.includes('--system-prompt-file'), false,
        'replacing the system prompt loses Claude Code\'s own tool instructions');
    assert.equal(argv[argv.indexOf('--append-system-prompt-file') + 1],
        '/repo/forge/system-prompt.md');
});

test('a run that can write: acceptEdits, and only the scratch tree', () => {
    /*
     * `-p` cannot show a permission prompt, so without acceptEdits every
     * Write is denied and the agent produces a cheerful report about a game it
     * did not write -- which is forge/exec.js's reasoning for the same flag.
     *
     * What makes that acceptable is the directory: a fresh temp tree holding
     * nothing but the scaffold. The pair is the safety argument, so the pair
     * is asserted.
     */
    const { argv } = claude.plan({ instructions: 'a diver', dir: '/tmp/forge-xyz' });
    assert.equal(argv[argv.indexOf('--permission-mode') + 1], 'acceptEdits');
    assert.equal(argv[argv.indexOf('--add-dir') + 1], '/tmp/forge-xyz');
});

test('stream-json carries --verbose, which it requires', () => {
    /* Without it the CLI refuses the combination, and the refusal arrives
     * after the user has typed a prompt and waited. */
    const { argv } = claude.plan({ instructions: 'a diver', dir: '/tmp/forge' });
    assert.equal(argv[argv.indexOf('--output-format') + 1], 'stream-json');
    assert.equal(argv.includes('--verbose'), true);
});

test('optional flags are OMITTED rather than passed empty', () => {
    /* `--model ''` and `--max-budget-usd null` are both arguments the CLI
     * would try to honour. Absent means "whatever the user's own default is",
     * which on their own machine and their own subscription is right. */
    const { argv } = claude.plan({ instructions: 'a diver', dir: '/tmp/forge' });
    assert.equal(argv.includes('--model'), false);
    assert.equal(argv.includes('--max-budget-usd'), false);
    assert.equal(argv.includes('--append-system-prompt-file'), false);

    const withAll = claude.plan({
        instructions: 'a diver', dir: '/tmp/forge', model: 'opus', maxUsd: 4,
    }).argv;
    assert.equal(withAll[withAll.indexOf('--model') + 1], 'opus');
    assert.equal(withAll[withAll.indexOf('--max-budget-usd') + 1], '4');
});

test('THE CODEX PROMPT IS LAST, after every flag', () => {
    /*
     * A positional. A prompt beginning with a dash -- "--a game about a
     * diver", which somebody will type -- would be read as an option if it
     * came earlier, and the CLI would refuse a request that was fine.
     *
     * Built to OpenAI's published contract and NOT measured: codex is not
     * installed on the machine this was written on. The argv is what is
     * asserted; the behaviour of the real binary is not claimed.
     */
    const { argv } = codex.plan({ instructions: '--a game about a diver', dir: '/tmp/f' });
    assert.equal(argv.at(-1), '--a game about a diver');
    assert.equal(argv[0], 'exec');
    assert.equal(argv.includes('--json'), true);
    assert.equal(argv[argv.indexOf('--cd') + 1], '/tmp/f');
    assert.equal(argv[argv.indexOf('--sandbox') + 1], 'workspace-write');
});

/* ----------------------------------------------------- reading the login */

test('claude.ai means a SUBSCRIPTION; anything else means a key', () => {
    /*
     * The one field that distinguishes the two ways of paying, and it is
     * machine-readable -- which is why this adapter has no heuristics. The
     * fixture is the real output shape from this machine.
     */
    const sub = claude.readAuth(CLAUDE_SUBSCRIPTION);
    assert.equal(sub.kind, AUTH_SUBSCRIPTION);
    assert.match(sub.detail, /Claude max subscription/);

    const keyed = claude.readAuth(JSON.stringify({
        loggedIn: true, authMethod: 'apiKey', apiProvider: 'firstParty',
    }));
    assert.equal(keyed.kind, AUTH_API_KEY);
    assert.match(keyed.detail, /apiKey/);

    const out = claude.readAuth(JSON.stringify({ loggedIn: false }));
    assert.equal(out.kind, AUTH_NONE);
});

test('UNREADABLE AUTH OUTPUT IS NOT "SIGNED OUT"', () => {
    /*
     * The direction that matters. A version whose output shape changed would
     * otherwise be reported as "run claude login" -- advice that cannot
     * possibly help, aimed at an account that was fine, and which sends
     * somebody to re-authenticate rather than to upgrade a tool.
     *
     * `kind: null` so it is neither usable nor a sign-in problem, and the
     * detail says what actually happened.
     */
    for (const junk of ['', 'not json at all', '<html>500</html>']) {
        const verdict = claude.readAuth(junk);
        assert.equal(verdict.kind, null, JSON.stringify(junk));
        assert.match(verdict.detail, /could not be read/);
    }

    /*
     * AND "PARSED" IS NOT "UNDERSTOOD", which is where the first version of
     * this got it wrong. `JSON.parse('null')` SUCCEEDS and returns null, as do
     * `'42'` and `'[]'` -- so a `parsed?.loggedIn` read alone sends every one
     * of them down the signed-out path and tells the user to run `claude
     * login` because a CLI printed something odd.
     */
    for (const valid of ['null', '42', '[]', '"a string"', 'true']) {
        const verdict = claude.readAuth(valid);
        assert.equal(verdict.kind, null, `${valid} was read as a verdict about the login`);
        assert.match(verdict.detail, /could not be read/);
    }

    /* The control: a real object with no `loggedIn` IS signed out, so the
     * guard above has not swallowed the case it sits next to. */
    assert.equal(claude.readAuth('{}').kind, AUTH_NONE);
    assert.equal(claude.readAuth('{"authMethod":"claude.ai"}').kind, AUTH_NONE);
});

test('codex reads its EXIT CODE, because it has no --json', () => {
    /*
     * The other way round from Claude Code, and worth asserting because the
     * obvious implementation -- grep the text for "logged in" -- would call a
     * reworded success a failure.
     */
    assert.equal(codex.readAuth('', { status: 1 }).kind, AUTH_NONE);
    assert.equal(codex.readAuth('Logged in using ChatGPT', { status: 0 }).kind,
        AUTH_SUBSCRIPTION);
    assert.equal(codex.readAuth('Logged in using an API key', { status: 0 }).kind,
        AUTH_API_KEY);
    /* A wording this does not recognise, from a zero exit, is SIGNED IN --
     * because refusing a working CLI over a changed sentence is the worse
     * mistake. */
    assert.equal(codex.readAuth('Authenticated (some new wording)', { status: 0 }).kind,
        AUTH_SUBSCRIPTION);
});

/* ------------------------------------------------------------ detection */

test('a missing binary is "not installed", not a crash', () => {
    /* spawnSync RETURNS an ENOENT error rather than throwing, and a reader who
     * assumed otherwise would wrap this in a try and report a crash. */
    const probe = probeAgent(claude, { spawnImpl: fakeSpawnSync({}) });
    assert.equal(probe.present, false);
    assert.match(probe.detail, /not installed/);
});

test('the auth probe uses a SUBCOMMAND, never bare words', () => {
    /*
     * The trap that cost five minutes of real subscription credit: `claude
     * "auth status"` as ONE argument is a PROMPT, and it started a full agent
     * session. Asserted on the argv, because the difference between the bug
     * and the fix is one pair of quotes.
     */
    const calls = [];
    const spawnImpl = (binary, argv) => {
        calls.push({ binary, argv });
        return { status: 0, stdout: CLAUDE_SUBSCRIPTION };
    };
    probeAgent(claude, { spawnImpl });

    assert.deepEqual(calls[0].argv, ['auth', 'status', '--json']);
    assert.ok(calls[0].argv.length > 1,
        'a single argument would be a prompt, not a subcommand');
    for (const argument of calls[0].argv) {
        assert.equal(argument.includes(' '), false,
            `"${argument}" has a space, so it would be read as a prompt`);
    }
});

test('the probe passes NO STDIN', () => {
    /* Measured: `claude -p` waits on stdin and warns "no stdin data received
     * in 3s". A probe inheriting a terminal's stdin stalls for three seconds
     * per CLI; one inheriting a pipe can stall for as long as the pipe does. */
    let seen = null;
    probeAgent(claude, {
        spawnImpl: (binary, argv, options) => {
            seen = options;
            return { status: 0, stdout: CLAUDE_SUBSCRIPTION };
        },
    });
    assert.deepEqual(seen.stdio, ['ignore', 'pipe', 'pipe']);
    assert.ok(seen.timeout > 0, 'a probe with no timeout can hang a terminal');
});

test('a signed-in subscription is chosen', () => {
    const probe = detectLocalAgent({
        spawnImpl: fakeSpawnSync({ claude: { stdout: CLAUDE_SUBSCRIPTION } }),
    });
    assert.equal(probe.agent.name, 'claude');
    assert.equal(probe.kind, AUTH_SUBSCRIPTION);
});

test('AN API-KEY LOGIN IS ALLOWED, and reported as what it is', () => {
    /*
     * The judgement call. This mode is advertised as "your subscription", so
     * refusing an API-key login would be defensible -- and it would be a worse
     * product: the user still pays, the run still works, and the alternative
     * is telling somebody with a working CLI that they cannot use it.
     *
     * What is owed them is the DIFFERENCE, said plainly, because somebody who
     * thinks they are spending a subscription and is spending per-token credit
     * will find out from a bill.
     */
    const probe = detectLocalAgent({
        spawnImpl: fakeSpawnSync({
            claude: { stdout: JSON.stringify({ loggedIn: true, authMethod: 'apiKey' }) },
        }),
    });
    assert.equal(probe.kind, AUTH_API_KEY);

    const said = describeAuth(probe);
    assert.match(said, /bills your API account per token/);
    assert.match(said, /not a subscription you already pay for/);

    /* And the subscription case says the opposite, so the sentence is not the
     * same either way. */
    const subscription = describeAuth({
        agent: claude, kind: AUTH_SUBSCRIPTION, detail: 'signed in to a Claude max subscription',
    });
    assert.match(subscription, /only the build runs on the server/);
    assert.equal(/per token/.test(subscription), false);
});

test('NOTHING INSTALLED names both CLIs and how to get one', () => {
    /*
     * A refusal with no next step is half an answer, and this is the one a
     * stranger meets first. It has to say what to install, what to run after
     * installing it, that either tool works, and that `--local` is optional.
     */
    assert.throws(() => detectLocalAgent({ spawnImpl: fakeSpawnSync({}) }), (error) => {
        assert.ok(error instanceof CliError);
        assert.equal(error.exitCode, EXIT_NOT_CONNECTED,
            'a script should be able to branch on "not connected"');
        for (const agent of LOCAL_AGENTS) {
            assert.ok(error.message.includes(agent.install),
                `${agent.name}'s install command is missing`);
            assert.ok(error.message.includes(agent.signIn),
                `${agent.name}'s sign-in command is missing`);
        }
        assert.match(error.message, /Either one works/);
        assert.match(error.message, /Without --local/);
        return true;
    });
});

test('INSTALLED BUT SIGNED OUT does not say "install it"', () => {
    /*
     * The refusal that makes somebody doubt the tool rather than fix the
     * problem. Being told to install Claude Code while looking at Claude Code
     * reads as "this thing cannot see my computer", and the real fix -- one
     * command -- goes unmentioned.
     */
    assert.throws(() => detectLocalAgent({
        spawnImpl: fakeSpawnSync({
            claude: { stdout: JSON.stringify({ loggedIn: false }) },
        }),
    }), (error) => {
        assert.match(error.message, /cannot use it/);
        assert.match(error.message, /not signed in/);
        assert.match(error.message, /claude login/);
        assert.equal(error.message.includes('npm i -g'), false,
            'told to install a CLI that is already installed');
        return true;
    });
});

test('one usable CLI is enough, even beside a broken one', () => {
    /*
     * The loop must not stop at the first disappointment. A user with a
     * signed-out Claude Code and a signed-in codex has a working setup, and
     * refusing it would send them to fix the tool they were not using.
     */
    const probe = detectLocalAgent({
        spawnImpl: fakeSpawnSync({
            claude: { stdout: JSON.stringify({ loggedIn: false }) },
            codex: { status: 0, stdout: 'Logged in using ChatGPT' },
        }),
    });
    assert.equal(probe.agent.name, 'codex');
});

test('--local-agent names one, and an unknown name is refused', () => {
    const only = detectLocalAgent({
        tool: 'codex',
        spawnImpl: fakeSpawnSync({
            /* Claude is installed and signed in, and must NOT be chosen. */
            claude: { stdout: CLAUDE_SUBSCRIPTION },
            codex: { status: 0, stdout: 'Logged in using ChatGPT' },
        }),
    });
    assert.equal(only.agent.name, 'codex');

    assert.throws(() => agentNamed('copilot'), /is not a local agent forge knows/);
    assert.throws(() => agentNamed('copilot'), /claude, codex/);
});

/* ------------------------------------------------------- the scratch tree */

test('THE SCRATCH TREE IS OUTSIDE ANY CHECKOUT', () => {
    /*
     * Not tidiness. Claude Code discovers CLAUDE.md by walking UP from the
     * working directory, and the place a forge user is most likely to run this
     * is inside a project -- so a scratch tree under `./` inherits that
     * project's instructions. The second lock on the same door as
     * CLAUDE_CODE_DISABLE_CLAUDE_MDS, because the failure is silent and it is
     * somebody else's prompt reaching an agent.
     */
    const dir = localScratchDir('sunken-city');
    test.after(() => rmSync(dir, { recursive: true, force: true }));

    assert.ok(existsSync(dir));
    assert.ok(dir.startsWith(tmpdir()), `${dir} is not under ${tmpdir()}`);
    assert.ok(dir.includes('sunken-city'), 'the directory does not say which forge it is');
    /* And nothing above it in the temp tree is a CLAUDE.md. */
    assert.equal(existsSync(join(dir, 'CLAUDE.md')), false);
    assert.equal(existsSync(join(dirname(dir), 'CLAUDE.md')), false);

    /* Two runs never collide -- mkdtemp, not a fixed name. */
    const second = localScratchDir('sunken-city');
    test.after(() => rmSync(second, { recursive: true, force: true }));
    assert.notEqual(dir, second);
});

test('a hostile slug cannot escape the temp root', () => {
    /* The slug comes from a prompt by way of the server, so it is not an
     * attacker -- and this is still the repo's idiom: validate at the
     * boundary rather than trust the shape. */
    const root = scratch();
    for (const slug of ['../../etc', 'a/b/c', '..', '', '  ']) {
        const dir = localScratchDir(slug, { root });
        assert.ok(dir.startsWith(root), `${slug} produced ${dir}`);
        assert.equal(dir.slice(root.length).includes('..'), false);
    }
});

/* ------------------------------------------------------------- the run */

/** A child process whose stdout emits exactly these chunks, then closes. */
function fakeChild(chunks, { code = 0, stderr = '' } = {}) {
    const child = new EventEmitter();
    child.stdout = Readable.from(chunks);
    child.stderr = Readable.from(stderr ? [stderr] : []);
    child.kill = () => {};
    /* Close AFTER the streams have drained, which is the real order -- a
     * close fired first would let a test pass against code that never read
     * stdout at all. */
    let open = 2;
    const maybeClose = () => {
        open -= 1;
        if (open === 0) {
            setImmediate(() => child.emit('close', code));
        }
    };
    child.stdout.on('end', maybeClose);
    child.stderr.on('end', maybeClose);
    return child;
}

test('STREAM EVENTS ARE SPLIT ON NEWLINES, NOT ON CHUNKS', async () => {
    /*
     * The bug a chunk-keyed parser has, and it is not a rare one: a stream
     * event can arrive in two reads and two events can arrive in one. Keyed
     * off the chunk boundary, the first long message is dropped -- and an
     * agent's longest messages are the interesting ones.
     *
     * The fixture splits one JSON object ACROSS two chunks and puts two
     * objects in a third, which is the case that fails.
     */
    const dir = scratch();
    const seen = [];
    await runLocalAgent({
        probe: { agent: claude },
        instructions: 'a diver',
        dir,
        onEvent: (event) => seen.push(event),
        spawnImpl: () => fakeChild([
            '{"type":"assistant","text":"wri',
            'ting main.c"}\n{"type":"tool","name":"Write"}\n{"type":"res',
            'ult","subtype":"success"}\n',
        ]),
    });

    assert.deepEqual(seen, [
        { type: 'assistant', text: 'writing main.c' },
        { type: 'tool', name: 'Write' },
        { type: 'result', subtype: 'success' },
    ]);
});

test('a trailing line with no newline is not lost', async () => {
    /* A CLI that exits without a final newline is normal, and dropping its
     * last event would drop the RESULT event. */
    const dir = scratch();
    const seen = [];
    await runLocalAgent({
        probe: { agent: claude },
        instructions: 'a diver',
        dir,
        onEvent: (event) => seen.push(event),
        spawnImpl: () => fakeChild(['{"type":"result","subtype":"success"}']),
    });
    assert.deepEqual(seen, [{ type: 'result', subtype: 'success' }]);
});

test('a line that is not JSON is handed over as TEXT, not dropped', async () => {
    /*
     * A CLI printing a warning to stdout should not look like silence. The
     * real one does exactly this: "Warning: no stdin data received in 3s".
     */
    const dir = scratch();
    const seen = [];
    await runLocalAgent({
        probe: { agent: claude },
        instructions: 'a diver',
        dir,
        onEvent: (event) => seen.push(event),
        spawnImpl: () => fakeChild([
            'Warning: no stdin data received in 3s\n{"type":"result"}\n',
        ]),
    });
    assert.deepEqual(seen, [
        { type: 'text', text: 'Warning: no stdin data received in 3s' },
        { type: 'result' },
    ]);
});

test('THE USER\'S OWN ENVIRONMENT IS KEPT -- it holds their credential', async () => {
    /*
     * The exact opposite of server/metering.js:forgeEnv, which strips every
     * credential from a forge child, and the reason is the same fact from the
     * other side: there the credential is the operator's and must not leak
     * into a user's run; here it IS the user's and it is the point. A HOME
     * stripped out of this environment is a keychain the CLI cannot read.
     */
    const dir = scratch();
    let seen = null;
    await runLocalAgent({
        probe: { agent: claude },
        instructions: 'a diver',
        dir,
        env: { HOME: '/Users/someone', PATH: '/usr/local/bin', CLAUDE_CODE_OAUTH_TOKEN: 'tok' },
        spawnImpl: (binary, argv, options) => {
            seen = options;
            return fakeChild(['{"type":"result"}\n']);
        },
    });

    assert.equal(seen.env.HOME, '/Users/someone');
    assert.equal(seen.env.CLAUDE_CODE_OAUTH_TOKEN, 'tok');
    /* And the adapter's own variables are added on top. */
    assert.equal(seen.env.CLAUDE_CODE_DISABLE_CLAUDE_MDS, '1');
    /* It runs IN the scratch tree. */
    assert.equal(seen.cwd, dir);
    assert.deepEqual(seen.stdio, ['ignore', 'pipe', 'pipe']);
});

test('a non-zero exit names the directory rather than deleting it', async () => {
    /*
     * Whatever the agent wrote before it died is the most useful thing a
     * failed local run leaves behind, and a temp directory nobody is told
     * about is a temp directory nobody looks in.
     */
    const dir = scratch();
    await assert.rejects(() => runLocalAgent({
        probe: { agent: claude },
        instructions: 'a diver',
        dir,
        spawnImpl: () => fakeChild(['{"type":"result"}\n'], {
            code: 2, stderr: 'the model refused',
        }),
    }), (error) => {
        assert.ok(error instanceof CliError);
        assert.match(error.message, /exited 2/);
        assert.ok(error.message.includes(dir), 'the scratch directory is not named');
        /* stderr is shown ON FAILURE and not otherwise -- a CLI's stderr is
         * full of warnings that are not failures. */
        assert.match(error.message, /the model refused/);
        return true;
    });
    assert.ok(existsSync(dir), 'the failed run deleted its own evidence');
});

test('a CLI that cannot start is reported as that, not as a failed run', async () => {
    const dir = scratch();
    await assert.rejects(() => runLocalAgent({
        probe: { agent: claude },
        instructions: 'a diver',
        dir,
        spawnImpl: () => {
            const child = fakeChild([]);
            setImmediate(() => child.emit('error', new Error('EACCES')));
            return child;
        },
    }), /could not be started: EACCES/);
});

test('a missing directory is refused BEFORE the agent is started', async () => {
    /* Starting an agent whose working directory does not exist spends real
     * money to produce an error the caller already had. */
    let started = false;
    await assert.rejects(() => runLocalAgent({
        probe: { agent: claude },
        instructions: 'a diver',
        dir: join(tmpdir(), 'retroforge-does-not-exist-at-all'),
        spawnImpl: () => { started = true; return fakeChild([]); },
    }), /does not exist/);
    assert.equal(started, false, 'the agent was started anyway');
});

test('no instructions is refused before the agent is started', async () => {
    const dir = scratch();
    let started = false;
    for (const instructions of [undefined, '', null, 42]) {
        await assert.rejects(() => runLocalAgent({
            probe: { agent: claude },
            instructions,
            dir,
            spawnImpl: () => { started = true; return fakeChild([]); },
        }), /needs instructions/);
    }
    assert.equal(started, false);
});

test('a wedged CLI is given up on, and says where the work is', async () => {
    const dir = scratch();
    writeFileSync(join(dir, 'main.c'), 'int main(void) { return 0; }\n');
    await assert.rejects(() => runLocalAgent({
        probe: { agent: claude },
        instructions: 'a diver',
        dir,
        timeoutMs: 30,
        /* A child that emits nothing and never closes. */
        spawnImpl: () => {
            const child = new EventEmitter();
            child.stdout = new Readable({ read() {} });
            child.stderr = new Readable({ read() {} });
            child.kill = () => {};
            return child;
        },
    }), (error) => {
        assert.match(error.message, /did not finish within/);
        assert.ok(error.message.includes(dir));
        return true;
    });
    /* And what it wrote is still there. */
    assert.ok(existsSync(join(dir, 'main.c')));
});
