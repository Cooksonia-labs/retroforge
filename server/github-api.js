/*
 * github-api.js -- the six GitHub calls Prompt 32 makes, and nothing else.
 *
 * Hand-written against `fetch` rather than Octokit, for the reason every other
 * dependency decision in this repo has gone the same way: npm is network
 * blocked on the machine this is built on, `make test` runs with nothing
 * installed, and six endpoints do not justify a dependency tree. `fetchImpl`
 * is injectable so every path here is testable without a network, which is the
 * same shape server/auth.js uses for the sign-in exchange.
 *
 * TWO THINGS THIS FILE IS CAREFUL ABOUT.
 *
 * Pagination. `GET /user/repos` returns a page, not a list. The version of
 * this that reads `json.length` and calls it the user's repositories is wrong
 * for anybody with more than thirty repos, and wrong SILENTLY -- the picker
 * just does not show the repo they wanted and there is nothing to debug. So
 * it follows the Link header, and when it stops early because it hit the page
 * cap it says so in the return value rather than letting a truncated list
 * read as a complete one.
 *
 * Error text. GitHub's error bodies quote what you sent, and what we send
 * includes an Authorization header on every call. Every error raised here goes
 * through `redact`, because the destination of these messages is forge-log.md,
 * which gets committed into a pull request description.
 */

export class GitHubError extends Error {
    constructor(message, { status = 0, body = null } = {}) {
        super(message);
        this.status = status;
        this.body = body;
    }
}

const API = 'https://api.github.com';

/* GitHub asks for an explicit API version; pinning it means a future default
 * change cannot alter a response shape under us. */
const HEADERS = {
    accept: 'application/vnd.github+json',
    'user-agent': 'retroforge',
    'x-github-api-version': '2022-11-28',
};

/*
 * 10 pages of 100. A cap exists because an unbounded loop against a paginated
 * API is a denial of service against yourself; this one is stated in the
 * return value so a truncated list is never mistaken for a short one.
 */
const MAX_PAGES = 10;
const PER_PAGE = 100;

/**
 * Removes a secret from anything about to be shown to a human or written to a
 * log. Exported because repo-task.js needs the same guarantee.
 */
export function redact(text, ...secrets) {
    let out = String(text ?? '');
    for (const secret of secrets) {
        if (typeof secret === 'string' && secret.length >= 8) {
            out = out.split(secret).join('***');
        }
    }
    /* A belt-and-braces pass for token shapes that did not come through a
     * variable we were given -- a token echoed back inside a GitHub error
     * body, for instance. */
    return out.replace(/gh[pousr]_[A-Za-z0-9]{16,}/g, '***');
}

/**
 * @param {{token: string, fetchImpl?: Function}} options
 */
