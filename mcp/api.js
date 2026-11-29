/*
 * api.js -- the one place this server opens a socket.
 *
 * cli/api.js's shape and its reasons: hand-written against `fetch` with the
 * transport injected, because npm is network-blocked on the machine this is
 * built on, `make test` runs with nothing installed, and a dozen endpoints
 * do not justify a dependency tree. And one more that is specific to this
 * package -- mcp/ may import the MCP SDK and zod, and NOTHING ELSE. An HTTP
 * client dependency here would be a third thing in a tarball whose whole
 * value is that it starts fast under `npx`.
 *
 * THE SERVER'S OWN WORDS ARE NEVER REPLACED. server/queue.js writes "You
 * have forged 5 games today, which is the limit of 5. The count resets at
 * midnight UTC." and server/auth.js writes "Run `forge login` again".
 * Paraphrasing those here would be two copies of advice that can disagree,
 * and the model reading the tool result is better served by the sentence
 * the server actually wrote. This file's job is to get it out of the
 * response intact, with its `code` attached.
 *
 * ERRORS ARE CLASSIFIED, NOT JUST PROPAGATED. Three kinds, kept apart,
 * because the tool layer answers them differently:
 *
 *   the server is not there        -> one sentence naming the URL tried
 *   the credential is the problem  -> exit-2 shaped; `forge login` is next
 *   the server said no             -> ITS sentence, plus its code, verbatim
 */

import { McpServerError, notConnected, redact } from './errors.js';

/*
 * THE VERSION PREFIX LIVES HERE AND NOWHERE ELSE.
 *
 * The API is unversioned today -- bare `/api`. docs/CLI.md records that
 * "Prompt 37 versions them as a documented public `/api/v1`", which has not
 * happened. Every path in tools.js is built from this constant so that
 * prompt is a one-line change here rather than a sweep through six tools,
 * and so nobody has to grep for string literals to find out what this
 * client assumes.
 *
 * /downloads/ is NOT under it and is not built here at all: those URLs
 * arrive from the server as the `download` field of a game record, and
 * constructing one locally would mean copying the nine per-console
 * filename suffixes into a tenth place.
 */
export const API_PREFIX = '/api';

/** Codes that mean "this credential is the problem", not "this request was". */
const CREDENTIAL_CODES = new Set([
    'token_malformed',
    'token_unknown',
    'token_revoked',
    'token_expired',
    'token_unreadable',
    'scope_required',
]);

/** What this client calls itself in the server's logs. */
export const USER_AGENT = 'forge-mcp';

/**
 * A client bound to one server and one token.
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
        throw new McpServerError('a server to talk to is required');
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
             * No status, so nothing can be said about what the server
             * thinks -- only that it was not reachable. Named with the URL,
             * because the commonest cause by a distance is talking to the
             * wrong one, and an MCP server's URL came from a config file
             * nobody has looked at since they wrote it.
             */
            throw new McpServerError(
                `could not reach a Retro Forge at ${base}. Is it running? `
                + `(${redact(cause.message)})`,
            );
        }
        return response;
    }

    /**
     * Turns a non-2xx into the right error, or returns the parsed body.
     *
     * A body that is not JSON on an error is still an error: the status
     * line is reported rather than swallowed.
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
            throw notConnected(sentence, code);
        }
        if (response.status === 401) {
            /* No code, so this is the browser-shaped "sign in" refusal. */
            throw notConnected(
                `${sentence} Set FORGE_TOKEN, or run \`forge login\`.`,
                code,
            );
        }
        const error = new McpServerError(sentence, { code });
        /* Carried so a tool can tell a 429 from a 409 without re-parsing
         * prose -- server/queue.js uses three different statuses for three
         * different "you cannot forge" conditions. */
        error.status = response.status;
        error.body = body;
        throw error;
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

        /**
         * The raw response, for the two things that are not JSON: the SSE
         * stream and a package download.
         *
         * A non-2xx is still turned into an error here, because a stream
         * that opened with a 404 would otherwise be read as an empty log --
         * and on this API a 404 can mean "not yours" rather than "no such
         * thing", which is the worst possible thing to report as silence.
         */
        async raw(path, { method = 'GET', accept = '*/*', what } = {}) {
            const response = await send(method, path, { headers: { accept } });
            if (!response.ok) {
                return readJson(response, { what: what ?? `${method} ${path}` });
            }
            return response;
        },
    };
}
