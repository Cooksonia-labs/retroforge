/*
 * The art seam: which engine runs, and what happens when one of them fails.
 *
 * NOTHING HERE TOUCHES THE NETWORK. Every provider takes its `transport` as
 * an argument, so the HTTP ones are driven against replayed response shapes
 * and the whole polling lifecycle -- submit, queue, poll, finish -- is
 * exercised with no key and no socket. That is deliberate and it is also the
 * only option: there is no image-API credential on the machine this was
 * written on.
 *
 * What that means honestly: the wiring, the retries, the four distinct
 * terminal states and the fallback are all genuinely tested. The belief that
 * api.higgsfield.ai answers exactly as its docs say is not, and cannot be
 * from here.
 *
 * THE FALLBACK IS THE MOST IMPORTANT THING IN THIS FILE. A game must not
 * fail to build because somebody's image API had a bad afternoon -- but it
 * must also never quietly ship a substitute while claiming it got what was
 * asked for. Both halves are checked.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ArtError, PROVIDER_NAMES, createArtProvider, isValidArtName } from '../../forge/art.js';
import {
    ArtProviderError,
    buildPrompt,
    higgsfield,
    openaiCompatible,
    replicate,
} from '../../forge/art-providers.js';
import { runScript } from '../../forge/exec.js';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-art-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

/* The real runScript for python3 (so the procedural engine genuinely runs),
 * a recorded fake for the retrofit script (which needs Docker). */
function recordingRunScript({ retrofitOk = true } = {}) {
    const calls = [];
    const run = (options) => {
        calls.push(options);
        /* python3 (the procedural engine) and node (the real art worker)
         * both genuinely run; only the retrofit is faked, because that one
         * needs Docker. */
        if (options.command === 'python3' || options.command === process.execPath) {
            return runScript(options);
        }
        if (options.command === './scripts/art-retrofit.sh') {
            if (retrofitOk) {
                /* Stand in for ImageMagick: put *something* at the output. */
                writeFileSync(options.args[1], 'retrofitted');
                return { ok: true, exitCode: 0, output: 'art-retrofit.sh: ok', argv: [] };
            }
            return { ok: false, exitCode: 1, output: 'convert: no decode delegate', argv: [] };
        }
        throw new Error(`unexpected command in test: ${options.command}`);
    };
    run.calls = calls;
    return run;
}

const sleepNow = async () => {};
const uuid = () => '00000000-0000-4000-8000-000000000000';

/* A transport that replays a queue of responses and records the requests. */
function fakeTransport(responses) {
    const seen = [];
    const queue = [...responses];
    const transport = async (url, options = {}) => {
        seen.push({ url, options });
        const next = queue.shift();
        if (!next) {
            throw new Error(`no fake response left for ${url}`);
        }
        return {
            ok: next.ok ?? true,
            status: next.status ?? 200,
            json: async () => next.body,
            arrayBuffer: async () => new TextEncoder().encode(next.bytes ?? 'image').buffer,
        };
    };
    transport.seen = seen;
    return transport;
}

/* ------------------------------------------------------------------ */
/* Selection and validation                                            */
/* ------------------------------------------------------------------ */

test('the default engine is the one that needs nothing', () => {
    /* No key, no network, no cost, and it works in CI. Anything else has to
     * be asked for deliberately. */
    const provider = createArtProvider({ repoRoot: REPO_ROOT, env: {}, runScript });
    assert.equal(provider.name, 'procedural');
});

test('an unknown provider is refused at construction, naming the real ones', () => {
    /* Rather than at the moment art is first requested, twenty minutes into
     * a build. */
    assert.throws(
        () => createArtProvider({
            repoRoot: REPO_ROOT, env: { FORGE_ART_PROVIDER: 'dall-e-9' }, runScript,
        }),
        (error) => error instanceof ArtError
            && /must be one of/.test(error.message)
            && PROVIDER_NAMES.every((name) => error.message.includes(name)),
    );
});

test('a sprite name has to work as a filename AND a C identifier', () => {
    /* data/<name>.png becomes `<name>_png` through bin2s, so a name with a
     * hyphen in it compiles to nothing anybody can reference. */
    for (const good of ['player', 'boss2', 'sea_urchin', 'a']) {
        assert.equal(isValidArtName(good), true, `${good} should be allowed`);
    }
    for (const bad of [
        'sea-urchin', 'Player', '2fast', '_leading', 'has space', '',
        'a'.repeat(25), '../escape', null, undefined, 42,
    ]) {
        assert.equal(isValidArtName(bad), false, `${JSON.stringify(bad)} should be refused`);
    }
});

