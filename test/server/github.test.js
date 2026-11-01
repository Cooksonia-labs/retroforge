/*
 * The connect routes, over a real HTTP server with a fake GitHub.
 *
 * Driven through an app on an ephemeral port, the way test/server/app.test.js
 * does, so the cookie handling, the redirects and the status codes are the real
 * ones. `fetchImpl` is injected, so GitHub is a function.
 *
 * THE THREE REFUSALS THAT MATTER, and why each is its own test:
 *
 *   - a state that does not match must not complete a connect. This is the
 *     CSRF defence for a flow whose prize is a `repo`-scoped token, so it gets
 *     the missing-cookie case, the wrong-value case and the no-state case.
 *   - a consent screen where the user UNCHECKED the repository permission
 *     returns a token anyway, with a narrower `scope`. Storing it would move
 *     the failure to a 403 on push, after a paid agent session. The callback
 *     checks the granted scope and refuses.
 *   - disconnect must delete our copy even when GitHub cannot be reached, or
 *     a user whose revocation fails is stuck with a token they have asked us
 *     to drop and a button that never works.
 *
 * And one that is easy to miss: an UNDECRYPTABLE record must still be
 * deletable. Otherwise rotating RETROFORGE_TOKEN_KEY strands every connection
 * permanently, because the only route that could clear one needs to read it
 * first.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createApp } from '../../server/app.js';
import { createSessions, githubProvider } from '../../server/auth.js';
import { createTokenStore, parseTokenKey } from '../../server/github-tokens.js';
import { CONNECT_SCOPE, CONNECT_STATE_COOKIE, cloneRootFor } from '../../server/github.js';

let expressAvailable = true;
try {
    await import('express');
} catch {
    expressAvailable = false;
}

const SECRET = 'a-session-secret-of-sufficient-length';
const KEY_HEX = 'b'.repeat(64);
const OWNER = 'github:4242';
const TOKEN = 'gho_fakestoredtokenvalue012345678';

/** A fake GitHub: scripted responses, recorded requests. */
function fakeGitHub(script = {}) {
    const calls = [];
    const impl = async (url, options = {}) => {
        const href = String(url);
        calls.push({ url: href, method: options.method ?? 'GET', options });

        const answer = (status, body) => ({
            ok: status >= 200 && status < 300,
            status,
            headers: new Headers({}),
            text: async () => (body === undefined ? '' : JSON.stringify(body)),
            json: async () => body,
        });

        if (href.includes('login/oauth/access_token')) {
            return answer(200, script.exchange ?? {
                access_token: TOKEN, scope: CONNECT_SCOPE, token_type: 'bearer',
            });
        }
        if (href.endsWith('/user')) {
            return answer(200, { login: 'octocat', id: 4242 });
        }
        if (href.includes('/user/repos')) {
            return answer(200, script.repos ?? [
                {
                    full_name: 'octocat/hello', private: true, default_branch: 'main',
                    clone_url: 'https://github.com/octocat/hello.git',
                    permissions: { push: true }, updated_at: '2026-01-01T00:00:00Z',
                },
                {
                    full_name: 'octocat/read-only', private: false, default_branch: 'main',
                    clone_url: 'https://github.com/octocat/read-only.git',
                    permissions: { push: false }, updated_at: '2026-01-01T00:00:00Z',
                },
            ]);
        }
        if (href.includes('/applications/') && options.method === 'DELETE') {
            if (script.revokeFails) {
                throw new Error('network is down');
            }
            return answer(204);
        }
        return answer(404, { message: 'Not Found' });
    };
    return { impl, calls };
}

/**
 * An app with sign-in configured, a token store, and a fake GitHub.
 *
 * `signedIn` issues a real session cookie through the real signer, so the
 * routes are exercised with the same token a browser would send.
 */
