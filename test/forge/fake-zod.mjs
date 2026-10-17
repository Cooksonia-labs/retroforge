/*
 * A stand-in for zod, so the SDK path's tests need no npm install.
 *
 * It only has to be chainable and inspectable: forge uses `z.string()`,
 * `.optional()` and `.describe()` and nothing else, and the real schema
 * conversion is the SDK's job rather than forge's.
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
};

export default { z };
