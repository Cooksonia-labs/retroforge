/*
 * games.js -- `forge list`, `forge open`, `forge publish`, `forge tokens`.
 *
 * The three that are about a game and the one that is about a credential,
 * together because none is more than a request and a table.
 *
 * `forge publish` IS a visibility change, and that is not a shortcut.
 *
 * In this product the gallery IS the set of public games -- public/game.js
 * says so in as many words ("Everyone — it is in the gallery") -- so
 * PATCH /api/games/:slug/visibility to `public` is what publishing means,
 * and inventing a POST /publish beside it would be a second route for one
 * fact. What this command adds over the web toggle is the `publish` scope: a
 * token granted only `forge` can make games all day and cannot put one in
 * front of strangers.
 *
 * WHAT `forge publish` IS NOT, said plainly because the prompt's wording
 * invites the confusion. Prompt 36 asks it to "publish a Studio project to
 * the gallery", and a Studio project is a GitHub REPOSITORY under
 * workspace/<user>/<org>/<repo> with a PLAN.md -- no slug, no game.json, and
 * no HTTP route of any kind (docs/STUDIO.md: "This is the CLI and the engine.
 * The Studio page is Prompt 35"). There is no studio-to-gallery record to
 * flip yet. So this publishes a GAME by slug and refuses a name that is not
 * one with a sentence saying why, rather than pretending; `forge build` is
 * how a repository becomes a buildable project today.
 *
 * `forge open` SPAWNS WITH AN ARGV ARRAY, never a shell string, and the slug
 * is matched against the server's own pattern first. A slug reaches a command
 * line here, and `open "$(...)"` is the one place this CLI could have had an
 * injection.
 */

import { spawn } from 'node:child_process';

import { CliError } from './errors.js';
import { API } from './args.js';

/*
 * The slug pattern, copied from server/games.js's SLUG_PATTERN.
 *
 * Another deliberate copy -- see cli/args.js's note about the three lists --
 * and the same bargain: the server validates too, so this only decides how
 * early a typo is caught. It is TIGHTER than `[a-z0-9-]{1,40}` on purpose,
 * for server/games.js's reason: it cannot express `.`, `..` or `/`, which
 * matters because a slug becomes part of a URL and, here, an argv entry.
 */
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SLUG_MAX = 40;

/** The slug, or a refusal naming what one looks like. */
export function requireSlug(raw, command) {
    if (typeof raw !== 'string' || raw === '') {
        throw new CliError(`forge ${command} needs a game: forge ${command} <slug>`);
    }
    if (raw.length > SLUG_MAX || !SLUG_PATTERN.test(raw)) {
        throw new CliError(
            `"${raw}" is not a game name. They are lowercase words joined by `
            + 'hyphens, like "pong-but-the-paddles-are-sharks". '
            + '`forge list` has yours.',
        );
    }
    return raw;
}

/**
 * The command that opens a URL on this platform, as an argv array.
 *
 * Returns null where there is nothing to try, so the caller can print the URL
 * instead of failing -- which is the right outcome on a headless box, and
 * exactly where `forge open` would be run over ssh.
 */
export function openerFor(platform = process.platform) {
    switch (platform) {
        case 'darwin':
            return ['open'];
        case 'win32':
            /*
             * `start` is a cmd builtin, so it needs cmd -- and the empty
             * string is its TITLE argument. Without it cmd reads a quoted URL
             * as the window title and opens nothing, which is a twenty-year-old
             * trap and still the first thing to go wrong here.
             */
            return ['cmd', '/c', 'start', ''];
        default:
            return ['xdg-open'];
    }
}

/* ------------------------------------------------------------------- list */

/**
 * Lays out rows as a table.
 *
 * Exported so the layout is testable without a server. Columns are sized to
 * their content with a floor at the header, and the LAST column is not padded
 * -- trailing spaces on every line of a terminal are what makes a copied
 * block messy.
 */
export function renderTable(headers, rows) {
    if (rows.length === 0) {
        return '';
    }
    const widths = headers.map((header, column) => rows.reduce(
        (wide, row) => Math.max(wide, String(row[column] ?? '').length),
        header.length,
    ));
    const line = (cells) => cells
        .map((cell, column) => (column === cells.length - 1
            ? String(cell ?? '')
            : String(cell ?? '').padEnd(widths[column])))
        .join('  ')
        .trimEnd();
    return [line(headers), ...rows.map(line)].join('\n');
}

