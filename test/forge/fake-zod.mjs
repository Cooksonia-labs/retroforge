/*
 * A stand-in for zod, so the SDK path's tests need no npm install.
 *
 * It only has to be chainable and inspectable: forge uses `z.string()`,
 * `z.number()`, `z.enum()`, `.optional()` and `.describe()` and nothing else,
 * and the real schema conversion is the SDK's job rather than forge's.
 *
 * It must keep up with what forge actually calls. When request_art added
 * `z.enum` and `z.number`, every SDK test failed with "z.enum is not a
 * function" -- which is the fake doing its job loudly rather than quietly
 * accepting a schema the real library would have rejected.
 *
 * THIS FAKE IS BLIND TO ONE REAL FAILURE, on purpose, and the blindness is
 * covered elsewhere: a schema the SDK cannot convert to JSON Schema is dropped
 * from the tool list with nothing but a process warning. A fake zod can never
 * see that. agent-sdk.test.js has a test that runs the REAL zod and the REAL
 * createSdkMcpServer and counts the surviving tools, skipped with a reason when
 * the packages are not installed -- so the machine that has them checks it and
 * CI does not pretend to.
 */

function node(type, meta = {}) {
    return {
        __fake: type,
        ...meta,
        optional() {
            return node(type, { ...meta, isOptional: true });
        },
        describe(description) {
            return node(type, { ...meta, description });
        },
    };
}

export const z = {
    string: () => node('string'),
    number: () => node('number'),
    /* The values are kept so a test can assert what the agent may choose
     * from -- the point of an enum here is that the model cannot invent a
     * sixth kind of sprite. */
    enum: (values) => node('enum', { values: [...values] }),
};

export default { z };
