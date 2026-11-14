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
    'tokens', 'install', 'burn',
];

export const USAGE = `forge -- Retro Forge from your terminal.

  forge login                        connect this terminal to a Retro Forge
  forge logout                       revoke this terminal's access token
  forge whoami                       who this terminal is, and what it may do

  forge new "<prompt>"               forge a game on the server and download it
  forge build [<dir>]                build local code on the server's toolbox
  forge list                         the games you can see
  forge open <slug>                  open a game's page in your browser
  forge publish <slug>               put one of your games in the gallery
  forge tokens                       the access tokens on your account

  forge install <slug>               write a game onto an SD card or memory
                                     stick, laid out the way the console
                                     wants it
  forge burn <slug>                  build a verified disc image and burn it,
                                     or print the one command that does

Options:
  --server <url>     which Retro Forge to talk to. Defaults to
                     $FORGE_SERVER, then whatever \`forge login\` last used,
                     then ${DEFAULT_SERVER}.
  --scope <list>     login only: what to grant, comma-separated. Any of
                     ${SCOPES.join(', ')}. Defaults to all three.
  --target <console> new/build only: ${TARGETS.join(', ')}.
                     \`new\` defaults to wii; \`build\` detects it from your
                     Makefile or CMakeLists and only needs this when it
                     cannot tell.
  --visibility <v>   new only: ${VISIBILITY.join(', ')}. Defaults to private.
  --out <dir>        new/build only: where packages and artefacts land.
                     Defaults to ./dist
  --no-download      new/build only: stream the log and stop, leaving the
                     output on the server.
  --from-repo        build only: build the GitHub repository you connected
                     on the website, instead of uploading this folder.
                     Takes the name: forge build --from-repo owner/name
  --media <path>     install: the mounted card to write to. Only needed
                     when nothing removable is mounted, or when more than
                     one thing is. burn: the optical device, if the default
                     is not the right one.
  --yes              install/burn only: skip the confirmation. For scripts;
                     it is never implied, and it still cannot reach a system
                     location.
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

  \`forge install <slug>\` finds your card, shows you the volume by name and
  the exact files it is about to write, and writes them only after you type
  yes. It lays them out as the console expects -- apps/ for a Wii,
  PSP/GAME/ for a PSP, the game's own folder for a cartridge -- then ejects.
  You never open a file manager and you never unzip anything.

  \`forge burn <slug>\` is the Dreamcast path, and the Dreamcast is the one
  console here with no "but": a stock, unmodified machine boots a burned
  CD-R, with no modchip and nothing installed. It verifies the image by
  reading it, then burns it if you have a drive and prints the exact one
  command if you do not. The disc does not SELF-boot until you supply your
  own IP.BIN bootstrap -- that file carries Sega's licence text, which this
  project does not generate -- and every one of those surfaces says so.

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
/*
 * EXPORTED SO A TEST CAN BE KEYED OFF THEM, not for callers.
 *
 * Both of the loops below end in a catch-all arm, and a catch-all cannot
 * fail: a flag added to one of these collections and forgotten in its switch
 * does not error -- it silently becomes a DIFFERENT flag. `--yes` became
 * --no-download and `--media` became --revoke, for one commit each, with
 * every existing test green. The guard is therefore an inventory driven by
 * these collections rather than a sample: every member must set its own
 * field. A tenth flag with no arm then fails immediately.
 */
export const VALUED = new Map([
    ['--server', 'a URL'],
    ['--media', 'the path of a mounted card'],
    ['--scope', `a comma-separated list of ${SCOPES.join(', ')}`],
    ['--target', `a console: ${TARGETS.join(', ')}`],
    ['--visibility', `one of ${VISIBILITY.join(', ')}`],
    ['--out', 'a directory'],
    ['--revoke', 'a token id'],
]);

/** Flags that are simply on. */
export const BOOLEAN = new Set(['--from-repo', '--json', '--no-download', '--mine', '--yes']);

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
        media: null,
        yes: false,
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
            } else if (arg === '--yes') {
                options.yes = true;
            } else {
                /*
                 * --no-download, the only one left. NAMED FLAGS ABOVE, NOT
                 * HERE: this arm is a catch-all, so a new boolean added to
                 * the set above and forgotten here does not fail -- it
                 * silently becomes --no-download. `--yes` did exactly that
                 * for one commit. A test now runs every member of BOOLEAN
                 * and asserts it sets its OWN field.
                 */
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
                case '--target': options.target = requireOneOf(arg, value, TARGETS); break;
                case '--visibility':
                    options.visibility = requireOneOf(arg, value, VISIBILITY); break;
                case '--out': options.out = value; break;
                case '--media': options.media = value; break;
                /* --revoke, and the same catch-all hazard as the booleans
                 * above: a new valued flag left out of this switch becomes a
                 * token id. `--media` did, until the test below caught it. */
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
export function parseScopeList(value) {
    const asked = String(value).split(',').map((part) => part.trim()).filter(Boolean);
    if (asked.length === 0) {
        throw new CliError(`--scope needs at least one of ${SCOPES.join(', ')}`);
    }
    const unknown = asked.filter((scope) => !SCOPES.includes(scope));
    if (unknown.length > 0) {
        throw new CliError(
            `unknown ${unknown.length === 1 ? 'scope' : 'scopes'} `
            + `${unknown.map((s) => `"${s}"`).join(', ')}. `
            + `Expected any of ${SCOPES.join(', ')}.`,
        );
    }
    /* Canonical order, so two logins asking for the same thing look the
     * same in `forge tokens`. */
    return SCOPES.filter((scope) => asked.includes(scope));
}
