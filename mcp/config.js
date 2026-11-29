/*
 * config.js -- where the token comes from.
 *
 * A READ-ONLY HALF OF cli/config.js. `forge login` is the only thing that
 * writes `~/.forge/config.json`, and this server deliberately does not
 * duplicate that: an MCP client cannot walk somebody through a device-code
 * flow in a browser, and a second program writing the credential file is a
 * second program that can corrupt it. So there is no writeConfig, no
 * saveEntry and no forgetEntry here -- only the reading side, and the mode
 * check that makes reading safe.
 *
 * WHY THE COPY, AGAIN. retroforge-mcp is its own package; its tarball holds
 * no cli/. Importing cli/config.js would work in this checkout and fail on
 * every machine that installed the published thing. See mcp/catalog.js's
 * header -- same rule, same reason, and test/mcp/config.test.js pins the
 * behaviours that must not drift.
 *
 * THE MODE CHECK IS KEPT, AND IT IS THE PART MOST WORTH KEEPING. A mode
 * applied only on write is a mode that does not hold: a file restored from
 * a backup or copied with `cp` can sit there world-readable with a live
 * credential in it. cli/config.js refuses to read such a file and so does
 * this -- otherwise `forge` would refuse and `retroforge-mcp`, reading the
 * same file, would shrug, and the stricter of two programs would be the one
 * nobody noticed was stricter.
 *
 * $FORGE_TOKEN IS NEW IN THIS PROMPT AND IS NOT A CLI FEATURE. Nothing in
 * cli/ reads a token from the environment -- it is config-file only. An MCP
 * server needs the env var because that is how every MCP client passes
 * configuration: `claude mcp add --env FORGE_TOKEN=... `. It is NOT called
 * RETROFORGE_TOKEN, which would sit one underscore away from
 * RETROFORGE_TOKEN_KEY -- an unrelated server-side key for encrypting
 * GitHub tokens -- and invite somebody to set the wrong one. It pairs with
 * $FORGE_SERVER, which cli/config.js already reads.
 */

import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { DEFAULT_SERVER } from './catalog.js';
import { McpServerError, notConnected } from './errors.js';

/** The record shape. Checked for exact equality, like cli/config.js. */
export const CONFIG_VERSION = 1;

/** `~/.forge`. Honours HOME, which is what lets a test own one. */
export const configDir = () => join(homedir(), '.forge');
export const configPath = () => join(configDir(), 'config.json');

/** An empty config, which is what a machine that has never logged in has. */
export const emptyConfig = () => ({
    version: CONFIG_VERSION,
    default: null,
    servers: {},
});

/**
 * Normalises a server URL into the key the config is filed under.
 *
 * Trailing slashes dropped and the origin taken, so `http://host:3000/`,
 * `http://host:3000` and `http://host:3000/device` are one entry rather
 * than three. cli/config.js's normaliseServer, byte for byte in behaviour.
 */
export function normaliseServer(raw) {
    let url;
    try {
        url = new URL(String(raw));
    } catch {
        throw new McpServerError(
            `"${raw}" is not a URL. A server looks like ${DEFAULT_SERVER}`,
        );
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new McpServerError(
            `"${raw}" is not an http or https URL, so there is nothing to talk to.`,
        );
    }
    return url.origin;
}

/*
 * Refuses a credential file anybody else can read.
 *
 * Group and other bits only: a 0400 file is stricter than asked for and
 * perfectly fine. Skipped on Windows, which has no mode bits to check and
 * where the test would be checking its own invention.
 */
function checkMode(file) {
    if (process.platform === 'win32') {
        return;
    }
    const mode = statSync(file).mode & 0o777;
    if ((mode & 0o077) !== 0) {
        throw new McpServerError(
            `${file} holds an access token and is readable by other users `
            + `(mode ${mode.toString(8).padStart(3, '0')}). Fix it with:\n`
            + `    chmod 600 ${file}\n`
            + 'Or run `forge login` again, which writes it correctly.',
        );
    }
}

/**
 * The config on disk, or an empty one.
 *
 * A missing file is normal and is not an error -- $FORGE_TOKEN may be
 * carrying the credential instead. A file that is unreadable, unparseable,
 * from another version, or readable by other users IS an error, each named
 * separately.
 */
export function readConfig({ path = configPath() } = {}) {
    if (!existsSync(path)) {
        return emptyConfig();
    }
    checkMode(path);

    let parsed;
    try {
        parsed = JSON.parse(readFileSync(path, 'utf8'));
    } catch (cause) {
        throw new McpServerError(
            `${path} could not be read (${cause.message}). Delete it and run `
            + '`forge login` again.',
        );
    }
    if (parsed?.version !== CONFIG_VERSION) {
        throw new McpServerError(
            `${path} is version ${JSON.stringify(parsed?.version)}, and this `
            + `server understands version ${CONFIG_VERSION}. Delete it and run `
            + '`forge login` again.',
        );
    }
    return {
        version: CONFIG_VERSION,
        default: typeof parsed.default === 'string' ? parsed.default : null,
        servers: parsed.servers && typeof parsed.servers === 'object'
            ? parsed.servers
            : {},
    };
}

/** The stored record for one server, or null. */
export function entryFor(config, server) {
    const record = config?.servers?.[server];
    return record && typeof record.token === 'string' ? record : null;
}

/**
 * Which server this process talks to.
 *
 * $FORGE_SERVER, then whatever `forge login` last used, then the one
 * `npm start` puts up. cli/config.js has a fourth step in front of these --
 * a `--server` flag -- which this program does not: an MCP server is
 * launched by a client from a config file, and that config file passes
 * environment, not argv.
 */
export function resolveServer({ env = process.env, config = null } = {}) {
    const chosen = (env.FORGE_SERVER || null)
        ?? config?.default
        ?? DEFAULT_SERVER;
    return normaliseServer(chosen);
}

/**
 * The credential, and where it came from.
 *
 * $FORGE_TOKEN WINS OVER THE FILE, and the precedence is the point rather
 * than an accident of ordering: the env var is the explicit per-client
 * setting somebody typed into an MCP config, and the file is the ambient
 * default left behind by the last `forge login`. An explicit setting that
 * lost to an ambient one would be unexplainable -- a client configured with
 * a build-only token would silently use the publish-capable one from the
 * file, which is the opposite of what the person asked for.
 *
 * Returns `{token, from}`; `from` is reported by the startup banner so
 * "which credential is this using" is never a guess.
 *
 * @returns {{token: string, from: 'env'|'config'}}
 */
export function resolveToken({ env = process.env, config = null, server }) {
    const fromEnv = typeof env.FORGE_TOKEN === 'string' ? env.FORGE_TOKEN.trim() : '';
    if (fromEnv !== '') {
        return { token: fromEnv, from: 'env' };
    }

    const entry = entryFor(config, server);
    if (entry) {
        return { token: entry.token, from: 'config' };
    }

    /*
     * Exit 2, not 1. This is cli/errors.js's "this terminal is not
     * connected" and it is the single most likely way a first run fails, so
     * the sentence names both ways to fix it rather than only the one this
     * program happens to prefer.
     */
    throw notConnected(
        `no access token for ${server}. Either run \`forge login --server `
        + `${server}\`, or set FORGE_TOKEN in this MCP server's environment `
        + '(`claude mcp add --env FORGE_TOKEN=rf_pat_...`).',
    );
}
