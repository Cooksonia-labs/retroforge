/*
 * config.js -- ~/.forge/config.json, the file that holds the token.
 *
 * KEYED BY SERVER ORIGIN, not a single token field. One machine routinely
 * talks to a locally-run Retro Forge and to a deployed one, and a config with
 * room for exactly one would make switching mean logging in again -- so
 * `servers` is a map and `default` remembers the last one used.
 *
 * 0600 ON WRITE *AND* CHECKED ON READ.
 *
 * The prompt asks for 0600 perms, and a mode applied only when writing is a
 * mode that does not hold: a file restored from a backup, copied with `cp`,
 * or created by an older version of this program can sit there
 * world-readable with a live credential in it. So reading one that is group-
 * or other-readable is a REFUSAL with the `chmod` in the message, not a
 * warning somebody scrolls past. Skipped on Windows, which has no mode bits
 * to check and where the test would be checking its own invention.
 *
 * THE ATOMIC WRITE IS A SECOND COPY OF server/secret-file.js'S, ON PURPOSE.
 *
 * Everything under cli/ imports Node builtins and its own siblings only --
 * see cli/forge.js's header -- because this directory is published as an npm
 * package and must not reach into a server it is not shipped with. So the
 * tmp-fsync-rename dance appears twice in this repo. That is a real cost and
 * the alternative was worse: a published client that silently depends on
 * files from the repository it was built in. Both copies are tested, and this
 * one has its own test for the mode that the server's cannot cover.
 */

import {
    closeSync,
    existsSync,
    fsyncSync,
    mkdirSync,
    openSync,
    readFileSync,
    renameSync,
    rmSync,
    statSync,
    writeFileSync,
} from 'node:fs';
import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

import { CliError } from './errors.js';

/** The record shape. Checked for exact equality, like every other store here. */
export const CONFIG_VERSION = 1;

const FILE_MODE = 0o600;
const DIR_MODE = 0o700;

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
 * `http://host:3000` and `http://host:3000/device` are one entry rather than
 * three. A URL this cannot parse is refused here, where the message can name
 * the flag, rather than at the first fetch.
 */
export function normaliseServer(raw) {
    let url;
    try {
        url = new URL(String(raw));
    } catch {
        throw new CliError(
            `"${raw}" is not a URL. A server looks like http://127.0.0.1:3000`,
        );
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new CliError(
            `"${raw}" is not an http or https URL, so there is nothing to talk to.`,
        );
    }
    return url.origin;
}

/*
 * Refuses a credential file anybody else can read.
 *
 * Returns the mode so the caller can name it. The check is on group and other
 * bits only: a 0400 file is stricter than asked for and perfectly fine.
 */
function checkMode(file) {
    if (process.platform === 'win32') {
        return;
    }
    const mode = statSync(file).mode & 0o777;
    if ((mode & 0o077) !== 0) {
        throw new CliError(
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
 * A missing file is normal and is not an error. A file that is unreadable,
 * unparseable, from another version, or readable by other users IS -- each
 * named separately, because "no config" and "a config I will not trust" send
 * somebody to different places.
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
        throw new CliError(
            `${path} could not be read (${cause.message}). Delete it and run `
            + '`forge login` again.',
        );
    }
    if (parsed?.version !== CONFIG_VERSION) {
        throw new CliError(
            `${path} is version ${JSON.stringify(parsed?.version)}, and this `
            + `forge understands version ${CONFIG_VERSION}. Delete it and run `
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

/**
 * Writes the config 0600, atomically.
 *
 * `wx` on the temp file for the reason server/secret-file.js gives: openSync
 * applies its mode only when it CREATES a file, so writing through a name
 * that already exists would silently inherit whatever mode that file had --
 * which is the one failure a 0600 is here to prevent.
 */
export function writeConfig(config, { path = configPath() } = {}) {
    mkdirSync(dirname(path), { recursive: true, mode: DIR_MODE });
    const tmp = `${path}.${process.pid}.${randomBytes(8).toString('hex')}.tmp`;
    const body = `${JSON.stringify(config, null, 2)}\n`;
    try {
        const fd = openSync(tmp, 'wx', FILE_MODE);
        try {
            writeFileSync(fd, body);
            fsyncSync(fd);
        } finally {
            closeSync(fd);
        }
        renameSync(tmp, path);
    } catch (cause) {
        rmSync(tmp, { force: true });
        throw new CliError(`${path} could not be written: ${cause.message}`);
    }
    return config;
}

/**
 * Which server a command is talking to.
 *
 * `--server`, then $FORGE_SERVER, then whatever `forge login` last used, then
 * the one `npm start` puts up. Four steps rather than two because the common
 * cases are different people: a flag for somebody switching once, an env var
 * for a CI job, the remembered default for a laptop, and the local default so
 * that trying this out needs no arguments at all.
 */
export function resolveServer({
    flag = null, env = process.env, config = null, fallback = null,
} = {}) {
    const chosen = flag
        ?? (env.FORGE_SERVER || null)
        ?? config?.default
        ?? fallback;
    if (!chosen) {
        throw new CliError(
            'no server to talk to. Pass --server <url>, set FORGE_SERVER, or '
            + 'run `forge login --server <url>` once.',
        );
    }
    return normaliseServer(chosen);
}

/** The stored record for one server, or null. */
export function entryFor(config, server) {
    const record = config?.servers?.[server];
    return record && typeof record.token === 'string' ? record : null;
}

/**
 * Stores a token for a server and makes it the default.
 *
 * Pure in, written out: the caller holds the config it read, so a login
 * against one server cannot drop another's entry by rebuilding the file from
 * nothing.
 */
export function saveEntry({
    config, server, token, owner, scopes, path = configPath(), now = () => new Date(),
}) {
    const next = {
        ...config,
        default: server,
        servers: {
            ...config.servers,
            [server]: {
                token,
                owner,
                scopes,
                createdAt: now().toISOString(),
            },
        },
    };
    return writeConfig(next, { path });
}

/**
 * Forgets one server's token.
 *
 * The `default` moves to another entry if there is one, rather than being
 * left pointing at a server with no credential -- otherwise the next bare
 * `forge list` would resolve to a logged-out server and report "not
 * connected" about a machine that is connected to something.
 */
export function forgetEntry({ config, server, path = configPath() }) {
    const servers = { ...config.servers };
    delete servers[server];
    const remaining = Object.keys(servers);
    const next = {
        ...config,
        default: config.default === server ? (remaining[0] ?? null) : config.default,
        servers,
    };
    return writeConfig(next, { path });
}

/** The file's mode, for a command that wants to report it. Null on Windows. */
export function modeOf(path = configPath()) {
    if (process.platform === 'win32' || !existsSync(path)) {
        return null;
    }
    return statSync(path).mode & 0o777;
}
