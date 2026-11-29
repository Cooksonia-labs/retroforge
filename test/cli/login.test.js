/*
 * cli/login.js -- the terminal's half of the device-code dance.
 *
 * The transport is an INJECTED function, never a patched globalThis.fetch,
 * which is test/server/github-api.test.js's shape and for its reason: a
 * global patch leaks between tests and cannot record what it was asked. Here
 * `wait` is injected too, so the poll loop runs at full speed -- a test that
 * slept five seconds per poll would be a test nobody runs.
 *
 * The things worth pinning are the ones a happy-path walk would not notice:
 * that the printed URL is OURS and not the server's, that the token is
 * verified by USING it before anything is written, that nothing is written
 * when that verification fails, and that `forge logout` forgets locally even
 * when the server could not be told.
 *
 * No express, no node_modules: unskipped on bare Node.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { emptyConfig, entryFor, readConfig, saveEntry } from '../../cli/config.js';
import { login, logout, whoami } from '../../cli/login.js';
import { createClient } from '../../cli/api.js';
import { EXIT_NOT_CONNECTED } from '../../cli/errors.js';
import { API } from '../../cli/args.js';

const SERVER = 'http://127.0.0.1:3000';
const TOKEN = `rf_pat_${'A'.repeat(43)}`;

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-clilogin-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    return join(dir, '.forge', 'config.json');
}

/**
 * A fetch that answers from a script and records what it was asked.
 *
 * `handler(path, options, nth)` returns `{status, body}`. The response object
 * carries only what cli/api.js reads, so a field it starts depending on shows
 * up as a failure here rather than as a mystery in production.
 */
function fakeFetch(handler) {
    const calls = [];
    const impl = async (url, options = {}) => {
        const path = new URL(String(url)).pathname;
        calls.push({
            path,
            method: options.method ?? 'GET',
            body: options.body === undefined ? null : JSON.parse(options.body),
            authorization: options.headers?.authorization ?? null,
            userAgent: options.headers?.['user-agent'] ?? null,
        });
        const answer = await handler(path, calls[calls.length - 1], calls.length);
        return {
            ok: answer.status >= 200 && answer.status < 300,
            status: answer.status,
            json: async () => {
                if (answer.body === undefined) {
                    throw new Error('not json');
                }
                return answer.body;
            },
        };
    };
    return { impl, calls };
}

/** The out() a test reads back. */
function recorder() {
    const lines = [];
    return { out: (line) => lines.push(line), lines, text: () => lines.join('\n') };
}

const STARTED = {
    device_code: 'dev-code-secret',
    user_code: 'K7MT-9QFX',
    expires_in: 600,
    interval: 5,
    scopes: ['forge', 'build', 'publish'],
    verification_uri: `${SERVER}/device`,
    verification_uri_complete: `${SERVER}/device?code=K7MT-9QFX`,
};

/* ------------------------------------------------------------ the happy walk */

test('login prints the code, polls, verifies the token, then stores it 0600', async () => {
    const path = scratch();
    const screen = recorder();
    const { impl, calls } = fakeFetch((route, call, nth) => {
        if (route === `${API}/device/code`) {
            return { status: 201, body: STARTED };
        }
        if (route === `${API}/device/token`) {
            /* Pending twice, then approved -- so the loop is exercised rather
             * than short-circuited on the first try. */
            return nth < 4
                ? { status: 200, body: { status: 'pending', code: 'authorization_pending', interval: 5 } }
                : {
                    status: 201,
                    body: { status: 'ok', token: TOKEN, owner: 'github:1', scopes: ['forge'] },
                };
        }
        if (route === `${API}/me`) {
            assert.equal(call.authorization, `Bearer ${TOKEN}`,
                'the new token must be the one /api/me is called with');
            return {
                status: 200,
                body: { user: 'github:1', via: 'token', scopes: ['forge'], signInAvailable: true },
            };
        }
        throw new Error(`unexpected ${route}`);
    });

    const result = await login({
        server: SERVER,
        config: emptyConfig(),
        configPath: path,
        scopes: ['forge'],
        out: screen.out,
        fetchImpl: impl,
        wait: async () => {},
    });

    assert.equal(result.owner, 'github:1');
    assert.deepEqual(calls.map((c) => c.path), [
        `${API}/device/code`,
        `${API}/device/token`,
        `${API}/device/token`,
        `${API}/device/token`,
        `${API}/me`,
    ]);
    assert.deepEqual(calls[0].body, { scopes: ['forge'] });

    /* The code and a clickable URL, on screen. */
    assert.match(screen.text(), /K7MT-9QFX/);
    assert.match(screen.text(), /Connected to http:\/\/127\.0\.0\.1:3000 as github:1/);

    /* And on disk. */
    const stored = entryFor(readConfig({ path }), SERVER);
    assert.equal(stored.token, TOKEN);
    assert.equal(stored.owner, 'github:1');
    assert.deepEqual(stored.scopes, ['forge'],
        'the scopes stored are the ones /api/me reported, not the ones asked for');
});

