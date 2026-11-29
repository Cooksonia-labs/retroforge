/*
 * forge/providers/ -- which AI runs a forge, and on whose bill.
 *
 * The behavioural proof that this refactor changed nothing lives in
 * `test/forge/parity.test.js`, which still drives both Anthropic paths end to
 * end and still requires a BYTE-IDENTICAL game out of each. That is the test
 * that would catch a moved argument, and it is why the two arrow functions in
 * `providers/anthropic.js` were moved rather than rewritten.
 *
 * What is left for this file is the part parity cannot see: the SELECTION. A
 * provider chosen by a misspelled env var, or a model silently inherited by
 * the gate, is a bill nobody agreed to -- and both are invisible to a test
 * that only ever asks for the default.
 *
 * No SDK, no network, no credential, no spend.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    ANTHROPIC,
    DEFAULT_PROVIDER,
    MODELS,
    OPENAI,
    PROVIDER_NAMES,
    ProviderError,
    createProvider,
    modelFor,
    requireProvider,
} from '../../forge/providers/index.js';
import { HEADLESS_LABEL, SDK_LABEL, createAnthropicProvider } from '../../forge/providers/anthropic.js';
import { DEFAULT_GATE_MODEL } from '../../forge/exec.js';
import { TARGETS, templateRootFor } from '../../forge/game-json.js';

const wiring = {
    repoRoot: '/repo',
    templateRootFor,
    maxRepairAttempts: 3,
};

/* ------------------------------------------------------------ the name set */

test('the provider list is closed, frozen and ordered', () => {
    assert.deepEqual([...PROVIDER_NAMES], ['anthropic', 'openai']);
    assert.ok(Object.isFrozen(PROVIDER_NAMES));
    /* Anthropic first: it is the house key's provider and the only proven
     * path, and a reader should not have to infer that from the order. */
    assert.equal(PROVIDER_NAMES[0], ANTHROPIC);
    assert.equal(DEFAULT_PROVIDER, ANTHROPIC);
    assert.ok(PROVIDER_NAMES.includes(DEFAULT_PROVIDER));
});

test('an unknown provider STOPS, naming the valid set', () => {
    /*
     * Not a fallback, and the distinction is the money. public/install.js
     * falls back to the default console for an unknown target because the
     * worst case is slightly wrong install copy. The worst case here is a run
     * billed to the wrong account, so a misspelling has to stop -- the same
     * choice forge/art.js made, and the same choice game-json.js made for
     * keySource ("a cap that can be escaped by misspelling a field is not a
     * cap").
     */
    for (const bad of ['Anthropic', 'OPENAI', 'openai ', 'claude', 'gpt', 'anthropic2']) {
        assert.throws(() => requireProvider(bad), (error) => {
            assert.ok(error instanceof ProviderError);
            assert.match(error.message, /is not a provider this knows/);
            /* The message names what WOULD work. */
            assert.match(error.message, /anthropic, openai/);
            return true;
        }, bad);
    }
});

test('absent means the default, which is not the same as wrong', () => {
    /* A missing env var is "nobody has said", and that has an answer. A
     * misspelled one is "somebody said something I cannot honour", and that
     * does not. */
    assert.equal(requireProvider(null), ANTHROPIC);
    assert.equal(requireProvider(undefined), ANTHROPIC);
    assert.equal(requireProvider(''), ANTHROPIC);
    assert.equal(requireProvider(ANTHROPIC), ANTHROPIC);
    assert.equal(requireProvider(OPENAI), OPENAI);
});

/* ------------------------------------------------------------- the models */

test('every provider has a model for every role', () => {
    /* Keyed off PROVIDER_NAMES, so a third provider with no models fails here
     * rather than at the first request. */
    for (const name of PROVIDER_NAMES) {
        assert.ok(MODELS[name], `${name} has no models`);
        for (const role of ['default', 'gate']) {
            assert.ok(role in MODELS[name], `${name} has no ${role} model`);
        }
        assert.ok(Object.isFrozen(MODELS[name]));
    }
    assert.deepEqual(Object.keys(MODELS).sort(), [...PROVIDER_NAMES].sort());
});

test('Anthropic\'s default stays OMITTED, so a house run costs what it did', () => {
    /*
     * `null` means "leave the field out", and Claude Code then uses the
     * account's own default. Pinning a literal here would silently change what
     * every existing house run costs -- which is not a thing a refactor gets
     * to do.
     */
    assert.equal(MODELS[ANTHROPIC].default, null);
    assert.equal(modelFor(ANTHROPIC, { env: {} }), null);

    /* The gate keeps the one model id this repo had before Prompt 44, read
     * from its own module rather than re-typed. */
    assert.equal(MODELS[ANTHROPIC].gate, DEFAULT_GATE_MODEL);
    assert.equal(modelFor(ANTHROPIC, { role: 'gate', env: {} }), DEFAULT_GATE_MODEL);
});

