/*
 * The GitHub calls, with the network replaced by a function.
 *
 * Four of these assertions encode a DECISION rather than a behaviour, and are
 * the reason this file exists at all:
 *
 *   - revoke hits /token and not /grant. Both return 204 and both look like
 *     "it worked"; /grant would additionally revoke the sign-in authorization
 *     for the same OAuth app and log the user out. Nothing but a test pins
 *     which URL this code calls.
 *   - listRepos follows the Link header, and SAYS SO when it stops early. A
 *     truncated repo list is indistinguishable from a short one unless the
 *     code reports it.
 *   - a 422 whose message is "body is too long" retries with a short body
 *     instead of discarding a completed task.
 *   - a 404 from revoke counts as revoked, because that is the state we were
 *     trying to reach.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    GitHubError, createGitHubApi, redact, revokeToken,
} from '../../server/github-api.js';

const TOKEN = 'gho_abcdefghijklmnopqrstuvwxyz012345';

/** A fetch that answers from a script and records what it was asked. */
function fakeFetch(handler) {
    const calls = [];
    const impl = async (url, options = {}) => {
        calls.push({ url: String(url), method: options.method ?? 'GET', options });
        const answer = await handler(String(url), options, calls.length);
        return {
            ok: answer.status >= 200 && answer.status < 300,
            status: answer.status,
            headers: new Headers(answer.headers ?? {}),
            text: async () => (answer.body === undefined ? '' : JSON.stringify(answer.body)),
        };
    };
    return { impl, calls };
}

test('redact removes a known secret and anything token-shaped', () => {
    assert.equal(redact(`the token is ${TOKEN} ok`, TOKEN), 'the token is *** ok');
    /* Not given the secret, it still catches the shape -- for a token echoed
     * back inside a GitHub error body. */
    assert.equal(redact(`leaked ${TOKEN}`), 'leaked ***');
    assert.equal(redact('ghp_0123456789abcdefghij'), '***');
    /* Too short to be a secret; redacting it would mangle ordinary text. */
    assert.equal(redact('abc', 'abc'), 'abc');
    assert.equal(redact(null), '');
});

test('a token is required', () => {
    assert.throws(() => createGitHubApi({ token: '' }), GitHubError);
    assert.throws(() => createGitHubApi({ token: null }), GitHubError);
});

test('every request carries the auth, user-agent and pinned API version', async () => {
    const { impl, calls } = fakeFetch(() => ({ status: 200, body: { login: 'octocat', id: 7 } }));
    const api = createGitHubApi({ token: TOKEN, fetchImpl: impl });

    assert.deepEqual(await api.whoAmI(), { login: 'octocat', id: 7 });

    const headers = calls[0].options.headers;
    assert.equal(headers.authorization, `Bearer ${TOKEN}`);
    assert.equal(headers['user-agent'], 'retroforge');
    assert.equal(headers['x-github-api-version'], '2022-11-28');
});

test('listRepos follows Link to the last page', async () => {
    const page = (n) => [{
        full_name: `octocat/repo-${n}`,
        private: false,
        default_branch: 'main',
        clone_url: `https://github.com/octocat/repo-${n}.git`,
        permissions: { push: true },
        updated_at: '2026-01-01T00:00:00Z',
    }];

    const { impl, calls } = fakeFetch((url) => {
        if (url.includes('page=2')) {
            return { status: 200, body: page(2) };
        }
        return {
            status: 200,
            body: page(1),
            headers: { link: '<https://api.github.com/user/repos?page=2>; rel="next"' },
        };
    });

    const { repos, truncated } = await createGitHubApi({ token: TOKEN, fetchImpl: impl }).listRepos();

    assert.equal(calls.length, 2, 'the second page must actually be fetched');
    assert.deepEqual(repos.map((r) => r.fullName), ['octocat/repo-1', 'octocat/repo-2']);
    assert.equal(truncated, false);
    assert.equal(repos[0].canPush, true);
});

test('hitting the page cap reports truncated rather than looking complete', async () => {
    /* Always another page: the pathological case the cap exists for. */
    const { impl, calls } = fakeFetch(() => ({
        status: 200,
        body: [{ full_name: 'o/r', default_branch: 'main', permissions: { push: true } }],
        headers: { link: '<https://api.github.com/user/repos?page=99>; rel="next"' },
    }));

    const { repos, truncated } = await createGitHubApi({ token: TOKEN, fetchImpl: impl }).listRepos();

    assert.equal(truncated, true, 'a truncated list must announce itself');
    assert.equal(calls.length, 10, 'and the cap must actually stop the loop');
    assert.equal(repos.length, 10);
});

test('a non-list response is an error, not an empty picker', async () => {
    const { impl } = fakeFetch(() => ({ status: 200, body: { message: 'surprise' } }));
    await assert.rejects(
        () => createGitHubApi({ token: TOKEN, fetchImpl: impl }).listRepos(),
        GitHubError,
    );
});

test('an API refusal carries the status and never the token', async () => {
    const { impl } = fakeFetch(() => ({
        status: 403,
        body: { message: `Bad credentials for ${TOKEN}` },
    }));

    await assert.rejects(
        () => createGitHubApi({ token: TOKEN, fetchImpl: impl }).getRepo('o/r'),
        (error) => {
            assert.ok(error instanceof GitHubError);
            assert.equal(error.status, 403);
            assert.ok(!error.message.includes(TOKEN), 'the token must not reach an error message');
            assert.match(error.message, /\*\*\*/);
            return true;
        },
    );
});

