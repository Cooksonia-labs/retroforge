/*
 * args.js -- the flags, and the help text they have to agree with.
 *
 * IMPORTABLE, UNLIKE forge/cli.js's PARSER, AND THAT IS THE POINT OF THE
 * SPLIT. That file calls main() at module scope, so
 * test/forge/cli-args.test.js can only drive it as a subprocess and has to
 * pull SUBCOMMANDS out of the source text with a regex -- its own comment
 * says "parseArgs cannot be imported, and the only honest way to test the
 * flags is to run the thing". Nothing here runs anything, so a test imports
 * it and asserts on values. The real binary is ALSO driven as a subprocess in
 * test/cli/forge.test.js, because exit codes and stderr are part of the
 * contract and an import cannot see those.
 *
 * Hand-rolled, like forge/cli.js's: there is no argument-parsing dependency
 * in this repo and `cli/` may not add one (see cli/forge.js's header).
 */

import { CliError } from './errors.js';

/** The consoles a game can be built for. See the note in USAGE. */
export const TARGETS = [
    'wii', 'gc', 'ps1', 'gba', 'psp', 'genesis', 'n64', 'nds', 'dreamcast',
];

/** The three visibility levels, private by default on the server. */
export const VISIBILITY = ['private', 'unlisted', 'public'];

/** What a token may be granted. Mirrors server/pat.js's PAT_SCOPES. */
export const SCOPES = ['forge', 'build', 'publish'];

/*
 * The versioned API this client speaks, as ONE constant.
 *
 * Prompt 36 wrote `/api/...` at seventeen call sites across five files.
 * Prompt 37 versions them, and interpolating a constant rather than editing
 * seventeen literals is the difference between a v2 being one line and a v2
 * being an exercise in grep -- the mistake that matters there is the site
 * somebody misses, which keeps working against the old prefix and goes
 * unnoticed until it is removed.
 *
 * THE LINKS IN A RESPONSE STILL WIN over anything built from this.
 * cli/new.js and cli/build.js follow `started.stream` and the download field
 * out of the 201 and only fall back to a constructed path, which
 * test/cli/new.test.js pins with a fixture pointing somewhere else entirely.
 * This is for the FIRST request of a conversation, where there is no link to
 * follow yet.
 */
export const API = '/api/v1';

/*
 * THREE LISTS COPIED FROM THE SERVER, AND THE COPY IS DELIBERATE.
 *
 * `cli/` is published as an npm package and may import nothing outside
 * itself, so it cannot read forge/game-json.js's TARGETS the way
 * server/create.js does. The alternative to copying is not validating here at
 * all -- which would mean `forge new --target wi` spent a round trip to be
 * told, and `forge login --scope publsh` walked somebody to a browser first.
 *
 * What makes the copy safe is that the SERVER still validates: these lists
 * only decide how early a mistake is caught, never what is allowed. A list
 * that went stale would let a flag through to be refused one layer later with
 * the server's own sentence, which is the failure mode worth having.
 * test/cli/args.test.js asserts they agree with the server's today.
 */

/** The default server, which is the one `npm start` puts up. */
export const DEFAULT_SERVER = 'http://127.0.0.1:3000';

/*
 * SUBCOMMANDS AND THE USAGE TEXT GROW TOGETHER, ONE COMMIT AT A TIME.
 *
 * A name here that cli/forge.js has no arm for would be a command somebody
 * reads about in --help and cannot run, and a name missing from the text is a
 * command nobody discovers. Two tests hold both directions:
 * test/cli/args.test.js asserts every name appears in USAGE, and
 * test/cli/forge.test.js runs each one and asserts the runner dispatches it.
 * So this list is what works TODAY, not what is planned.
 */
export const SUBCOMMANDS = [
    'login', 'logout', 'whoami', 'new', 'build', 'list', 'open', 'publish',
    'tokens',
];

