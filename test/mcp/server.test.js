/*
 * mcp/server.js -- the SDK wiring, and the schemas it generates.
 *
 * ONE OF THE TWO FILES HERE THAT NEEDS node_modules, and it is kept small
 * on purpose. CI runs `make test` with no install, so anything gated here
 * is covered nowhere on that machine -- which is why tools.js, api.js,
 * confirm.js, download.js, stream.js, config.js and catalog.js are all
 * plain Node and tested unskipped. What is left is genuinely untestable
 * without the SDK: that the plain input specs become zod schemas the SDK
 * accepts, and that a real MCP client can list and call the result.
 *
 * THE SKIP NAMES ITS REASON rather than being a bare boolean. A
 * dependency-gated skip is how a suite reports green while covering
 * nothing, so the run must be read for its SKIPPED count and the count
 * must be explicable -- "2 skipped, both saying the SDK is absent" is a
 * fact somebody can check, where "2 skipped" is not.
 *
 * toZod ITSELF IS TESTED IN BOTH WORLDS. Its SHAPE -- which fields exist,
 * which are required, what a bad type does -- is asserted against the tool
 * specs with no zod at all, because that half is plain data. Only the
 * actual zod construction is gated.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { INSTRUCTIONS, toZod } from '../../mcp/server.js';
import { TOOLS, toolNamed } from '../../mcp/tools.js';

let zod = null;
let sdk = null;
try {
    zod = await import('zod');
    sdk = {
        Client: (await import('@modelcontextprotocol/sdk/client/index.js')).Client,
        InMemoryTransport: (await import('@modelcontextprotocol/sdk/inMemory.js')).InMemoryTransport,
    };
} catch {
    /* Left null. See the header: the skip below names this. */
}

const NEEDS_SDK = sdk && zod
    ? false
    : 'the MCP SDK and zod are not installed. CI runs with no node_modules by '
        + 'design; run `npm install` at the repo root to exercise this file.';

/* -------------------------------------------- the specs, with no zod at all */

test('every tool input field has a type toZod knows and a description', () => {
    /*
     * Ungated, because this is the half that is plain data -- and it is
     * the half that rots. A field added with a typo'd type would throw at
     * STARTUP, which an MCP client reports as "server failed to start"
     * with no further detail, so catching it here is worth a test that
     * never touches zod.
     */
    /*
     * HAND-WRITTEN ON PURPOSE, and it earns the maintenance. Deriving it from
     * toZod's own switch would make the test agree with the code by
     * construction and assert nothing; this way, adding a type to toZod
     * without adding it here fails -- which is what happened when Prompt 46
     * added `enum_array`, and is the reminder that a new type also needs the
     * per-type checks below.
     */
    const known = new Set(['string', 'enum', 'boolean', 'integer', 'enum_array']);
    let fields = 0;

    for (const tool of TOOLS) {
        for (const [name, field] of Object.entries(tool.input)) {
            fields += 1;
            assert.ok(known.has(field.type),
                `${tool.name}.${name}: "${field.type}" is not a type toZod knows`);
            assert.ok(typeof field.describe === 'string' && field.describe.length > 10,
                `${tool.name}.${name}: a parameter with no description is one the `
                + 'model has to guess at');
            if (field.type === 'enum' || field.type === 'enum_array') {
                assert.ok(Array.isArray(field.values) && field.values.length > 0,
                    `${tool.name}.${name}: an enum with no values`);
            }
        }
    }

    assert.ok(fields >= 10, `only ${fields} fields were checked -- the scan is broken`);
});

test('exactly one field on each writing tool is the one that must be given', () => {
    /* A required field that became optional would let a model call
     * forge_game with no prompt and get a 400 it cannot interpret. */
    assert.deepEqual(
        Object.entries(toolNamed('forge_game').input)
            .filter(([, field]) => field.required).map(([name]) => name),
        ['prompt'],
    );
    assert.deepEqual(
        Object.entries(toolNamed('build_repo').input)
            .filter(([, field]) => field.required).map(([name]) => name),
        ['repo'],
    );
});

test('the instructions tell a model the two things it keeps getting wrong', () => {
    /* The highest-leverage string in the spec: it lands in the system
     * prompt. Slowness and the per-day limit are what stop a model
     * starting a second forge when the first looks stuck. */
    assert.match(INSTRUCTIONS, /5-25 minutes/);
    assert.match(INSTRUCTIONS, /poll get_build_log/);
    assert.match(INSTRUCTIONS, /private until/);
});

/* --------------------------------------------------- the translation itself */

test('toZod builds a schema with the right optionality', { skip: NEEDS_SDK }, () => {
    const shape = toZod({
        needed: { type: 'string', required: true, describe: 'a thing' },
        spare: { type: 'string', describe: 'another' },
    }, zod);

    const object = zod.z.object(shape);
    assert.equal(object.safeParse({ needed: 'x' }).success, true);
    assert.equal(object.safeParse({}).success, false,
        'a required field must be required');
    assert.equal(object.safeParse({ needed: 'x', spare: 'y' }).success, true);
});

test('toZod enforces enums and integer bounds', { skip: NEEDS_SDK }, () => {
    const shape = toZod({
        level: { type: 'enum', values: ['a', 'b'], required: true, describe: 'pick one' },
        count: { type: 'integer', min: 1, max: 10, describe: 'how many' },
    }, zod);
    const object = zod.z.object(shape);

    assert.equal(object.safeParse({ level: 'a' }).success, true);
    assert.equal(object.safeParse({ level: 'c' }).success, false, 'an enum must bite');
    assert.equal(object.safeParse({ level: 'a', count: 11 }).success, false, 'max must bite');
    assert.equal(object.safeParse({ level: 'a', count: 0 }).success, false, 'min must bite');
    assert.equal(object.safeParse({ level: 'a', count: 1.5 }).success, false, 'int must bite');
});

