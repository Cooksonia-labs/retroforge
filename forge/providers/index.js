/*
 * providers/index.js -- which AI runs a forge, and on whose bill.
 *
 * Prompt 44 gives users three ways to pay. Two of them come through here: the
 * house key and a user's own key both run on OUR server, and differ only in
 * which credential the child process is handed. The third -- a consumer
 * Claude or ChatGPT subscription -- cannot be used from a server at all, so it
 * runs the agent on the user's own machine and never reaches this file.
 *
 * SHAPED AFTER forge/art.js's createArtProvider, deliberately, because that is
 * this repo's existing answer to the same question: a frozen name list, a map
 * from name to implementation, a factory that selects on env and THROWS NAMING
 * THE VALID SET when it does not recognise one. A provider chosen by a
 * misspelled env var must not fall back to the house default -- that is a bill
 * nobody agreed to.
 *
 * THE MODEL MAP IS NEW, AND IT IS NEW FOR A REASON WORTH KNOWING. Before this
 * the repo contained exactly ONE literal model id -- `DEFAULT_GATE_MODEL` in
 * forge/exec.js -- and everything else was `env.FORGE_MODEL || null`, omitted
 * from the request when null, so Claude Code used whatever the account's
 * default was. OpenAI's API has no account default: a model is a required
 * field. So a default per provider has to exist somewhere, and somewhere is
 * here rather than scattered across call sites.
 *
 * `FORGE_MODEL` still overrides, and still wins for both providers, so the one
 * knob that existed before this commit behaves exactly as it did.
 */

import { DEFAULT_GATE_MODEL } from '../exec.js';
import { createAnthropicProvider } from './anthropic.js';
import { createOpenaiProvider } from './openai.js';

export const ANTHROPIC = 'anthropic';
export const OPENAI = 'openai';

/**
 * Every provider, in the order a page should offer them.
 *
 * Anthropic first because it is the house key's provider and the only one with
 * a proven path; a reader should not have to infer that from the order.
 */
export const PROVIDER_NAMES = Object.freeze([ANTHROPIC, OPENAI]);

/** What a run uses when nobody has said otherwise. */
export const DEFAULT_PROVIDER = ANTHROPIC;

/**
 * The model each provider uses, per role.
 *
 * `null` means OMIT the field, which is only meaningful for Anthropic: Claude
 * Code then uses the account's own default, and that is deliberately left
 * alone so this commit cannot change what a house run costs.
 *
 * The OpenAI ids are PINNED AND DATED, because a model map is the part of this
 * file that goes stale. Read from OpenAI's own model catalogue on 2026-11-14:
 *
 *   gpt-6.1-sol  "Near-Astra performance for complex work at a lower cost",
 *                the newer model in the family OpenAI describes as "built to
 *                power complex coding and agentic workflows" -- which is what
 *                a forge run is.
 *   gpt-6-luna   "Our most efficient model for focused, high-volume tasks",
 *                so it fills the role claude-haiku-4-5 fills for the gate: a
 *                cheap yes/no on a short prompt, never the creative call.
 *
 * `FORGE_MODEL` overrides `default` and `FORGE_GATE_MODEL` overrides `gate`,
 * for either provider, so a model retiring is an env var and not a release.
 */
export const MODELS = Object.freeze({
    [ANTHROPIC]: Object.freeze({ default: null, gate: DEFAULT_GATE_MODEL }),
    [OPENAI]: Object.freeze({ default: 'gpt-6.1-sol', gate: 'gpt-6-luna' }),
});

/** Thrown for a provider this does not have. */
export class ProviderError extends Error {}

/**
 * A provider name, or a refusal naming the set.
 *
 * NOT a fallback. `normaliseTarget` in public/install.js falls back to the
 * default for an unknown console because the worst case there is slightly
 * wrong install copy. The worst case here is a run billed to the wrong
 * account, so an unrecognised name stops rather than guesses -- the same
 * choice `forge/art.js:73` made and `forge/game-json.js` made for `keySource`
 * ("a cap that can be escaped by misspelling a field is not a cap").
 */
export function requireProvider(name) {
    if (name === null || name === undefined || name === '') {
        return DEFAULT_PROVIDER;
    }
    if (!PROVIDER_NAMES.includes(name)) {
        throw new ProviderError(
            `"${name}" is not a provider this knows. Valid: ${PROVIDER_NAMES.join(', ')}.`,
        );
    }
    return name;
}

/**
 * The model for one provider and role, after the env vars.
 *
 * @param {string} provider
 * @param {{role?: 'default'|'gate', env?: object}} input
 * @returns {string|null} null means "omit the field"
 */
export function modelFor(provider, { role = 'default', env = process.env } = {}) {
    const name = requireProvider(provider);
    if (role !== 'default' && role !== 'gate') {
        throw new ProviderError(`"${role}" is not a model role. Valid: default, gate.`);
    }
    /*
     * The gate must NOT inherit FORGE_MODEL, which forge/exec.js:524-528
     * already records: pointing the creative call at a bigger model would
     * otherwise silently point a yes/no check at it too, and that check runs
     * on every prompt.
     */
    const override = role === 'gate' ? env.FORGE_GATE_MODEL : env.FORGE_MODEL;
    return override || MODELS[name][role];
}

/**
 * The provider a run should use.
 *
 * `provider` wins over the env var so a per-run decision -- which is what a
 * user's stored key is -- beats the operator's default.
 *
 * `openai` is not wired in until the next commit; it is refused BY NAME here
 * rather than being absent from PROVIDER_NAMES, because a provider the page
 * can offer and the server cannot run is worse than one that says so.
 *
 * @param {{provider?: string|null, env?: object, repoRoot: string,
 *          templateRootFor: Function, maxRepairAttempts: number,
 *          headless?: boolean}} input
 */
export function createProvider({
    provider = null,
    env = process.env,
    repoRoot,
    templateRootFor,
    maxRepairAttempts,
    headless = false,
}) {
    const name = requireProvider(provider ?? env.FORGE_PROVIDER ?? null);

    if (name === ANTHROPIC) {
        return createAnthropicProvider({
            headless, repoRoot, templateRootFor, maxRepairAttempts,
        });
    }

    /*
     * No `headless` dimension here: forge owns the loop, so there is one way
     * to run it. That asymmetry with Anthropic is real and is not papered
     * over with a flag that would do nothing.
     */
    return createOpenaiProvider({
        repoRoot,
        templateRootFor,
        maxRepairAttempts,
        model: modelFor(name, { env }),
        env,
    });
}