test('the printed URL is OURS, not the one the server reported', async () => {
    /*
     * The server rebuilds verification_uri from req.protocol and Host, which
     * behind a proxy without TRUST_PROXY=1 comes out http:// -- the exact
     * failure server/app.js documents for OAuth. This process knows the URL
     * it POSTed to, so it prints that and WARNS about the mismatch rather
     * than handing somebody a link that does not work.
     */
    const screen = recorder();
    const { impl } = fakeFetch((route) => {
        if (route === `${API}/device/code`) {
            return {
                status: 201,
                body: { ...STARTED, verification_uri: 'http://internal-hostname:3000/device' },
            };
        }
        if (route === `${API}/device/token`) {
            return { status: 201, body: { status: 'ok', token: TOKEN, scopes: [] } };
        }
        return { status: 200, body: { user: 'github:1', via: 'token', scopes: [] } };
    });

    await login({
        server: 'https://forge.example.com',
        config: emptyConfig(),
        configPath: scratch(),
        out: screen.out,
        fetchImpl: impl,
        wait: async () => {},
    });

    assert.match(screen.text(), /Open: *https:\/\/forge\.example\.com\/device\?code=K7MT-9QFX/);
    assert.match(screen.text(), /the server thinks it is reachable at http:\/\/internal-hostname/);
    assert.match(screen.text(), /TRUST_PROXY=1/);
});

/* -------------------------------------------------------------- the refusals */

test('NOTHING is written when the new token does not verify', async () => {
    /*
     * The failure this guards is a server that mints a token it then cannot
     * read. Without the /api/me round trip that surfaces on the NEXT command,
     * after a broken credential has already been written to disk.
     */
    const path = scratch();
    const { impl } = fakeFetch((route) => {
        if (route === `${API}/device/code`) {
            return { status: 201, body: STARTED };
        }
        if (route === `${API}/device/token`) {
            return { status: 201, body: { status: 'ok', token: TOKEN, scopes: [] } };
        }
        return { status: 200, body: { user: null, via: 'session', scopes: [] } };
    });

    await assert.rejects(() => login({
        server: SERVER,
        config: emptyConfig(),
        configPath: path,
        out: () => {},
        fetchImpl: impl,
        wait: async () => {},
    }), /issued a token and then did not recognise it/);

    assert.equal(existsSync(path), false, 'no config file at all, not an empty one');
});

test('slow_down backs the loop off instead of hammering', async () => {
    const waits = [];
    const { impl } = fakeFetch((route, call, nth) => {
        if (route === `${API}/device/code`) {
            return { status: 201, body: STARTED };
        }
        if (route === `${API}/device/token`) {
            if (nth === 2) {
                return { status: 200, body: { status: 'pending', code: 'slow_down', interval: 5 } };
            }
            return { status: 201, body: { status: 'ok', token: TOKEN, scopes: [] } };
        }
        return { status: 200, body: { user: 'github:1', via: 'token', scopes: [] } };
    });

    await login({
        server: SERVER,
        config: emptyConfig(),
        configPath: scratch(),
        out: () => {},
        fetchImpl: impl,
        wait: async (ms) => { waits.push(ms); },
    });

    assert.deepEqual(waits, [5000, 10000],
        'the second wait is longer, which is what slow_down asks for');
});

test('a request that is never approved expires with a named error, exit 2', async () => {
    let when = new Date('2026-11-08T09:00:00.000Z');
    const { impl } = fakeFetch((route) => {
        if (route === `${API}/device/code`) {
            return { status: 201, body: { ...STARTED, expires_in: 10 } };
        }
        return { status: 200, body: { status: 'pending', code: 'authorization_pending', interval: 5 } };
    });

    await assert.rejects(() => login({
        server: SERVER,
        config: emptyConfig(),
        configPath: scratch(),
        out: () => {},
        fetchImpl: impl,
        /* Each wait advances the clock, which is how the deadline is
         * reached without sleeping. */
        wait: async (ms) => { when = new Date(when.getTime() + ms); },
        now: () => when,
    }), (error) => {
        assert.match(error.message, /expired before it was approved/);
        assert.match(error.message, /forge login/);
        assert.equal(error.exitCode, EXIT_NOT_CONNECTED);
        assert.equal(error.code, 'expired_token');
        return true;
    });
});

