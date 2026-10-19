/*
 * art-providers.js -- talking to an image generator.
 *
 * Pure async functions, each taking its `transport` as an argument. Nothing
 * here opens a socket of its own accord, which is what makes every provider
 * testable against a fake and why none of these tests need a key or a
 * network. forge/art-worker.js supplies the real `fetch`.
 *
 * WHAT A PROVIDER RETURNS is a URL or raw bytes, and nothing else. Resizing,
 * quantising and the power-of-two rule are scripts/art-retrofit.sh's job; a
 * provider that also post-processed would mean four implementations of the
 * one rule that actually matters.
 *
 * NONE OF THESE HAVE BEEN RUN AGAINST A LIVE SERVICE. There is no image-API
 * credential on the machine this was written on -- no key, no .env, nothing
 * in the environment -- so each is written to its published contract and
 * tested against a transport that replays recorded shapes. That is worth
 * stating plainly rather than discovering later: the wiring, the polling, the
 * error paths and the fallback are all exercised; the belief that
 * api.higgsfield.ai answers exactly as documented is not. The procedural
 * engine, which needs none of this, is the default for exactly that reason.
 */

export class ArtProviderError extends Error {
    constructor(message, { retryable = false } = {}) {
        super(message);
        this.retryable = retryable;
    }
}

/* Long enough for a slow queue, short enough that a forge run does not sit
 * on a dead endpoint. A build has its own 30-minute ceiling to live inside. */
export const DEFAULT_TIMEOUT_MS = 120_000;
export const DEFAULT_POLL_ATTEMPTS = 40;
export const DEFAULT_POLL_INTERVAL_MS = 3_000;

const ok = (response) => response && response.ok;

async function readJson(response, what) {
    try {
        return await response.json();
    } catch (cause) {
        throw new ArtProviderError(`${what}: the response was not JSON (${cause.message})`);
    }
}

function requireEnv(env, name, provider) {
    const value = env[name];
    if (typeof value !== 'string' || value.trim() === '') {
        throw new ArtProviderError(
            `${provider} needs ${name} to be set. `
            + 'Set it in the environment the server or the CLI runs in; '
            + 'forge falls back to the procedural generator without it.',
        );
    }
    return value.trim();
}

/*
 * The prompt a provider is asked for.
 *
 * Deliberately prescriptive about STYLE, because every one of these services
 * defaults to photographic or illustrative output and we need something that
 * survives being crushed to 32x32 and sixteen colours. Saying it here rather
 * than per-provider keeps the four of them comparable.
 *
 * "Original" is in the text on purpose: CLAUDE.md's original-content-only
 * rule is a legal boundary and it governs what we put INTO a generator as
 * much as what we take out.
 */
export function buildPrompt({ description, kind, width, height }) {
    return [
        `An original ${kind} sprite for a retro video game.`,
        description ? `It is ${description}.` : '',
        `Pixel art, ${width}x${height}, chunky hard-edged pixels,`,
        'a small flat palette, bold readable silhouette, solid dark outline,',
        'centred, facing the viewer, plain flat background, no text, no watermark,',
        'no border, no drop shadow.',
    ].filter(Boolean).join(' ');
}

/* ------------------------------------------------------------------ */
/* Higgsfield.                                                         */
/*                                                                     */
/* Asynchronous: POST returns a request id and a status url, and the   */
/* image appears later. Documented at docs.higgsfield.ai; the auth     */
/* header is `Key <id>:<secret>` and explicitly NOT a Bearer token.    */
/* ------------------------------------------------------------------ */

export const HIGGSFIELD_BASE = 'https://api.higgsfield.ai';
export const HIGGSFIELD_MODEL_PATH = '/higgsfield-ai/soul/v2/standard';

export async function higgsfield({ request, env, transport, sleep, uuid }) {
    const keyId = requireEnv(env, 'FORGE_ART_KEY_ID', 'higgsfield');
    const keySecret = requireEnv(env, 'FORGE_ART_KEY_SECRET', 'higgsfield');
    const base = env.FORGE_ART_BASE_URL || HIGGSFIELD_BASE;
    const modelPath = env.FORGE_ART_MODEL_PATH || HIGGSFIELD_MODEL_PATH;

    const headers = {
        /* `Key id:secret`, not Bearer. Getting this wrong fails as a 401 with
         * no hint, so it is worth the comment. */
        Authorization: `Key ${keyId}:${keySecret}`,
        'Content-Type': 'application/json',
    };

    const submitted = await transport(`${base}${modelPath}`, {
        method: 'POST',
        headers: {
            ...headers,
            /* Required. Also genuinely useful: a retried submit must not
             * bill twice or queue a second image. */
            'Idempotency-Key': uuid(),
        },
        body: JSON.stringify({ prompt: buildPrompt(request) }),
    });

    if (!ok(submitted)) {
        throw new ArtProviderError(
            `higgsfield refused the request (HTTP ${submitted?.status})`,
            { retryable: submitted?.status >= 500 },
        );
    }

    const queued = await readJson(submitted, 'higgsfield submit');
    const statusUrl = queued.status_url
        ?? (queued.request_id ? `${base}/requests/${queued.request_id}/status` : null);
    if (!statusUrl) {
        throw new ArtProviderError('higgsfield returned neither status_url nor request_id');
    }

    for (let attempt = 0; attempt < (request.pollAttempts ?? DEFAULT_POLL_ATTEMPTS); attempt += 1) {
        const polled = await transport(statusUrl, { headers });
        if (!ok(polled)) {
            throw new ArtProviderError(
                `higgsfield status check failed (HTTP ${polled?.status})`,
                { retryable: polled?.status >= 500 },
            );
        }
        const state = await readJson(polled, 'higgsfield status');

        switch (state.status) {
            case 'completed': {
                const url = state.images?.[0]?.url;
                if (!url) {
                    throw new ArtProviderError('higgsfield completed with no image url');
                }
                return { imageUrl: url };
            }
            case 'queued':
            case 'in_progress':
            case 'processing':
                await sleep(request.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS);
                break;
            /*
             * THE THREE TERMINAL FAILURES ARE KEPT APART. "the model refused
             * this prompt", "the job broke" and "somebody cancelled it" are
             * different facts, and the first is the one that should make
             * somebody look at the prompt rather than at the network.
             */
            case 'nsfw':
                throw new ArtProviderError(
                    'higgsfield refused the prompt as nsfw -- rewrite the game description',
                );
            case 'canceled':
            case 'cancelled':
                throw new ArtProviderError('the higgsfield request was cancelled');
            case 'failed':
                throw new ArtProviderError(
                    `higgsfield failed: ${state.error ?? 'no reason given'}`,
                    { retryable: true },
                );
            default:
                throw new ArtProviderError(
                    `higgsfield reported an unknown status: ${JSON.stringify(state.status)}`,
                );
        }
    }

    throw new ArtProviderError('higgsfield did not finish in time', { retryable: true });
}

