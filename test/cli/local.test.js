/*
 * local.test.js -- `forge new "<prompt>" --local`, end to end with no network.
 *
 * Every edge is injected: the HTTP client, the agent detection, the agent run,
 * the scratch directory and the build. So the whole sequence is exercised
 * without a server, without a CLI installed and without spending a penny of
 * anybody's subscription -- which matters, because the one thing this flow
 * does that cannot be undone is start an agent.
 *
 * THE ASSERTIONS ARE ABOUT ORDER AND ABOUT WHAT GETS UPLOADED, because those
 * are the two things that go wrong quietly:
 *
 *   - A scaffold fetched BEFORE the agent is found is a wasted request and a
 *     backwards error: the user is told their CLI is missing after watching a
 *     download finish.
 *   - An upload rooted at the GAME rather than at the tree holding it leaves
 *     the shared engine behind, and the build fails on the Makefile's own
 *     "Cannot find templates/common" -- which reads as a broken game.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    eventLine,
    newGameLocal,
    promptFor,
    writeScaffoldFile,
} from '../../cli/local.js';
import { AUTH_API_KEY, AUTH_SUBSCRIPTION, LOCAL_AGENTS } from '../../cli/local-agent.js';
import { CliError } from '../../cli/errors.js';

const claude = LOCAL_AGENTS.find((agent) => agent.name === 'claude');
const codex = LOCAL_AGENTS.find((agent) => agent.name === 'codex');

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-clilocal-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

const b64 = (text) => Buffer.from(text, 'utf8').toString('base64');

/** What POST /api/v1/forge/local really answers, trimmed to three files. */
const SCAFFOLD = {
    slug: 'sunken-city',
    title: 'SUNKEN CITY',
    target: 'wii',
    template: 'top-down',
    project: 'sunken-city',
    instructions: '# Forge this game\n\nmake it about a diver.\n',
    systemPrompt: 'You are forge. Never invent an API.\n',
    systemPromptSha256: 'a'.repeat(64),
    files: [
        { path: 'sunken-city/Makefile', base64: b64('all:\n\t@true\n') },
        { path: 'sunken-city/source/main.c', base64: b64('int main(void){return 0;}\n') },
        { path: 'common/sprite.h', base64: b64('#pragma once\n') },
    ],
    build: 'http://127.0.0.1/api/v1/build',
};

/** A harness whose every edge records what it was asked. */
function harness({
    scaffold = SCAFFOLD,
    probe = { agent: claude, present: true, kind: AUTH_SUBSCRIPTION, detail: 'signed in' },
    detectThrows = null,
    agentThrows = null,
    agentEvents = [],
} = {}) {
    const root = scratch();
    const calls = { posts: [], agents: [], builds: [], lines: [], detects: [] };

    const result = {
        root,
        calls,
        client: {
            base: 'http://127.0.0.1',
            post: async (path, body, options) => {
                calls.posts.push({ path, body, options });
                return scaffold;
            },
        },
        out: (line) => calls.lines.push(line),
        detect: (input) => {
            calls.detects.push(input);
            if (detectThrows) {
                throw detectThrows;
            }
            return probe;
        },
        scratchFor: () => root,
        runAgent: async (input) => {
            calls.agents.push(input);
            if (agentThrows) {
                throw agentThrows;
            }
            for (const event of agentEvents) {
                input.onEvent(event);
            }
            return { dir: input.dir };
        },
        build: async (input) => {
            calls.builds.push(input);
            return { id: 'build_0123456789abcdef', state: 'done', artifacts: [] };
        },
    };
    return result;
}

const run = (h, overrides = {}) => newGameLocal({
    client: h.client,
    prompt: 'a lone diver',
    out: h.out,
    detect: h.detect,
    scratchFor: h.scratchFor,
    runAgent: h.runAgent,
    build: h.build,
    ...overrides,
});

/* ------------------------------------------------------------- the order */

test('THE AGENT IS FOUND BEFORE THE SERVER IS ASKED FOR ANYTHING', async () => {
    /*
     * A scaffold fetched and then thrown away because no CLI is installed is a
     * wasted request and a backwards error: the user watches a download finish
     * and is then told about a missing agent. Asserted as an ORDER, because
     * both calls happen in the working case and only their sequence differs.
     */
    const h = harness({ detectThrows: new CliError('no agent CLI was found') });
    await assert.rejects(() => run(h), /no agent CLI was found/);

    assert.equal(h.calls.detects.length, 1);
    assert.deepEqual(h.calls.posts, [], 'the server was asked for a scaffold anyway');
    assert.deepEqual(h.calls.agents, []);
    assert.deepEqual(h.calls.builds, []);
});

