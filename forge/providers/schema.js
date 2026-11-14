/*
 * schema.js -- forge's tools as plain JSON Schema.
 *
 * The Anthropic agent SDK wants a Zod raw shape (`sdk.d.ts:9905` documents no
 * JSON-Schema form, which is why this repo has zod at all). OpenAI's Responses
 * API wants the opposite: `{type: 'function', name, description, parameters}`
 * where `parameters` is **plain JSON Schema**. Same tools, two wire formats.
 *
 * THE SHAPES ARE NOT WRITTEN TWICE, AND THAT IS THE WHOLE POINT OF THIS FILE.
 *
 * `agent-sdk.js`'s `toolSchemas(z, {describe})` already takes the zod namespace
 * as a PARAMETER. So this module does not re-describe the tools -- it passes a
 * `z` that builds JSON Schema instead, and calls that same function. One table,
 * two renderers. A second hand-written table would be two places to be wrong in
 * the same way, and the argument descriptions are prose a model reads: they
 * would drift silently and nothing would go red.
 *
 * It also means `describe.extra(z)` works for free. The studio pipeline's
 * `acceptance_met` is spread in from its own contract (`tools.js:150`), so the
 * field the schema declares and the field the handler reads stay one string in
 * one place -- here as well as on the SDK path.
 *
 * THE SHIM FAILS LOUDLY ON ANYTHING IT DOES NOT KNOW, which is the lesson
 * `test/forge/fake-zod.mjs` records from being bitten twice: "when request_art
 * added `z.enum`/`z.number` every test failed loudly, and again in Prompt 34 for
 * `z.boolean` -- which is the right shape of failure." A permissive Proxy would
 * answer any method with `{}` and quietly emit a schema missing a field, so a
 * tool argument would stop reaching the model with nothing to show for it. An
 * unknown method throws and names itself.
 *
 * No dependency: unlike the zod path this is testable with nothing installed,
 * which is what CI runs.
 */

import { DESCRIBE_GAME, TOOL_DESCRIPTIONS, TOOL_NAMES } from '../tools.js';
import { toolSchemas } from '../agent-sdk.js';

/** Thrown when the shim meets a zod feature it cannot render. */
export class SchemaError extends Error {}

/**
 * One JSON Schema node, with zod's chainable surface.
 *
 * `.optional()` does not belong on the node in JSON Schema -- optionality is
 * expressed by ABSENCE from the parent's `required` array -- so it is recorded
 * as a flag here and read by `objectSchema` below. That asymmetry is the one
 * real difference between the two formats, and it is handled in exactly one
 * place.
 */
function node(schema) {
    const self = {
        /* Read by objectSchema, stripped before the schema is emitted. */
        __optional: false,
        __schema: schema,
        describe(text) {
            self.__schema = { ...self.__schema, description: text };
            return self;
        },
        optional() {
            self.__optional = true;
            return self;
        },
    };
    return self;
}

/**
 * A `z` that renders JSON Schema.
 *
 * Deliberately NOT a Proxy. Every method is written out, and anything else
 * throws -- see the header.
 */
export const jsonSchemaZ = Object.freeze({
    string: () => node({ type: 'string' }),
    number: () => node({ type: 'number' }),
    boolean: () => node({ type: 'boolean' }),
    enum: (values) => {
        if (!Array.isArray(values) || values.length === 0) {
            throw new SchemaError('z.enum() needs a non-empty array of values');
        }
        return node({ type: 'string', enum: [...values] });
    },
    /*
     * Named refusals for the shapes forge does not use yet. Without these,
     * `jsonSchemaZ.object` is simply `undefined` and the call site dies with
     * "is not a function" -- true, but saying nothing about what to do.
     */
    object: () => {
        throw new SchemaError(
            'z.object() is not rendered here. forge\'s tools are flat argument maps; '
            + 'if one needs a nested object, teach this shim and OpenAI\'s strict mode '
            + 'about it together.',
        );
    },
    array: () => {
        throw new SchemaError(
            'z.array() is not rendered here. Add it to forge/providers/schema.js when a '
            + 'tool needs one -- and check OpenAI\'s strict mode accepts the result.',
        );
    },
});

/**
 * A raw shape (name -> node) as a JSON Schema object.
 *
 * `additionalProperties: false` and a complete `required` list are what stop a
 * model inventing an argument the handler then ignores.
 */
export function objectSchema(shape) {
    const properties = {};
    const required = [];

    for (const [name, value] of Object.entries(shape)) {
        if (!value || typeof value !== 'object' || !('__schema' in value)) {
            throw new SchemaError(
                `the shape for "${name}" is not a schema node -- `
                + 'was it built with something other than jsonSchemaZ?',
            );
        }
        properties[name] = value.__schema;
        if (!value.__optional) {
            required.push(name);
        }
    }

    return {
        type: 'object',
        properties,
        required,
        additionalProperties: false,
    };
}

/**
 * forge's tools, as OpenAI function tools.
 *
 * `strict` is deliberately NOT set here. Strict mode requires every property to
 * appear in `required`, which `list_files`'s optional `path` violates by
 * design -- so the provider decides per tool rather than this module deciding
 * for it and being quietly wrong for one.
 *
 * @param {{toolNames?: string[], describe?: object}} input
 * @returns {Array<{type: 'function', name: string, description: string, parameters: object}>}
 */
export function functionTools({ toolNames = TOOL_NAMES, describe = DESCRIBE_GAME } = {}) {
    const shapes = toolSchemas(jsonSchemaZ, { describe });

    return toolNames.map((name) => {
        if (!(name in shapes)) {
            throw new SchemaError(
                `there is no schema for the tool "${name}". forge/agent-sdk.js's `
                + 'toolSchemas and forge/tools.js\'s TOOL_NAMES have drifted apart.',
            );
        }
        if (!TOOL_DESCRIPTIONS[name]) {
            throw new SchemaError(`the tool "${name}" has no description`);
        }
        return {
            type: 'function',
            name,
            description: TOOL_DESCRIPTIONS[name],
            parameters: objectSchema(shapes[name]),
        };
    });
}
