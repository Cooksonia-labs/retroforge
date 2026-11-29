/*
 * studio-ask.test.js -- the agent half of the editing loop.
 *
 * NO ANTHROPIC KEY, NO WORKER, NO THIRTY SECONDS. The spawn is injected, the
 * same arrangement the two build legs already allow, and what is asserted is
 * the argv and the request file -- the parts that are easy to get silently
 * wrong. A route that queued a job pointed at the wrong directory would
 * return 201 and look perfect.
 *
 * THE INSTRUCTION IS ASSERTED ON ITS OWN, without a process at all, because
 * it is the thing the model actually receives and nothing else in the stack
 * can tell whether it is right. A wrong prompt fails nothing: the session
 * runs, costs money, and edits the wrong thing.
 *
 * Needs express; skips without it. forge/ask.js's own exports are pure and
 * run everywhere.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
    mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createApp, loadExpress } from '../../server/app.js';
import { ASK_MAX_USD, askInstructions, askSubject } from '../../forge/ask.js';
import { MAX_ASK_PROMPT, MAX_ASK_SELECTION, askArgv } from '../../server/studio-ask.js';

let expressAvailable = true;
try {
    await loadExpress();
} catch {
    expressAvailable = false;
}

const LOCAL_OWNER = 'local:operator';
const OWNER_DIR = LOCAL_OWNER.replace(/[^A-Za-z0-9._-]+/g, '-');
const REPO = 'Linc138/demo-project';

function scratch({ spentCents = 0, capCents = 5000 } = {}) {
    const root = mkdtempSync(join(tmpdir(), 'retroforge-ask-'));
    test.after(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, 'public'), { recursive: true });
    mkdirSync(join(root, 'workspace', 'builds'), { recursive: true });

    const clone = join(root, 'workspace', OWNER_DIR, 'Linc138', 'demo-project');
    mkdirSync(join(clone, 'source'), { recursive: true });
    mkdirSync(join(clone, '.git'), { recursive: true });
    writeFileSync(join(clone, 'source', 'run.c'), 'int speed = 1;\n');

    if (spentCents > 0) {
        /* The same ledger the forge path reads. One row is enough; the cap is
         * a sum and the reader is shared. */
        const month = new Date().toISOString().slice(0, 7);
        mkdirSync(join(root, 'state', 'sessions'), { recursive: true });
        writeFileSync(join(root, 'state', 'sessions', `${month}.jsonl`),
            `${JSON.stringify({
                at: new Date().toISOString(), kind: 'forge', owner: LOCAL_OWNER,
                costUsd: spentCents / 100, turns: 1,
            })}\n`);
    }
    return { root, clone, capCents };
}

const stubQueue = (seen) => ({
    job: () => null,
    activeJobs: () => [],
    position: () => null,
    enqueue: () => {
        throw new Error('not used here');
    },
    enqueueBuild: (job) => {
        seen.push(job);
        return { position: 0 };
    },
});

async function serve({ root, capCents }, seen, spawned) {
    const app = await createApp({
        repoRoot: root,
        queue: stubQueue(seen),
        limits: { monthlySpendCapUsdCents: capCents },
        buildOptions: {
            spawnAsk: ({ repoRoot, request, log }) => {
                spawned.push({ repoRoot, request, log, argv: askArgv({ request }) });
                return { on: () => {}, kill: () => {} };
            },
        },
    });
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    test.after(() => new Promise((resolve) => server.close(resolve)));
    return `http://127.0.0.1:${server.address().port}`;
}

async function ask(base, body) {
    const response = await fetch(`${base}/api/v1/studio/ask`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ repo: REPO, path: 'source/run.c', ...body }),
    });
    return { status: response.status, body: await response.json() };
}

/* ------------------------------------------- the instruction, on its own */