test('the sequence is detect, scaffold, agent, build', async () => {
    const order = [];
    const h = harness();
    await newGameLocal({
        client: {
            base: 'http://127.0.0.1',
            post: async (path) => { order.push(`post ${path}`); return SCAFFOLD; },
        },
        prompt: 'a lone diver',
        out: () => {},
        detect: () => { order.push('detect'); return { agent: claude, kind: AUTH_SUBSCRIPTION, detail: 'x' }; },
        scratchFor: () => { order.push('scratch'); return h.root; },
        runAgent: async () => { order.push('agent'); return {}; },
        build: async () => { order.push('build'); return { state: 'done' }; },
    });
    assert.deepEqual(order, [
        'detect', 'post /api/v1/forge/local', 'scratch', 'agent', 'build',
    ]);
});

/* ------------------------------------------------------- what is written */

test('the scaffold is written at the paths the server gave', async () => {
    const h = harness();
    await run(h);

    const upload = join(h.root, 'upload');
    assert.ok(existsSync(join(upload, 'sunken-city', 'Makefile')));
    assert.ok(existsSync(join(upload, 'sunken-city', 'source', 'main.c')));
    assert.ok(existsSync(join(upload, 'common', 'sprite.h')));
    assert.equal(
        readFileSync(join(upload, 'sunken-city', 'Makefile'), 'utf8'),
        'all:\n\t@true\n',
    );
});

test('THE AGENT RUNS IN THE GAME, NOT IN THE TREE ABOVE IT', async () => {
    /*
     * `../common` has to resolve from the agent's working directory, which is
     * what makes the engine readable to it -- and the instructions tell it to
     * read those headers "for every signature you use".
     */
    const h = harness();
    await run(h);
    assert.equal(h.calls.agents[0].dir, join(h.root, 'upload', 'sunken-city'));
});

test('THE UPLOAD IS ROOTED ABOVE THE GAME, with the project named', async () => {
    /*
     * The mirror of the test above, and the one that breaks the build when it
     * is wrong. Every template's Makefile finds the shared engine as a SIBLING
     * of the game, so a tree that compiles has two directories in it: upload
     * the game alone and the engine is gone, and the failure arrives as the
     * Makefile's own "Cannot find templates/common" -- which reads as a broken
     * game rather than as a missing directory.
     */
    const h = harness();
    await run(h);

    assert.equal(h.calls.builds.length, 1);
    assert.equal(h.calls.builds[0].dir, join(h.root, 'upload'),
        'the upload root is the game, not the tree holding it');
    assert.equal(h.calls.builds[0].project, 'sunken-city');
    /* The console comes from the SCAFFOLD, not from the flag -- the server
     * already decided it, and a second decision here could disagree. */
    assert.equal(h.calls.builds[0].target, 'wii');
});

test('THE SYSTEM PROMPT IS OUTSIDE THE UPLOADED TREE', async () => {
    /*
     * The first version of this asserted only that the file was not in the
     * GAME directory -- which it was not, and it was uploaded anyway, because
     * the upload is rooted at the tree HOLDING the game. A real run sent 45
     * files where the scaffold had 44, and nothing here noticed.
     *
     * So the assertion is now about the UPLOAD ROOT, which is the thing that
     * actually decides what travels.
     */
    const h = harness();
    await run(h);

    const path = h.calls.agents[0].systemPromptPath;
    assert.ok(path, 'Claude Code was given no system prompt file');
    assert.equal(readFileSync(path, 'utf8'), SCAFFOLD.systemPrompt);

    const uploadRoot = h.calls.builds[0].dir;
    assert.equal(path.startsWith(`${uploadRoot}/`), false,
        `the system prompt is inside the uploaded tree (${path})`);
    assert.equal(existsSync(join(uploadRoot, 'forge-system-prompt.md')), false);
    assert.equal(existsSync(join(uploadRoot, 'sunken-city', 'forge-system-prompt.md')), false);

    /*
     * AND NOTHING ELSE SNEAKED IN EITHER. Counted against the scaffold, so
     * any future file written beside the game has to be deliberate -- which
     * is the general form of the bug rather than this one instance of it.
     */
    const uploaded = [];
    const walk = (at, rel) => {
        for (const entry of readdirSync(at, { withFileTypes: true })) {
            const next = rel === '' ? entry.name : `${rel}/${entry.name}`;
            if (entry.isDirectory()) {
                walk(join(at, entry.name), next);
            } else {
                uploaded.push(next);
            }
        }
    };
    walk(uploadRoot, '');
    assert.deepEqual(uploaded.sort(), SCAFFOLD.files.map((file) => file.path).sort(),
        'the uploaded tree is not exactly the scaffold');
});