async function boot({ script = {}, withKey = true, runTask = null } = {}) {
    const root = mkdtempSync(join(tmpdir(), 'rf-gh-app-'));
    mkdirSync(join(root, 'games'), { recursive: true });
    const workspaceRoot = join(root, 'workspace');
    mkdirSync(workspaceRoot, { recursive: true });

    const sessions = createSessions({ secret: SECRET });
    const key = parseTokenKey(KEY_HEX);
    const stateDir = join(root, 'state', 'connections');
    const tokens = withKey ? createTokenStore({ dir: stateDir, key }) : null;

    const github = fakeGitHub(script);

    const app = await createApp({
        repoRoot: root,
        queue: { enqueue: () => { throw new Error('not used'); } },
        auth: {
            sessions,
            provider: githubProvider({
                clientId: 'Iv1.test', clientSecret: 'test-secret', fetchImpl: github.impl,
            }),
        },
        github: {
            tokens,
            oauth: { clientId: 'Iv1.test', clientSecret: 'test-secret' },
            workspaceRoot,
            runTask,
            fetchImpl: github.impl,
        },
    });

    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    test.after(() => new Promise((resolve) => server.close(resolve)));
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;

    const cookie = `rf_session=${encodeURIComponent(sessions.issue(OWNER))}`;

    return {
        root,
        workspaceRoot,
        tokens,
        sessions,
        github,
        get: (path, headers = {}) => fetch(`${base}${path}`, { headers, redirect: 'manual' }),
        signedGet: (path, headers = {}) => fetch(`${base}${path}`, {
            headers: { cookie, ...headers }, redirect: 'manual',
        }),
        signedPost: (path, body, headers = {}) => fetch(`${base}${path}`, {
            method: 'POST',
            headers: { cookie, 'content-type': 'application/json', ...headers },
            body: JSON.stringify(body ?? {}),
        }),
        /* A state cookie for a given value, signed the way /github/connect
         * signs it. */
        stateCookie: (value) => `${cookie}; ${CONNECT_STATE_COOKIE}=`
            + `${encodeURIComponent(sessions.issue(value, { maxAgeS: 600 }))}`,
    };
}

test('GET /api/github says it is unavailable, and why, with no key', { skip: !expressAvailable }, async () => {
    const app = await boot({ withKey: false });
    const body = await (await app.signedGet('/api/github')).json();

    assert.equal(body.available, false);
    assert.equal(body.connected, false);
    /* The message has to name the variable: this is the one an operator hits,
     * and "unavailable" alone sends them to the wrong file. */
    assert.match(body.reason, /RETROFORGE_TOKEN_KEY/);
});

test('connecting is refused with no key, rather than storing plaintext', { skip: !expressAvailable }, async () => {
    const app = await boot({ withKey: false });
    const response = await app.signedGet('/github/connect');

    assert.equal(response.status, 501);
    assert.match((await response.json()).error, /RETROFORGE_TOKEN_KEY/);
});

test('an anonymous caller is told to sign in, not told to connect', { skip: !expressAvailable }, async () => {
    const app = await boot();

    assert.equal((await app.get('/github/connect')).status, 401);
    const body = await (await app.get('/api/github')).json();
    assert.equal(body.available, true);
    assert.equal(body.signedIn, false);
});

test('/github/connect asks for the repo scope and sets its own state cookie', { skip: !expressAvailable }, async () => {
    const app = await boot();
    const response = await app.signedGet('/github/connect');

    assert.equal(response.status, 302);
    const location = new URL(response.headers.get('location'));
    assert.equal(location.origin + location.pathname, 'https://github.com/login/oauth/authorize');
    /* The scope the prompt asks for. Sign-in asks for none; this must differ. */
    assert.equal(location.searchParams.get('scope'), 'repo');
    assert.ok(location.searchParams.get('state'));

    const setCookie = response.headers.get('set-cookie') ?? '';
    assert.match(setCookie, new RegExp(CONNECT_STATE_COOKIE));
    /* Its own cookie, not the sign-in one -- a connect in one tab must not be
     * completable by a sign-in in another. */
    assert.ok(!setCookie.startsWith('rf_oauth_state'));
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /SameSite=Lax/);
});

