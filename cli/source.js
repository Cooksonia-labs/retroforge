/*
 * source.js -- `forge open <slug>` pulls a game's source to a local folder.
 *
 * THE COMMAND CHANGED MEANING, and that is the prompt's instruction rather
 * than a preference. Prompt 36 shipped `forge open` as "open a game's page in
 * your browser"; Prompt 47 says it "pulls a game's source into a local folder
 * ready for any editor". So the pull is what it does, and the old behaviour
 * is kept behind `--browser` rather than deleted -- it is still the right
 * thing when you want the page, and silently removing a command somebody has
 * in a script is not an improvement.
 *
 * WHAT IT WRITES IS WHAT THE BROWSER'S "Download source" WRITES, byte for
 * byte: the game's own files plus the shared engine it compiles against,
 * flattened into `source/`. One layout, two delivery paths, for a reason that
 * is not symmetry -- the sibling layout that looks right in a checkout does
 * not survive `forge build`, which uploads the game directory itself, so
 * nothing above it exists on the far side. server/source.js's header has the
 * whole argument.
 *
 * NODE BUILTINS AND SIBLINGS ONLY. test/cli/imports.test.js enforces that by
 * scanning this directory's source (and it catches the dynamic `import()`
 * form too): cli/ is published on its own, CI runs `make test` with no
 * install, and the whole promise is a machine with nothing but Node on it.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { API } from './args.js';
import { CliError } from './errors.js';

/**
 * A path from the listing, as a local path -- refused if it is not plain.
 *
 * THE SERVER IS NOT TRUSTED TO HAVE BEEN CAREFUL, and that is the point of
 * this function. `forge` talks to whatever `--server` says, which may not be
 * an instance anybody here runs; a listing holding `../../.ssh/authorized_keys`
 * would otherwise be written exactly there. The server's own jail protects
 * the server, not the client.
 */
export function safeEntry(path) {
    const value = String(path ?? '');
    if (value === '' || value.startsWith('/') || value.includes('\\')) {
        return null;
    }
    const parts = value.split('/');
    if (parts.some((part) => part === '' || part === '.' || part === '..')) {
        return null;
    }
    /*
     * The same segment rule cli/build.js applies to an upload, and a slug is
     * already narrower than it -- so this binds on nothing a game contains
     * and everything a hostile listing might.
     */
    if (parts.some((part) => part.length > 100 || !/^[A-Za-z0-9._+-]+$/.test(part))) {
        return null;
    }
    return parts.join('/');
}

/**
 * Pulls one game's source.
 *
 * @param {{client: object, slug: string, dir?: string, out?: Function,
 *          json?: boolean}} input
 * @returns {Promise<{dir: string, files: number, bytes: number}>}
 */
export async function pullSource({
    client,
    slug,
    dir = null,
    out = (line) => process.stdout.write(`${line}\n`),
    json = false,
}) {
    /*
     * The listing first, so a game that does not exist -- or that this
     * caller may not see, which the server deliberately answers the same way
     * -- fails before anything is written to disk.
     */
    const listing = await client.get(
        `${API}/games/${encodeURIComponent(slug)}/source`,
        { what: `reading the source of ${slug}` },
    );

    const files = Array.isArray(listing?.files) ? listing.files : [];
    if (files.length === 0) {
        throw new CliError(`"${slug}" has no source to pull.`);
    }

    const root = resolve(dir ?? slug);
    let bytes = 0;

    for (const file of files) {
        const safe = safeEntry(file?.path);
        if (safe === null) {
            throw new CliError(
                `the server listed "${file?.path}", which is not a path this will write. `
                + 'Nothing was downloaded.',
            );
        }
        const at = join(root, safe);
        /*
         * Fetched one at a time rather than as the zip, so the bytes that
         * land are the ones the listing named. The archive route exists for
         * a browser, where one click has to produce one file; here the
         * listing is already in hand and a per-file read needs no zip reader
         * on a machine that may not have one.
         */
        /*
         * `raw` hands back the RESPONSE, not the bytes -- it is the method
         * build.js uses to stream an artefact and to read an event stream.
         * Reading it as an arrayBuffer rather than text is deliberate: a
         * game can hold a binary `.obj`, and round-tripping that through a
         * string would corrupt it silently.
         */
        const response = await client.raw(
            `${API}/games/${encodeURIComponent(slug)}/source/${
                safe.split('/').map(encodeURIComponent).join('/')}`,
            { accept: 'text/plain', what: `downloading ${safe}` },
        );
        const body = Buffer.from(await response.arrayBuffer());
        mkdirSync(dirname(at), { recursive: true });
        writeFileSync(at, body);
        bytes += body.length;
    }

    if (json) {
        out(JSON.stringify({ slug, dir: root, files: files.length, bytes }, null, 2));
        return { dir: root, files: files.length, bytes };
    }

    const shared = files.filter((file) => file?.shared === true).length;
    out(`${slug}: ${files.length} files -> ${root}`);
    if (shared > 0) {
        /*
         * SAID, NOT LEFT TO BE DISCOVERED. Most of the tree is the shared
         * engine, identical in every game; somebody looking for what makes
         * THIS game different needs to know that before they open sprite.c.
         */
        out(`  ${files.length - shared} written for this game, `
            + `${shared} from the shared engine (${listing.engine ?? 'the engine'}).`);
    }
    out(`  forge build ${root}   # or open it in any editor`);
    return { dir: root, files: files.length, bytes };
}
