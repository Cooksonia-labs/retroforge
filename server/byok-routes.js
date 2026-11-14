/*
 * byok-routes.js -- the routes that manage somebody's own API keys.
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
 *
 * PROMPT 44 ADDS A SECOND VENDOR WITHOUT MOVING THE FIRST ONE'S ROUTES, and
 * that restraint is deliberate. `/api/v1/me/key` is a PUBLISHED route in a
 * versioned surface -- it is in v1.js's table, in docs/openapi.yaml and in
 * docs/API.md -- so the provider rides as an OPTIONAL path segment and the
 * bare path keeps meaning exactly what Prompt 37 said it meant: the Anthropic
 * key. `GET /api/me/key` grows a `providers` field, which is additive; a
 * client reading `byok` and `keyHint` cannot tell this prompt happened.
 */

import { API_CODES } from './codes.js';
import { ByokError, DEFAULT_KEY_PROVIDER, KEY_PROVIDERS } from './byok.js';
import { KEY_BYOK, KEY_HOUSE } from '../forge/game-json.js';

/**
 * @param {{app: object, auth: object, fail: Function, byok?: object|null,
 *          queue?: object|null, isOwnerId?: Function}} options
 */
export function registerByokRoutes({
    app, auth, fail, byok = null, queue = null, isOwnerId = () => false,
}) {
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

    /**
     * Which vendor a request is about, or null having already refused.
     *
     * Absent means Anthropic, which is what the bare route has always meant.
     * An unrecognised name is a 400 NAMING THE SET -- not a fall back to the
     * default, because the default is the vendor that bills differently from
     * the one the user typed: `PUT /api/me/key/anthropi` would otherwise store
     * an OpenAI key in the Anthropic slot and tell the user it worked.
     */
    function providerFrom(req, res) {
        const asked = req.params?.provider;
        if (asked === undefined) {
            return DEFAULT_KEY_PROVIDER;
        }
        if (!KEY_PROVIDERS.includes(asked)) {
            fail(res, 400,
                `"${asked}" is not a provider this server stores keys for. `
                + `Valid: ${KEY_PROVIDERS.join(', ')}.`,
                { code: API_CODES.BAD_REQUEST });
            return null;
        }
        return asked;
    }

    /** What to paste, per vendor. Prose, so it is written once. */
    const KEY_HELP = Object.freeze({
        anthropic: 'send {"apiKey": "sk-ant-..."} -- an Anthropic API key from '
            + 'https://console.anthropic.com/settings/keys',
        openai: 'send {"apiKey": "sk-..."} -- an OpenAI API key from '
            + 'https://platform.openai.com/api-keys',
    });

    /*
     * GET /api/me/usage -- how this account is being metered.
     *
     * THE ONE ROUTE HERE A TOKEN MAY READ, and the asymmetry is the point:
     * knowing how you are being metered is not the same as being able to
     * change it. A CLI that is about to be refused for the day should be
     * able to find out before it spends twenty minutes discovering it, and
     * Prompt 38's MCP server needs exactly this to decide whether to try.
     *
     * It answers for the credential that ASKED. A session and a token
     * belonging to the same account get the same numbers, because the
     * metering is per account; what differs is only that the token cannot
     * then go and add a key.
     */
    app.get('/api/me/usage', (req, res) => {
        const who = auth.requireUser(req, res);
        if (!who) {
            return;
        }
        /*
         * REFUSED RATHER THAN THINNED. The counts are the route; answering
         * without them would be a page saying nothing about your quota and
         * looking like a page that had nothing to say.
         *
         * Checked here rather than thrown at wire time, which the first
         * draft did: createApp is built with a partial fake queue in a dozen
         * existing route tests that have nothing to do with metering, and
         * failing their construction would have made this prompt's change
         * look like their bug. Unreachable in production -- server/index.js
         * always passes the real queue.
         */
        if (typeof queue?.usageFor !== 'function') {
            fail(res, 500, 'this server cannot report usage: the queue is not wired in.',
                { code: API_CODES.SERVER_ERROR });
            return;
        }
        /*
         * EVERY PROVIDER, since Prompt 44, and for the same reason
         * server/create.js:paymentFor had to change: a user whose only key is
         * an OpenAI one was being told `byok: false` -- so the meter said the
         * free tier was paying for runs the user's own key was paying for, and
         * the number beside it was a free-tier count that run never touched.
         *
         * `byokProvider` names the vendor that would pay, resolved in the same
         * KEY_PROVIDERS order the queue spends them in, so the page can say
         * "your OpenAI key" rather than "your key". Not a secret, so a token
         * may read it.
         */
        const described = byok ? byok.describeAll(who) : {};
        const paying = KEY_PROVIDERS.find(
            (name) => described[name]?.byok && !described[name]?.broken,
        ) ?? null;
        const usable = paying !== null;
        res.json({
            /* Deliberately not `described` wholesale: this route is readable
             * by a token, and the hints and the addedAts belong to the key
             * management surface, which is not. */
            byok: usable,
            byokProvider: paying,
            /* Broken ANYWHERE, so a key the user can see on the page is never
             * reported as simply absent. */
            byokBroken: KEY_PROVIDERS.some((name) => described[name]?.broken === true),
            /* No `queue ? … : {}` fallback. A usage route that quietly
             * omitted the counts when wired wrong would be a page saying
             * nothing about your quota and looking like a page that had
             * nothing to say -- the same class of silence this prompt's
             * `fail` refuses for error codes. The counts are the route. */
            ...queue.usageFor({
                who,
                keySource: usable ? KEY_BYOK : KEY_HOUSE,
                isOwner: isOwnerId(who),
            }),
        });
    });

    /**
     * What is on file. Never the key itself -- see byok.js:describe.
     *
     * The bare path answers about the Anthropic key at the TOP LEVEL, because
     * that is the shape Prompt 37 published, and adds `providers` with the
     * whole picture. Additive: a v1 client reading `byok` and `keyHint` sees
     * no change, and the account page gets both vendors in one request instead
     * of one request per vendor.
     *
     * `providers` comes from `describeAll`, so a vendor with no key is
     * present-and-false rather than missing -- a page iterating it cannot
     * silently omit a key form, which would read as "unsupported".
     */
    const describeRoute = (req, res) => {
        const who = keyOwner(req, res);
        if (!who) {
            return;
        }
        const provider = providerFrom(req, res);
        if (!provider) {
            return;
        }
        res.json({
            ...byok.describe(who, { provider }),
            provider,
            ...(req.params?.provider === undefined
                ? { providers: byok.describeAll(who) }
                : {}),
        });
    };
    app.get('/api/me/key', describeRoute);
    app.get('/api/me/key/:provider', describeRoute);

    /**
     * Store one, after checking it works.
     *
     * PUT rather than POST: there is at most one key per account PER VENDOR,
     * and sending it twice must leave the same state, which is what PUT means.
     * It also makes "replace my key" the same request as "add my key", so a
     * user rotating one cannot end up with two.
     */
    const saveRoute = async (req, res) => {
        const who = keyOwner(req, res);
        if (!who) {
            return;
        }
        const provider = providerFrom(req, res);
        if (!provider) {
            return;
        }
        const { apiKey } = req.body ?? {};
        if (typeof apiKey !== 'string' || apiKey.trim() === '') {
            fail(res, 400, KEY_HELP[provider], { code: API_CODES.BAD_REQUEST });
            return;
        }

        try {
            /*
             * The 201 body may carry a `note` -- "stored, and it cannot see
             * the model a forge asks for". It rides a SUCCESS on purpose: the
             * key is valid and it is saved, and refusing over a model would
             * lock every OpenAI user out the day one is retired. See
             * byok.js:modelNote.
             */
            res.status(201).json(await byok.save(who, apiKey, { provider }));
        } catch (cause) {
            if (cause instanceof ByokError) {
                /*
                 * byok.save throws a 400 for "the vendor rejected it" and a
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
    };
    app.put('/api/me/key', saveRoute);
    app.put('/api/me/key/:provider', saveRoute);

    /**
     * Remove it. Forging falls back to the house key and its free tier -- or
     * to the user's OTHER key, if they have one, which is why this removes
     * exactly one vendor's and byok.js:forget keeps the record alive while any
     * key remains.
     *
     * 404 when there was none, rather than a cheerful 200: "deleted" about
     * something that never existed reads as confirmation that it did.
     */
    const forgetRoute = (req, res) => {
        const who = keyOwner(req, res);
        if (!who) {
            return;
        }
        const provider = providerFrom(req, res);
        if (!provider) {
            return;
        }
        if (!byok.forget(who, { provider })) {
            fail(res, 404,
                `there is no ${provider} API key on this account to remove.`,
                { code: API_CODES.BYOK_ABSENT });
            return;
        }
        res.json({ byok: false, provider, removed: true });
    };
    app.delete('/api/me/key', forgetRoute);
    app.delete('/api/me/key/:provider', forgetRoute);
}
