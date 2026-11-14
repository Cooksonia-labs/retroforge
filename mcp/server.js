/*
 * server.js -- the only file in this package that touches a dependency.
 *
 * EVERYTHING THIRD-PARTY IS IMPORTED HERE AND LAZILY. `await import()`
 * inside a function, never a top-level `import` -- the arrangement
 * forge/agent-sdk.js and server/app.js already use, for the reason
 * .github/workflows/ci.yml states: "There is deliberately NO `npm install`
 * step: every dependency is imported lazily and the suite passes with no
 * node_modules at all". A static import at the top of this file would make
 * every test in test/mcp/ fail to load on CI, not skip -- a module graph
 * cannot be partially resolved.
 *
 * Confining it to one file is what keeps that cheap. mcp/tools.js,
 * mcp/api.js, mcp/config.js, mcp/confirm.js, mcp/download.js,
 * mcp/stream.js and mcp/catalog.js are all plain Node, so seven of the nine
 * test files run unskipped on a bare machine and only this wiring and the
 * end-to-end test are gated.
 *
 * WHY THE SCHEMAS ARE TRANSLATED RATHER THAN WRITTEN IN ZOD. The SDK's
 * `inputSchema` is typed `ZodRawShapeCompat | AnySchema`, and `AnySchema`
 * resolves to `z3.ZodTypeAny | z4.$ZodType` -- zod, or zod. Raw JSON Schema
 * is not accepted (the `@cfworker/json-schema` provider is for validating
 * tool OUTPUT on the client side and is not installed here). So zod is not
 * optional, and the choice is only about WHERE it appears. `toZod` is the
 * seam: thirty lines, in the file that already has the dependency loaded.
 *
 * NO `outputSchema` IS DECLARED, DELIBERATELY. The SDK validates
 * `structuredContent` against one when it exists and REJECTS THE WHOLE CALL
 * when they disagree -- so a second set of schemas would turn a field this
 * package renamed into a protocol error, in exchange for validating data it
 * built itself a few lines earlier. `structuredContent` is still sent; it is
 * simply not policed. See mcp/errors.js's ok().
 */

import { API_PREFIX, createClient } from './api.js';
import { confirmationSchema } from './confirm.js';
import { rootToPath } from './download.js';
import { note } from './errors.js';
import { TOOLS, runTool } from './tools.js';

/** What the model is told about this server as a whole. */
export const INSTRUCTIONS =
    'Retro Forge compiles games for nine classic consoles -- Wii, GameCube, '
    + 'PlayStation, Game Boy Advance, PSP, Mega Drive, Nintendo 64, Nintendo '
    + 'DS and Dreamcast. A forge is slow (5-25 minutes) and rate-limited per '
    + 'day, so start one, then poll get_build_log rather than starting '
    + 'another. Games are private until explicitly published, and publishing '
    + 'asks for confirmation first.';

/**
 * One plain input spec into the raw zod shape registerTool wants.
 *
 * Deliberately small: five field types, and a field that names an unknown
 * one throws at startup rather than registering a tool whose schema is
 * quietly wrong. Defaults are NOT expressed here -- the handlers in
 * tools.js carry them and the descriptions state them, and `.default()`
 * would be a second place for them to disagree.
 *
 * @param {object} input a tool's `input` object
 * @param {object} z the zod module
 */
export function toZod(input, z) {
    const shape = {};

    for (const [name, field] of Object.entries(input)) {
        let node;
        switch (field.type) {
            case 'string':
                node = z.string();
                if (typeof field.min === 'number') {
                    node = node.min(field.min);
                }
                break;
            case 'enum':
                node = z.enum(field.values);
                break;
            /*
             * A LIST of values from a closed set -- Prompt 46's `targets`.
             *
             * `.min(1)` because an empty array is not a choice: a game for no
             * consoles cannot be built, and the server refuses it anyway, so
             * the schema should say so where the model can read it rather than
             * let a round trip discover it.
             *
             * Deliberately NOT a comma-separated string, which is how the CLI
             * spells the same thing. A CLI has only strings; a tool schema can
             * say "array of enum" and have the client's own validation enforce
             * it, so the model cannot send "wii, gba" and be refused for the
             * space.
             */
            case 'enum_array':
                node = z.array(z.enum(field.values)).min(1);
                break;
            case 'boolean':
                node = z.boolean();
                break;
            case 'integer':
                node = z.number().int();
                if (typeof field.min === 'number') {
                    node = node.min(field.min);
                }
                if (typeof field.max === 'number') {
                    node = node.max(field.max);
                }
                break;
            default:
                throw new TypeError(
                    `${name}: "${field.type}" is not a field type toZod knows. `
                    + 'Add it here, or the tool ships a schema that does not '
                    + 'describe what its handler accepts.',
                );
        }

        if (field.describe) {
            node = node.describe(field.describe);
        }
        shape[name] = field.required === true ? node : node.optional();
    }

    return shape;
}

