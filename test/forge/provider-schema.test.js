/*
 * forge/providers/schema.js -- forge's tools as plain JSON Schema.
 *
 * The claim this file has to defend is not "the JSON is well formed". It is
 * **the two renderings describe the same tools**: OpenAI gets JSON Schema,
 * the Anthropic SDK gets a zod raw shape, and both come out of one
 * `toolSchemas()` table. A field that reaches one model and not the other is a
 * tool argument that silently stops working for half the users, with nothing
 * red to show for it.
 *
 * So the load-bearing test is the CROSS-RENDER (`the two renderings agree,
 * field for field`), which drives `toolSchemas` twice -- once with the shim,
 * once with real zod -- and compares the field sets. It skips honestly when zod
 * is absent, because CI runs with nothing installed; the field-level
 * assertions below it do not skip and cover most of the same ground.
 *
 * `{skip: reason ?? false}`, never `{skip: null}`: in Node 24 a null SKIPS,
 * which silently disabled a done-when once already.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    SchemaError,
    functionTools,
    jsonSchemaZ,
    objectSchema,
} from '../../forge/providers/schema.js';
import { toolSchemas } from '../../forge/agent-sdk.js';
import {
    DESCRIBE_GAME,
    DESCRIBE_MILESTONE,
    NOTE_KINDS,
    STUDIO_TOOL_NAMES,
    TOOL_DESCRIPTIONS,
    TOOL_NAMES,
} from '../../forge/tools.js';

/** Real zod, or why it is not here. */
const zodState = await (async () => {
    try {
        const mod = await import('zod');
        return { z: mod?.z ?? mod, missing: null };
    } catch (cause) {
        return { z: null, missing: `zod is not installed: ${cause.message}` };
    }
})();

/* ---------------------------------------------------- the tools, as a set */

test('every tool forge has gets a function definition, and only those', () => {
    const tools = functionTools();
    assert.deepEqual(tools.map((tool) => tool.name), [...TOOL_NAMES]);
    /* Not vacuous: TOOL_NAMES is not empty and this is not an empty list. */
    assert.ok(tools.length >= 6, `only ${tools.length} tools`);

    for (const tool of tools) {
        assert.equal(tool.type, 'function');
        /* The description is forge's own, not re-typed here. A copy would
         * drift from the one the SDK path sends and nothing would notice. */
        assert.equal(tool.description, TOOL_DESCRIPTIONS[tool.name]);
        assert.ok(tool.description.length > 20, `${tool.name} has a stub description`);
        assert.equal(tool.parameters.type, 'object');
        assert.equal(tool.parameters.additionalProperties, false,
            `${tool.name} would let a model invent an argument`);
        assert.ok(Array.isArray(tool.parameters.required));
    }
});

test('a tool with no schema is a named refusal, not a silent gap', () => {
    assert.throws(() => functionTools({ toolNames: ['no_such_tool'] }), (error) => {
        assert.ok(error instanceof SchemaError);
        assert.match(error.message, /no schema for the tool "no_such_tool"/);
        assert.match(error.message, /have drifted apart/);
        return true;
    });
});

/* ------------------------------------------------- the one real asymmetry */

test('optional means ABSENT from required, not nullable', () => {
    /*
     * The only genuine difference between the two formats. zod puts
     * optionality on the node (`.optional()`); JSON Schema expresses it by
     * leaving the name out of the parent's `required` array. Getting this
     * backwards makes `list_files` demand a path it is designed not to need.
     */
    const tools = functionTools();
    const listFiles = tools.find((tool) => tool.name === 'list_files');
    assert.ok('path' in listFiles.parameters.properties);
    assert.deepEqual(listFiles.parameters.required, []);

    /* And the control: a REQUIRED argument really is listed. */
    const writeFile = tools.find((tool) => tool.name === 'write_file');
    assert.deepEqual(writeFile.parameters.required.sort(), ['content', 'path']);
});

