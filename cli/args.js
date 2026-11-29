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
import { LOCAL_AGENTS } from './local-agent.js';

/** The consoles a game can be built for. See the note in USAGE. */
export const TARGETS = [
    'wii', 'gc', 'ps1', 'gba', 'psp', 'genesis', 'n64', 'nds', 'dreamcast',
];

/** The three visibility levels, private by default on the server. */
export const VISIBILITY = ['private', 'unlisted', 'public'];

/** What a token may be granted. Mirrors server/pat.js's PAT_SCOPES. */
export const SCOPES = ['forge', 'build', 'publish'];

/*
 * The agent CLIs a `--local` run can drive.
 *
 * Imported from cli/local-agent.js rather than copied, which the three lists
 * above cannot do -- they mirror constants in `server/` and `forge/`, and this
 * directory may only reach its own siblings. This one IS a sibling, so the
 * list has one definition and `--local-agent`'s refusal cannot name a
 * different set from the one detection walks.
 */
export const LOCAL_AGENT_NAMES = LOCAL_AGENTS.map((agent) => agent.name);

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
    'tokens', 'install', 'burn',
];

export const USAGE = `forge -- Retro Forge from your terminal.

  forge login                        connect this terminal to a Retro Forge
  forge logout                       revoke this terminal's access token
  forge whoami                       who this terminal is, and what it may do

  forge new "<prompt>"               forge a game on the server and download it
  forge new "<prompt>" --local       forge it with YOUR AI, on this machine
  forge build [<dir>]                build local code on the server's toolbox
  forge list                         the games you can see
  forge open <slug> [<dir>]          pull a game's source into a folder
                                     (--browser opens its page instead)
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
  --media <path>     install: the mounted card to write to. Only needed
                     when nothing removable is mounted, or when more than
                     one thing is. burn: the optical device, if the default
                     is not the right one.
  --yes              install/burn only: skip the confirmation. For scripts;
                     it is never implied, and it still cannot reach a system
                     location.
  --local            new only: run the AI on THIS machine, on the Claude or
                     ChatGPT subscription you already pay for, and only the
                     build on the server. Needs Claude Code or the Codex
                     CLI installed and signed in.
  --local-agent <n>  new --local only: which CLI to drive, one of
                     ${LOCAL_AGENT_NAMES.join(', ')}. Omitted, the first
                     installed and signed-in one is used.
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
  \`forge new "<prompt>" --local\` is for the subscription you already have.
  A consumer Claude or ChatGPT plan cannot be used from a server, so this
  mode runs the AGENT here -- through your own signed-in CLI -- and sends
  only the finished source up to be compiled. The server hands down the same
  prompt and the same files a hosted forge would use, so the game is written
  to the same brief. You pay your AI provider nothing extra; the operator
  pays for the build.

  It produces a PACKAGE, not a page: there is no gallery entry and no slug
  to \`forge open\`, because no forge ran on the server. The artefacts land
  in ./dist like any other build.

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
 * Both loops below USED to end in a catch-all arm, and a catch-all cannot
 * fail: a flag added to one of these collections and forgotten in its
 * switch did not error -- it silently became a DIFFERENT flag. `--yes`
 * became --no-download, `--media` became --revoke, and `--local` became
 * --no-download, one commit each, with every existing test green.
 *
 * Prompt 44 replaced both catch-alls with a THROWING default, so the
 * failure is now loud at the first unnamed flag. These stay exported
 * anyway: the test that walks them is what proves the switch names every
 * member, and a throw only fires for a flag somebody actually passes.
 */
export const VALUED = new Map([
    ['--server', 'a URL'],
    ['--media', 'the path of a mounted card'],
    /* Which agent CLI drives a --local run, when more than one is installed
     * and signed in. Named rather than guessed so a user with both can
     * choose; omitted, the first usable one wins. */
    ['--local-agent', `one of ${LOCAL_AGENT_NAMES.join(', ')}`],
    ['--scope', `a comma-separated list of ${SCOPES.join(', ')}`],
    ['--target', `a console: ${TARGETS.join(', ')}`],
    ['--visibility', `one of ${VISIBILITY.join(', ')}`],
    ['--out', 'a directory'],
    ['--revoke', 'a token id'],
]);

/** Flags that are simply on. */
export const BOOLEAN = new Set([
    '--from-repo', '--json', '--no-download', '--mine',
    /* Prompt 44: run the AI on this machine, on your own subscription, and
     * only the build on the server. */
    '--local',
    /* Prompt 47 changed what `forge open` does. This asks for what it used
     * to do, rather than deleting it out from under anybody's script. */
    '--browser',
    /* Prompt 45: install/burn only -- skip the confirmation. */
    '--yes',
]);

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
        /* Prompt 44: run the agent here, on your own subscription. */
        local: false,
        localAgent: null,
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
            /*
             * EVERY FLAG NAMED, AND AN UNNAMED ONE THROWS. This used to end in
             * an `else` that set `download = false`, which meant adding a flag
             * to BOOLEAN without touching this switch silently made it an
             * alias for `--no-download` -- and `--local` did exactly that:
             * `forge new "a diver" --local` parsed cleanly, turned the download
             * off, and reported no `local` option at all.
             *
             * A flag in the table with no case here is a bug in this file, so
             * it says so rather than becoming a different flag.
             */
            switch (arg) {
                case '--from-repo': options.fromRepo = true; break;
                case '--json': options.json = true; break;
                case '--mine': options.mine = true; break;
                case '--no-download': options.download = false; break;
                case '--local': options.local = true; break;
                /* Prompt 47. A case here rather than nothing, because the
                 * default below THROWS -- which is the guard this comment is
                 * about doing its job on the very next flag to arrive. */
                case '--browser': options.browser = true; break;
                /* Prompt 45. Named, not left to the default, which throws. */
                case '--yes': options.yes = true; break;
                default: throw new CliError(
                    `${arg} is in this client's flag table and nothing reads it. `
                    + 'That is a bug in forge, not in your command.',
                );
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
                case '--revoke': options.revoke = value; break;
                case '--local-agent':
                    options.localAgent = requireOneOf(arg, value, LOCAL_AGENT_NAMES); break;
                /* Same reasoning as the boolean switch above, and the same bug
                 * caught: with `default: options.revoke = value`, a
                 * `--local-agent codex` arrived as a token id to revoke. */
                /* Prompt 45. Named for the same reason. */
                case '--media': options.media = value; break;
                default: throw new CliError(
                    `${arg} is in this client's flag table and nothing reads it. `
                    + 'That is a bug in forge, not in your command.',
                );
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