export const USAGE = `forge -- Retro Forge from your terminal.

  forge login                        connect this terminal to a Retro Forge
  forge logout                       revoke this terminal's access token
  forge whoami                       who this terminal is, and what it may do

  forge new "<prompt>"               forge a game on the server and download it
  forge build [<dir>]                build local code on the server's toolbox
  forge list                         the games you can see
  forge open <slug> [<dir>]          pull a game's source into a folder
                                     (--browser opens its page instead)
  forge publish <slug>               put one of your games in the gallery
  forge tokens                       the access tokens on your account

Options:
  --server <url>     which Retro Forge to talk to. Defaults to
                     $FORGE_SERVER, then whatever \`forge login\` last used,
                     then ${DEFAULT_SERVER}.
  --scope <list>     login only: what to grant, comma-separated. Any of
                     ${SCOPES.join(', ')}. Defaults to all three.
  --target <list>    new/build only: ${TARGETS.join(', ')}.
                     \`new\` takes one OR MORE, comma-separated -- a game is
                     for the consoles you pick, and \`--target wii,gba,psp\`
                     is one forge, one run against the daily cap and three
                     packages. Every console asked for must build, or the run
                     fails. Defaults to wii.
                     \`build\` takes one: it compiles code that already
                     exists, and detects the console from your Makefile or
                     CMakeLists, so it only needs this when it cannot tell.
  --visibility <v>   new only: ${VISIBILITY.join(', ')}. Defaults to private.
  --out <dir>        new/build only: where packages and artefacts land.
                     Defaults to ./dist
  --no-download      new/build only: stream the log and stop, leaving the
                     output on the server.
  --from-repo        build only: build the GitHub repository you connected
                     on the website, instead of uploading this folder.
                     Takes the name: forge build --from-repo owner/name
  --mine             list only: only the games you own.
  --revoke <id>      tokens only: revoke one by its id.
  --json             print machine-readable JSON instead of a table.
  -h, --help         this text.
  --version          the version of this CLI.

  \`forge build\` uploads the source files in the current directory -- never
  .git, node_modules, dist or build -- compiles them in the server's
  container, and writes what came out to ./dist/<build id>/. Anything it
  cannot upload is listed by name before it starts. Your machine never
  compiles anything and needs no toolchain.

  \`forge build --from-repo owner/name\` builds a repository you connected on
  the website instead, so nothing is uploaded at all -- the server clones it.

Notes:
  Nothing here needs Docker, a checkout, or an API key. The server owns the
  toolchains; this is a client.

  \`forge login\` prints a short code and a URL. Open the URL in a browser
  where you are signed in, type the code, and this terminal gets a token
  stored in ~/.forge/config.json, readable only by you.

  \`forge new\` takes 5-25 minutes, because a real agent writes a real game
  and a real compiler builds it. The log streams while that happens and the
  package downloads to ./dist when it goes green. Ctrl-C stops WATCHING; it
  does not stop the forge, and the game will be there afterwards.

  Games are private when they are made. \`forge publish\` is what puts one in
  the gallery, and it needs a token with the publish scope -- so a token
  granted only \`forge\` can make games and cannot show them to strangers.

Exit codes: 0 ok, 1 something went wrong, 2 this terminal is not connected
(run \`forge login\`), 3 the forge or build failed on the server.`;

/** Flags that take a value, and the sentence said when the value is missing. */
const VALUED = new Map([
    ['--server', 'a URL'],
    ['--scope', `a comma-separated list of ${SCOPES.join(', ')}`],
    ['--target', `a console: ${TARGETS.join(', ')}`],
    ['--visibility', `one of ${VISIBILITY.join(', ')}`],
    ['--out', 'a directory'],
    ['--revoke', 'a token id'],
]);

/** Flags that are simply on. */
const BOOLEAN = new Set(['--from-repo', '--json', '--no-download', '--mine', '--browser']);

/**
 * argv (without node and the script) into a command and its options.
 *
 * Throws CliError for anything it cannot read, which cli/forge.js prints as
 * one line with no stack: an unknown flag is an answer, not a bug in this
 * program.
 *
 * @param {string[]} argv
 */