test('a network failure is distinguished from a refusal', async () => {
    const impl = async () => { throw new Error(`socket closed talking to ${TOKEN}`); };
    await assert.rejects(
        () => createGitHubApi({ token: TOKEN, fetchImpl: impl }).whoAmI(),
        (error) => {
            assert.equal(error.status, 0, 'status 0 means "never reached GitHub"');
            assert.ok(!error.message.includes(TOKEN));
            return true;
        },
    );
});

test('createPull sends head, base and the body, and returns the URL', async () => {
    const { impl, calls } = fakeFetch(() => ({
        status: 201,
        body: { number: 42, html_url: 'https://github.com/o/r/pull/42' },
    }));

    const result = await createGitHubApi({ token: TOKEN, fetchImpl: impl }).createPull({
        fullName: 'o/r',
        title: 'agent: do the thing',
        head: 'agent/do-the-thing',
        base: 'main',
        body: 'the session log',
    });

    assert.deepEqual(result, {
        number: 42, url: 'https://github.com/o/r/pull/42', truncatedBody: false,
    });
    assert.equal(calls[0].url, 'https://api.github.com/repos/o/r/pulls');
    assert.equal(calls[0].method, 'POST');
    const sent = JSON.parse(calls[0].options.body);
    assert.equal(sent.head, 'agent/do-the-thing');
    assert.equal(sent.base, 'main');
    assert.equal(sent.body, 'the session log');
});

test('a "body is too long" 422 retries short instead of losing the work', async () => {
    const { impl, calls } = fakeFetch((url, options, n) => {
        if (n === 1) {
            return {
                status: 422,
                body: {
                    message: 'Validation Failed',
                    errors: [{ field: 'body', code: 'too_long' }],
                },
            };
        }
        return { status: 201, body: { number: 7, html_url: 'https://github.com/o/r/pull/7' } };
    });

    const result = await createGitHubApi({ token: TOKEN, fetchImpl: impl }).createPull({
        fullName: 'o/r', title: 'agent: big', head: 'agent/big', base: 'main',
        body: 'x'.repeat(100_000),
    });

    assert.equal(calls.length, 2, 'it must retry');
    assert.equal(result.number, 7);
    assert.equal(result.truncatedBody, true, 'and admit the description was cut');
    assert.ok(JSON.parse(calls[1].options.body).body.length < 1000);
});

test('a 422 for any OTHER reason is not retried', async () => {
    /* The common one: no commits between the branches. Retrying with a
     * shorter body would just fail again and hide the real message. */
    const { impl, calls } = fakeFetch(() => ({
        status: 422,
        body: { message: 'Validation Failed', errors: [{ message: 'No commits between main and agent/x' }] },
    }));

    await assert.rejects(
        () => createGitHubApi({ token: TOKEN, fetchImpl: impl }).createPull({
            fullName: 'o/r', title: 't', head: 'agent/x', base: 'main', body: 'short',
        }),
        GitHubError,
    );
    assert.equal(calls.length, 1, 'no retry for an unrelated 422');
});

test('revoke calls DELETE /token -- NOT /grant -- with basic auth', async () => {
    const { impl, calls } = fakeFetch(() => ({ status: 204 }));

    const result = await revokeToken({
        clientId: 'Iv1.client', clientSecret: 'secret-value-here', token: TOKEN, fetchImpl: impl,
    });

    assert.deepEqual(result, { revoked: true, status: 204 });
    assert.equal(calls[0].method, 'DELETE');
    assert.equal(calls[0].url, 'https://api.github.com/applications/Iv1.client/token');
    /*
     * The decision, pinned. /grant also answers 204 and also reads as success,
     * and would revoke the sign-in authorization for this same OAuth app.
     */
    assert.ok(!calls[0].url.endsWith('/grant'), 'must not revoke the whole app grant');

    assert.equal(
        calls[0].options.headers.authorization,
        `Basic ${Buffer.from('Iv1.client:secret-value-here').toString('base64')}`,
    );
    assert.equal(JSON.parse(calls[0].options.body).access_token, TOKEN);
});

test('revoke treats 404 as already revoked', async () => {
    const { impl } = fakeFetch(() => ({ status: 404, body: { message: 'Not Found' } }));
    /* Otherwise a token GitHub has already forgotten could never be
     * disconnected from this side. */
    assert.deepEqual(
        await revokeToken({
            clientId: 'c', clientSecret: 's', token: TOKEN, fetchImpl: impl,
        }),
        { revoked: true, status: 404 },
    );
});

test('revoke surfaces a real failure, with nothing secret in it', async () => {
    const { impl } = fakeFetch(() => ({ status: 500, body: { message: `boom ${TOKEN}` } }));

    await assert.rejects(
        () => revokeToken({
            clientId: 'c', clientSecret: 'super-secret-value', token: TOKEN, fetchImpl: impl,
        }),
        (error) => {
            assert.equal(error.status, 500);
            assert.ok(!error.message.includes(TOKEN));
            assert.ok(!error.message.includes('super-secret-value'));
            return true;
        },
    );
});

test('revoke needs the app credentials and a token', async () => {
    const { impl } = fakeFetch(() => ({ status: 204 }));
    await assert.rejects(() => revokeToken({ clientSecret: 's', token: TOKEN, fetchImpl: impl }), GitHubError);
    await assert.rejects(() => revokeToken({ clientId: 'c', token: TOKEN, fetchImpl: impl }), GitHubError);
    await assert.rejects(() => revokeToken({ clientId: 'c', clientSecret: 's', token: '', fetchImpl: impl }), GitHubError);
});