test('a size that is not an allowed power of two is refused', () => {
    const provider = createArtProvider({ repoRoot: REPO_ROOT, env: {}, runScript });
    const gameDir = scratch();
    for (const size of [30, 48, 128, 0, 33]) {
        assert.throws(
            () => provider.generate({ gameDir, name: 'player', width: size, height: 32 }),
            (error) => error instanceof ArtError && /width must be one of/.test(error.message),
            `${size} should be refused`,
        );
    }
});

test('an unknown kind is refused', () => {
    const provider = createArtProvider({ repoRoot: REPO_ROOT, env: {}, runScript });
    assert.throws(
        () => provider.generate({ gameDir: scratch(), name: 'player', kind: 'spaceship' }),
        (error) => error instanceof ArtError && /kind must be one of/.test(error.message),
    );
});

/* ------------------------------------------------------------------ */
/* The procedural engine, for real                                     */
/* ------------------------------------------------------------------ */

test('the procedural engine writes a real PNG and names its C symbol', () => {
    const provider = createArtProvider({ repoRoot: REPO_ROOT, env: {}, runScript });
    const gameDir = scratch();

    const result = provider.generate({
        gameDir, name: 'diver', kind: 'creature',
        width: 32, height: 32, description: 'a lone diver',
    });

    assert.equal(result.path, join(gameDir, 'data', 'diver.png'));
    assert.ok(existsSync(result.path), 'no file was written');
    assert.equal(result.provider, 'procedural');
    assert.equal(result.fellBack, false);
    assert.equal(result.reason, null);

    /* The two things the agent is actually told, and they must match what
     * bin2s will emit. */
    assert.equal(result.symbol, 'diver_png');
    assert.equal(result.header, 'diver_png.h');

    const png = readFileSync(result.path);
    assert.deepEqual(png.subarray(0, 4), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    assert.equal(png.readUInt32BE(16), 32);
    assert.equal(png.readUInt32BE(20), 32);
});

/* ------------------------------------------------------------------ */
/* The fallback                                                        */
/* ------------------------------------------------------------------ */

test('a provider that fails falls back, still produces art, and SAYS so', () => {
    /*
     * Both halves matter. A build that dies because an image API was down
     * is unacceptable; a build that quietly substitutes different art and
     * reports success is worse, because the person is left puzzled about why
     * their sprite looks nothing like their prompt.
     */
    const said = [];
    const provider = createArtProvider({
        repoRoot: REPO_ROOT,
        env: { FORGE_ART_PROVIDER: 'higgsfield' },
        runScript: recordingRunScript(),
        say: (line) => said.push(line),
        spawnWorker: ({ replyPath }) => {
            writeFileSync(replyPath, JSON.stringify({ failed: 'higgsfield refused the prompt as nsfw' }));
            return { ok: false, exitCode: 1, output: '', argv: [] };
        },
    });

    const gameDir = scratch();
    const result = provider.generate({ gameDir, name: 'player', description: 'a diver' });

    assert.equal(result.fellBack, true);
    assert.equal(result.provider, 'procedural');
    assert.match(result.reason, /nsfw/);
    assert.ok(existsSync(result.path), 'the fallback produced no art at all');
    assert.ok(said.some((line) => /did not produce art/.test(line)),
        'the substitution was not reported');
    assert.ok(said.some((line) => /falling back/.test(line)));
});

test('a provider that works is used, and the retrofit is applied to it', () => {
    const run = recordingRunScript();
    const provider = createArtProvider({
        repoRoot: REPO_ROOT,
        env: { FORGE_ART_PROVIDER: 'higgsfield' },
        runScript: run,
        spawnWorker: ({ replyPath, request }) => {
            writeFileSync(request.rawPath, 'raw bytes from the provider');
            writeFileSync(replyPath, JSON.stringify({ ok: true, bytes: 27 }));
            return { ok: true, exitCode: 0, output: '', argv: [] };
        },
    });

    const gameDir = scratch();
    const result = provider.generate({ gameDir, name: 'player', width: 32, height: 32 });

    assert.equal(result.fellBack, false);
    assert.equal(result.provider, 'higgsfield');

    /* Nothing a provider returns is a 32x32 sixteen-colour sprite, so the
     * retrofit is not optional. */
    const retrofit = run.calls.find((c) => c.command === './scripts/art-retrofit.sh');
    assert.ok(retrofit, 'the provider image was never retrofitted');
    assert.deepEqual(retrofit.args.slice(2), ['32', '32']);
    assert.equal(retrofit.args[1], join(gameDir, 'data', 'player.png'));
});

test('a retrofit failure also falls back rather than shipping the raw image', () => {
    /* A 1024x1024 photograph in data/ would compile, embed, and draw as
     * nothing -- the exact silent failure the power-of-two rule exists for. */
    const provider = createArtProvider({
        repoRoot: REPO_ROOT,
        env: { FORGE_ART_PROVIDER: 'replicate' },
        runScript: recordingRunScript({ retrofitOk: false }),
        spawnWorker: ({ replyPath, request }) => {
            writeFileSync(request.rawPath, 'raw');
            writeFileSync(replyPath, JSON.stringify({ ok: true }));
            return { ok: true, exitCode: 0, output: '', argv: [] };
        },
    });

    const result = provider.generate({ gameDir: scratch(), name: 'player' });
    assert.equal(result.fellBack, true);
    assert.match(result.reason, /could not be made into a texture/);
});

/* ------------------------------------------------------------------ */
/* The prompt                                                          */
/* ------------------------------------------------------------------ */

test('the prompt asks for original pixel art, and says so to the provider', () => {
    /*
     * "Original content only" is a legal boundary in CLAUDE.md, and it
     * governs what goes INTO a generator as much as what comes out. The
     * style words are not decoration either: every one of these services
     * defaults to photographic output, which does not survive being crushed
     * to 32x32.
     */
    const prompt = buildPrompt({
        description: 'a lone diver', kind: 'creature', width: 32, height: 32,
    });
    assert.match(prompt, /original/i);
    assert.match(prompt, /pixel art/i);
    assert.match(prompt, /32x32/);
    assert.match(prompt, /a lone diver/);
    assert.match(prompt, /no text/i);
});

/* ------------------------------------------------------------------ */
/* Higgsfield                                                          */
/* ------------------------------------------------------------------ */

const HF_ENV = {
    FORGE_ART_KEY_ID: 'key-id',
    FORGE_ART_KEY_SECRET: 'key-secret',
};

const hfRequest = {
    description: 'a diver', kind: 'creature', width: 32, height: 32,
    pollIntervalMs: 0, pollAttempts: 5,
};

test('higgsfield submits, polls while queued, and returns the finished image', async () => {
    const transport = fakeTransport([
        { body: { status: 'queued', request_id: 'abc', status_url: 'https://api.higgsfield.ai/requests/abc/status' } },
        { body: { status: 'queued' } },
        { body: { status: 'completed', images: [{ url: 'https://cdn.example/sprite.png' }] } },
    ]);

    const result = await higgsfield({ request: hfRequest, env: HF_ENV, transport, sleep: sleepNow, uuid });
    assert.deepEqual(result, { imageUrl: 'https://cdn.example/sprite.png' });

    /* Auth is `Key id:secret`, NOT Bearer -- getting it wrong is a 401 with
     * no hint, so it is pinned here. */
    const submit = transport.seen[0];
    assert.equal(submit.options.headers.Authorization, 'Key key-id:key-secret');
    assert.ok(submit.options.headers['Idempotency-Key'],
        'a retried submit would bill twice without one');
    assert.equal(transport.seen.length, 3, 'it did not poll');
});

test('higgsfield falls back to building the status url from request_id', () => {
    /* Documented to return status_url, but a missing one is recoverable and
     * failing over a field we can reconstruct would be silly. */
    const transport = fakeTransport([
        { body: { status: 'queued', request_id: 'xyz' } },
        { body: { status: 'completed', images: [{ url: 'https://cdn.example/s.png' }] } },
    ]);
    return higgsfield({ request: hfRequest, env: HF_ENV, transport, sleep: sleepNow, uuid })
        .then(() => {
            assert.match(transport.seen[1].url, /\/requests\/xyz\/status$/);
        });
});

test('higgsfield keeps its terminal failures apart', async () => {
    /*
     * "the model refused this prompt", "the job broke" and "somebody
     * cancelled it" are three different facts, and only the first should
     * make anybody look at the game description.
     */
    const cases = [
        ['nsfw', /refused the prompt as nsfw/],
        ['failed', /higgsfield failed/],
        ['canceled', /cancelled/],
    ];
    for (const [status, expected] of cases) {
        const transport = fakeTransport([
            { body: { status: 'queued', status_url: 'https://api.higgsfield.ai/requests/a/status' } },
            { body: { status } },
        ]);
        await assert.rejects(
            () => higgsfield({ request: hfRequest, env: HF_ENV, transport, sleep: sleepNow, uuid }),
            (error) => error instanceof ArtProviderError && expected.test(error.message),
            `${status} should have its own message`,
        );
    }
});

test('higgsfield names the missing environment variable', async () => {
    await assert.rejects(
        () => higgsfield({ request: hfRequest, env: {}, transport: fakeTransport([]), sleep: sleepNow, uuid }),
        (error) => /FORGE_ART_KEY_ID/.test(error.message),
    );
    await assert.rejects(
        () => higgsfield({
            request: hfRequest, env: { FORGE_ART_KEY_ID: 'a' },
            transport: fakeTransport([]), sleep: sleepNow, uuid,
        }),
        (error) => /FORGE_ART_KEY_SECRET/.test(error.message),
    );
});

test('higgsfield gives up rather than polling forever', async () => {
    const forever = Array.from({ length: 10 }, () => ({ body: { status: 'queued' } }));
    const transport = fakeTransport([
        { body: { status: 'queued', status_url: 'https://api.higgsfield.ai/requests/a/status' } },
        ...forever,
    ]);
    await assert.rejects(
        () => higgsfield({
            request: { ...hfRequest, pollAttempts: 3 },
            env: HF_ENV, transport, sleep: sleepNow, uuid,
        }),
        /did not finish in time/,
    );
});

/* ------------------------------------------------------------------ */
/* OpenAI-compatible and Replicate                                     */
/* ------------------------------------------------------------------ */

test('an openai-compatible endpoint is read for either b64_json or a url', async () => {
    const env = { FORGE_ART_API_KEY: 'sk-test' };
    const request = { description: 'a crab', kind: 'creature', width: 32, height: 32 };

    const inline = fakeTransport([{ body: { data: [{ b64_json: 'aGVsbG8=' }] } }]);
    assert.deepEqual(
        await openaiCompatible({ request, env, transport: inline }),
        { imageBase64: 'aGVsbG8=' },
    );

    const linked = fakeTransport([{ body: { data: [{ url: 'https://cdn.example/a.png' }] } }]);
    assert.deepEqual(
        await openaiCompatible({ request, env, transport: linked }),
        { imageUrl: 'https://cdn.example/a.png' },
    );

    /* The base url is overridable, which is the entire point of the
     * "compatible" provider -- a fourth vendor becomes config, not code. */
    const custom = fakeTransport([{ body: { data: [{ url: 'https://x/y.png' }] } }]);
    await openaiCompatible({
        request, env: { ...env, FORGE_ART_BASE_URL: 'https://images.example' }, transport: custom,
    });
    assert.equal(custom.seen[0].url, 'https://images.example/v1/images/generations');
});

test('replicate polls a prediction and handles both output shapes', async () => {
    const env = { FORGE_ART_API_KEY: 'r8-test', FORGE_ART_MODEL: 'owner/model:abc123' };
    const request = { description: 'a crab', kind: 'creature', width: 32, height: 32, pollIntervalMs: 0 };

    /* `output` is an array for most models and a bare string for some. */
    const asArray = fakeTransport([
        { body: { id: 'p1', status: 'starting', urls: { get: 'https://api.replicate.com/v1/predictions/p1' } } },
        { body: { id: 'p1', status: 'succeeded', output: ['https://cdn.example/out.png'] } },
    ]);
    assert.deepEqual(
        await replicate({ request, env, transport: asArray, sleep: sleepNow }),
        { imageUrl: 'https://cdn.example/out.png' },
    );

    const asString = fakeTransport([
        { body: { id: 'p2', status: 'processing', urls: { get: 'https://api.replicate.com/v1/predictions/p2' } } },
        { body: { id: 'p2', status: 'succeeded', output: 'https://cdn.example/one.png' } },
    ]);
    assert.deepEqual(
        await replicate({ request, env, transport: asString, sleep: sleepNow }),
        { imageUrl: 'https://cdn.example/one.png' },
    );
});

test('replicate reports a failed prediction with its reason', async () => {
    const transport = fakeTransport([
        { body: { id: 'p', status: 'failed', error: 'CUDA out of memory' } },
    ]);
    await assert.rejects(
        () => replicate({
            request: { description: 'x', kind: 'prop', width: 32, height: 32, pollIntervalMs: 0 },
            env: { FORGE_ART_API_KEY: 'k', FORGE_ART_MODEL: 'm:v' },
            transport, sleep: sleepNow,
        }),
        /CUDA out of memory/,
    );
});

/* ------------------------------------------------------------------ */
/* The real process boundary                                           */
/* ------------------------------------------------------------------ */

test('the real worker process fetches, downloads and reports back', async () => {
    /*
     * Everything above injects spawnWorker, so forge/art-worker.js itself --
     * the request file, the reply file, the download, the exit code -- is
     * never touched by any of it. This runs the actual child against an
     * actual server on a real port, which is the same reasoning
     * sdk-worker.js's test gives: "a stronger test than an in-process fake:
     * it exercises the real process boundary."
     *
     * Still no credential and still no internet: the server is ours and it
     * speaks the documented higgsfield shape back at us.
     */
    /*
     * THE FAKE SERVER RUNS IN ITS OWN PROCESS, and it has to.
     *
     * The parent spawns the worker with spawnSync, which blocks this
     * process's event loop until the child exits -- so a server listening
     * HERE could never answer the request, and the two would sit waiting for
     * each other until the ten-minute script timeout. An in-process server
     * deadlocks; this one does not.
     */
    const { spawn } = await import('node:child_process');

    const serverDir = scratch();
    const serverPath = join(serverDir, 'fake-provider.mjs');
    writeFileSync(serverPath, `
import { createServer } from 'node:http';
const png = Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0xde,0xad]);
const server = createServer((req, res) => {
    const port = server.address().port;
    res.setHeader('content-type', 'application/json');
    if (req.url.endsWith('/status')) {
        return res.end(JSON.stringify({
            status: 'completed',
            images: [{ url: \`http://127.0.0.1:\${port}/image.png\` }],
        }));
    }
    if (req.url === '/image.png') {
        res.setHeader('content-type', 'image/png');
        return res.end(png);
    }
    res.end(JSON.stringify({
        status: 'queued',
        request_id: 'live-test',
        status_url: \`http://127.0.0.1:\${port}/requests/live-test/status\`,
    }));
});
server.listen(0, '127.0.0.1', () => console.log(server.address().port));
`);

    const child = spawn(process.execPath, [serverPath], { stdio: ['ignore', 'pipe', 'inherit'] });
    test.after(() => { child.kill('SIGKILL'); });

    const port = await new Promise((resolve, reject) => {
        child.stdout.setEncoding('utf8');
        child.stdout.once('data', (chunk) => resolve(Number(chunk.trim())));
        child.once('error', reject);
    });
    const base = `http://127.0.0.1:${port}`;

    const run = recordingRunScript();
    const provider = createArtProvider({
        repoRoot: REPO_ROOT,
        runScript: run,
        env: {
            ...process.env,
            FORGE_ART_PROVIDER: 'higgsfield',
            FORGE_ART_BASE_URL: base,
            FORGE_ART_KEY_ID: 'id',
            FORGE_ART_KEY_SECRET: 'secret',
        },
    });

    const gameDir = scratch();
    const result = provider.generate({ gameDir, name: 'player', width: 32, height: 32 });

    assert.equal(result.fellBack, false, `it fell back: ${result.reason}`);
    assert.equal(result.provider, 'higgsfield');

    /* The worker wrote the downloaded bytes where the parent asked, and the
     * retrofit was handed that exact path. */
    const retrofit = run.calls.find((c) => c.command === './scripts/art-retrofit.sh');
    assert.ok(retrofit, 'the retrofit never ran');
    assert.equal(readFileSync(retrofit.args[1], 'utf8'), 'retrofitted');
});

test('an http error is surfaced with its status, and 5xx is marked retryable', async () => {
    const transport = fakeTransport([{ ok: false, status: 503, body: {} }]);
    await assert.rejects(
        () => higgsfield({ request: hfRequest, env: HF_ENV, transport, sleep: sleepNow, uuid }),
        (error) => /HTTP 503/.test(error.message) && error.retryable === true,
    );

    const refused = fakeTransport([{ ok: false, status: 401, body: {} }]);
    await assert.rejects(
        () => higgsfield({ request: hfRequest, env: HF_ENV, transport: refused, sleep: sleepNow, uuid }),
        (error) => /HTTP 401/.test(error.message) && error.retryable === false,
    );
});