test('the callback stores an encrypted token and reports the login', { skip: !expressAvailable }, async () => {
    const app = await boot();

    const callback = await app.signedGet('/github/callback?code=abc&state=s1', {
        cookie: app.stateCookie('s1'),
    });
    assert.equal(callback.status, 302);
    assert.equal(callback.headers.get('location'), '/studio.html');

    /* Stored, and stored encrypted. */
    const record = app.tokens.load(OWNER);
    assert.equal(record.token, TOKEN);
    assert.equal(record.login, 'octocat');
    assert.equal(record.scope, CONNECT_SCOPE);

    const file = join(app.root, 'state', 'connections',
        `${(await import('node:crypto')).createHash('sha256').update(OWNER).digest('hex')}.json`);
    assert.ok(!readFileSync(file, 'utf8').includes(TOKEN));

    /* And the page can see it without the token. */
    const status = await (await app.signedGet('/api/github')).json();
    assert.equal(status.connected, true);
    assert.equal(status.login, 'octocat');
    assert.ok(!JSON.stringify(status).includes(TOKEN));
});

test('a state that does not match cannot complete a connect', { skip: !expressAvailable }, async () => {
    const app = await boot();

    /* No state cookie at all: the round trip did not start here. */
    let response = await app.signedGet('/github/callback?code=abc&state=s1');
    assert.equal(response.status, 400);

    /* A cookie for a different value: somebody else started it. */
    response = await app.signedGet('/github/callback?code=abc&state=s1', {
        cookie: app.stateCookie('a-different-state'),
    });
    assert.equal(response.status, 400);

    /* A cookie but no state in the query. */
    response = await app.signedGet('/github/callback?code=abc', {
        cookie: app.stateCookie('s1'),
    });
    assert.equal(response.status, 400);

    /* An unsigned state cookie: forged rather than issued. */
    response = await app.signedGet('/github/callback?code=abc&state=s1', {
        cookie: `${CONNECT_STATE_COOKIE}=s1`,
    });
    assert.equal(response.status, 401, 'no session either, so the 401 comes first');

    assert.equal(app.tokens.load(OWNER), null, 'nothing was stored');
});

test('a callback with no code is refused', { skip: !expressAvailable }, async () => {
    const app = await boot();
    const response = await app.signedGet('/github/callback?state=s1', {
        cookie: app.stateCookie('s1'),
    });
    assert.equal(response.status, 400);
    assert.equal(app.tokens.load(OWNER), null);
});

test('a consent screen with the repo box UNCHECKED is refused at the callback', { skip: !expressAvailable }, async () => {
    /*
     * GitHub returns a token anyway, with a narrower scope. Storing it would
     * move the failure to a 403 on push -- after a paid agent session -- so the
     * callback checks what was actually granted.
     */
    const app = await boot({
        script: { exchange: { access_token: TOKEN, scope: 'public_repo', token_type: 'bearer' } },
    });

    const response = await app.signedGet('/github/callback?code=abc&state=s1', {
        cookie: app.stateCookie('s1'),
    });

    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /needs "repo"/);
    assert.equal(app.tokens.load(OWNER), null, 'a narrower token must not be stored');
});

test('GitHub refusing the code exchange does not store anything', { skip: !expressAvailable }, async () => {
    const app = await boot({ script: { exchange: { error: 'bad_verification_code' } } });

    const response = await app.signedGet('/github/callback?code=abc&state=s1', {
        cookie: app.stateCookie('s1'),
    });
    assert.ok(response.status >= 400);
    assert.equal(app.tokens.load(OWNER), null);
});

test('the repo picker offers only repositories the token can push to', { skip: !expressAvailable }, async () => {
    const app = await boot();
    app.tokens.save(OWNER, TOKEN, { login: 'octocat', scope: CONNECT_SCOPE });

    const body = await (await app.signedGet('/api/github/repos')).json();

    assert.deepEqual(body.repos.map((r) => r.fullName), ['octocat/hello']);
    /* A picker that offered the read-only one would produce a task that fails
     * at the push, a long way from the click. */
    assert.ok(!JSON.stringify(body).includes('read-only'));
    assert.equal(body.truncated, false);
});

test('asking for repos with no connection is a 409, not a 500', { skip: !expressAvailable }, async () => {
    const app = await boot();
    const response = await app.signedGet('/api/github/repos');
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /No GitHub account is connected/);
});

