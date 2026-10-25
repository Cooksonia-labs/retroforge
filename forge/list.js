/*
 * list.js -- rendering `forge list`.
 *
 * Its own module rather than part of cli.js because cli.js runs main() on
 * import: a test that imported it to check the table would execute the CLI.
 *
 * Built to survive a broken tree, because the listing is how somebody finds
 * out something is broken. A game with no record, a record that will not
 * parse, and an absent games/ are all rendered rather than thrown.
 */

import { targetOf } from './game-json.js';

/*
 * `forge list` -- a table from the game.json files.
 *
 * Built to survive a broken tree, because the listing is how somebody finds
 * out something is broken: a game with no record, a record that will not parse,
 * and an absent games/ are all rendered rather than thrown.
 */
export function renderList(games) {
    if (games.length === 0) {
        return 'No games yet. Forge one:\n  node forge/cli.js "<what you want>"';
    }

    const rows = games.map((game) => {
        const r = game.record;
        return {
            slug: game.slug,
            title: r?.title ?? '-',
            template: r?.template ?? '-',
            /* targetOf, not `r?.target ?? '-'`: a record without one is not
             * missing information, it is a Wii game from before there was a
             * choice. A dash here would read as "nobody knows". */
            target: targetOf(r),
            parent: r?.parent ?? '-',
            /* A game with no record is neither ok nor failed. Calling it either
             * would be a guess about a run nobody observed. */
            status: game.error ? 'unreadable' : (r?.status ?? 'no record'),
            created: typeof r?.createdAt === 'string' ? r.createdAt.slice(0, 16).replace('T', ' ') : '-',
        };
    });

    const columns = [
        ['SLUG', 'slug'], ['TITLE', 'title'], ['TEMPLATE', 'template'],
        ['TARGET', 'target'], ['PARENT', 'parent'], ['STATUS', 'status'],
        ['CREATED', 'created'],
    ];
    const width = (header, key) =>
        Math.max(header.length, ...rows.map((row) => String(row[key]).length));
    const widths = columns.map(([header, key]) => width(header, key));

    const line = (cells) => cells
        .map((cell, i) => String(cell).padEnd(i === cells.length - 1 ? 0 : widths[i]))
        .join('  ')
        .trimEnd();

    const out = [
        line(columns.map(([header]) => header)),
        line(widths.map((w) => '-'.repeat(w))),
        ...rows.map((row) => line(columns.map(([, key]) => row[key]))),
    ];

    const failed = rows.filter((row) => row.status === 'failed').length;
    const legacy = rows.filter((row) => row.status === 'no record').length;
    const broken = rows.filter((row) => row.status === 'unreadable').length;

    const notes = [`${rows.length} game${rows.length === 1 ? '' : 's'}`];
    if (failed > 0) notes.push(`${failed} failed`);
    if (broken > 0) notes.push(`${broken} with an unreadable game.json`);
    if (legacy > 0) {
        notes.push(
            `${legacy} with no game.json (forged before Prompt 18; remix needs one)`,
        );
    }
    out.push('', notes.join(', '));
    return out.join('\n');
}