test('A HOSTILE PATH FROM THE SERVER IS REFUSED', () => {
    /*
     * These paths come off the network and go straight into writeFileSync. The
     * server is not an attacker and this is still the rule the repo applies in
     * both directions -- server/manifest.js refuses exactly this shape from a
     * client, and a client that trusted a server would be the same hole
     * pointing the other way.
     */
    const root = scratch();
    for (const path of [
        '../escaped', '../../escaped', 'a/../../escaped', '/etc/passwd',
        'a/./../../escaped', '..', '.', '', 'with space/x.c', 'back\\slash',
        /* Absolute, and a Windows drive letter: both REFUSED rather than
         * quietly relativised into the scratch tree. */
        'C:/Windows/x', '/',
        'a/'.repeat(13) + 'deep.c',
    ]) {
        assert.throws(() => writeScaffoldFile(root, { path, base64: b64('x') }), (error) => {
            assert.ok(error instanceof CliError, path);
            assert.match(error.message, /will not write/);
            return true;
        }, JSON.stringify(path));
    }
    /* Nothing escaped, and nothing was created. */
    assert.deepEqual(readdirSync(root), []);

    /* The control: an ordinary path IS written, so the loop above is a filter
     * and not a function that refuses everything. */
    assert.ok(writeScaffoldFile(root, { path: 'a/b/c.h', base64: b64('ok') }));
    assert.equal(readFileSync(join(root, 'a', 'b', 'c.h'), 'utf8'), 'ok');
});

test('a scaffold with no files or no project is refused', async () => {
    for (const bad of [
        { ...SCAFFOLD, files: [] },
        { ...SCAFFOLD, files: null },
        { ...SCAFFOLD, project: '' },
        { ...SCAFFOLD, project: undefined },
    ]) {
        const h = harness({ scaffold: bad });
        await assert.rejects(() => run(h), /no files or no project directory/);
        assert.deepEqual(h.calls.agents, [], 'the agent was started anyway');
    }
});

/* ------------------------------------------------------- the two prompts */

test('CLAUDE GETS A FILE; CODEX GETS THE PROMPT FOLDED IN', () => {
    /*
     * Claude Code takes `--append-system-prompt-file`, so the standing
     * instructions ride there and the prompt stays the game brief. Codex's
     * published interface has no equivalent, so they have to travel in the
     * prompt or not arrive at all -- and not arriving means a run with no
     * conduct rules, which is the outcome worth avoiding.
     */
    const withFile = promptFor(SCAFFOLD, { wantsSystemPromptFile: true });
    assert.equal(withFile, SCAFFOLD.instructions);
    assert.equal(withFile.includes('Never invent an API'), false);

    const folded = promptFor(SCAFFOLD, { wantsSystemPromptFile: false });
    assert.ok(folded.includes('Never invent an API'), 'codex would get no conduct rules');
    assert.ok(folded.includes('make it about a diver'));
    /* The standing instructions come FIRST, so the game brief is the last
     * thing the model reads. */
    assert.ok(folded.indexOf('Never invent an API') < folded.indexOf('make it about a diver'));
});

test('codex is driven with no system-prompt file', async () => {
    const h = harness({
        probe: { agent: codex, present: true, kind: AUTH_SUBSCRIPTION, detail: 'signed in' },
    });
    await run(h);

    assert.equal(h.calls.agents[0].systemPromptPath, null);
    assert.ok(h.calls.agents[0].instructions.includes('Never invent an API'));
    /* And nothing was written for it, so there is no stray file to upload. */
    assert.equal(existsSync(join(h.root, 'forge-system-prompt.md')), false);
});

/* ------------------------------------------------------- what is printed */

