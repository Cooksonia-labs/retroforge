/*
 * login.js -- connecting a terminal, and disconnecting it.
 *
 * The device-code dance from the terminal's side: ask for a code, print it
 * with a URL, poll until somebody approves it in a browser, verify what came
 * back, store it 0600. server/device.js has the other half and the reasoning
 * about the one attack this flow has.
 *
 * THE PRINTED URL IS BUILT FROM *OUR* BASE, NOT THE SERVER'S ANSWER.
 *
 * The response carries `verification_uri`, which the server rebuilt from
 * `req.protocol` and the Host header -- and behind a TLS-terminating proxy
 * without TRUST_PROXY=1 that comes out `http://`, which is the exact failure
 * server/app.js documents for OAuth sign-in. This process knows the URL it
 * just POSTed to, so it prints that and keeps the server's answer only to
 * warn when the two disagree. A link somebody cannot click is worse than a
 * warning they can read.
 *
 * AND THE TOKEN IS VERIFIED BY USING IT. After the poll returns one, this
 * calls /api/me with it and writes the config only if the server agrees who
 * it belongs to. A credential checked by looking at its shape is a credential
 * that has not been checked -- and the owner printed back is also what makes
 * the device-flow attack visible: a token for an account you did not expect
 * is a line in your terminal rather than a discovery later.
 */

import { createClient } from './api.js';
import { CliError, notConnected } from './errors.js';
import {
    entryFor,
    forgetEntry,
    modeOf,
    saveEntry,
} from './config.js';
import { API, SCOPES } from './args.js';

/* A poll loop needs a floor, whatever the server advertises: a zero or
 * missing interval would be a spin. */
const MIN_INTERVAL_S = 1;
const MAX_INTERVAL_S = 30;

const clamp = (seconds) => Math.min(
    MAX_INTERVAL_S,
    Math.max(MIN_INTERVAL_S, Number.isFinite(seconds) ? seconds : 5),
);

/**
 * Connects this terminal.
 *
 * @param {{
 *   server: string, config: object, configPath?: string, scopes?: string[],
 *   out?: Function, fetchImpl?: Function, wait?: Function, now?: () => Date,
 *   json?: boolean,
 * }} input
 */
export async function login({
    server,
    config,
    configPath: path,
    scopes = [...SCOPES],
    out = (line) => process.stdout.write(`${line}\n`),
    fetchImpl = globalThis.fetch,
    wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }),
    now = () => new Date(),
    json = false,
}) {
    /* No token yet, by definition. */
    const client = createClient({ base: server, fetchImpl });

    const started = await client.post(`${API}/device/code`, { scopes },
        { what: 'starting a sign-in' });

    const ours = `${server}/device?code=${encodeURIComponent(started.user_code)}`;
    if (!json) {
        out('');
        out(`  Your code:  ${started.user_code}`);
        out(`  Open:       ${ours}`);
        out('');
        out(`  Waiting for you to approve it. It expires in `
            + `${Math.round((started.expires_in ?? 600) / 60)} minutes.`);
        /*
         * Said out loud rather than silently preferred, because when these
         * disagree the server is misconfigured and somebody should know --
         * TRUST_PROXY=1 is the fix and nothing else in the product will
         * mention it.
         */
        if (started.verification_uri
            && !started.verification_uri.startsWith(server)) {
            out('');
            out(`  Note: the server thinks it is reachable at `
                + `${started.verification_uri}, which is not where this `
                + 'command is pointed. If that URL is wrong, its operator '
                + 'needs TRUST_PROXY=1.');
        }
    }

    const expiresAt = now().getTime() + (Number.isFinite(started.expires_in)
        ? started.expires_in * 1000
        : 600_000);
    let interval = clamp(started.interval);

    for (;;) {
        await wait(interval * 1000);

        const answer = await client.post(`${API}/device/token`,
            { device_code: started.device_code }, { what: 'waiting for approval' });

        if (answer.status === 'ok') {
            return finish({
                server, config, path, answer, out, fetchImpl, now, json,
            });
        }

        if (answer.code === 'slow_down') {
            /* The spec's instruction, followed: back off rather than
             * hammering, and keep the longer interval from then on. */
            interval = clamp(interval + 5);
            continue;
        }

        if (now().getTime() >= expiresAt) {
            throw notConnected(
                `that sign-in request expired before it was approved. `
                + 'Run `forge login` again.',
                'expired_token',
            );
        }

        interval = clamp(answer.interval ?? interval);
    }
}