test('a tool with no arguments is an empty object, not a missing one', () => {
    /* `run_build` takes nothing on purpose -- forge decides what to build. A
     * missing `parameters` would be rejected by the API; `{}` would allow any
     * argument at all. */
    const runBuild = functionTools().find((tool) => tool.name === 'run_build');
    assert.deepEqual(runBuild.parameters, {
        type: 'object', properties: {}, required: [], additionalProperties: false,
    });
});

test('a closed set stays closed -- every enum keeps its values', () => {
    /*
     * A dropped `enum` renders as a bare `{type: 'string'}`, which reads as
     * valid JSON Schema and lets a model send any string at all. That survived
     * this file's first version: the cross-render compares field NAMES and
     * optionality, and nothing looked at the values.
     *
     * `record_note.kind` is checked against `NOTE_KINDS` from forge/tools.js --
     * an independent source, so this is a cross-module agreement and not the
     * schema being compared with itself.
     */
    const studio = functionTools({
        toolNames: STUDIO_TOOL_NAMES, describe: DESCRIBE_MILESTONE,
    });
    const noteKind = studio.find((tool) => tool.name === 'record_note')
        .parameters.properties.kind;
    assert.deepEqual(noteKind.enum, [...NOTE_KINDS],
        'the schema and forge/tools.js disagree about the note kinds');

    /* request_art's `kind` picks the drawing routine, so a value outside the
     * set is a sprite of the wrong shape rather than an error. */
    const artKind = functionTools().find((tool) => tool.name === 'request_art')
        .parameters.properties.kind;
    assert.deepEqual(artKind.enum, ['creature', 'ship', 'hazard', 'prop', 'tile']);

    /* And no enum anywhere is empty -- the generic form of the same bug. */
    for (const describe of [DESCRIBE_GAME, DESCRIBE_MILESTONE]) {
        const names = describe === DESCRIBE_GAME ? TOOL_NAMES : STUDIO_TOOL_NAMES;
        for (const tool of functionTools({ toolNames: names, describe })) {
            for (const [field, node] of Object.entries(tool.parameters.properties)) {
                if ('enum' in node) {
                    assert.ok(Array.isArray(node.enum) && node.enum.length > 0,
                        `${tool.name}.${field} has an empty enum`);
                }
            }
        }
    }
});

/* ----------------------------------------- the pipeline's own extra field */

test('the studio pipeline\'s acceptance verdict is rendered too', () => {
    /*
     * `done`'s extra arguments are spread in from the pipeline's `describe`
     * contract, so this is the test that the shim did not quietly drop
     * `describe.extra(z)`. If it had, the studio agent would be asked for a
     * verdict by the prompt and given no field to put it in -- and
     * `forge/tools.js`'s handler REQUIRES it, so every studio run would fail
     * on the last tool call.
     */
    const studio = functionTools({
        toolNames: STUDIO_TOOL_NAMES, describe: DESCRIBE_MILESTONE,
    });
    const done = studio.find((tool) => tool.name === 'done');
    assert.deepEqual(Object.keys(done.parameters.properties).sort(),
        ['acceptance_met', 'description']);
    assert.equal(done.parameters.properties.acceptance_met.type, 'boolean');
    assert.ok(done.parameters.required.includes('acceptance_met'));

    /* `record_note` is on the studio set and NOT the game set. */
    assert.ok(studio.some((tool) => tool.name === 'record_note'));
    assert.ok(!functionTools().some((tool) => tool.name === 'record_note'));

    /* And the game pipeline does NOT get the verdict field -- an argument
     * nothing reads is one a model fills in and is ignored on. */
    const gameDone = functionTools().find((tool) => tool.name === 'done');
    assert.deepEqual(Object.keys(gameDone.parameters.properties), ['description']);
});

/* ------------------------------------------------- the shim fails loudly */

