/*
 * new.js -- `forge new "<prompt>"`: run a forge on the server, watch it,
 * download the package.
 *
 * NO SECOND BUILD PATH. This posts to the existing /api/forge, which is the
 * route the web page uses, so server/queue.js's enqueue -- and therefore
 * every Prompt 26 per-user limit, the monthly spend cap and the build timer
 * -- applies by construction rather than by being remembered here. Prompt 23
 * made the same call when /api/surprise reused enqueue, and for the same
 * reason: a second way in is a second place to forget a limit.
 *
 * THIS FILE KNOWS NOTHING ABOUT CONSOLES OR ARTEFACT NAMES, and that is
 * deliberate.
 *
 *   - the URL to stream comes back in the 201 (`stream`), not built here;
 *   - the URL to download comes in the `done` event (`download`), which the
 *     server derived from packageName(slug, target);
 *   - "green" is `status === 'ok' && download`, which is exactly what
 *     public/forge.js tests.
 *
 * So a tenth console needs no edit to this file. The alternative -- copying
 * PACKAGE_SUFFIX_BY_TARGET into cli/ -- is the bug server/games.js already
 * records: a finished PlayStation game reported `download: null` for a
 * release because something probed for `-sd.zip` regardless of target.
 *
 * CTRL-C STOPS WATCHING, NOT FORGING. The run is a child of the server and
 * owns its own log; abandoning the stream abandons a reader. Said in --help
 * because the opposite assumption would have somebody re-running a forge that
 * was already going, which costs money twice.
 */