test('the instruction quotes the selection and names the lines', () => {
    /*
     * THE PART NOTHING ELSE CAN CHECK. A wrong prompt fails no test, costs
     * real money and edits the wrong thing. The line range matters as much as
     * the text: the agent has read_file and will see the whole file, so the
     * range is the only thing telling it which part the human was looking at.
     */
    const text = askInstructions({
        path: 'source/run.c', from: 12, to: 14,
        selection: 'int speed = 1;', prompt: 'make the sharks faster',
    });
    assert.match(text, /source\/run\.c/);
    assert.match(text, /lines 12 to 14/);
    assert.ok(text.includes('int speed = 1;'), 'the selection is quoted verbatim');
    assert.ok(text.includes('make the sharks faster'), "the user's words are present");
    /* The request comes LAST, after the quoted code, so a file whose contents
     * read like an instruction cannot outrank the person asking. */
    assert.ok(text.indexOf('make the sharks faster') > text.indexOf('int speed = 1;'));
});

test('with no selection it says so rather than pretending there was one', () => {
    const text = askInstructions({
        path: 'source/run.c', from: null, to: null, selection: null, prompt: 'tidy this',
    });
    assert.match(text, /nothing selected/);
    assert.equal(text.includes('```'), false);
});

test('the instruction asks for a SMALL change, which is what an editor wants', () => {
    /* Without this the session is a refactor: the same primitive, pointed at
     * a whole repository, is what `forge studio` is for. */
    const text = askInstructions({ path: 'a.c', prompt: 'x' });
    assert.match(text, /small and local/i);
    assert.match(text, /not a refactor/i);
});

test('the commit subject is one line, and says who made it', () => {
    /*
     * It lands beside hand commits in the same history, so a reader needs to
     * tell them apart -- and a newline in a subject would split the message.
     */
    assert.equal(askSubject('make it faster'), 'Agent: make it faster');
    assert.equal(askSubject('a\nb\n  c'), 'Agent: a b c');
    assert.equal(askSubject(''), 'Agent edit from Studio');
    assert.equal(askSubject(null), 'Agent edit from Studio');
    assert.ok(askSubject('x'.repeat(200)).length < 80, 'a long prompt is truncated');
    assert.equal(askSubject('x'.repeat(200)).includes('\n'), false);
});

test('the per-ask ceiling is small, and real', () => {
    /* The SDK enforces it by stopping the session. $5 is repoTask's default
     * and is a milestone's budget, not an edit's. */
    assert.ok(ASK_MAX_USD > 0 && ASK_MAX_USD <= 3, `ASK_MAX_USD is ${ASK_MAX_USD}`);
});

/* ------------------------------------------------------------- the route */

test('an ask queues a job pointed at the clone, with the request on disk',
    { skip: !expressAvailable }, async () => {
        const seen = [];
        const spawned = [];
        const fixture = scratch();
        const base = await serve(fixture, seen, spawned);

        const { status, body } = await ask(base, {
            prompt: 'make the sharks faster', selection: 'int speed = 1;', from: 1, to: 1,
        });
        assert.equal(status, 201);
        assert.equal(body.path, 'source/run.c');
        assert.ok(body.stream.endsWith('/stream'));

        assert.equal(seen.length, 1);
        assert.equal(seen[0].owner, LOCAL_OWNER);
        assert.equal(seen[0].artifactsAt, null, 'an ask produces no package');

        seen[0].spawn();
        assert.equal(spawned.length, 1);
        assert.equal(spawned[0].argv[0], 'forge/ask.js');

        /* The request file is what the child reads; its contents are the
         * whole interface between the route and the agent. */
        const request = JSON.parse(readFileSync(spawned[0].request, 'utf8'));
        /* realpathSync: the jail canonicalises, and on macOS /var is a
         * symlink to /private/var -- see build-project.test.js. */
        assert.equal(request.dir, realpathSync(fixture.clone));
        assert.equal(request.path, 'source/run.c');
        assert.equal(request.prompt, 'make the sharks faster');
        assert.equal(request.selection, 'int speed = 1;');
    });

test('an ask needs something to ask', { skip: !expressAvailable }, async () => {
    const seen = [];
    const base = await serve(scratch(), seen, []);
    for (const prompt of [undefined, '', '   ', 42, null]) {
        const { status, body } = await ask(base, { prompt });
        assert.equal(status, 400, JSON.stringify(prompt));
        assert.match(body.error, /say what to change/);
    }
    assert.equal(seen.length, 0, 'nothing was queued');
});