test('a zod feature the shim cannot render THROWS, naming itself', () => {
    /*
     * `test/forge/fake-zod.mjs` records being bitten twice by the opposite
     * choice -- a permissive stand-in answers any method and emits a schema
     * missing a field, so a tool argument stops reaching the model with
     * nothing to show for it. These refusals are the right shape of failure.
     */
    assert.throws(() => jsonSchemaZ.object(), (error) => {
        assert.ok(error instanceof SchemaError);
        assert.match(error.message, /z\.object\(\) is not rendered here/);
        return true;
    });
    assert.throws(() => jsonSchemaZ.array(), /z\.array\(\) is not rendered here/);
    assert.throws(() => jsonSchemaZ.enum([]), /non-empty array/);
    assert.throws(() => jsonSchemaZ.enum('creature'), /non-empty array/);

    /* Anything not written out at all is undefined rather than permissive --
     * a Proxy would have answered. */
    assert.equal(jsonSchemaZ.record, undefined);
    assert.equal(jsonSchemaZ.any, undefined);
    /* And it cannot be taught one by accident. */
    assert.ok(Object.isFrozen(jsonSchemaZ));
});

test('objectSchema refuses a shape built with the wrong z', () => {
    assert.throws(() => objectSchema({ path: 'just a string' }), (error) => {
        assert.match(error.message, /not a schema node/);
        assert.match(error.message, /jsonSchemaZ/);
        return true;
    });
    assert.throws(() => objectSchema({ path: null }), /not a schema node/);
});

test('describe() and optional() chain in either order', () => {
    const a = objectSchema({ x: jsonSchemaZ.string().describe('hi').optional() });
    const b = objectSchema({ x: jsonSchemaZ.string().optional().describe('hi') });
    assert.deepEqual(a, b);
    assert.equal(a.properties.x.description, 'hi');
    assert.deepEqual(a.required, []);
});

/* ------------------------------------- THE CROSS-RENDER: the real claim */

test('the two renderings agree, field for field',
    { skip: zodState.missing ?? false }, () => {
        /*
         * Drives the SAME `toolSchemas()` twice -- once through the shim, once
         * through real zod -- and compares what each produced. This is the
         * assertion that makes "one table, two renderers" true rather than
         * intended: a field the shim drops, or an optionality it inverts, is a
         * tool argument that works for Anthropic users and not for OpenAI
         * ones, with nothing red anywhere.
         */
        const { z } = zodState;

        for (const describe of [DESCRIBE_GAME, DESCRIBE_MILESTONE]) {
            const mine = toolSchemas(jsonSchemaZ, { describe });
            const theirs = toolSchemas(z, { describe });

            assert.deepEqual(Object.keys(mine).sort(), Object.keys(theirs).sort(),
                'the two renderings cover different tools');

            for (const [tool, shape] of Object.entries(theirs)) {
                assert.deepEqual(
                    Object.keys(mine[tool]).sort(),
                    Object.keys(shape).sort(),
                    `${tool} has different arguments in the two renderings`,
                );

                /* And optionality agrees, read from each format's own home:
                 * zod's `isOptional()` against absence from `required`. */
                const required = objectSchema(mine[tool]).required;
                for (const [field, node] of Object.entries(shape)) {
                    const zodOptional = typeof node.isOptional === 'function'
                        ? node.isOptional()
                        : null;
                    if (zodOptional !== null) {
                        assert.equal(required.includes(field), !zodOptional,
                            `${tool}.${field}: zod says optional=${zodOptional}, `
                            + `JSON Schema says required=${required.includes(field)}`);
                    }
                }
            }
        }
    });

test('the cross-render is not silently skipped where zod is installed', () => {
    /*
     * The guard the FAT32 done-when needed: on a machine with zod, a skip here
     * is a failure, because the cross-render is the only test that can see a
     * dropped field. `{skip: null}` SKIPS in Node 24, so the value handed to
     * node:test is asserted too.
     */
    if (zodState.z) {
        assert.equal(zodState.missing, null);
        assert.notEqual(zodState.missing ?? false, null, '{skip: null} skips in Node 24');
    } else {
        assert.equal(typeof zodState.missing, 'string');
        assert.match(zodState.missing, /zod is not installed/);
    }
});