test('an API-key login is called out, in the words that matter', async () => {
    const h = harness({
        probe: {
            agent: claude, present: true, kind: AUTH_API_KEY,
            detail: 'signed in with apiKey',
        },
    });
    await run(h);
    const said = h.calls.lines.join('\n');
    assert.match(said, /bills your API account per token/);
    assert.match(said, /--local is meant for a subscription/);
});

test('--json says nothing but the build\'s own output', async () => {
    const h = harness({ agentEvents: [{ type: 'result' }] });
    await run(h, { json: true });
    assert.deepEqual(h.calls.lines, [], 'chatter leaked into --json output');
    /* And the build was still told it is a json run, so IT stays quiet too. */
    assert.equal(h.calls.builds[0].json, true);
});

test('an agent event becomes one readable line, or silence', () => {
    /*
     * Returns null for everything it does not recognise, so a new event type
     * is silence rather than a wall of JSON. Neither CLI's stream shape is a
     * documented contract, which is exactly why an unknown event prints
     * nothing instead of being guessed at.
     */
    assert.equal(
        eventLine({ type: 'text', text: 'Warning: no stdin data received in 3s' }),
        'Warning: no stdin data received in 3s',
    );
    assert.equal(
        eventLine({
            type: 'assistant',
            message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: 'source/main.c' } }] },
        }),
        '  Write source/main.c',
    );

    /*
     * AND AN ABSOLUTE PATH IS TRIMMED TO THE GAME, which the first real run
     * made unmissable: Claude Code reports absolute paths, the scratch tree is
     * a mkdtemp under the system temp directory, and every `Read` line came
     * out as 150 characters of /private/var/folders/… before reaching the
     * filename -- forty times over, burying everything the agent was saying.
     */
    const dir = '/private/var/folders/3z/x/T/forge-local-diver-ab12/upload/a-lone-diver';
    assert.equal(
        eventLine({
            type: 'assistant',
            message: {
                content: [{
                    type: 'tool_use', name: 'Read',
                    input: { file_path: `${dir}/source/config.h` },
                }],
            },
        }, { dir }),
        '  Read source/config.h',
    );

    /* A path OUTSIDE the game is left whole: that is the agent reaching
     * beyond its own tree, and the full path is what a reader wants. */
    assert.equal(
        eventLine({
            type: 'assistant',
            message: {
                content: [{ type: 'tool_use', name: 'Read', input: { file_path: '/etc/hosts' } }],
            },
        }, { dir }),
        '  Read /etc/hosts',
    );
    assert.equal(
        eventLine({ message: { content: [{ type: 'text', text: 'Reshaping the arena.\nThen the enemies.' }] } }),
        '  Reshaping the arena.',
        'a paragraph should be one line in a terminal that is also streaming a build log',
    );
    assert.match(eventLine({ type: 'result', total_cost_usd: 0.42 }), /\$0\.42 on your account/);

    for (const unknown of [
        null, undefined, 42, 'a string', {}, { type: 'something_new' },
        { type: 'item.completed' }, { message: { content: [] } },
    ]) {
        assert.equal(eventLine(unknown), null, JSON.stringify(unknown));
    }
});

/* ------------------------------------------------------------ refusals */

test('an agent that fails stops the flow before the upload', async () => {
    /* Uploading whatever a failed agent left behind would compile a
     * half-written game and report a build failure, which sends the user
     * looking at the wrong thing. */
    const h = harness({ agentThrows: new CliError('Claude Code exited 2') });
    await assert.rejects(() => run(h), /exited 2/);
    assert.deepEqual(h.calls.builds, [], 'a failed agent still triggered an upload');
});

test('an empty prompt is refused before anything happens', async () => {
    for (const prompt of ['', '   ', null, undefined, 42]) {
        const h = harness();
        await assert.rejects(() => run(h, { prompt }), /forge new needs a prompt/);
        assert.deepEqual(h.calls.detects, [], JSON.stringify(prompt));
        assert.deepEqual(h.calls.posts, []);
    }
});

test('the request names the prompt and the target, and nothing else', async () => {
    const h = harness();
    await run(h, { target: 'gba' });
    assert.equal(h.calls.posts[0].path, '/api/v1/forge/local');
    assert.deepEqual(h.calls.posts[0].body, { prompt: 'a lone diver', target: 'gba' });

    /* No target means the server's default, not an explicit null -- which
     * server/local.js would accept and `POST /api/forge` would not. */
    const plain = harness();
    await run(plain);
    assert.deepEqual(plain.calls.posts[0].body, { prompt: 'a lone diver' });
});
