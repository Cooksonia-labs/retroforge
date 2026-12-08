/*
 * github.js -- connect, pick a repo, run a task, disconnect.
 *
 * Registered from one line in app.js the way createAuth and
 * registerCreateRoutes are, because app.js is at 494 of the repo's 500-line
 * limit and six routes would put it over.
 *
 * CONNECT IS A SECOND GRANT, NOT AN EDIT TO SIGN-IN.
 *
 * server/auth.js already runs the GitHub OAuth web flow -- and deliberately
 * asks for `scope: ''` and throws the access token away, keeping only the
 * numeric user id. That is the right shape for identity: a sign-in that could
 * read your private repositories is a sign-in nobody should accept.
 *
 * So this is a separate round trip, with its own cookie, asking for `repo`,
 * whose token is KEPT. A user who never clicks Connect is unaffected and
 * nothing about sign-in changes. It reuses the same OAuth app -- GitHub unions
 * the scopes of one app's authorization -- which has a consequence stated in
 * the UI rather than hidden: disconnecting revokes the token but leaves the app
 * authorized, so reconnecting does not re-prompt. See revokeToken's comment on
 * why /token and not /grant.
 *
 * THREE WAYS THIS CAN BE UNAVAILABLE, AND THEY ARE DIFFERENT SENTENCES.
 *
 *   - no sign-in configured at all: single-operator mode, so there is no
 *     per-account anything to connect.
 *   - sign-in configured but no RETROFORGE_TOKEN_KEY: there is nowhere to put
 *     a token that is not plaintext, so connecting is refused rather than
 *     downgraded. This is the one an operator will hit, and the message names
 *     the variable.
 *   - signed out: a 401 from requireUser, same as every other owned route.
 *
 * A single "not available" for all three would send an operator to the wrong
 * file, which is the failure server/auth.js's own explain() exists to avoid.
 */

import { randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';

import {
    AuthError, parseCookies, serializeCookie,
} from './auth.js';
import { GitHubError, createGitHubApi, redact, revokeToken } from './github-api.js';
import { KEY_ENV, TokenStoreError } from './github-tokens.js';
import { API_CODES } from './codes.js';

/* Its own cookie, so a connect round trip in one tab cannot be completed by a
 * sign-in in another. */
export const CONNECT_STATE_COOKIE = 'rf_github_state';

/* The OAuth round trip is seconds; anything longer is a stale tab. The same
 * ten minutes auth.js allows its own state. */
const STATE_MAX_AGE_S = 10 * 60;

/*
 * THE SCOPE THE PROMPT ASKS FOR, and it is broad: `repo` grants read and write
 * to every repository the user can reach, public and private, including code,
 * issues and settings. There is no narrower OAuth scope that permits pushing a
 * branch to a private repository -- `public_repo` covers public ones only.
 *
 * A GitHub App with per-repository installation and contents:write would be
 * genuinely least-privilege, and is the right answer eventually; it is also a
 * different product surface (installations, not tokens) and the prompt
 * specifies OAuth. Written down here so the next person knows the ceiling was
 * chosen rather than inherited, and public/ says what it grants in words.
 */
export const CONNECT_SCOPE = 'repo';

/**
 * @param {object} options
 * @param {object} options.auth      the createAuth instance
 * @param {object|null} options.tokens a createTokenStore instance, or null
 * @param {object} options.oauth     {clientId, clientSecret}
 * @param {Function} options.fail    app.js's fail(res, status, message, {code})
 */
export function registerGitHubRoutes({
    app,
    auth,
    /*
     * The session signer, passed in rather than read off `auth`.
     *
     * createAuth returns {configured, viewer, requireUser, isAdmin,
     * requireAdmin, register} and deliberately does not expose its signer --
     * so `auth.sessions` is undefined, which an earlier draft of this file
     * assumed and would have crashed on at the first connect. Taking it as its
     * own argument keeps auth.js's surface as narrow as it was; app.js already
     * holds the object it came from.
     */
    sessions = null,
    tokens = null,
    oauth = {},
    repoRoot,
    workspaceRoot,
    fail,
    runTask = null,
    fetchImpl = globalThis.fetch,
    secure = false,
    /* Prompt 55: callbacks are built from this, never from a Host header. */
    publicOrigin = null,
}) {
    const { clientId = null, clientSecret = null } = oauth;

    /* Connecting needs all three: somebody to connect AS, an app to connect
     * THROUGH, and a key to store the result under. */
    const configured = Boolean(
        auth.configured && sessions && tokens && clientId && clientSecret,
    );

    /**
     * The viewer, and a usable connection, or a refusal already sent.
     *
     * Every route below starts here, so the three unavailable-for-different-
     * reasons cases are answered in one place rather than re-derived.
     */
    function requireConnectable(req, res) {
        if (!auth.configured) {
            /* The same sentence as /api/github's `reason`, for the same
             * reason: this is the refusal an operator meets, so it has to say
             * which line of .env to write. See the comment there. */
            fail(res, 501,
                'Connecting from the web page needs sign-in configured, because the '
                + 'GitHub round trip is protected by a signed cookie and there is nothing '
                + 'here to sign it with. Set GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET and '
                + 'SESSION_SECRET. `node forge/cli.js task` needs none of them.',
                { code: API_CODES.NOT_CONFIGURED });
            return null;
        }
        if (!tokens) {
            fail(res, 501,
                `Connecting GitHub needs ${KEY_ENV} set, because an access token is `
                + 'never stored in the clear. Generate one with: node -e '
                + '"console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"',
                { code: API_CODES.NOT_CONFIGURED });
            return null;
        }
        if (!clientId || !clientSecret) {
            fail(res, 501, 'Connecting GitHub needs the OAuth app client id and secret.',
                { code: API_CODES.NOT_CONFIGURED });
            return null;
        }
        return auth.requireUser(req, res);
    }

    /** The stored token for this user, or a refusal already sent. */
    function requireToken(who, res) {
        let record;
        try {
            record = tokens.load(who);
        } catch (cause) {
            /* A tampered or undecryptable record. Reported as itself, with the
             * remedy, rather than as "not connected" -- which would send the
             * user round the connect flow and discard the signal. */
            fail(res, 409, cause instanceof TokenStoreError
                ? cause.message
                : `the stored connection could not be read: ${cause.message}`,
            { code: API_CODES.NOT_CONFIGURED });
            return null;
        }
        if (!record) {
            fail(res, 409, 'No GitHub account is connected. Connect one first.',
            { code: API_CODES.NOT_CONFIGURED });
            return null;
        }
        return record;
    }

    /*
     * Turns any throw into the right status, with nothing secret in it.
     *
     * GitHubError carries GitHub's own status, which is the useful one -- a 404
     * for a repository that does not exist should not read as a 500 from us.
     */
    const answer = (res, cause, token = null) => {
        const message = redact(cause?.message ?? 'something went wrong', token, clientSecret);
        if (cause instanceof GitHubError && cause.status >= 400 && cause.status < 500) {
            fail(res, cause.status, message, { code: API_CODES.BAD_REQUEST });
            return;
        }
        if (cause instanceof AuthError) {
            fail(res, cause.status, message, { code: API_CODES.BAD_REQUEST });
            return;
        }
        /* A ForgeError from the task pipeline is the caller's problem to fix
         * ("you cannot push there", "that task has no usable characters"), so
         * it is a 400 rather than a 500. */
        if (cause?.constructor?.name === 'ForgeError') {
            fail(res, 400, message, { code: API_CODES.BAD_REQUEST });
            return;
        }
        fail(res, 502, message, { code: API_CODES.SERVER_ERROR });
    };

    /* ------------------------------------------------------------ state */

    /**
     * GET /api/github -- what the page needs to render the panel.
     *
     * Always answers, even unconfigured, so the page can say WHY rather than
     * showing a button that cannot work. `available` is the flag the UI reads;
     * `reason` is what it shows when false.
     */
    app.get('/api/github', (req, res) => {
        const who = auth.configured ? auth.viewer(req) : null;

        if (!configured) {
            res.json({
                available: false,
                connected: false,
                reason: !auth.configured
                    /*
                     * NAMES THE REMEDY, because the first version did not and
                     * that was the one real dead end in this feature.
                     *
                     * It said "one user and no accounts, so there is nothing to
                     * connect per account", which reads as "this is meaningless
                     * here" -- and it is not. The CLI (`forge task`) happily
                     * uses a connection stored under the single-operator
                     * identity. What is actually missing is a SESSION SIGNER:
                     * the OAuth round trip needs a signed state cookie, and
                     * without SESSION_SECRET there is nothing to sign it with,
                     * so the flow is refused rather than run unprotected.
                     *
                     * That is a one-line fix in .env, and an operator is
                     * entitled to be told which line.
                     */
                    ? 'Connecting from this page needs sign-in configured, because the '
                        + 'GitHub round trip is protected by a signed cookie and there is '
                        + 'nothing here to sign it with. Set GITHUB_CLIENT_ID, '
                        + 'GITHUB_CLIENT_SECRET and SESSION_SECRET -- a loopback callback '
                        + 'such as http://127.0.0.1:3000/github/callback is fine. '
                        + '`node forge/cli.js task` works without any of this, against a '
                        + 'connection already stored for the local operator.'
                    : `Connecting needs ${KEY_ENV} set on the server, because an access `
                        + 'token is never stored in the clear. It is what the access token '
                        + 'is encrypted with, and there is deliberately no plaintext '
                        + 'fallback.',
            });
            return;
        }
        if (!who) {
            res.json({ available: true, connected: false, signedIn: false });
            return;
        }

        res.json({
            available: true,
            signedIn: true,
            ...tokens.connection(who),
            scope: CONNECT_SCOPE,
        });
    });

    /** GET /api/github/repos -- the picker's options. */
    app.get('/api/github/repos', async (req, res) => {
        const who = requireConnectable(req, res);
        if (!who) {
            return;
        }
        const record = requireToken(who, res);
        if (!record) {
            return;
        }
        try {
            const { repos, truncated } = await createGitHubApi({
                token: record.token, fetchImpl,
            }).listRepos();
            res.json({
                /* Only what can actually be worked on. A picker that offers a
                 * repo the token cannot push to produces a task that fails at
                 * the push, a long way from the click. */
                repos: repos.filter((repo) => repo.canPush),
                truncated,
            });
        } catch (cause) {
            answer(res, cause, record.token);
        }
    });

    /* ----------------------------------------------------------- connect */

    app.get('/github/connect', (req, res) => {
        const who = requireConnectable(req, res);
        if (!who) {
            return;
        }

        /*
         * The state is signed into its own cookie, the same mechanism
         * auth.js's sign-in uses and for the same reason: there is nowhere to
         * keep a server-side map, signing is what makes it unforgeable, and
         * the short expiry is what stops a stale tab completing an hour later.
         */
        const state = randomBytes(16).toString('base64url');
        res.setHeader('Set-Cookie', serializeCookie(
            CONNECT_STATE_COOKIE,
            sessions.issue(state, { maxAgeS: STATE_MAX_AGE_S }),
            { maxAge: STATE_MAX_AGE_S, secure },
        ));

        const query = new URLSearchParams({
            client_id: clientId,
            redirect_uri: `${publicOrigin ?? `${req.protocol}://${req.get('host')}`}/github/callback`,
            state,
            scope: CONNECT_SCOPE,
            allow_signup: 'false',
        });
        res.redirect(302, `https://github.com/login/oauth/authorize?${query}`);
    });

    app.get('/github/callback', async (req, res) => {
        const who = requireConnectable(req, res);
        if (!who) {
            return;
        }

        const { code, state } = req.query;
        const expected = sessions.read(
            parseCookies(req.headers?.cookie).get(CONNECT_STATE_COOKIE),
        );

        if (typeof code !== 'string' || code === '') {
            fail(res, 400, 'that connect did not come back with a code',
                { code: API_CODES.BAD_REQUEST });
            return;
        }
        if (!expected || typeof state !== 'string' || state === '' || state !== expected) {
            /*
             * Both halves. A missing cookie means the round trip did not start
             * here or took too long; a mismatch means somebody else started
             * it. Compared with === rather than a timing-safe helper because
             * `expected` came out of a signature we verified -- an attacker who
             * can produce a valid signed state does not need to guess this one.
             */
            fail(res, 400,
                'that connect could not be verified. Start again from /github/connect.',
                { code: API_CODES.BAD_REQUEST });
            return;
        }

        let token;
        let login;
        try {
            const response = await fetchImpl('https://github.com/login/oauth/access_token', {
                method: 'POST',
                headers: { accept: 'application/json', 'content-type': 'application/json' },
                body: JSON.stringify({
                    client_id: clientId,
                    client_secret: clientSecret,
                    code,
                    redirect_uri: `${publicOrigin ?? `${req.protocol}://${req.get('host')}`}/github/callback`,
                }),
            });
            if (!response.ok) {
                throw new AuthError(`github refused the code exchange (${response.status})`);
            }
            const body = await response.json();
            if (!body?.access_token) {
                /* GitHub answers 200 with {error: "bad_verification_code"}, so
                 * the status is not the signal. */
                throw new AuthError(
                    `github refused the code exchange: ${body?.error ?? 'no access token'}`,
                );
            }
            token = body.access_token;

            /*
             * THE GRANTED SCOPE IS CHECKED, not assumed.
             *
             * A user can uncheck permissions on GitHub's consent screen, and
             * the token comes back anyway with a narrower `scope`. Storing it
             * regardless means the failure surfaces later as a 403 on push,
             * after a paid agent session. Better to refuse here.
             */
            const granted = String(body.scope ?? '').split(/[,\s]+/).filter(Boolean);
            if (!granted.includes(CONNECT_SCOPE)) {
                throw new AuthError(
                    `that connect granted "${granted.join(', ') || 'nothing'}" but Retro `
                    + `Forge needs "${CONNECT_SCOPE}" to push a branch and open a pull `
                    + 'request. Connect again and leave the repository permission checked.',
                    { status: 400 },
                );
            }

            ({ login } = await createGitHubApi({ token, fetchImpl }).whoAmI());
        } catch (cause) {
            answer(res, cause, token);
            return;
        }

        tokens.save(who, token, { login, scope: CONNECT_SCOPE });

        res.setHeader('Set-Cookie', serializeCookie(
            CONNECT_STATE_COOKIE, '', { maxAge: 0, secure },
        ));
        res.redirect(302, '/studio.html');
    });

    /* -------------------------------------------------------------- task */

    app.post('/api/github/task', async (req, res) => {
        const who = requireConnectable(req, res);
        if (!who) {
            return;
        }
        if (!runTask) {
            fail(res, 501, 'This server was built without the repository task runner.',
                { code: API_CODES.NOT_CONFIGURED });
            return;
        }
        const record = requireToken(who, res);
        if (!record) {
            return;
        }

        const { repo, task } = req.body ?? {};
        if (typeof repo !== 'string' || repo === '') {
            fail(res, 400, 'which repository? Send {repo: "owner/name"}.',
                { code: API_CODES.BAD_REQUEST });
            return;
        }
        if (typeof task !== 'string' || task.trim() === '') {
            fail(res, 400, 'what should the agent do? Send {task: "..."}.',
                { code: API_CODES.BAD_REQUEST });
            return;
        }

        try {
            const result = await runTask({
                repoRoot,
                workspaceRoot,
                owner: who,
                fullName: repo,
                task,
                token: record.token,
                api: createGitHubApi({ token: record.token, fetchImpl }),
            });
            /*
             * 200 for "ran, changed nothing" as well as for "opened a pull
             * request". The task did happen; `changed: false` is the answer,
             * not an error, and a 4xx would read as "your request was wrong".
             */
            res.json({
                ok: result.ok,
                changed: result.changed,
                branch: result.branch,
                base: result.base,
                pullRequest: result.pullRequest,
                message: result.message,
            });
        } catch (cause) {
            answer(res, cause, record.token);
        }
    });

    /* -------------------------------------------------------- disconnect */

    app.post('/api/github/disconnect', async (req, res) => {
        const who = requireConnectable(req, res);
        if (!who) {
            return;
        }

        /*
         * Loaded rather than required: a record that will not decrypt still
         * has to be deletable. That is the one case where "no usable token"
         * must not block disconnecting -- otherwise a user whose key rotated
         * is stuck with a connection they cannot remove.
         */
        let record = null;
        try {
            record = tokens.load(who);
        } catch {
            /* Undecryptable. Nothing to revoke at GitHub, but the file and the
             * clone still go. */
        }

        const outcome = { revoked: false, forgot: false, clonesRemoved: false };

        if (record?.token) {
            try {
                await revokeToken({
                    clientId, clientSecret, token: record.token, fetchImpl,
                });
                outcome.revoked = true;
            } catch (cause) {
                /*
                 * REVOCATION FAILING MUST NOT STRAND THE USER.
                 *
                 * The order is deliberate: revoke first, because that is the
                 * part that matters and the part that needs the token. But if
                 * GitHub is unreachable, deleting our copy is still strictly
                 * better than keeping it -- the alternative is a stored token
                 * the user has asked us to drop and a Disconnect button that
                 * never works. Reported in the response so it is not silent.
                 */
                outcome.revokeError = redact(cause.message, record.token, clientSecret);
            }
        }

        outcome.forgot = tokens.forget(who);

        /*
         * And the clone. `rmSync` with a path built by the task pipeline's own
         * jailed resolver, never from anything in the request -- the only
         * input is `who`, which came from a signed cookie.
         */
        try {
            const dir = cloneRootFor(workspaceRoot, who);
            rmSync(dir, { recursive: true, force: true });
            outcome.clonesRemoved = true;
        } catch (cause) {
            outcome.cloneError = cause.message;
        }

        res.json({ connected: false, ...outcome });
    });
}

/**
 * The directory holding every clone for one user.
 *
 * Deliberately NOT built by string concatenation at the call site. `who` is
 * "github:<id>" from a signed cookie, so it is not attacker-controlled -- but
 * this path is handed to `rm -rf`, and "not attacker-controlled today" is the
 * assumption that ages worst. The sanitisation matches
 * forge/repo-task.js:cloneDirFor so the two cannot disagree about where a
 * clone lives, and the result is asserted to be inside the workspace.
 */
export function cloneRootFor(workspaceRoot, who) {
    const user = String(who ?? '').replace(/[^A-Za-z0-9._-]+/g, '-');
    if (user === '' || user === '-' || user === '.' || user === '..') {
        throw new Error(`refusing to build a path from owner "${who}"`);
    }
    const dir = `${workspaceRoot.replace(/\/+$/, '')}/${user}`;
    if (!dir.startsWith(`${workspaceRoot.replace(/\/+$/, '')}/`)) {
        throw new Error('the clone directory escaped the workspace');
    }
    return dir;
}
