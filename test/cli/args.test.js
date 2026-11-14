/*
 * cli/args.js -- the flags, and the three lists it copies from the server.
 *
 * IMPORTED, not spawned, which is the point of args.js being a module of its
 * own. test/forge/cli-args.test.js has to drive `node forge/cli.js` as a
 * subprocess and pull SUBCOMMANDS out of the source with a regex, because
 * that file calls main() at module scope. Nothing here runs anything. The
 * real binary is still driven as a process in forge.test.js, for the exit
 * codes an import cannot see.
 *
 * THE LOAD-BEARING TESTS ARE THE AGREEMENT ONES. cli/ may not import from
 * server/ or forge/, so TARGETS, VISIBILITY and SCOPES are hand-copied there
 * -- and a hand-copied list in this repo has gone stale before
 * (forge-smoke.sh's game.json keys, twice). A TEST is not published, so it
 * can import both sides and compare them, which turns the copy from a risk
 * into a pinned duplicate.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    BOOLEAN,
    VALUED,
    DEFAULT_SERVER,
    SCOPES,
    SUBCOMMANDS,
    TARGETS,
    USAGE,
    VISIBILITY,
    parseArgs,
    parseScopeList,
} from '../../cli/args.js';
import { CliError } from '../../cli/errors.js';
import { TARGETS as SERVER_TARGETS, VISIBILITY_LEVELS } from '../../forge/game-json.js';
import { PAT_SCOPES } from '../../server/pat.js';

/* ------------------------------------------- the copies agree with the server */

test('the console list matches the server, console for console and in order', () => {
    assert.deepEqual(TARGETS, [...SERVER_TARGETS]);
});

test('the visibility list matches the server', () => {
    assert.deepEqual(VISIBILITY, [...VISIBILITY_LEVELS]);
});

test('the scope list matches the server', () => {
    assert.deepEqual(SCOPES, [...PAT_SCOPES]);
});

test('every console, level and scope is named in --help', () => {
    /*
     * Driven off the lists rather than written out, so a tenth console cannot
     * be added to the flag and left out of the text that tells somebody it
     * exists. forge/cli.js carries the same pin for its own usage.
     */
    for (const target of TARGETS) {
        assert.ok(USAGE.includes(target), `--help never mentions ${target}`);
    }
    for (const level of VISIBILITY) {
        assert.ok(USAGE.includes(level), `--help never mentions ${level}`);
    }
    for (const scope of SCOPES) {
        assert.ok(USAGE.includes(scope), `--help never mentions ${scope}`);
    }
});

test('every subcommand appears in --help', () => {
    for (const name of SUBCOMMANDS) {
        assert.ok(USAGE.includes(`forge ${name}`),
            `--help never mentions \`forge ${name}\`, so nobody discovers it`);
    }
});

test('--help names every exit code the CLI can produce', () => {
    /* A script branching on 2 or 3 needs them written down somewhere, and
     * this is the only documentation a `npm i -g` user has. */
    for (const fragment of ['0 ok', '1 something went wrong', '2 this terminal', '3 the forge']) {
        assert.ok(USAGE.includes(fragment), fragment);
    }
});

test('the default server is the one `npm start` puts up', () => {
    /* server/index.js's DEFAULT_HOST and PORT. Spelled out rather than
     * imported, because importing it here would not prove cli/args.js got it
     * right -- and this is the string a first-time user depends on. */
    assert.equal(DEFAULT_SERVER, 'http://127.0.0.1:3000');
    assert.ok(USAGE.includes(DEFAULT_SERVER));
});

/* ----------------------------------------------------------------- parsing */

test('a bare `forge` and `forge --help` both print the usage', () => {
    assert.equal(parseArgs([]).command, 'help');
    assert.equal(parseArgs(['--help']).command, 'help');
    assert.equal(parseArgs(['-h']).command, 'help');
    /* --help wins over a command, so `forge new --help` explains rather than
     * spending money. */
    assert.equal(parseArgs(['new', 'a game', '--help']).command, 'help');
});

test('--version is its own command', () => {
    assert.equal(parseArgs(['--version']).command, 'version');
});

test('every subcommand parses to itself, with the rest as positionals', () => {
    for (const name of SUBCOMMANDS) {
        const parsed = parseArgs([name, 'extra']);
        assert.equal(parsed.command, name, name);
        assert.deepEqual(parsed.positional, ['extra'], name);
    }
});

test('a word that is not a command suggests `forge new` rather than guessing', () => {
    /*
     * The deliberate difference from `node forge/cli.js`, where a bare quoted
     * string IS the prompt. This program is the one strangers install, and a
     * typo'd subcommand silently becoming a game idea -- which spends money
     * -- is the wrong way to be forgiving.
     */
    assert.throws(() => parseArgs(['a game about sharks']), (error) => {
        assert.ok(error instanceof CliError);
        assert.match(error.message, /is not a forge command/);
        assert.match(error.message, /forge new "a game about sharks"/);
        return true;
    });
});

test('an unknown flag is refused, never taken as a value', () => {
    assert.throws(() => parseArgs(['new', 'a game', '--targte', 'wii']),
        /unknown option --targte/);
});

test('a valued flag refuses a missing value rather than eating the next flag', () => {
    for (const flag of ['--server', '--scope', '--target', '--visibility', '--out', '--revoke']) {
        /* Followed by another flag... */
        assert.throws(() => parseArgs(['new', 'a game', flag, '--json']),
            new RegExp(`\\${flag} needs`), flag);
        /* ...and at the end of the line, with nothing after it at all. */
        assert.throws(() => parseArgs(['new', 'a game', flag]),
            new RegExp(`\\${flag} needs`), flag);
    }
});

