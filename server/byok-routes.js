/*
 * byok-routes.js -- the three routes that manage somebody's own Anthropic key.
 *
 * Split out of auth.js rather than added to it, for the reason bearer.js was:
 * that file is past the repo's 500-line limit already, and this is a cohesive
 * piece with one dependency.
 *
 * A SESSION, NEVER A TOKEN -- and that is the decision worth defending here,
 * because the obvious alternative is a fourth PAT scope.
 *
 * server/pat.js calls PAT_SCOPES "frozen and closed", and a public API's
 * scope list is the kind of thing that should grow once a year rather than
 * once a prompt. But the real argument is about blast radius. A personal
 * access token lives in a file on somebody's laptop; that is what scopes
 * exist to narrow. The credential that BILLS THEM is a different class of
 * thing: a leaked `forge` token should be able to spend their free tier, not
 * to delete the key that stops it being free, and certainly not to replace it
 * with somebody else's. So key management asks for the thing a laptop file
 * cannot be -- a browser session.
 *
 * GET /api/device/pending already draws the same line and says so in nearly
 * the same words (pat-routes.js:168): "a browser session approves a sign-in,
 * not a token". A token CAN still find out whether BYOK is on, through
 * /api/me/usage, because knowing how you are being metered is not the same
 * as being able to change it.
 *
 * NOT CONFIGURED IS A REFUSAL, NOT A 404. With no RETROFORGE_TOKEN_KEY there
 * is nowhere to put a key that is not cleartext, so these routes answer 501
 * and name the variable -- the shape github.js uses for the same state. A
 * 404 would send an operator looking for a typo in the URL.
 */

import { API_CODES } from './codes.js';
import { ByokError } from './byok.js';

/**
 * @param {{app: object, auth: object, fail: Function, byok?: object|null}} options
 */
export function registerByokRoutes({ app, auth, fail, byok = null }) {
    /**
     * The caller, if they are allowed to manage a key at all.
     *
     * Returns null having already answered, exactly as auth.requireUser does,
     * so every route below is a two-line guard.
     */
    function keyOwner(req, res) {
        if (!byok) {
            fail(res, 501,
                'This server stores no API keys, because it has no RETROFORGE_TOKEN_KEY '
                + 'configured -- there is nowhere to put one that is not cleartext. '
                + 'Forge runs use the house key and its free tier.',
                { code: API_CODES.BYOK_UNAVAILABLE });
            return null;
        }
        const who = auth.requireUser(req, res);
        if (!who) {
            return null;
        }
        /*
         * The line this file exists to draw. `via` is 'token' for a PAT,
         * 'session' for a browser, 'local' for the single operator of an
         * unconfigured server -- and the last of those is a person at a
         * keyboard on loopback, so it is allowed.
         */
        if (auth.principal(req).via === 'token') {
            fail(res, 403,
                'a browser session manages the key that bills you, not an access token: '
                + 'otherwise a token left on a laptop could change who pays for a forge.',
                { code: API_CODES.NOT_YOURS });
            return null;
        }
        return who;
    }

    /** What is on file. Never the key itself -- see byok.js:describe. */
    app.get('/api/me/key', (req, res) => {
        const who = keyOwner(req, res);
        if (!who) {
            return;
        }
        res.json(byok.describe(who));
    });

    /**
     * Store one, after checking it works.
     *
     * PUT rather than POST: there is at most one key per account and sending
     * it twice must leave the same state, which is what PUT means. It also
     * makes "replace my key" the same request as "add my key", so a user
     * rotating one cannot end up with two.
     */
    app.put('/api/me/key', async (req, res) => {
        const who = keyOwner(req, res);
        if (!who) {
            return;
        }
        const { apiKey } = req.body ?? {};
        if (typeof apiKey !== 'string' || apiKey.trim() === '') {
            fail(res, 400,
                'send {"apiKey": "sk-ant-..."} -- an Anthropic API key from '
                + 'https://console.anthropic.com/settings/keys',
                { code: API_CODES.BAD_REQUEST });
            return;
        }

        try {
            res.status(201).json(await byok.save(who, apiKey));
        } catch (cause) {
            if (cause instanceof ByokError) {
                /*
                 * byok.save throws a 400 for "Anthropic rejected it" and a
                 * 500 for a broken store, and those are genuinely different
                 * things to be told. The code follows the status rather than
                 * the message, because the message is prose.
                 */
                fail(res, cause.status, cause.message, {
                    code: cause.status === 400
                        ? API_CODES.BYOK_KEY_REJECTED
                        : API_CODES.SERVER_ERROR,
                });
                return;
            }
            throw cause;
        }
    });

    /**
     * Remove it. Forging falls back to the house key and its free tier.
     *
     * 404 when there was none, rather than a cheerful 200: "deleted" about
     * something that never existed reads as confirmation that it did.
     */
    app.delete('/api/me/key', (req, res) => {
        const who = keyOwner(req, res);
        if (!who) {
            return;
        }
        if (!byok.forget(who)) {
            fail(res, 404, 'there is no API key on this account to remove.',
                { code: API_CODES.BYOK_ABSENT });
            return;
        }
        res.json({ byok: false, removed: true });
    });
}