test('toZod refuses a field type it does not know', { skip: NEEDS_SDK }, () => {
    /*
     * Loudly, at startup, rather than registering a tool whose advertised
     * schema does not describe what its handler accepts -- which would
     * show up as a model repeatedly sending arguments the tool ignores.
     */
    assert.throws(() => toZod({ x: { type: 'date', describe: 'when' } }, zod), TypeError);
});

/* ------------------------------------------ a real client, over the real SDK */

/** Builds the server and a client joined by an in-memory pipe. */
async function connected({ routes = {}, scopes = ['forge', 'build', 'publish'] } = {}) {
    const { createServer } = await import('../../mcp/server.js');

    const fetchImpl = async (url, init = {}) => {
        const { pathname } = new URL(url);
        const body = (status, payload) => new Response(JSON.stringify(payload), {
            status, headers: { 'content-type': 'application/json' },
        });
        if (pathname === '/api/me') {
            return body(200, { user: 'x', via: 'token', scopes });
        }
        const route = routes[`${init.method ?? 'GET'} ${pathname}`];
        return route ? body(route[0], route[1]) : body(404, { error: 'no such endpoint' });
    };

    const mcp = await createServer({
        base: 'http://forge.test', token: 'rf_pat_x', version: '0.0.0', fetchImpl,
    });
    const [clientSide, serverSide] = sdk.InMemoryTransport.createLinkedPair();
    const client = new sdk.Client({ name: 'test', version: '0' });
    await Promise.all([mcp.connect(serverSide), client.connect(clientSide)]);

    test.after(async () => {
        await client.close();
        await mcp.close();
    });
    return client;
}

test('a real client lists all six tools with complete schemas', { skip: NEEDS_SDK }, async () => {
    const client = await connected();
    const { tools } = await client.listTools();

    assert.deepEqual(tools.map((tool) => tool.name).sort(),
        TOOLS.map((tool) => tool.name).sort());

    for (const tool of tools) {
        assert.equal(tool.inputSchema.type, 'object', tool.name);
        assert.ok(tool.description.length > 120, tool.name);
        /* The annotations a host uses to decide whether to auto-approve. */
        assert.equal(typeof tool.annotations.readOnlyHint, 'boolean', tool.name);
        assert.ok(tool.annotations.title, tool.name);
    }
});

test('the advertised schema matches what the handler requires', { skip: NEEDS_SDK }, async () => {
    const client = await connected();
    const { tools } = await client.listTools();
    const forge = tools.find((tool) => tool.name === 'forge_game');

    assert.deepEqual(forge.inputSchema.required, ['prompt']);
    assert.deepEqual(Object.keys(forge.inputSchema.properties).sort(),
        ['prompt', 'targets', 'template', 'visibility']);
    /*
     * AN ARRAY OF THE ENUM since Prompt 46, and both halves are asserted
     * because either alone would pass something wrong. `type: 'array'` with
     * no `items.enum` would let a model send ["snes"]; an enum with no array
     * wrapper would refuse a second console. The minItems is the third: an
     * empty list is not a choice, and the server refuses it anyway, so the
     * schema should say so where the model can read it rather than let a
     * round trip discover it.
     */
    const { targets } = forge.inputSchema.properties;
    assert.equal(targets.type, 'array');
    assert.equal(targets.items.enum.length, 9,
        'a model must pick from the nine consoles rather than inventing "snes"');
    assert.equal(targets.minItems, 1);
});

test('a tool with no arguments still advertises an object schema', { skip: NEEDS_SDK }, async () => {
    /*
     * An empty raw shape and `undefined` are different things to the SDK:
     * the latter changes the handler's arity. Getting this wrong would
     * make list_templates receive the request-extra object as its args.
     */
    const client = await connected();
    const { tools } = await client.listTools();
    const list = tools.find((tool) => tool.name === 'list_templates');

    assert.equal(list.inputSchema.type, 'object');
    assert.deepEqual(list.inputSchema.properties, {});
});

test('a real call returns both text and structured content', { skip: NEEDS_SDK }, async () => {
    const client = await connected();
    const result = await client.callTool({ name: 'list_templates', arguments: {} });

    assert.equal(result.isError ?? false, false);
    /* Both halves: the text is what every client reads and what the model
     * sees, the structured copy is for clients that use it. */
    assert.ok(result.content[0].text.length > 0);
    assert.equal(result.structuredContent.targets.length, 9);
});

test('the SDK rejects arguments the schema forbids, before the handler', { skip: NEEDS_SDK }, async () => {
    /*
     * The schema is the first line of defence and this proves it is wired,
     * not merely generated: a target of "snes" must never reach the
     * handler or the server.
     */
    const client = await connected();
    const result = await client.callTool({
        name: 'forge_game', arguments: { prompt: 'p', target: 'snes' },
    });

    assert.equal(result.isError, true);
});

test('a refusal comes back as a tool error, not a protocol error', { skip: NEEDS_SDK }, async () => {
    /*
     * The distinction that keeps a model using the other five tools. A
     * throw through the SDK says "this server is broken"; an isError
     * result says "that request was wrong, here is what to do".
     */
    const client = await connected({ scopes: ['build'] });
    const result = await client.callTool({
        name: 'forge_game', arguments: { prompt: 'p' },
    });

    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /does not carry the "forge" scope/);
});