/** Verifies the new token, then writes it. */
async function finish({ server, config, path, answer, out, fetchImpl, now, json }) {
    const client = createClient({ base: server, token: answer.token, fetchImpl });

    /*
     * The round trip that makes this a verification rather than a hope. It
     * also catches a server that minted a token it cannot then read -- which
     * would otherwise surface as a mysterious failure on the NEXT command,
     * after the config had already been written.
     */
    const me = await client.get(`${API}/me`, { what: 'checking the new token' });
    if (!me?.user) {
        throw new CliError(
            'the server issued a token and then did not recognise it. '
            + 'Nothing has been saved; try `forge login` again.',
        );
    }

    saveEntry({
        config,
        server,
        token: answer.token,
        owner: me.user,
        scopes: me.scopes ?? answer.scopes ?? [],
        path,
        now,
    });

    const mode = modeOf(path);
    if (json) {
        out(JSON.stringify({
            ok: true, server, owner: me.user, scopes: me.scopes ?? [],
        }, null, 2));
    } else {
        out('');
        out(`  Connected to ${server} as ${me.user}.`);
        out(`  It may: ${(me.scopes ?? []).join(', ') || 'nothing'}`);
        out(`  Token stored in ${path}${mode === null ? '' : ` (mode ${mode.toString(8)})`}`);
        out('');
        out('  Try: forge new "a game about a lighthouse keeper"');
    }
    return { ok: true, server, owner: me.user, scopes: me.scopes ?? [] };
}

/**
 * Disconnects this terminal.
 *
 * REVOKES FIRST, THEN FORGETS, and forgets even when the revoke failed. A
 * logout that left the token in the file because the server was unreachable
 * would leave somebody believing they had logged out -- so the local half
 * always happens, and whether the server-side half did is reported rather
 * than assumed.
 */
export async function logout({
    server,
    config,
    configPath: path,
    out = (line) => process.stdout.write(`${line}\n`),
    fetchImpl = globalThis.fetch,
    json = false,
}) {
    const entry = entryFor(config, server);
    if (!entry) {
        /* Not an error: `forge logout` twice should say the same thing both
         * times, which is what `forge logout` run by a script needs. */
        if (json) {
            out(JSON.stringify({ ok: true, server, revoked: false, note: 'not connected' }));
        } else {
            out(`This terminal was not connected to ${server}. Nothing to do.`);
        }
        return { ok: true, revoked: false };
    }

    const client = createClient({ base: server, token: entry.token, fetchImpl });
    let revoked = false;
    let note = null;
    try {
        await client.del(`${API}/tokens/current`, { what: 'revoking the token' });
        revoked = true;
    } catch (cause) {
        /*
         * Reported, not swallowed. The two realistic causes are a server that
         * is down and a token that was already revoked elsewhere, and the
         * local file has to go either way -- but a silent catch here is how
         * "I logged out" comes to mean nothing.
         */
        note = cause.message;
    }

    forgetEntry({ config, server, path });

    if (json) {
        out(JSON.stringify({ ok: true, server, revoked, note }, null, 2));
    } else if (revoked) {
        out(`Revoked. This terminal is no longer connected to ${server}.`);
    } else {
        out(`Removed the token from ${path}, but the server did not confirm the `
            + `revocation: ${note}`);
        out('If that server comes back, revoke it from another terminal with '
            + '`forge tokens --revoke <id>`.');
    }
    return { ok: true, revoked, note };
}

/**
 * Who this terminal is.
 *
 * Reads /api/me rather than printing the config back, because the config says
 * what was true when `forge login` ran and the question is what is true now.
 * A revoked token answers here with the named error, which is the done-when's
 * sentence arriving at exactly the command somebody would run to check.
 */
export async function whoami({
    server, client, out = (line) => process.stdout.write(`${line}\n`), json = false,
}) {
    const me = await client.get(`${API}/me`, { what: 'asking who this terminal is' });
    if (json) {
        out(JSON.stringify({ server, ...me }, null, 2));
        return me;
    }
    out(`${me.user ?? 'nobody'} at ${server}`);
    out(`  credential: ${me.via}`);
    out(`  may:        ${(me.scopes ?? []).join(', ') || 'nothing'}`);
    return me;
}