test('a task runs with the decrypted token and reports the pull request', { skip: !expressAvailable }, async () => {
    const seen = [];
    const app = await boot({
        runTask: async (args) => {
            seen.push(args);
            return {
                ok: true,
                changed: true,
                branch: 'agent/do-the-thing',
                base: 'main',
                pullRequest: { number: 3, url: 'https://github.com/octocat/hello/pull/3' },
                message: 'Opened https://github.com/octocat/hello/pull/3',
            };
        },
    });
    app.tokens.save(OWNER, TOKEN, { login: 'octocat', scope: CONNECT_SCOPE });

    const response = await app.signedPost('/api/github/task', {
        repo: 'octocat/hello', task: 'do the thing',
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.ok, true);
    assert.equal(body.pullRequest.url, 'https://github.com/octocat/hello/pull/3');

    assert.equal(seen.length, 1);
    assert.equal(seen[0].owner, OWNER);
    assert.equal(seen[0].fullName, 'octocat/hello');
    assert.equal(seen[0].token, TOKEN, 'the pipeline gets the decrypted token');
    assert.ok(seen[0].workspaceRoot.endsWith('workspace'));
});

test('a task that changed nothing is a 200 saying so, not an error', { skip: !expressAvailable }, async () => {
    const app = await boot({
        runTask: async () => ({
            ok: false, changed: false, branch: 'agent/x', base: 'main',
            pullRequest: null, message: 'The agent finished without changing any files',
        }),
    });
    app.tokens.save(OWNER, TOKEN, { scope: CONNECT_SCOPE });

    const response = await app.signedPost('/api/github/task', {
        repo: 'octocat/hello', task: 'do nothing',
    });

    /* The task DID happen. A 4xx would read as "your request was wrong". */
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.changed, false);
    assert.equal(body.pullRequest, null);
});

test('a task needs a repo and a task', { skip: !expressAvailable }, async () => {
    const app = await boot({ runTask: async () => ({ ok: true }) });
    app.tokens.save(OWNER, TOKEN, { scope: CONNECT_SCOPE });

    for (const body of [{}, { repo: 'octocat/hello' }, { task: 'x' }, { repo: '', task: 'x' }, { repo: 'o/r', task: '  ' }]) {
        const response = await app.signedPost('/api/github/task', body);
        assert.equal(response.status, 400, `${JSON.stringify(body)} must be a 400`);
    }
});

test('disconnect revokes, forgets, and deletes the clone', { skip: !expressAvailable }, async () => {
    const app = await boot();
    app.tokens.save(OWNER, TOKEN, { login: 'octocat', scope: CONNECT_SCOPE });

    /* A clone to delete. */
    const cloneRoot = cloneRootFor(app.workspaceRoot, OWNER);
    mkdirSync(join(cloneRoot, 'octocat', 'hello'), { recursive: true });
    writeFileSync(join(cloneRoot, 'octocat', 'hello', 'README.md'), 'cloned\n');
    assert.ok(existsSync(cloneRoot));

    const body = await (await app.signedPost('/api/github/disconnect')).json();

    assert.equal(body.connected, false);
    assert.equal(body.revoked, true);
    assert.equal(body.forgot, true);
    assert.equal(body.clonesRemoved, true);

    assert.equal(app.tokens.load(OWNER), null, 'the record is gone');
    assert.ok(!existsSync(cloneRoot), 'the clone is gone');

    /* And it hit /token, not /grant -- /grant would revoke the sign-in
     * authorization for the same OAuth app. */
    const revoke = app.github.calls.find((call) => call.method === 'DELETE');
    assert.ok(revoke, 'a revocation was attempted');
    assert.ok(revoke.url.endsWith('/token'), revoke.url);
});

test('disconnect still deletes our copy when GitHub cannot be reached', { skip: !expressAvailable }, async () => {
    const app = await boot({ script: { revokeFails: true } });
    app.tokens.save(OWNER, TOKEN, { scope: CONNECT_SCOPE });
    const cloneRoot = cloneRootFor(app.workspaceRoot, OWNER);
    mkdirSync(cloneRoot, { recursive: true });

    const body = await (await app.signedPost('/api/github/disconnect')).json();

    /*
     * Keeping a token the user has asked us to drop, because a third party is
     * unreachable, is the worse outcome. Reported rather than silent.
     */
    assert.equal(body.revoked, false);
    assert.ok(body.revokeError);
    assert.ok(!body.revokeError.includes(TOKEN), 'and the error carries no token');
    assert.equal(body.forgot, true);
    assert.equal(app.tokens.load(OWNER), null);
    assert.ok(!existsSync(cloneRoot));
});