test('--target and --visibility are closed sets, refused by name', () => {
    assert.throws(() => parseArgs(['new', 'a game', '--target', 'snes']),
        /--target must be one of .*got "snes"/);
    assert.throws(() => parseArgs(['new', 'a game', '--visibility', 'secret']),
        /--visibility must be one of .*got "secret"/);
    /*
     * And the positive controls, on a command this build has. The flags are
     * global in the parser -- which command carries one is not its business
     * -- so `login` serves, and using a name that is not in SUBCOMMANDS yet
     * would make these fail on the command rather than the flag.
     */
    assert.equal(parseArgs(['login', '--target', 'nds']).options.target, 'nds');
    assert.equal(
        parseArgs(['login', '--visibility', 'public']).options.visibility, 'public');
});

test('the boolean flags are flags, and --no-download reads as download: false', () => {
    const parsed = parseArgs(['login', '--from-repo', '--json', '--no-download']);
    assert.equal(parsed.options.fromRepo, true);
    assert.equal(parsed.options.json, true);
    assert.equal(parsed.options.download, false);

    /* The default is the useful one: a forge you cannot download is not what
     * anybody will mean by `forge new`. */
    assert.equal(parseArgs(['login']).options.download, true);
});

test('a flag may come before its subcommand, which is how people type', () => {
    const parsed = parseArgs(['--server', 'http://example.test', 'whoami']);
    assert.equal(parsed.command, 'whoami');
    assert.equal(parsed.options.server, 'http://example.test');
});

/* ------------------------------------------------------------- scope lists */

test('--scope takes a comma list, in a canonical order', () => {
    assert.deepEqual(parseScopeList('publish,forge'), ['forge', 'publish']);
    assert.deepEqual(parseScopeList(' forge , build '), ['forge', 'build']);
    assert.deepEqual(parseScopeList('build,build'), ['build']);
});

test('a misspelled scope is refused by NAME, not quietly narrowed', () => {
    /* server/pat.js's rule, enforced one layer earlier so nobody walks to a
     * browser before being told. */
    assert.throws(() => parseScopeList('forge,publsh'), /"publsh"/);
    assert.throws(() => parseScopeList(''), /--scope needs at least one/);
    assert.throws(() => parseScopeList(',,'), /--scope needs at least one/);
});

/*
 * EVERY FLAG SETS ITS OWN FIELD, driven by the flag tables themselves.
 *
 * Both parsing loops end in a catch-all `default`/`else`, and a catch-all
 * cannot fail. A flag added to BOOLEAN or VALUED but left out of its switch
 * silently becomes a different flag -- `--yes` set `download: false` and
 * `--media` set `revoke`, each for one commit, with every test in this file
 * green. Sampling a few flags cannot catch that; the inventory can, and it
 * grows by itself when a tenth flag is added.
 */
test('every BOOLEAN flag sets its own field and nothing else', () => {
    /* The field each flag owns. A new member of BOOLEAN with no row here
     * fails the completeness check below rather than being untested. */
    const owns = {
        '--from-repo': 'fromRepo',
        '--json': 'json',
        '--mine': 'mine',
        '--yes': 'yes',
        '--no-download': 'download',
    };
    assert.deepEqual(Object.keys(owns).sort(), [...BOOLEAN].sort(),
        'the table and BOOLEAN have drifted apart');

    const base = parseArgs(['list']).options;
    for (const [flag, field] of Object.entries(owns)) {
        const { options } = parseArgs(['list', flag]);
        /* --no-download is the one that turns a true OFF; the rest turn a
         * false ON. Either way it must be the only field that moved. */
        const expected = flag === '--no-download' ? false : true;
        assert.equal(options[field], expected, `${flag} did not set ${field}`);

        const moved = Object.keys(options)
            .filter((key) => options[key] !== base[key]);
        assert.deepEqual(moved, [field],
            `${flag} changed ${moved.join(', ')} instead of just ${field}`);
    }
});

test('every VALUED flag sets its own field and nothing else', () => {
    const owns = {
        '--server': ['server', 'http://example.test'],
        '--scope': ['scope', 'forge'],
        '--target': ['target', 'psp'],
        '--visibility': ['visibility', 'public'],
        '--out': ['out', 'somewhere'],
        '--revoke': ['revoke', 'tok_1'],
        '--media': ['media', '/Volumes/FORGESD'],
    };
    assert.deepEqual(Object.keys(owns).sort(), [...VALUED.keys()].sort(),
        'the table and VALUED have drifted apart');

    const base = parseArgs(['list']).options;
    for (const [flag, [field, value]] of Object.entries(owns)) {
        const { options } = parseArgs(['list', flag, value]);
        const moved = Object.keys(options)
            .filter((key) => options[key] !== base[key]);
        assert.deepEqual(moved, [field],
            `${flag} changed ${moved.join(', ')} instead of just ${field}`);
    }
});

test('--media and --yes are install flags that reach the options', () => {
    const { command, positional, options } = parseArgs([
        'install', 'demo-game', '--media', '/Volumes/FORGESD', '--yes',
    ]);
    assert.equal(command, 'install');
    assert.deepEqual(positional, ['demo-game']);
    assert.equal(options.media, '/Volumes/FORGESD');
    assert.equal(options.yes, true);
    /* The two fields the catch-all arms would have corrupted. */
    assert.equal(options.download, true);
    assert.equal(options.revoke, null);
});

test('--media refuses a missing value rather than eating --yes', () => {
    assert.throws(() => parseArgs(['install', 'demo', '--media', '--yes']),
        /--media needs the path of a mounted card/);
    assert.throws(() => parseArgs(['install', 'demo', '--media']),
        /--media needs the path of a mounted card/);
});