/**
 * Everything a tool handler is given, built fresh for each call.
 *
 * Fresh because client capabilities are not knowable until `initialize` has
 * happened, which is after this module is loaded and after the tools are
 * registered -- so whether elicitation is available is a question that can
 * only be answered at call time. The CACHES are not fresh: they hang off
 * the enclosing closure, so /api/me and roots/list are each asked once per
 * process rather than once per tool call.
 */
function makeContext({ mcp, client, cwd, caches, drainOptions }) {
    const capabilities = mcp.server.getClientCapabilities();

    return {
        client,
        cwd,
        drainOptions,

        /**
         * The token's scopes, or null if they could not be established.
         *
         * Null rather than `[]` on failure, and tools.js treats null as "do
         * not pre-judge". An empty array would mean "this token can do
         * nothing" and would refuse all three write tools locally because
         * one unrelated endpoint was unreachable.
         */
        async scopes() {
            if (caches.scopes === undefined) {
                try {
                    const me = await client.get(`${API_PREFIX}/me`,
                        { what: 'checking what this token may do' });
                    caches.scopes = Array.isArray(me?.scopes) ? me.scopes : null;
                } catch {
                    caches.scopes = null;
                }
            }
            return caches.scopes;
        },

        /**
         * The directories the user approved, or null if the client offers
         * none -- in which case download.js falls back to the working
         * directory.
         */
        async roots() {
            if (caches.roots === undefined) {
                caches.roots = null;
                if (capabilities?.roots) {
                    try {
                        const { roots } = await mcp.server.listRoots();
                        const paths = (roots ?? [])
                            .map((root) => rootToPath(root.uri))
                            .filter((path) => path !== null);
                        caches.roots = paths.length > 0 ? paths : null;
                    } catch {
                        /* An advertised capability that errors is the
                         * client's problem; falling back to cwd is strictly
                         * safer than widening. */
                        caches.roots = null;
                    }
                }
            }
            return caches.roots;
        },

        /*
         * Null unless the client said it can show a form. The SDK THROWS
         * `CapabilityNotSupported` rather than degrading, so this is never
         * attempted on a client that did not advertise it -- and host
         * support is new enough that most will not.
         */
        elicit: capabilities?.elicitation
            ? async (detail) => {
                const answer = await mcp.server.elicitInput({
                    mode: 'form',
                    message: `Publish "${detail.slug}"? It is ${detail.from} now; `
                        + `afterwards ${detail.afterwards}.`,
                    /* Built by confirm.js rather than written out here, so
                     * the form a person sees and the requirement a
                     * text-only client gets cannot describe different
                     * changes -- and so the schema's spec constraints are
                     * asserted in one place. */
                    requestedSchema: confirmationSchema({
                        slug: detail.slug,
                        current: detail.from,
                        wanted: detail.to,
                    }),
                });
                /* `decline` and `cancel` are both "no". They are kept
                 * distinct in the spec because they mean different things to
                 * a person -- deliberate versus dismissed -- but neither is
                 * permission to publish. */
                return answer.action === 'accept' && answer.content?.confirm === true;
            }
            : null,
    };
}

/**
 * Builds the server and registers the six tools.
 *
 * Does not connect it: `connect` is the bin's job, so a test can drive this
 * over an in-memory transport without a child process.
 *
 * @param {{base: string, token: string, version: string, cwd?: string,
 *          fetchImpl?: Function, drainOptions?: object}} options
 */
export async function createServer({
    base,
    token,
    version,
    cwd = process.cwd(),
    fetchImpl = globalThis.fetch,
    drainOptions = undefined,
}) {
    const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js');
    const z = await import('zod');

    const mcp = new McpServer(
        { name: 'retro-forge', version },
        { instructions: INSTRUCTIONS },
    );

    const client = createClient({ base, token, fetchImpl });
    const caches = {};

    for (const tool of TOOLS) {
        mcp.registerTool(tool.name, {
            title: tool.title,
            description: tool.description,
            inputSchema: toZod(tool.input, z),
            annotations: { title: tool.title, ...tool.annotations },
        }, async (args) => runTool(
            tool,
            args,
            makeContext({ mcp, client, cwd, caches, drainOptions }),
        ));
    }

    return mcp;
}

/**
 * Connects a built server to this process's stdin and stdout.
 *
 * SEPARATE FROM createServer BECAUSE STDOUT IS THE WIRE. Once this is
 * called, anything written to stdout by anything in this process corrupts
 * the JSON-RPC stream and the client disconnects with a parse error naming
 * none of it. Keeping the transport out of createServer means a test can
 * build and drive the whole server without ever putting the process into
 * that state.
 */
export async function connectStdio(mcp) {
    const { StdioServerTransport } = await import('@modelcontextprotocol/sdk/server/stdio.js');
    const transport = new StdioServerTransport();
    await mcp.connect(transport);
    return transport;
}

/** A one-line banner on stderr, so "which credential is this" is never a guess. */
export function banner({ base, from, version }) {
    note(`v${version} ready -- ${base}, token from ${from === 'env' ? '$FORGE_TOKEN' : '~/.forge/config.json'}`);
}
