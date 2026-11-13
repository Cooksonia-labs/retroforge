/*
 * catalog.js -- the lists this server copies from the repository it wraps.
 *
 * FIVE HAND-COPIED LISTS, AND THE COPY IS DELIBERATE -- cli/args.js's
 * arrangement, for cli/args.js's reason one step further out. That file may
 * not import forge/game-json.js because `files: ["cli/"]` ships a tarball
 * with no forge/ in it; this one may not import cli/args.js because
 * retroforge-mcp is a DIFFERENT PACKAGE and its tarball has no cli/ either.
 * An installed `retroforge-mcp` that reached for either would die on its
 * first run with a module-not-found.
 *
 * What makes the copy safe is the same thing that makes cli/'s safe: the
 * SERVER still validates every one of these. A stale list here only decides
 * how early a mistake is caught -- `forge_game` with `--target snes` gets
 * refused by this file instead of spending a round trip to be refused by
 * server/create.js's own sentence. It can never widen what is allowed.
 *
 * test/mcp/catalog.test.js imports BOTH sides and compares them, which is
 * what turns a copy into a pinned duplicate rather than a thing that rots.
 * A test is not published, so it may reach anywhere.
 *
 * TEMPLATES IS THE ODD ONE OUT: there is no server-side list to copy.
 * server/ has no /api/templates route, and public/index.html hardcodes its
 * options in markup. The real catalog is a markdown table in
 * templates/README.md that only the forge CHILD process parses, so that
 * table -- read through forge/catalog.js's own parser -- is what this list
 * is pinned against.
 *
 * NOT the template directories, which is the obvious choice and the wrong
 * one: `templates/stealth-3d` is a directory and is deliberately not a
 * forge template. See STUDIO_STARTERS below.
 */

/** The consoles a game can be built for. Mirrors forge/game-json.js. */
export const TARGETS = [
    'wii', 'gc', 'ps1', 'gba', 'psp', 'genesis', 'n64', 'nds', 'dreamcast',
];

/** What the server picks when a forge names no console. */
export const TARGET_DEFAULT = 'wii';

/** The three visibility levels. Mirrors forge/game-json.js. */
export const VISIBILITY = ['private', 'unlisted', 'public'];

/** What a game is when nobody has said otherwise. */
export const VISIBILITY_DEFAULT = 'private';

/** What a token may carry. Mirrors server/pat.js's PAT_SCOPES. */
export const SCOPES = ['forge', 'build', 'publish'];

/** The server `npm start` puts up, and what `forge login` defaults to. */
export const DEFAULT_SERVER = 'http://127.0.0.1:3000';

/*
 * The genre templates, with the one fact a model needs to choose between
 * them: what the player DOES. Taken from templates/README.md's table.
 *
 * `wiiOnly` is the load-bearing field and the reason this is a list of
 * objects rather than of strings. Only templates/ -- the devkitPPC tree --
 * holds more than one; templates-ps1/, -gba/, -psp/, -genesis/, -n64/,
 * -nds/ and -dreamcast/ each contain `top-down` and nothing else. A model
 * that asked for a platformer on a Dreamcast would get a top-down game and
 * no explanation, so list_templates says which is which up front.
 *
 * THREE, NOT FOUR -- `stealth-3d` IS A DIRECTORY UNDER templates/ AND IS
 * NOT ONE OF THESE. forge/catalog.js states the rule and the reason: it is
 * a Studio starter, a months-long project for `forge studio`, deliberately
 * kept out of the catalog because pickTemplate() scores catalog prose
 * against a prompt and "a stealth game about my cat" must not land one.
 * `--template stealth-3d` is refused BY NAME there, with the command that
 * does work.
 *
 * Listing it here would have been worse than in the CLI, because a model
 * reading list_templates has no other way to find out. Caught by reading
 * forge/catalog.js rather than by a test: the first version of
 * test/mcp/catalog.test.js compared this list against the template
 * DIRECTORIES, which is the wrong source of truth and passed happily.
 */
export const TEMPLATES = [
    {
        name: 'top-down',
        plays: 'Move around a map from above and collect or avoid things.',
        wiiOnly: false,
    },
    {
        name: 'platformer',
        plays: 'Run and jump across platforms, with gravity.',
        wiiOnly: true,
    },
    {
        name: 'pointer-shooter',
        plays: 'Aim at the screen and shoot what appears.',
        wiiOnly: true,
    },
];

/*
 * Directories under templates/ that are NOT forge templates.
 *
 * Mirrors forge/catalog.js's STUDIO_STARTERS. Named here rather than
 * merely absent so list_templates can say what `stealth-3d` IS when a
 * model goes looking for it -- "it exists and this is the wrong tool for
 * it" is the useful answer, and an unexplained absence invites a model to
 * pass the name anyway and get a refusal it cannot interpret.
 */
export const STUDIO_STARTERS = ['stealth-3d'];

/** The consoles every template tree supports, as opposed to only `wii`/`gc`. */
export const EVERY_TARGET_TEMPLATE = 'top-down';

/**
 * Is this one of the nine consoles?
 *
 * Exported as a predicate rather than leaving callers to reach for
 * `TARGETS.includes`, so the refusal sentence is written once.
 */
export const isTarget = (value) => TARGETS.includes(value);

/** Is this one of the three levels? */
export const isVisibility = (value) => VISIBILITY.includes(value);

/**
 * The slug shape the server will accept in a URL.
 *
 * server/games.js's SLUG_PATTERN exactly: no leading, trailing or doubled
 * hyphen. Tighter than `[a-z0-9-]+`, and that tightness is the point -- it
 * cannot express `.`, `..` or `/`, so a slug that matches is safe to
 * interpolate into a path.
 */
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** server/build-jobs.js's shape for a build id. */
export const BUILD_ID_PATTERN = /^build_[0-9a-f]{16}$/;

/**
 * server/build-jobs.js's isFullName: `owner/name`, and neither half may be
 * `.` or `..`.
 */
export function isFullName(value) {
    if (typeof value !== 'string') {
        return false;
    }
    const match = /^([A-Za-z0-9._-]{1,100})\/([A-Za-z0-9._-]{1,100})$/.exec(value);
    if (!match) {
        return false;
    }
    return ![match[1], match[2]].some((half) => half === '.' || half === '..');
}