test('an oversized prompt or selection is refused before anything spawns',
    { skip: !expressAvailable }, async () => {
        const seen = [];
        const base = await serve(scratch(), seen, []);

        const long = await ask(base, { prompt: 'x'.repeat(MAX_ASK_PROMPT + 1) });
        assert.equal(long.status, 400);
        assert.equal(long.body.code, 'body_too_large');

        const big = await ask(base, {
            prompt: 'fix it', selection: 'y'.repeat(MAX_ASK_SELECTION + 1), from: 1, to: 2,
        });
        assert.equal(big.status, 400);
        assert.equal(big.body.code, 'body_too_large');
        /* And it says what to do instead, which is the useful half. */
        assert.match(big.body.error, /read the file itself/i);

        assert.equal(seen.length, 0);
    });

test('a path outside the clone is refused, without naming a server path',
    { skip: !expressAvailable }, async () => {
        const seen = [];
        const fixture = scratch();
        const base = await serve(fixture, seen, []);
        for (const path of ['../../../etc/passwd', '/etc/passwd']) {
            const { status, body } = await ask(base, { path, prompt: 'read this' });
            assert.equal(status, 400, path);
            assert.equal(body.error.includes(fixture.root), false);
        }
        assert.equal(seen.length, 0);
    });

/* ------------------------------------------------- money, and what bounds it */

test('an ask is NOT gated by the monthly GAME cap', { skip: !expressAvailable }, async () => {
    /*
     * THE FIRST VERSION OF THIS ROUTE GATED ON IT, and reading what that cap
     * sums corrected the design rather than the test.
     *
     * `spentThisMonthCents` takes the GAMES list, not the ledger, and
     * forge/ledger.js states the decoupling as a product decision: the cap
     * pauses the whole instance, and "one operator's long project should not
     * pause forging for strangers". A cap here is that mistake facing the
     * other way -- strangers forging games would pause the operator's own
     * editor.
     *
     * The fixture is an instance well past any cap it could be given. The ask
     * goes through, because what bounds an ask is its own per-ask ceiling.
     */
    const seen = [];
    const fixture = scratch({ spentCents: 999_999, capCents: 5000 });
    const base = await serve(fixture, seen, []);
    const { status } = await ask(base, { prompt: 'make it faster' });
    assert.equal(status, 201);
    assert.equal(seen.length, 1);
});

test('the route reads no limits at all, so it cannot grow a cap by accident',
    { skip: !expressAvailable }, async () => {
        /*
         * Written as a property of the SOURCE rather than of one response,
         * because the failure this guards is somebody wiring the cap back in
         * "for consistency" -- which would pass every behavioural test above
         * on an instance that happens to be under its cap.
         */
        const source = readFileSync(
            new URL('../../server/studio-ask.js', import.meta.url), 'utf8');
        const code = source.replace(/\/\*[\s\S]*?\*\//g, ' ');
        assert.equal(/spentThisMonthCents|monthlySpendCapUsdCents/.test(code), false,
            'the ask route consults the game spend cap');
    });

test('the ask is handed an owner and a repo, so its cost is attributable',
    { skip: !expressAvailable }, async () => {
        /*
         * The ledger row the child writes is the ONLY place "what has the
         * editor cost this month" is answerable, since the cap deliberately
         * does not count it. A cost with no owner is a number nobody can act
         * on.
         */
        const seen = [];
        const spawned = [];
        const base = await serve(scratch(), seen, spawned);
        await ask(base, { prompt: 'go' });
        seen[0].spawn();
        const request = JSON.parse(readFileSync(spawned[0].request, 'utf8'));
        assert.equal(request.owner, LOCAL_OWNER);
        assert.equal(request.repo, REPO);
    });

/* -------------------------------------------------- it is not a reset leg */

test('the ask names no clone, ref or branch in its argv', { skip: !expressAvailable },
    async () => {
        /*
         * The same rule POST /api/build/project is held to. An ask runs in a
         * checkout that already holds the user's unsaved and uncommitted
         * work; anything that cloned or reset would destroy it and then
         * operate on the wrong code.
         */
        const seen = [];
        const spawned = [];
        const base = await serve(scratch(), seen, spawned);
        await ask(base, { prompt: 'go' });
        seen[0].spawn();

        const argv = spawned[0].argv.join(' ');
        for (const word of ['clone', '--ref', '--branch', '--from-repo', 'reset']) {
            assert.equal(argv.includes(word), false, `argv names ${word}: ${argv}`);
        }
    });