export function createGitHubApi({ token, fetchImpl = globalThis.fetch }) {
    if (typeof token !== 'string' || token === '') {
        throw new GitHubError('a GitHub access token is required');
    }

    /*
     * ONE RETRY FOR A DEAD KEEP-ALIVE SOCKET, on GET only.
     *
     * Diagnosed from a real failure: `forge import` calls getRepo, then runs an
     * agent session for ninety seconds, then calls createPull -- and the third
     * call failed every time with
     *
     *     could not reach GitHub: fetch failed (other side closed)
     *
     * undici holds the HTTP/1.1 connection open between calls and GitHub drops
     * an idle one long before ninety seconds are up, so the third call reused a
     * socket that was no longer there. Prompt 32 never met it because its agent
     * was a stub that returned in milliseconds; the gap is what is new, not the
     * network.
     *
     * A retry opens a fresh connection and succeeds. Restricted to GET because
     * a transport failure does NOT tell you whether the server processed the
     * request -- retrying a POST could open two pull requests. createPull
     * handles its own case below, by asking whether the work already landed.
     */
    async function call(path, { method = 'GET', body = null, raw = false, retries = null } = {}) {
        const allowed = retries ?? (method === 'GET' ? 1 : 0);
        let response;
        try {
            response = await fetchImpl(path.startsWith('http') ? path : `${API}${path}`, {
                method,
                headers: {
                    ...HEADERS,
                    authorization: `Bearer ${token}`,
                    ...(body ? { 'content-type': 'application/json' } : {}),
                },
                ...(body ? { body: JSON.stringify(body) } : {}),
            });
        } catch (cause) {
            /*
             * A network failure, not an API refusal. Distinguished because the
             * advice differs: one is "try again", the other is "this will
             * never work".
             *
             * THE CAUSE CHAIN IS INCLUDED, and the first version of this line
             * dropped it. undici's rejection message is the bare string "fetch
             * failed" for every transport problem there is -- DNS, TLS, a
             * refused connection, a socket closed mid-body -- so an error that
             * said only that sent me looking at the network while the real
             * reason sat one `.cause` away. Node nests it; this unwraps two
             * levels, which is as deep as undici goes.
             */
            const inner = cause?.cause?.message ?? cause?.cause?.code ?? null;
            const detail = inner ? `${cause.message} (${inner})` : cause.message;
            if (allowed > 0) {
                return call(path, { method, body, raw, retries: allowed - 1 });
            }
            throw new GitHubError(
                `could not reach GitHub: ${redact(detail, token)}`,
                { status: 0 },
            );
        }

        if (raw) {
            return response;
        }

        /* 204 has no body, and JSON.parse('') throws. */
        const text = response.status === 204 ? '' : await response.text();
        let parsed = null;
        if (text !== '') {
            try {
                parsed = JSON.parse(text);
            } catch {
                parsed = { message: text.slice(0, 500) };
            }
        }

        if (!response.ok) {
            throw new GitHubError(
                redact(
                    `GitHub said ${response.status}: ${parsed?.message ?? 'no message'}`
                    + (parsed?.errors ? ` (${JSON.stringify(parsed.errors)})` : ''),
                    token,
                ),
                { status: response.status, body: parsed },
            );
        }

        return { status: response.status, body: parsed, headers: response.headers };
    }

    /** The authenticated user: login and numeric id. */
    async function whoAmI() {
        const { body } = await call('/user');
        return { login: body?.login ?? null, id: body?.id ?? null };
    }

    /**
     * The user's repositories, following Link.
     *
     * @returns {{repos: Array, truncated: boolean}}
     */
    async function listRepos() {
        const repos = [];
        let url = `/user/repos?per_page=${PER_PAGE}&sort=updated&affiliation=owner,collaborator`;
        let pages = 0;

        while (url && pages < MAX_PAGES) {
            const { body, headers } = await call(url);
            if (!Array.isArray(body)) {
                throw new GitHubError('GitHub returned something other than a list of repositories');
            }
            for (const repo of body) {
                repos.push({
                    fullName: repo.full_name,
                    private: Boolean(repo.private),
                    defaultBranch: repo.default_branch,
                    cloneUrl: repo.clone_url,
                    /* Whether the token can actually push. A picker that
                     * offers a repo the user cannot write to produces a task
                     * that fails at the push, which is a long way from the
                     * click that caused it. */
                    canPush: Boolean(repo.permissions?.push),
                    updatedAt: repo.updated_at ?? null,
                });
            }
            pages += 1;

            /* Link: <...>; rel="next". Absent on the last page. */
            const link = headers?.get?.('link') ?? '';
            const next = /<([^>]+)>;\s*rel="next"/.exec(link);
            url = next ? next[1] : null;
        }

        return { repos, truncated: Boolean(url) };
    }

    /** One repository, which is how the default branch is learned. */
    async function getRepo(fullName) {
        const { body } = await call(`/repos/${fullName}`);
        return {
            fullName: body?.full_name ?? fullName,
            defaultBranch: body?.default_branch ?? null,
            cloneUrl: body?.clone_url ?? null,
            private: Boolean(body?.private),
            canPush: Boolean(body?.permissions?.push),
        };
    }

    /**
     * The open pull request for a branch, or null.
     *
     * Needed because a task can be re-run, and the second run has to be able
     * to tell "my proposal is already open" from "there is debris on the
     * remote from a run that half-finished". GitHub's filter wants
     * `owner:branch` for head, which is easy to get wrong -- a bare branch
     * name silently matches nothing and every re-run then looks like the
     * first.
     */
    async function findPullByHead({ fullName, branch }) {
        const owner = fullName.split('/')[0];
        const query = new URLSearchParams({
            head: `${owner}:${branch}`,
            state: 'open',
            per_page: '1',
        });
        const { body } = await call(`/repos/${fullName}/pulls?${query}`);
        if (!Array.isArray(body) || body.length === 0) {
            return null;
        }
        return { number: body[0].number, url: body[0].html_url };
    }

    /**
     * Opens a pull request.
     *
     * THE BODY LENGTH IS HANDLED BY FAILING, NOT BY BELIEVING A CONSTANT.
     *
     * GitHub's documented limit for a PR body is... not documented. The
     * practical limit is 65536 characters, which is a number from experience
     * rather than from the reference, and a real forge-log.md in this
     * repository is already 41,678 bytes -- so this is a live constraint and
     * the margin is one verbose session. Rather than trust the constant, the
     * caller truncates defensively AND this retries once on the 422 that says
     * the body is too long, with a short body that points at the branch. A
     * pull request that exists with a truncated description beats a task that
     * did all its work and then threw away the result.
     */
    async function createPull({ fullName, title, head, base, body, draft = false }) {
        const attempt = (text) => call(`/repos/${fullName}/pulls`, {
            method: 'POST',
            body: { title, head, base, body: text, draft },
        });

        /*
         * A TRANSPORT FAILURE ON A POST IS NOT RETRIED BLINDLY -- it is
         * resolved by asking.
         *
         * `fetch failed (other side closed)` means no response arrived. It does
         * NOT mean the request went unprocessed, so a plain retry can open two
         * pull requests for one branch. Instead: look the branch up. If a pull
         * request is there, the first attempt landed and this returns it; if
         * not, nothing landed and one more attempt is safe.
         *
         * Reachable in normal use rather than hypothetical: a long agent
         * session between two API calls is what stales the connection, and
         * that is the shape of every repository task.
         */
        const afterTransportFailure = async (cause) => {
            let existing = null;
            try {
                existing = await findPullByHead({ fullName, branch: head });
            } catch {
                /* The lookup failed too; fall through to one more attempt. */
            }
            if (existing) {
                return { number: existing.number, url: existing.url, truncatedBody: false };
            }
            const { body: pr } = await attempt(body);
            return { number: pr?.number, url: pr?.html_url, truncatedBody: false };
        };

        try {
            const { body: pr } = await attempt(body);
            return { number: pr?.number, url: pr?.html_url, truncatedBody: false };
        } catch (error) {
            /* No response arrived. Resolved by asking, not by retrying -- see
             * afterTransportFailure above. */
            if (error.status === 0) {
                return afterTransportFailure(error);
            }
            /*
             * `too[_ ]long`, both spellings, and this is not hypothetical
             * tidiness: GitHub's validation error is
             * {"field":"body","code":"too_long"} with an UNDERSCORE, and the
             * first version of this line matched only "too long" with a
             * space. It therefore never fired -- the retry existed, looked
             * right, and would have re-thrown against the real API every
             * time. The test above is what found it.
             */
            const tooLong = error.status === 422
                && /too[_ ]long|exceeds|65536/i.test(JSON.stringify(error.body ?? error.message));
            if (!tooLong) {
                throw error;
            }
            /*
             * Deliberately does NOT point at a file in the branch. An earlier
             * draft promised `.retroforge/session-log.md`, which would have
             * meant writing forge's own bookkeeping into somebody else's
             * repository and committing it there without being asked. The log
             * stays on the server; this says where it is and nothing it
             * cannot back up.
             */
            const { body: pr } = await attempt(
                `${title}\n\nThe agent's session log was too long for a pull request `
                + 'description, so it is not included here. It is on the Retro Forge '
                + 'server with this task.',
            );
            return { number: pr?.number, url: pr?.html_url, truncatedBody: true };
        }
    }

    return { whoAmI, listRepos, getRepo, createPull, findPullByHead };
}

