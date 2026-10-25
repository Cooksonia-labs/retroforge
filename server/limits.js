/*
 * limits.js -- the five numbers that bound what strangers can cost.
 *
 * A data file read at runtime rather than four constants, because the prompt
 * names limits.json as the place to change them and because an operator
 * opening a public instance will want to change them without editing code.
 * Same bargain forge/mutations.json makes, and the same consequence: a file
 * people edit by hand is the only version that can be WRONG at runtime, so it
 * gets a validating loader instead of a JSON.parse at the call site.
 *
 * IT THROWS RATHER THAN DEGRADES, and here that matters more than it does for
 * the twist list. Every other way of being wrong about a limits file ends with
 * the limits NOT APPLYING -- a typo'd key quietly leaves its limit at
 * whatever the code's fallback was, and nothing looks broken until the bill
 * arrives. So:
 *
 *   - a missing file is an error, not an unlimited server
 *   - every one of the four numbers is required; none defaults
 *   - an UNKNOWN key is an error, because the realistic unknown key is a
 *     misspelling of a real one ("maxQueue"), which is the silent-no-limit
 *     case wearing a hat
 *   - zero is refused. forge/exec.js's numberOr() treats 0 as "use the
 *     default", which is a reasonable reading of an env var and a terrible one
 *     here: a limits file is for limiting, and a limit of nothing is far more
 *     likely to be a mistake than an intention
 *
 * ON THE SPEND CAP, which this comment used to say was deliberately absent.
 *
 * It said: "FORGE_MAX_USD already bounds money per run and is read by forge
 * itself from the server's environment, and a second number that also meant
 * 'how much may this cost' would be two sources for one fact." That reasoning
 * was right and is preserved -- there is still no second PER-RUN number here.
 *
 * Prompt 28's cap is a different fact. FORGE_MAX_USD bounds one invocation;
 * this bounds a MONTH, across everybody. Neither can be derived from the
 * other: a hundred runs each inside their per-invocation ceiling is a hundred
 * times the bill, which is the failure mode an operator opening this to
 * strangers actually has.
 *
 * It is stored in CENTS, as an integer, for two reasons that agree.
 * requirePositiveInteger below is the only validator here and would refuse
 * `12.50` outright -- and loosening the one guard that makes this file
 * trustworthy, so that money could be held as a float, would be the wrong
 * trade twice over. Integer cents are exact.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export class LimitsError extends Error {}

export const LIMITS_JSON = join('server', 'limits.json');

/**
 * Every limit, and what each one bounds.
 *
 * The array drives the validation loop, so adding a limit is one edit here
 * plus the reader that consumes it -- and, because unknown keys are refused,
 * forgetting the second half fails loudly on the shipped file rather than
 * quietly at the one call site that needed it.
 */
export const LIMIT_FIELDS = [
    'forgeRunsPerUserPerDay',
    'maxStoredGamesPerUser',
    'maxQueued',
    'maxBuildMinutesPerRun',
    /* Cents, not dollars. See the header: an integer the validator accepts,
     * and exact arithmetic on money. */
    'monthlySpendCapUsdCents',
];

/* `version` is checked for exact equality, not >=, for the same reason
 * mutations.json's is: a document from a future shape is not a document this
 * code can read, and assuming otherwise is how a renamed field reads as zero. */
const META_FIELDS = ['version'];

function requirePositiveInteger(parsed, field, source) {
    const value = parsed[field];
    if (!Number.isInteger(value) || value < 1) {
        throw new LimitsError(
            `${source}: ${field} must be a positive integer, got ${JSON.stringify(value)}`,
        );
    }
    return value;
}

/*
 * Text in, validated limits out. Pure, so the tests can hand it a broken
 * document without writing one to disk.
 */
export function parseLimits(text, source = LIMITS_JSON) {
    let parsed;
    try {
        parsed = JSON.parse(text);
    } catch (cause) {
        throw new LimitsError(`${source} is not valid JSON: ${cause.message}`);
    }

    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new LimitsError(`${source} must be a JSON object`);
    }
    if (parsed.version !== 1) {
        throw new LimitsError(
            `${source}: version must be 1, got ${JSON.stringify(parsed.version)}`,
        );
    }

    /*
     * The unknown-key check, and the reason this loader is stricter than the
     * twist list's: a key nobody reads is a limit nobody enforces. Named in
     * full so the message is actionable rather than "unexpected key".
     */
    const known = new Set([...META_FIELDS, ...LIMIT_FIELDS]);
    const unknown = Object.keys(parsed).filter((key) => !known.has(key));
    if (unknown.length > 0) {
        throw new LimitsError(
            `${source}: unknown ${unknown.length === 1 ? 'limit' : 'limits'} `
            + `${unknown.map((key) => `"${key}"`).join(', ')}. `
            + `A misspelled limit is a limit that never applies. Expected: `
            + `${LIMIT_FIELDS.join(', ')}.`,
        );
    }

    const limits = {};
    for (const field of LIMIT_FIELDS) {
        limits[field] = requirePositiveInteger(parsed, field, source);
    }
    return limits;
}

/*
 * The limits as they stand in a checkout. `readFile` is injectable for the
 * same reason everything else here is: a test should not have to own a
 * filesystem to exercise a refusal.
 */
export function loadLimits({ repoRoot, readFile } = {}) {
    const path = join(repoRoot, LIMITS_JSON);
    const read = readFile ?? ((target) => {
        if (!existsSync(target)) {
            /*
             * Not a fallback to defaults. A server with no limits file is a
             * server with no limits, and that is the one outcome this module
             * exists to make impossible.
             */
            throw new LimitsError(
                `no such file: ${target}. The server needs its limits; `
                + 'restore server/limits.json from the repository.',
            );
        }
        return readFileSync(target, 'utf8');
    });
    return parseLimits(read(path), LIMITS_JSON);
}