import { createWriteStream, existsSync, mkdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

import { CliError, buildFailed } from './errors.js';
import { events } from './sse.js';
import { API } from './args.js';

/** Where packages land unless --out says otherwise. */
export const DEFAULT_OUT = 'dist';

/*
 * The shape of a package name, matched then REBUILT.
 *
 * The server is not an attacker, and this is still the repo's idiom for
 * anything that becomes a path -- server/games.js's downloadTarget() and
 * server/files.js's preview route both validate and reassemble rather than
 * pass through. Here it costs one regex and removes a whole class: a `done`
 * event carrying `download: "/downloads/../../../etc/passwd"` writes nothing
 * outside the output directory, whatever went wrong upstream.
 */
const PACKAGE_NAME = /^[a-z0-9][a-z0-9.-]{0,79}$/;

/**
 * The filename to write a download to, or null if it is not one of ours.
 *
 * @param {string} url the `download` field from a `done` event
 * @param {string} slug the run this belongs to
 */
export function packageFileName(url, slug) {
    if (typeof url !== 'string' || url === '') {
        return null;
    }
    /* Only the last segment, and only if it survives the pattern. A leading
     * directory, a query string or an absolute URL all reduce to this. */
    const name = basename(url.split('?')[0].split('#')[0]);
    if (!PACKAGE_NAME.test(name)) {
        return null;
    }
    /*
     * And it must belong to the run that was asked for. Without this, a
     * mis-routed response could have `forge new` overwrite the package of a
     * game already sitting in ./dist.
     */
    if (typeof slug === 'string' && slug !== '' && !name.startsWith(slug)) {
        return null;
    }
    return name;
}

/**
 * Follows a forge's log to its end.
 *
 * Returns the `done` payload. Exported because `forge build` streams the same
 * shape from a different route -- one reader, so the two cannot drift in how
 * they decide a run is over.
 *
 * @param {{client: object, streamPath: string, out: Function, quiet?: boolean}} input
 */
export async function follow({ client, streamPath, out, quiet = false }) {
    const response = await client.raw(streamPath, {
        accept: 'text/event-stream',
        what: 'opening the log',
    });

    let last = null;
    let seenDone = null;

    for await (const { event, data } of events(response.body)) {
        switch (event) {
            case 'log':
                /* A RAW line. Never parsed -- see sse.js's header. */
                if (!quiet) {
                    out(data);
                }
                break;

            case 'status': {
                const payload = safeJson(data);
                if (payload && payload.state !== last) {
                    last = payload.state;
                    if (!quiet) {
                        out(statusLine(payload));
                    }
                }
                break;
            }

            case 'restart':
                /*
                 * The server re-ran this slug, so everything printed so far
                 * belongs to a run that is gone. public/forge.js clears its
                 * pane here; a terminal cannot un-print, so it says so.
                 */
                if (!quiet) {
                    out('--- the server restarted this forge; everything above '
                        + 'belongs to the previous run ---');
                }
                break;

            case 'error':
                /* The server's own sentence about the log, not about the
                 * run. Printed and kept going: the `done` event is still the
                 * thing that decides the outcome. */
                if (!quiet) {
                    out(`! ${data}`);
                }
                break;

            case 'done':
                seenDone = safeJson(data);
                break;

            default:
                /* An event this version does not know. Ignored rather than
                 * treated as a failure, so a server one prompt ahead of this
                 * client still works. */
                break;
        }
    }

    if (seenDone === null) {
        /*
         * The stream ended without a terminal event -- a dropped connection,
         * or a server restart. NOT reported as a failed build: the run may
         * well still be going, and `forge list` is how to find out. Saying
         * "it failed" here would be a claim this client cannot support.
         */
        throw new CliError(
            'the log stream ended before the forge did. The run may still be '
            + 'going -- check with `forge list`.',
        );
    }
    return seenDone;
}

/** `forge new "<prompt>"`. */
export async function newGame({
    client,
    prompt,
    target = null,
    targets = null,
    visibility = null,
    out = (line) => process.stdout.write(`${line}\n`),
    outDir = DEFAULT_OUT,
    download = true,
    json = false,
    cwd = process.cwd(),
}) {
    if (typeof prompt !== 'string' || prompt.trim() === '') {
        throw new CliError('forge new needs a prompt: forge new "a game about ..."');
    }

    /*
     * BOTH KEYS, and the reason is that this package is published and a
     * stranger's copy may be older or newer than the server it talks to.
     * `targets` is what a Prompt 46 server reads; `target` is what one that
     * predates it reads, and sending both means a single console works
     * against either. A LIST against an old server builds the first console,
     * which is the honest degradation -- it cannot build what it has never
     * heard of.
     */
    const started = await client.post(`${API}/forge`, {
        prompt,
        ...(targets && targets.length > 0 ? { targets } : {}),
        ...(target ? { target } : {}),
        ...(visibility ? { visibility } : {}),
    }, { what: 'starting a forge' });

    if (!json) {
        /* The SERVER's answer, never the argument: it resolves the default
         * and is the authority on what it accepted. An older one answers
         * with `target` alone, which is why both are read. */
        const forging = started.targets
            ?? (started.target ? [started.target] : ['wii']);
        out(`forging ${started.slug} for ${forging.join(', ')} `
            + `(${started.visibility ?? 'private'})`);
        if (started.position) {
            out(`  queued at position ${started.position}`);
        }
        out('  this takes 5-25 minutes. Ctrl-C stops watching, not forging.');
        out('');
    }

    /*
     * The server told us where its own log is, and the fallback is only for
     * a server too old to say. Constructing the path instead would be a
     * second copy of a route shape -- and Prompt 37 is the prompt that moved
     * those routes under /api/v1, so the fallback below is now the version
     * THIS client was built against rather than a universal truth. The 201's
     * link is the one that stays right across versions, which is why
     * test/cli/new.test.js pins that it is followed with a fixture pointing
     * somewhere else entirely.
     */
    const done = await follow({
        client,
        streamPath: started.stream ?? `${API}/forge/${encodeURIComponent(started.slug)}/stream`,
        out,
        quiet: json,
    });

    const green = done.status === 'ok' && Boolean(done.download);
    let written = null;

    if (green && download) {
        written = await fetchPackage({
            client, url: done.download, slug: done.slug ?? started.slug, outDir, cwd,
        });
    }

    if (json) {
        out(JSON.stringify({
            slug: done.slug ?? started.slug,
            status: done.status,
            download: done.download ?? null,
            file: written,
        }, null, 2));
    } else {
        out('');
        if (written) {
            out(`  ${written}`);
        } else if (green) {
            out(`  green. The package is at ${client.base}${done.download}`);
        }
    }

    if (!green) {
        /*
         * EXIT 3, not 1. The request was fine and the credential was fine;
         * the game did not come out. A CI job cares about that difference,
         * and `forge review`-style tooling later will too.
         */
        throw buildFailed(
            `${done.slug ?? started.slug} did not come out: the server reports `
            + `"${done.status}". The log is above, and `
            + `\`forge open ${done.slug ?? started.slug}\` has the rest.`,
        );
    }

    return { slug: done.slug ?? started.slug, status: done.status, file: written };
}

/**
 * Downloads one package into the output directory.
 *
 * Streamed to disk rather than buffered: an SD package is three quarters of a
 * megabyte today and a disc image is hundreds, and holding one in memory to
 * write it out is a cost with nothing to show for it.
 */
export async function fetchPackage({ client, url, slug, outDir, cwd = process.cwd() }) {
    const name = packageFileName(url, slug);
    if (name === null) {
        throw new CliError(
            `the server offered a package at "${url}", which is not a name this `
            + 'can safely write. Nothing was downloaded.',
        );
    }

    const dir = resolve(cwd, outDir);
    if (!existsSync(dir)) {
        mkdirSync(dir, { recursive: true });
    }
    const target = join(dir, name);

    const response = await client.raw(url, {
        accept: 'application/octet-stream',
        what: 'downloading the package',
    });

    /*
     * Written through a stream, and the PROMISE is what says it finished.
     * `pipeTo` resolving is the only honest signal: a sentence printed after
     * kicking off a write would be printed before the last byte landed, and
     * the next command somebody runs is `unzip`.
     */
    const file = createWriteStream(target);
    await response.body.pipeTo(new WritableStream({
        write(chunk) {
            return new Promise((done, failed) => {
                file.write(chunk, (error) => (error ? failed(error) : done()));
            });
        },
        close() {
            return new Promise((done) => file.end(done));
        },
        abort(reason) {
            file.destroy(reason);
        },
    }));

    return target;
}

/** `{...}` or null. A `log` line never comes through here. */
function safeJson(text) {
    try {
        return JSON.parse(text);
    } catch {
        return null;
    }
}

function statusLine(payload) {
    const words = {
        queued: 'queued',
        building: 'building',
        done: 'finished',
        failed: 'failed',
    };
    const state = words[payload.state] ?? payload.state ?? 'unknown';
    return payload.position
        ? `--- ${state} (position ${payload.position}) ---`
        : `--- ${state} ---`;
}