/**
 * Revokes one token at GitHub -- the Disconnect half of the prompt.
 *
 * DELETE /applications/{client_id}/token, authenticated with the app's own
 * client id and secret as basic auth, body {access_token}. 204 on success.
 *
 * NOT /applications/{client_id}/grant, WHICH IS THE TRAP. That endpoint
 * deletes the app authorization and with it every token the user holds for
 * this OAuth app -- and this is the same OAuth app that performs sign-in. So
 * "Disconnect GitHub" would also, silently, sign the user out of Retro Forge
 * and force them to re-authorize to get back in. Dropping repo access and
 * ending the session are different requests, and the user made the first one.
 *
 * The consequence, which public/ states rather than hides: the app stays
 * authorized, so reconnecting will not re-prompt for consent. Withdrawing
 * entirely is done from GitHub's own Applications settings, and the UI links
 * there.
 */
export async function revokeToken({
    clientId, clientSecret, token, fetchImpl = globalThis.fetch,
}) {
    if (!clientId || !clientSecret) {
        throw new GitHubError('revoking a token needs the OAuth app client id and secret');
    }
    if (typeof token !== 'string' || token === '') {
        throw new GitHubError('no token to revoke');
    }

    const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
    let response;
    try {
        response = await fetchImpl(`${API}/applications/${clientId}/token`, {
            method: 'DELETE',
            headers: {
                ...HEADERS,
                authorization: `Basic ${basic}`,
                'content-type': 'application/json',
            },
            body: JSON.stringify({ access_token: token }),
        });
    } catch (cause) {
        throw new GitHubError(
            `could not reach GitHub to revoke the token: ${redact(cause.message, token, clientSecret)}`,
        );
    }

    /*
     * 404 counts as revoked. GitHub answers 404 for a token it does not
     * recognise, which is the state we were trying to reach -- treating it as
     * a failure would leave a user unable to disconnect a token that had
     * already expired or been revoked from GitHub's own settings page.
     */
    if (response.status === 204 || response.status === 404) {
        return { revoked: true, status: response.status };
    }

    const text = await response.text().catch(() => '');
    throw new GitHubError(
        redact(
            `GitHub refused to revoke the token (${response.status}): ${text.slice(0, 300)}`,
            token, clientSecret,
        ),
        { status: response.status },
    );
}
