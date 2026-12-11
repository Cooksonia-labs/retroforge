/*
 * unfurl.js -- what a shared link looks like when something else previews it.
 *
 * Split out of app.js, which was over the repo's 500-line limit, on a seam
 * that was already there: app.js maps requests onto other modules, and this
 * answers one question those modules do not -- what a scraper should see.
 *
 * WHY ANY OF THIS EXISTS. public/game.html is static and fetches
 * /api/games/:slug on load; document.title is set client-side. A scraper does
 * not run JavaScript, so without a server-side pass every game on the site
 * previews as the same generic card. Game links are the ones people actually
 * share, so that is the whole feature failing quietly.
 *
 * A STRING REPLACE, NOT A TEMPLATE ENGINE. There is no build step and no
 * renderer in this repo, and adding one to set a title would be the wrong
 * trade by a mile. The cost is that the tags have to exist in the HTML for
 * this to find them, which is why they are in all four pages as fallbacks and
 * why a test asserts the substitution actually happened rather than silently
 * matching nothing.
 *
 * EVERYTHING INJECTED IS ESCAPED. The title and description come off disk
 * from game.json and description.md, and the prompt inside them is whatever a
 * stranger typed into the box.
 */

/* Escaped for an ATTRIBUTE value, which is where every injected string below
 * lands. The quote matters most: these come off disk and carry a prompt a
 * stranger typed. */
export function escapeAttr(text) {
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/* Escaped for TEXT content -- the <title> element. */
export function escapeHtml(text) {
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

/*
 * One line about a game, for a preview card.
 *
 * Prefers what a person wrote over what the machine recorded, and collapses
 * whitespace because description.md is wrapped for reading and a card is one
 * line. A failed game says so rather than claiming to be playable.
 */
const UNFURL_MAX = 200;

export function unfurlDescription(detail) {
    const source = detail.description
        ?? detail.longDescription
        ?? detail.shortDescription
        ?? (detail.prompt ? `Made from: ${detail.prompt}` : null);

    if (!source) {
        return detail.status === 'ok'
            ? 'A game made with Quovel — download it and play it on real hardware.'
            : 'A game made with Quovel. This one did not finish building.';
    }

    const flat = String(source).replace(/\s+/g, ' ').trim();
    return flat.length > UNFURL_MAX ? `${flat.slice(0, UNFURL_MAX - 1).trimEnd()}…` : flat;
}

/**
 * game.html with this game's unfurl tags in place of the generic ones.
 *
 * Pure: HTML in, HTML out, so it is testable without a socket or a
 * filesystem -- which matters because the failure mode is a regex that
 * matches nothing and leaves the generic card in place, and that looks
 * exactly like success from the outside.
 *
 * @param {{html: string, detail: object, canonical: string}} input
 */
export function injectUnfurl({ html, detail, canonical }) {
    const title = `${detail.title ?? detail.slug} — Quovel`;
    const description = unfurlDescription(detail);

    return html
        /*
         * A FUNCTION, not a string, for the replacement -- like the two below.
         * In a replacement STRING, $' $` and $& are patterns, and the title
         * comes from a stranger's prompt: "Grab $' it" pasted the rest of the
         * page into <title> (December 2026 review).
         */
        .replace(/<title>[^<]*<\/title>/, () => `<title>${escapeHtml(title)}</title>`)
        .replace(
            /(<meta (?:property="og:title"|name="twitter:title") content=")[^"]*(">)/g,
            (match, open, close) => `${open}${escapeAttr(title)}${close}`,
        )
        .replace(
            /(<meta (?:name="description"|property="og:description"|name="twitter:description") content=")[^"]*(">)/g,
            (match, open, close) => `${open}${escapeAttr(description)}${close}`,
        )
        .replace(/(<meta property="og:type" content=")[^"]*(">)/, '$1article$2')
        .replace(
            /(<meta property="og:site_name" content="[^"]*">)/,
            `$1\n<meta property="og:url" content="${escapeAttr(canonical)}">`,
        );
}