export function parseArgs(argv) {
    const options = {
        server: null,
        scope: null,
        target: null,
        visibility: null,
        out: null,
        revoke: null,
        fromRepo: false,
        mine: false,
        json: false,
        download: true,
        help: false,
        version: false,
    };
    const positional = [];

    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];

        if (arg === '-h' || arg === '--help') {
            options.help = true;
            continue;
        }
        if (arg === '--version') {
            options.version = true;
            continue;
        }
        if (BOOLEAN.has(arg)) {
            if (arg === '--from-repo') {
                options.fromRepo = true;
            } else if (arg === '--json') {
                options.json = true;
            } else if (arg === '--mine') {
                options.mine = true;
            } else if (arg === '--browser') {
                /* Prompt 47 changed what `forge open` does. This asks for
                 * what it used to do, rather than deleting it out from under
                 * anybody's script. */
                options.browser = true;
            } else {
                options.download = false;
            }
            continue;
        }
        if (VALUED.has(arg)) {
            const value = argv[i + 1];
            /*
             * A flag at the end of the line, or one followed by another flag,
             * must not EAT the next thing: `forge new --target --json` would
             * otherwise ask for a console called "--json", and `forge new "a
             * game" --visibility` would ask for one called undefined.
             */
            if (value === undefined || value.startsWith('-')) {
                throw new CliError(`${arg} needs ${VALUED.get(arg)}`);
            }
            i += 1;
            switch (arg) {
                case '--server': options.server = value; break;
                case '--scope': options.scope = parseScopeList(value); break;
                case '--target': {
                    /*
                     * ONE OR MORE CONSOLES since Prompt 46 -- `--target
                     * wii,gba,psp`. A game is for the consoles its creator
                     * picks, and the server takes a `targets` list.
                     *
                     * `target` is kept beside it, as the primary, because
                     * this package talks to a server that may be older than
                     * it: one that predates Prompt 46 reads `target` and
                     * ignores `targets`, so sending both means a single
                     * console still works against either. A list against an
                     * old server builds the first, which is the honest
                     * degradation -- it cannot build what it does not know
                     * about.
                     */
                    options.targets = parseList(arg, 'console', value, TARGETS);
                    [options.target] = options.targets;
                    break;
                }
                case '--visibility':
                    options.visibility = requireOneOf(arg, value, VISIBILITY); break;
                case '--out': options.out = value; break;
                default: options.revoke = value; break;
            }
            continue;
        }
        /* An unknown flag is refused rather than taken as a prompt: a typo
         * like --targte would otherwise become the name of a game. */
        if (arg.startsWith('-') && arg !== '-') {
            throw new CliError(`unknown option ${arg}\n\n${USAGE}`);
        }
        positional.push(arg);
    }

    const [first, ...rest] = positional;
    const command = SUBCOMMANDS.includes(first) ? first : null;

    if (options.help || (command === null && positional.length === 0 && !options.version)) {
        return { command: 'help', positional: [], options };
    }
    if (options.version) {
        return { command: 'version', positional: [], options };
    }
    if (command === null) {
        /*
         * NOT read as a prompt, which is where this CLI differs from
         * `node forge/cli.js` on purpose. There, a bare quoted string IS the
         * prompt; here `forge new "..."` is explicit, because the same word
         * cannot be both a subcommand and a game idea without one of them
         * being a surprise -- and this program is the one strangers install.
         */
        throw new CliError(
            `"${first}" is not a forge command. Did you mean \`forge new "${first}"\`?`
            + `\n\n${USAGE}`,
        );
    }

    return { command, positional: rest, options };
}

function requireOneOf(flag, value, allowed) {
    if (!allowed.includes(value)) {
        throw new CliError(
            `${flag} must be one of ${allowed.join(', ')}, got "${value}"`,
        );
    }
    return value;
}

/**
 * `--scope forge,publish` into a validated list.
 *
 * Refused by name, not quietly narrowed: a misspelled scope is a permission
 * that never applies, which is server/pat.js's rule and the reason for
 * catching it here rather than after somebody has walked to a browser.
 */
/**
 * `a,b,c` into a validated list, in the canonical order of `allowed`.
 *
 * GENERALISED IN PROMPT 46, when `--target` became a list too. The two flags
 * want exactly the same thing -- refuse unknown members BY NAME, refuse an
 * empty list, and return them in a fixed order so two requests for the same
 * set look identical afterwards -- and a second copy of that would have been
 * a second set of words for the same refusal.
 *
 * `noun` is a word rather than the flag, so the message reads "unknown console
 * \"snes\"" rather than "unknown --target": somebody who typed a console name
 * is looking for the console name in the error.
 *
 * @param {string} flag the flag as typed, for the empty-list message
 * @param {string} noun singular, for the unknown-member message
 * @param {string} value the raw comma-separated argument
 * @param {string[]} allowed the closed set, in canonical order
 */
export function parseList(flag, noun, value, allowed) {
    const asked = String(value).split(',').map((part) => part.trim()).filter(Boolean);
    if (asked.length === 0) {
        throw new CliError(`${flag} needs at least one of ${allowed.join(', ')}`);
    }
    const unknown = asked.filter((member) => !allowed.includes(member));
    if (unknown.length > 0) {
        throw new CliError(
            `unknown ${noun}${unknown.length === 1 ? '' : 's'} `
            + `${unknown.map((one) => `"${one}"`).join(', ')}. `
            + `Expected any of ${allowed.join(', ')}.`,
        );
    }
    /* Canonical order, so two logins asking for the same thing look the
     * same in `forge tokens` -- and so two forges for the same consoles
     * produce the same argv. */
    return allowed.filter((member) => asked.includes(member));
}

export function parseScopeList(value) {
    return parseList('--scope', 'scope', value, SCOPES);
}
