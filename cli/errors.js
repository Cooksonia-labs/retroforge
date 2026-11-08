/*
 * errors.js -- what the CLI says when it stops, and what it exits with.
 *
 * forge/cli.js's convention, kept deliberately: a class whose name ends in
 * `Error`, a message that is one line of English, and an `exitCode` that is
 * part of the answer rather than a generic 1. `forge perf` already treats its
 * exit code as a verdict, and a script driving this should not have to parse
 * prose to tell "your token was revoked" from "the build failed".
 *
 * THE CODES, and why these four:
 *
 *   0  it worked
 *   1  something went wrong -- a bad flag, a server that said no, a file
 *      that would not write
 *   2  this terminal is not connected, or no longer is. `forge login` is
 *      the fix, and a wrapper script can branch on it to say so.
 *   3  the FORGE or BUILD failed on the server. The request was fine and the
 *      credential was fine; the game did not come out. A different fact from
 *      1 and the one a CI job cares about.
 *
 * Nothing here imports anything. See cli/README-less note in cli/forge.js:
 * every module under cli/ uses Node builtins and its own siblings only, so
 * the published package is self-contained and its tests run on bare Node.
 */

export const EXIT_OK = 0;
export const EXIT_FAILED = 1;
export const EXIT_NOT_CONNECTED = 2;
export const EXIT_BUILD_FAILED = 3;

export class CliError extends Error {
    /**
     * @param {string} message one line, no stack, aimed at a person
     * @param {{exitCode?: number, code?: string|null}} options
     */
    constructor(message, { exitCode = EXIT_FAILED, code = null } = {}) {
        super(message);
        this.name = 'CliError';
        this.exitCode = exitCode;
        /* The server's machine-readable code, when there was one. Printed in
         * parentheses so the sentence stays readable and a script still has
         * something stable to match -- which is what Prompt 36's done-when
         * means by "a named error". */
        this.code = code;
    }
}

/** Not connected, or not any more. Exit 2, so a script can branch on it. */
export const notConnected = (message, code = null) => new CliError(message, {
    exitCode: EXIT_NOT_CONNECTED,
    code,
});

/** The run failed on the server. Exit 3. */
export const buildFailed = (message, code = null) => new CliError(message, {
    exitCode: EXIT_BUILD_FAILED,
    code,
});

/**
 * How a CliError is printed.
 *
 * `forge: ` prefixed, like forge/cli.js, so a line in a log says which
 * program produced it. The code is appended rather than substituted, because
 * the sentence is for the person and the code is for the script.
 */
export function formatError(error) {
    const code = error?.code ? ` (${error.code})` : '';
    return `forge: ${error?.message ?? String(error)}${code}\n`;
}
