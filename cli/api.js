/*
 * api.js -- the one place this CLI opens a socket.
 *
 * Hand-written against `fetch`, with the transport injected, which is
 * server/github-api.js's shape and for its reasons: npm is network-blocked on
 * the machine this is built on, `make test` runs with nothing installed, and
 * a dozen endpoints do not justify a dependency tree. Here there is a third
 * reason -- cli/ is published and must stay self-contained.
 *
 * ERRORS ARE THE INTERESTING PART, because this is the layer that decides
 * what Prompt 36's "a revoked token cleanly fails with a named error" looks
 * like at a terminal. Three kinds, kept apart:
 *
 *   the server is not there        -> one sentence naming the URL tried
 *   the server said no             -> ITS sentence, plus its code, verbatim
 *   the credential is the problem  -> the same, but exit 2, so `forge login`
 *                                     is a branch a script can take
 *
 * The server's own words are never replaced. server/auth.js and
 * server/pat-routes.js write sentences that name what to do next ("Run
 * `forge login` again"), and paraphrasing them here would be two copies of
 * advice that can disagree.
 *
 * THE TOKEN IS REDACTED FROM EVERY ERROR THIS FILE RAISES. A fetch failure
 * can carry the request in its message, and a CLI's error output ends up in
 * issue reports and CI logs.
 */

import { CliError, EXIT_NOT_CONNECTED, notConnected } from './errors.js';

/** Codes that mean "this credential is the problem", not "this request was". */
const CREDENTIAL_CODES = new Set([
    'token_malformed',
    'token_unknown',
    'token_revoked',
    'token_expired',
    'token_unreadable',
    'scope_required',
]);

/** What this client calls itself. Becomes a token's label on the server. */
export const USER_AGENT = 'forge-cli';

/**
 * Replaces anything that looks like one of our tokens with a marker.
 *
 * Pattern-based rather than "the token we are holding", so it also catches a
 * token echoed back by a confused server or quoted inside a nested error.
 */
export function redact(text) {
    return String(text).replace(/rf_pat_[A-Za-z0-9_-]+/g, 'rf_pat_[redacted]');
}

/**
 * A client bound to one server and at most one token.
 *
 * @param {{base: string, token?: string|null, fetchImpl?: Function,
 *          userAgent?: string}} options
 */
export function createClient({
    base,
    token = null,
    fetchImpl = globalThis.fetch,
    userAgent = USER_AGENT,
}) {
    if (typeof base !== 'string' || base === '') {
        throw new CliError('a server to talk to is required');
    }

    const url = (path) => `${base}${path}`;

    const headers = (extra = {}) => ({
        accept: 'application/json',
        'user-agent': userAgent,
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...extra,
    });

    async function send(method, path, { body = undefined, headers: extra = {} } = {}) {
        let response;
        try {
            response = await fetchImpl(url(path), {
                method,
                headers: headers(
                    body === undefined
                        ? extra
                        : { 'content-type': 'application/json', ...extra },
                ),
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            });
        } catch (cause) {
            /*
             * No status, so nothing can be said about what the server thinks
             * -- only that it was not reachable. Named with the URL, because
             * the commonest cause by a distance is talking to the wrong one.
             */
            throw new CliError(
                `could not reach a Retro Forge at ${base}. Is it running? `
                + `(${redact(cause.message)})`,
            );
        }
        return response;
    }

    /**
     * Turns a non-2xx into the right CliError, or returns the parsed body.
     *
     * A body that is not JSON on an error is still an error: the status line
     * is reported rather than swallowed, which is what public/app.js's api()
     * does for the same situation in a browser.
     */
    async function readJson(response, { what }) {
        let body = null;
        try {
            body = await response.json();
        } catch {
            /* Left null; handled below. */
        }

        if (response.ok) {
            return body;
        }

        const code = typeof body?.code === 'string' ? body.code : null;
        const sentence = typeof body?.error === 'string'
            ? body.error
            : `${what} failed: the server answered ${response.status}.`;

        if (code && CREDENTIAL_CODES.has(code)) {
            throw notConnected(redact(sentence), code);
        }
        if (response.status === 401) {
            /* No code, so this is the browser-shaped "sign in" refusal. Still
             * exit 2: a terminal that is not connected is not connected,
             * however the server phrased it. */
            throw notConnected(
                `${redact(sentence)} Run \`forge login\` to connect this terminal.`,
                code,
            );
        }
        throw new CliError(redact(sentence), { code });
    }

    return {
        base,
        hasToken: Boolean(token),

        async get(path, { what = `GET ${path}` } = {}) {
            return readJson(await send('GET', path), { what });
        },

        async post(path, body, { what = `POST ${path}` } = {}) {
            return readJson(await send('POST', path, { body }), { what });
        },

        async patch(path, body, { what = `PATCH ${path}` } = {}) {
            return readJson(await send('PATCH', path, { body }), { what });
        },

        async del(path, { what = `DELETE ${path}` } = {}) {
            return readJson(await send('DELETE', path), { what });
        },

        /**
         * The raw response, for the two things that are not JSON: the SSE
         * stream and a package download.
         *
         * A non-2xx is still turned into a CliError here, because a stream
         * that opened with a 404 would otherwise be read as an empty log.
         */
        async raw(path, { method = 'GET', body = undefined, accept = '*/*', what } = {}) {
            const response = await send(method, path, { body, headers: { accept } });
            if (!response.ok) {
                return readJson(response, { what: what ?? `${method} ${path}` });
            }
            return response;
        },

        /** For the one call that must send bytes rather than JSON. */
        async postBytes(path, bytes, { contentType, what = `POST ${path}` } = {}) {
            let response;
            try {
                response = await fetchImpl(url(path), {
                    method: 'POST',
                    headers: headers({ 'content-type': contentType }),
                    body: bytes,
                });
            } catch (cause) {
                throw new CliError(
                    `could not reach a Retro Forge at ${base}. Is it running? `
                    + `(${redact(cause.message)})`,
                );
            }
            return readJson(response, { what });
        },
    };
}

/**
 * The client a command uses, or a refusal naming `forge login`.
 *
 * Every command except `login` itself needs a token, and the failure to have
 * one is exit 2 rather than a generic error -- it is the single most common
 * thing to go wrong and the one with a one-line fix.
 */
export function requireClient({ server, entry, fetchImpl = globalThis.fetch }) {
    if (!entry) {
        const error = notConnected(
            `this terminal is not connected to ${server}. Run \`forge login\`.`,
        );
        error.exitCode = EXIT_NOT_CONNECTED;
        throw error;
    }
    return createClient({ base: server, token: entry.token, fetchImpl });
}