test('an UNDECRYPTABLE record can still be disconnected', { skip: !expressAvailable }, async () => {
    const app = await boot();
    app.tokens.save(OWNER, TOKEN, { scope: CONNECT_SCOPE });

    /* Simulate a rotated RETROFORGE_TOKEN_KEY by corrupting the ciphertext. */
    const { createHash } = await import('node:crypto');
    const file = join(app.root, 'state', 'connections',
        `${createHash('sha256').update(OWNER).digest('hex')}.json`);
    const record = JSON.parse(readFileSync(file, 'utf8'));
    const bytes = Buffer.from(record.ciphertext, 'base64');
    bytes[0] ^= 0xff;
    writeFileSync(file, JSON.stringify({ ...record, ciphertext: bytes.toString('base64') }));

    /* It reports as broken rather than as absent... */
    const status = await (await app.signedGet('/api/github')).json();
    assert.equal(status.connected, false);
    assert.equal(status.broken, true);

    /* ...and disconnect clears it anyway. Without this, rotating the key
     * strands every connection permanently: the only route that can clear one
     * would need to read it first. */
    const body = await (await app.signedPost('/api/github/disconnect')).json();
    assert.equal(body.forgot, true);
    assert.equal(existsSync(file), false);
});

test('cloneRootFor keeps a path inside the workspace', () => {
    assert.equal(cloneRootFor('/w', 'github:1234'), '/w/github-1234');
    /* The colon must not survive into a path handed to rm -rf. */
    assert.ok(!cloneRootFor('/w', 'github:1234').includes(':'));
    assert.equal(cloneRootFor('/w/', 'github:1'), '/w/github-1');

    for (const bad of ['', '   ', '..', '.', '/', null, undefined]) {
        assert.throws(() => cloneRootFor('/w', bad), /refusing to build a path|escaped/);
    }
});

/*
 * THE SINGLE-OPERATOR CASE, which the rest of this file does not reach: every
 * boot() above configures sign-in, so the "no accounts" refusal had no test at
 * all until booting the merged artifact and reading what it actually said.
 */
async function bootUnconfigured() {
    const root = mkdtempSync(join(tmpdir(), 'rf-gh-solo-'));
    mkdirSync(join(root, 'games'), { recursive: true });

    const app = await createApp({
        repoRoot: root,
        queue: { enqueue: () => { throw new Error('not used'); } },
        /* No sessions, no provider: one user, whoever is at the keyboard. */
        auth: {},
        github: {
            tokens: createTokenStore({
                dir: join(root, 'state', 'connections'), key: parseTokenKey(KEY_HEX),
            }),
            oauth: { clientId: 'Iv1.test', clientSecret: 'test-secret' },
            workspaceRoot: join(root, 'workspace'),
        },
    });
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    test.after(() => new Promise((resolve) => server.close(resolve)));
    const { port } = server.address();
    return {
        get: (path) => fetch(`http://127.0.0.1:${port}${path}`, { redirect: 'manual' }),
    };
}

test('with no sign-in configured, the refusal names the line to write', { skip: !expressAvailable }, async () => {
    const app = await bootUnconfigured();

    const body = await (await app.get('/api/github')).json();
    assert.equal(body.available, false);

    /*
     * The first version of this message said "one user and no accounts, so
     * there is nothing to connect per account", which reads as "meaningless
     * here" and is not true: `forge task` uses a connection stored under the
     * local-operator identity perfectly well. What is missing is a session
     * signer for the OAuth state cookie -- a one-line fix in .env, and the
     * operator is entitled to be told which line.
     */
    assert.match(body.reason, /SESSION_SECRET/);
    assert.match(body.reason, /GITHUB_CLIENT_ID/);
    assert.match(body.reason, /forge\/cli\.js task/, 'and that the CLI needs none of it');
    assert.ok(
        !/nothing to connect/i.test(body.reason),
        'the dead-end phrasing must not come back',
    );

    /* And the route itself refuses with the same guidance rather than a 404. */
    const connect = await app.get('/github/connect');
    assert.equal(connect.status, 501);
    assert.match((await connect.json()).error, /SESSION_SECRET/);
});
