/*
 * auth.js -- who the page thinks it is talking to.
 *
 * INJECTED RATHER THAN MARKED UP, because the header is copied verbatim into
 * all four pages (there is no templating here and no build step) and a
 * sign-in control pasted four times is three places to forget. initChrome()
 * is the one function every page already calls, so the chip is built there.
 *
 * NO innerHTML, anywhere. test/public/no-html-sinks.test.js scans every file
 * in this directory for it, and server/stream.js states the rule it exists to
 * protect: a log line can contain anything somebody typed into the forge box,
 * so "a client must put these lines on the page with textContent, never
 * innerHTML". The same discipline applies to everything else here.
 *
 * ASKING IS CHEAP AND NOT ASKING IS WRONG. /api/me is one request per page
 * load and the answer decides whether a sign-in button is even offered: on a
 * server with no provider configured there is nothing to sign in to, and a
 * button leading to a 501 is worse than no button.
 */

/*
 * Raw fetch rather than app.js's api(), and that is a dependency decision
 * rather than a style one: app.js imports initAccount() from here, so
 * importing api() back would make the two modules circular. Both calls below
 * swallow their own failures anyway, which is most of what api() adds.
 */

/** What /api/me last said. Null until it has answered. */
let me = null;

export async function loadMe() {
    try {
        const response = await fetch('/api/me');
        if (!response.ok) {
            throw new Error(String(response.status));
        }
        me = await response.json();
    } catch {
        /* A server that cannot answer who you are is a server you are not
         * signed in to. Quietly, because every page calls this and a failed
         * identity lookup must not become a toast on the gallery. */
        me = { user: null, signInAvailable: false };
    }
    return me;
}

function chip(text, attrs = {}) {
    const el = document.createElement(attrs.href ? 'a' : 'button');
    el.className = 'chip';
    el.textContent = text;
    if (attrs.href) {
        el.href = attrs.href;
    } else {
        el.type = 'button';
    }
    return el;
}

/**
 * Puts a sign-in or sign-out control in the header.
 *
 * Three outcomes, and the third is the one that is easy to forget:
 *
 *   - signed in      -> "Sign out"
 *   - signed out     -> "Sign in with GitHub"
 *   - no provider    -> nothing at all. This server has one user and it is
 *                       whoever is at the keyboard; a control would imply a
 *                       choice that does not exist.
 */
export async function initAccount() {
    const host = document.querySelector('.headctl');
    if (!host) {
        return null;
    }

    const answer = await loadMe();
    if (!answer.signInAvailable) {
        return answer;
    }

    if (answer.user) {
        /*
         * AI & USAGE, FOR SIGNED-IN PEOPLE ONLY, and here rather than in the
         * markup for this file's own stated reason: the header is copied
         * verbatim into nine pages and "a sign-in control pasted four times is
         * three places to forget".
         *
         * And it must not be in the static nav even once: the page is
         * session-gated, so a stranger clicking it gets a 401 -- a link that
         * only ever refuses is worse than no link, which is the same judgement
         * the sign-in control above makes about a server with no provider.
         */
        host.insertBefore(chip('AI & usage', { href: '/account' }), host.firstChild);

        const out = chip('Sign out');
        out.addEventListener('click', async () => {
            out.disabled = true;
            try {
                await fetch('/auth/signout', {
                    method: 'POST',
                    /* The JSON content type is load-bearing, not decoration:
                     * it is what makes this request impossible to forge from
                     * another origin without a preflight that will fail. See
                     * server/auth.js on the CSRF defence. */
                    headers: { 'content-type': 'application/json' },
                });
            } catch {
                /* Nothing useful to do: the cookie is the session, and a
                 * failed sign-out means it is still set. Reloading shows the
                 * truth either way. */
            }
            location.reload();
        });
        /* Before the theme button, so the rightmost control stays the one
         * people reach for most. */
        host.insertBefore(out, host.firstChild);
    } else {
        /*
         * A real link, not a fetch. The OAuth flow is a 302 to GitHub and
         * back, which an XHR cannot follow -- the browser has to do it.
         */
        host.insertBefore(chip('Sign in with GitHub', { href: '/auth/signin' }), host.firstChild);
    }

    return answer;
}