test('OpenAI has a real default, because its API has none', () => {
    /* Unlike Claude Code, `model` is a required field on a Responses request,
     * so "omit it" is not available and a default must exist. */
    assert.equal(typeof MODELS[OPENAI].default, 'string');
    assert.ok(MODELS[OPENAI].default.length > 0);
    assert.notEqual(modelFor(OPENAI, { env: {} }), null);
    /* And the gate is a cheaper model than the default, not the same one --
     * a yes/no check on a short prompt runs on every single forge. */
    assert.notEqual(MODELS[OPENAI].gate, MODELS[OPENAI].default);
});

test('FORGE_MODEL overrides both providers, and the GATE does not inherit it', () => {
    /*
     * forge/exec.js:524-528 already records this: pointing the creative call
     * at a bigger model must not silently point the gate at it too, because
     * the gate runs on every prompt. The same asymmetry has to survive the
     * move into a map.
     */
    const env = { FORGE_MODEL: 'some-big-model' };
    assert.equal(modelFor(ANTHROPIC, { env }), 'some-big-model');
    assert.equal(modelFor(OPENAI, { env }), 'some-big-model');
    assert.equal(modelFor(ANTHROPIC, { role: 'gate', env }), DEFAULT_GATE_MODEL);
    assert.equal(modelFor(OPENAI, { role: 'gate', env }), MODELS[OPENAI].gate);

    /* And FORGE_GATE_MODEL overrides the gate without touching the default. */
    const gateEnv = { FORGE_GATE_MODEL: 'a-cheap-one' };
    assert.equal(modelFor(ANTHROPIC, { role: 'gate', env: gateEnv }), 'a-cheap-one');
    assert.equal(modelFor(ANTHROPIC, { env: gateEnv }), null);
});

test('an empty env var is not an override', () => {
    /* `FORGE_MODEL=` in a .env file is a variable somebody meant to unset, not
     * a request for a model called "". */
    assert.equal(modelFor(OPENAI, { env: { FORGE_MODEL: '' } }), MODELS[OPENAI].default);
    assert.equal(modelFor(ANTHROPIC, { env: { FORGE_MODEL: '' } }), null);
});

test('an unknown role is refused rather than returning undefined', () => {
    assert.throws(() => modelFor(ANTHROPIC, { role: 'reviewer', env: {} }),
        /is not a model role/);
    assert.throws(() => modelFor(ANTHROPIC, { role: '', env: {} }), /is not a model role/);
});

/* --------------------------------------------------- selecting a provider */

test('createProvider selects on the argument first, then the env', () => {
    const fromEnv = createProvider({ ...wiring, env: { FORGE_PROVIDER: 'anthropic' } });
    assert.equal(fromEnv.name, ANTHROPIC);

    /* The argument wins, because a user's stored key is a PER-RUN decision and
     * must beat the operator's default. */
    const explicit = createProvider({
        ...wiring, provider: 'anthropic', env: { FORGE_PROVIDER: 'openai' },
    });
    assert.equal(explicit.name, ANTHROPIC);

    /* Neither set is still a working provider. */
    assert.equal(createProvider({ ...wiring, env: {} }).name, ANTHROPIC);
});

test('a misspelled FORGE_PROVIDER stops the run', () => {
    assert.throws(
        () => createProvider({ ...wiring, env: { FORGE_PROVIDER: 'anthropik' } }),
        /is not a provider this knows/,
    );
});

test('both providers are selectable, and get their own model', () => {
    /*
     * This replaces a test that asserted openai was REFUSED by name, which was
     * true for exactly one commit and is the right thing to delete rather than
     * weaken: a test pinning a temporary state is a test that has to be
     * rewritten the moment the state changes.
     */
    const anthropic = createProvider({ ...wiring, provider: ANTHROPIC });
    assert.equal(anthropic.name, ANTHROPIC);

    const openai = createProvider({ ...wiring, provider: OPENAI, env: {} });
    assert.equal(openai.name, OPENAI);
    assert.equal(typeof openai.runAgent, 'function');

    /*
     * OpenAI has NO headless dimension -- forge owns the loop, so there is one
     * way to run it. The label says `openai` either way rather than borrowing
     * a name from the Anthropic pair.
     */
    assert.equal(openai.label, 'openai');
    assert.equal(createProvider({ ...wiring, provider: OPENAI, env: {}, headless: true }).label,
        'openai');

    /* And the two labels are distinguishable in a log, which is the whole
     * point of carrying one. */
    assert.notEqual(openai.label, anthropic.label);
});

test('the factory resolves the model, so a provider has no second opinion', () => {
    /*
     * createOpenaiProvider takes `model` and does not read the map: index.js
     * owns it. Two places honouring FORGE_MODEL is two places to honour it
     * differently, and the one that lost would be silent.
     */
    const source = readFileSync(
        fileURLToPath(new URL('../../forge/providers/openai.js', import.meta.url)), 'utf8');
    assert.ok(!source.includes("from './index.js'"),
        'openai.js imports the model map, which is a circular import');
    /* Substring, not a regex: a multi-line regex literal is the kind of
     * thing a patch script mangles, and it did once here. */
    assert.ok(source.includes('    model,'),
        'createOpenaiProvider no longer takes model as a parameter');
});