/** `forge list`. */
export async function listGames({
    client,
    out = (line) => process.stdout.write(`${line}\n`),
    json = false,
    mine = false,
}) {
    const body = await client.get(`${API}/games`, { what: 'listing games' });
    const games = (body?.games ?? []).filter((game) => (mine ? game.mine : true));

    if (json) {
        out(JSON.stringify({ games }, null, 2));
        return games;
    }
    if (games.length === 0) {
        out(mine
            ? 'You have not forged anything yet. Try: forge new "a game about ..."'
            : 'Nothing here yet. Try: forge new "a game about ..."');
        return games;
    }

    out(renderTable(
        ['SLUG', 'TITLE', 'TARGET', 'STATUS', 'WHO SEES IT', 'MINE'],
        games.map((game) => [
            game.slug,
            game.title ?? game.slug,
            game.target ?? 'wii',
            game.status ?? '',
            game.visibility ?? '',
            game.mine ? 'yes' : '',
        ]),
    ));
    return games;
}

/* ------------------------------------------------------------------- open */

/**
 * `forge open <slug>`.
 *
 * Checks the game exists FIRST. Opening a page for a slug the server has
 * never heard of would show somebody a 404 in a browser and leave them
 * wondering whether they mistyped or the forge failed; one request answers
 * that in the terminal where they asked.
 */
export async function openGame({
    client,
    slug: raw,
    out = (line) => process.stdout.write(`${line}\n`),
    json = false,
    platform = process.platform,
    spawnImpl = spawn,
}) {
    const slug = requireSlug(raw, 'open');
    /* The server answers 404 for a game that does not exist AND for one this
     * caller may not see -- deliberately the same answer, per
     * server/visibility.js -- so its sentence is the one to print. */
    await client.get(`${API}/games/${encodeURIComponent(slug)}`,
        { what: `looking up ${slug}` });

    const url = `${client.base}/game.html?slug=${encodeURIComponent(slug)}`;
    if (json) {
        out(JSON.stringify({ slug, url }, null, 2));
        return url;
    }

    const opener = openerFor(platform);
    if (opener === null) {
        out(url);
        return url;
    }

    try {
        /* argv array, never a shell string: see the header. Detached and
         * with its streams discarded, so a browser that logs to stderr does
         * not scribble over the terminal and does not keep this process
         * alive once it has handed the URL over. */
        const child = spawnImpl(opener[0], [...opener.slice(1), url], {
            stdio: 'ignore',
            detached: true,
        });
        child.on?.('error', () => {
            /* No opener on this box -- a container, or a bare ssh session.
             * The URL is the useful thing; printing it is not a fallback so
             * much as the actual answer. */
            out(url);
        });
        child.unref?.();
    } catch {
        out(url);
        return url;
    }
    out(url);
    return url;
}

/* ---------------------------------------------------------------- publish */

/** `forge publish <slug>`. */
export async function publishGame({
    client,
    slug: raw,
    out = (line) => process.stdout.write(`${line}\n`),
    json = false,
}) {
    const slug = requireSlug(raw, 'publish');
    const answer = await client.patch(
        `${API}/games/${encodeURIComponent(slug)}/visibility`,
        { visibility: 'public' },
        { what: `publishing ${slug}` },
    );

    if (json) {
        out(JSON.stringify(answer, null, 2));
        return answer;
    }
    out(`${slug} is public. It is in the gallery at `
        + `${client.base}/gallery.html`);
    return answer;
}

/* ----------------------------------------------------------------- tokens */

/** `forge tokens` and `forge tokens --revoke <id>`. */
export async function manageTokens({
    client,
    revoke = null,
    out = (line) => process.stdout.write(`${line}\n`),
    json = false,
}) {
    if (revoke !== null) {
        const answer = await client.del(`${API}/tokens/${encodeURIComponent(revoke)}`,
            { what: `revoking ${revoke}` });
        if (json) {
            out(JSON.stringify(answer, null, 2));
        } else {
            out(`Revoked ${answer.id}. Whatever terminal held it will need to `
                + 'run `forge login` again.');
        }
        return answer;
    }

    const body = await client.get(`${API}/tokens`, { what: 'listing tokens' });
    if (json) {
        out(JSON.stringify(body, null, 2));
        return body;
    }

    const rows = body?.tokens ?? [];
    if (rows.length === 0) {
        out('No access tokens on this account.');
        return body;
    }
    out(renderTable(
        ['ID', 'SCOPES', 'CREATED', 'STATE', 'LABEL'],
        rows.map((row) => [
            row.id,
            (row.scopes ?? []).join(','),
            (row.createdAt ?? '').slice(0, 10),
            tokenState(row, body.current),
            row.label ?? '',
        ]),
    ));
    out('');
    out('Revoke one with: forge tokens --revoke <id>');
    return body;
}

/**
 * What to say about one token's state.
 *
 * "this one" matters: somebody looking at a list of eight is about to revoke
 * one, and the row they are sitting in is the row that would log them out.
 */
function tokenState(row, current) {
    if (row.revokedAt) {
        return 'revoked';
    }
    return row.id === current ? 'this one' : 'active';
}