/* ------------------------------------------------------------------ */
/* Anything that speaks the OpenAI images shape.                       */
/*                                                                     */
/* Which is a lot of them, so a fourth vendor is usually a URL rather  */
/* than a new file here.                                               */
/* ------------------------------------------------------------------ */

export const OPENAI_COMPATIBLE_BASE = 'https://api.openai.com';

export async function openaiCompatible({ request, env, transport }) {
    const key = requireEnv(env, 'FORGE_ART_API_KEY', 'openai-compatible');
    const base = env.FORGE_ART_BASE_URL || OPENAI_COMPATIBLE_BASE;
    const model = env.FORGE_ART_MODEL || 'gpt-image-1';

    const response = await transport(`${base}/v1/images/generations`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            model,
            prompt: buildPrompt(request),
            n: 1,
            /* The smallest square these endpoints generally accept. It gets
             * crushed to 32x32 anyway, and asking for 1024 would cost more
             * and take longer for pixels we throw away. */
            size: env.FORGE_ART_SIZE || '256x256',
        }),
    });

    if (!ok(response)) {
        throw new ArtProviderError(
            `the image endpoint refused the request (HTTP ${response?.status})`,
            { retryable: response?.status >= 500 },
        );
    }

    const body = await readJson(response, 'image generation');
    const first = body.data?.[0];
    if (first?.b64_json) {
        return { imageBase64: first.b64_json };
    }
    if (first?.url) {
        return { imageUrl: first.url };
    }
    throw new ArtProviderError('the image endpoint returned neither a url nor b64_json');
}

/* ------------------------------------------------------------------ */
/* Replicate.                                                          */
/*                                                                     */
/* Worth having specifically because it is model-agnostic: it is how   */
/* you point this at a model actually trained on pixel art, rather     */
/* than asking a general image model to imitate it.                    */
/* ------------------------------------------------------------------ */

export const REPLICATE_BASE = 'https://api.replicate.com';

export async function replicate({ request, env, transport, sleep }) {
    const key = requireEnv(env, 'FORGE_ART_API_KEY', 'replicate');
    const base = env.FORGE_ART_BASE_URL || REPLICATE_BASE;
    const version = requireEnv(env, 'FORGE_ART_MODEL', 'replicate');

    const created = await transport(`${base}/v1/predictions`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            version,
            input: { prompt: buildPrompt(request) },
        }),
    });

    if (!ok(created)) {
        throw new ArtProviderError(
            `replicate refused the request (HTTP ${created?.status})`,
            { retryable: created?.status >= 500 },
        );
    }

    let prediction = await readJson(created, 'replicate create');

    for (let attempt = 0; attempt < (request.pollAttempts ?? DEFAULT_POLL_ATTEMPTS); attempt += 1) {
        if (prediction.status === 'succeeded') {
            /* `output` is a string for some models and an array for others. */
            const output = Array.isArray(prediction.output)
                ? prediction.output[0]
                : prediction.output;
            if (typeof output !== 'string') {
                throw new ArtProviderError('replicate succeeded with no image url');
            }
            return { imageUrl: output };
        }
        if (prediction.status === 'failed' || prediction.status === 'canceled') {
            throw new ArtProviderError(
                `replicate ${prediction.status}: ${prediction.error ?? 'no reason given'}`,
            );
        }

        await sleep(request.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS);

        const pollUrl = prediction.urls?.get ?? `${base}/v1/predictions/${prediction.id}`;
        const polled = await transport(pollUrl, {
            headers: { Authorization: `Bearer ${key}` },
        });
        if (!ok(polled)) {
            throw new ArtProviderError(
                `replicate status check failed (HTTP ${polled?.status})`,
                { retryable: polled?.status >= 500 },
            );
        }
        prediction = await readJson(polled, 'replicate status');
    }

    throw new ArtProviderError('replicate did not finish in time', { retryable: true });
}

export const HTTP_PROVIDERS = {
    higgsfield,
    'openai-compatible': openaiCompatible,
    replicate,
};

export const HTTP_PROVIDER_NAMES = Object.keys(HTTP_PROVIDERS);