/* ------------------------------------------------ the Anthropic provider */

test('the label says which path ran, and comes from the provider', () => {
    /*
     * `runnerLabel` and `runClaude` used to be two sibling properties in
     * makeDeps, which is the shape of bug that makes a log say `agent-sdk`
     * over a run that went somewhere else. One object now supplies both.
     */
    assert.equal(createAnthropicProvider({ ...wiring, headless: true }).label, HEADLESS_LABEL);
    assert.equal(createAnthropicProvider({ ...wiring, headless: false }).label, SDK_LABEL);
    assert.equal(HEADLESS_LABEL, 'claude -p');
    assert.equal(SDK_LABEL, 'agent-sdk');

    for (const headless of [true, false]) {
        const provider = createProvider({ ...wiring, headless });
        assert.equal(typeof provider.runAgent, 'function');
        assert.equal(provider.name, ANTHROPIC);
        assert.equal(provider.label, headless ? HEADLESS_LABEL : SDK_LABEL);
    }
});

/*
 * THE PER-TARGET DIRECTORY, WHICH IS THE ONE ARGUMENT THAT MOVED.
 *
 * `templatesDir` on the headless path and `readRoots` on the SDK path are both
 * computed from the target, and Prompt 30's comment records why: a PS1 game's
 * shared engine is in templates-ps1/, so granting templates/ hands the agent
 * GRRLIB headers for a machine with no GRRLIB and withholds the one it needs.
 * Moving that arithmetic into another file is exactly how it would get lost, so
 * it is asserted here for every console rather than for the default one.
 */
test('every console gets ITS OWN template directory, on both paths', (t) => {
    /*
     * Driven for real: a stub runner records exactly what the provider passed,
     * for every console on both paths. The first version of this test computed
     * the expected directory and never called runAgent -- so it asserted
     * `templateRootFor` against itself and would have passed over a provider
     * that ignored `target` completely.
     */
    const seen = [];
    /* `asked` is the target the LOOP used, recorded separately from the call,
     * because the headless runner is deliberately not given one -- reading it
     * back off the recorded arguments is undefined there, which is the
     * behaviour being asserted rather than a bug. */
    let asked = null;
    const runners = {
        headless: (args) => { seen.push({ path: 'headless', asked, args }); return { ok: true }; },
        sdk: (args) => { seen.push({ path: 'sdk', asked, args }); return { ok: true }; },
    };

    for (const headless of [true, false]) {
        const provider = createAnthropicProvider({ ...wiring, headless, runners });
        for (const target of TARGETS) {
            asked = target;
            provider.runAgent({ cwd: `/games/g-${target}`, instructions: 'make it', target });
        }
    }

    assert.equal(seen.length, TARGETS.length * 2, 'the stub was not called once per console');

    for (const { path, asked: target, args } of seen) {
        const root = join('/repo', templateRootFor(target));
        if (path === 'headless') {
            /* --add-dir grants WRITE access to this directory, so the wrong
             * one hands the agent somebody else's engine. */
            assert.equal(args.templatesDir, root, `headless ${target}`);
            /* And this path is given NO target, readRoots or buildBudget:
             * Claude Code's own tools do the editing and forge's repair loop
             * does the compiling, so it needs none of them. */
            assert.equal(args.target, undefined, `headless ${target} was given a target`);
            assert.equal(args.readRoots, undefined);
            assert.equal(args.buildBudget, undefined);
        } else {
            /* READ-ONLY, and only `common` -- a sibling template is somebody
             * else's game and the repo root is not its business. */
            assert.deepEqual(args.readRoots, [join(root, 'common')], `sdk ${target}`);
            assert.equal(args.repoRoot, '/repo');
            /* The same number of compiles the headless path gets, so neither
             * path can out-iterate the other. */
            assert.equal(args.buildBudget, wiring.maxRepairAttempts + 1);
            /* target DOES reach this path, because the agent compiles
             * mid-session and has to compile for the right console. */
            assert.equal(args.target, target, `sdk ${target} lost its target`);
            /* It gets no templatesDir -- that is the headless path's grant. */
            assert.equal(args.templatesDir, undefined);
        }
        assert.equal(args.instructions, 'make it');
        assert.equal(args.cwd, `/games/g-${target}`);
    }

    /* And the directories really DIFFER per console, or every assertion above
     * would hold for a provider that returned one fixed path. */
    const headlessDirs = new Set(
        seen.filter((c) => c.path === 'headless').map((c) => c.args.templatesDir),
    );
    assert.ok(headlessDirs.size >= 7,
        `only ${headlessDirs.size} distinct template directories across ${TARGETS.length} consoles`);
    assert.ok(TARGETS.length >= 9, `only ${TARGETS.length} consoles`);
    t.diagnostic(`${headlessDirs.size} distinct template dirs over ${TARGETS.length} consoles`);
});