test('a server that is not there is named, with the URL that was tried', async () => {
    const impl = async () => { throw new Error('fetch failed'); };
    await assert.rejects(() => login({
        server: SERVER,
        config: emptyConfig(),
        configPath: scratch(),
        out: () => {},
        fetchImpl: impl,
        wait: async () => {},
    }), /could not reach a Retro Forge at http:\/\/127\.0\.0\.1:3000/);
});

test('the CLI identifies itself, so a token gets a readable label', async () => {
    const { impl, calls } = fakeFetch((route) => {
        if (route === `${API}/device/code`) {
            return { status: 201, body: STARTED };
        }
        if (route === `${API}/device/token`) {
            return { status: 201, body: { status: 'ok', token: TOKEN, scopes: [] } };
        }
        return { status: 200, body: { user: 'github:1', via: 'token', scopes: [] } };
    });
    await login({
        server: SERVER, config: emptyConfig(), configPath: scratch(),
        out: () => {}, fetchImpl: impl, wait: async () => {},
    });
    assert.equal(calls[0].userAgent, 'forge-cli');
});

/* -------------------------------------------------------------------- logout */

test('logout revokes, then forgets', async () => {
    const path = scratch();
    const config = saveEntry({
        config: emptyConfig(), server: SERVER, token: TOKEN,
        owner: 'github:1', scopes: ['forge'], path,
    });
    const screen = recorder();
    const { impl, calls } = fakeFetch(() => ({ status: 200, body: { ok: true, id: 'abc' } }));

    await logout({ server: SERVER, config, configPath: path, out: screen.out, fetchImpl: impl });

    assert.deepEqual(calls.map((c) => `${c.method} ${c.path}`),
        [`DELETE ${API}/tokens/current`]);
    assert.equal(calls[0].authorization, `Bearer ${TOKEN}`);
    assert.equal(entryFor(readConfig({ path }), SERVER), null);
    assert.match(screen.text(), /no longer connected/);
});

test('logout FORGETS LOCALLY even when the server could not be told', async () => {
    /*
     * The alternative -- leaving the token in the file because the revoke
     * failed -- leaves somebody believing they have logged out when they have
     * not. So the local half always happens, and the server half is reported
     * rather than assumed. Not a silent catch: the sentence names what did
     * not happen and how to finish it.
     */
    const path = scratch();
    const config = saveEntry({
        config: emptyConfig(), server: SERVER, token: TOKEN,
        owner: 'github:1', scopes: ['forge'], path,
    });
    const screen = recorder();
    const impl = async () => { throw new Error('fetch failed'); };

    const result = await logout({
        server: SERVER, config, configPath: path, out: screen.out, fetchImpl: impl,
    });

    assert.equal(result.revoked, false);
    assert.equal(entryFor(readConfig({ path }), SERVER), null, 'the token is gone locally');
    assert.match(screen.text(), /did not confirm the revocation/);
    assert.match(screen.text(), /forge tokens --revoke/);
});

test('logout on a terminal that was never connected is not an error', async () => {
    const screen = recorder();
    const result = await logout({
        server: SERVER,
        config: emptyConfig(),
        configPath: scratch(),
        out: screen.out,
        fetchImpl: async () => { throw new Error('should not be called'); },
    });
    assert.equal(result.revoked, false);
    assert.match(screen.text(), /was not connected/);
});

/* -------------------------------------------------------------------- whoami */

test('whoami asks the server, so a revoked token answers HERE', async () => {
    /*
     * Reading the config back would print "github:1" for a token revoked an
     * hour ago. The question is what is true now, so it is a round trip --
     * and the named error arrives at exactly the command somebody runs to
     * check.
     */
    const { impl } = fakeFetch(() => ({
        status: 401,
        body: { error: 'that access token was revoked. Run `forge login` again.', code: 'token_revoked' },
    }));
    const client = createClient({ base: SERVER, token: TOKEN, fetchImpl: impl });

    await assert.rejects(() => whoami({ server: SERVER, client, out: () => {} }), (error) => {
        assert.equal(error.code, 'token_revoked');
        assert.equal(error.exitCode, EXIT_NOT_CONNECTED);
        return true;
    });
});

test('whoami prints the identity, the credential kind and the scopes', async () => {
    const screen = recorder();
    const { impl } = fakeFetch(() => ({
        status: 200,
        body: { user: 'github:1', via: 'token', scopes: ['forge', 'publish'] },
    }));
    const client = createClient({ base: SERVER, token: TOKEN, fetchImpl: impl });

    await whoami({ server: SERVER, client, out: screen.out });

    assert.match(screen.text(), /github:1 at http:\/\/127\.0\.0\.1:3000/);
    assert.match(screen.text(), /credential: token/);
    assert.match(screen.text(), /may: *forge, publish/);
});
