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
    DEFAULT_SERVER,
    LOCAL_AGENT_NAMES,
    SCOPES,
    SUBCOMMANDS,
    TARGETS,
    USAGE,
    VISIBILITY,
    VALUED,
    parseArgs,
    parseScopeList,
} from '../../cli/args.js';
import { LOCAL_AGENTS } from '../../cli/local-agent.js';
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
    /*
     * THE SUBSTANCE, NOT ONE PHRASING. Prompt 46 made --target a list and
     * routed it through parseList, the same parser --scope uses, so the
     * wording is the shared one -- "unknown console "snes". Expected any of
     * ...". What must hold is what a refusal has to DO: name the thing that
     * was typed, so a typo is visible, and name every console that would have
     * worked, so there is something to do about it.
     */
    assert.throws(() => parseArgs(['new', 'a game', '--target', 'snes']),
        /"snes"[\s\S]*wii, gc, ps1, gba, psp, genesis, n64, nds, dreamcast/);
    /* A LIST is refused if ANY member is -- accepting the good ones and
     * dropping the rest would forge for fewer consoles than were asked for. */
    assert.throws(() => parseArgs(['new', 'a game', '--target', 'wii,snes']),
        /"snes"/);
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

/* ------------------------------------------- every flag reaches an option */

test('EVERY FLAG IN THE TABLES CHANGES EXACTLY ONE OPTION', () => {
    /*
     * The guard for a bug this file's own tables made twice in one commit.
     *
     * Both branches of the parser used to end in a catch-all -- `else {
     * options.download = false }` and `default: options.revoke = value` -- so
     * a flag added to BOOLEAN or VALUED without a case became a silent alias
     * for whichever flag the catch-all served. `--local` parsed cleanly, left
     * no `local` option, and turned the download OFF; `--local-agent codex`
     * arrived as a token id to revoke. Neither raised anything.
     *
     * So the tables are walked rather than a list of flags being written out
     * again here: a flag added tomorrow is covered without a second edit, and
     * the only way to pass is for the parser to name it.
     */
    const base = parseArgs(['new', 'a diver']).options;
    assert.ok(BOOLEAN.size > 0 && VALUED.size > 0, 'empty tables would make this vacuous');

    /*
     * ONE FLAG SETS TWO OPTIONS ON PURPOSE, and it is NAMED here rather than
     * the assertion being relaxed to "one or more" -- which would readmit
     * exactly the catch-all bug described above, since a fall-through also
     * changes one option.
     *
     * Prompt 46 made `--target` populate `targets`, the list the server now
     * reads, AND mirror its primary into `target` for a server that predates
     * it. That is two keys from ONE declared case, not a flag landing in
     * somebody else's branch. The expected keys are spelled out so the pair
     * cannot quietly become a different pair.
     */
    const SETS_A_DECLARED_PAIR = new Map([['--target', ['target', 'targets']]]);

    const changedBy = new Map();
    for (const flag of BOOLEAN) {
        const after = parseArgs(['new', 'a diver', flag]).options;
        const changed = Object.keys(after).filter((key) => after[key] !== base[key]);
        assert.deepEqual(changed.length, 1,
            `${flag} changed ${changed.length} options (${changed.join(', ')})`);
        changedBy.set(flag, changed[0]);
    }
    for (const flag of VALUED.keys()) {
        /* A value each flag will accept: the constrained ones validate it. */
        const value = {
            '--scope': 'forge',
            '--target': 'wii',
            '--visibility': 'public',
            '--local-agent': 'claude',
        }[flag] ?? 'something';
        const after = parseArgs(['new', 'a diver', flag, value]).options;
        const changed = Object.keys(after).filter(
            (key) => JSON.stringify(after[key]) !== JSON.stringify(base[key]),
        );
        const declared = SETS_A_DECLARED_PAIR.get(flag);
        if (declared) {
            assert.deepEqual([...changed].sort(), [...declared].sort(),
                `${flag} is declared to set exactly ${declared.join(' and ')}, `
                + `and set ${changed.join(', ')}`);
        } else {
            assert.deepEqual(changed.length, 1,
                `${flag} changed ${changed.length} options (${changed.join(', ')})`);
        }
        changedBy.set(flag, changed[0]);
    }

    /* AND NO TWO FLAGS CHANGE THE SAME ONE, which is the half that catches an
     * alias. Without it, two flags both setting `download` would each pass the
     * check above. */
    const byOption = new Map();
    for (const [flag, option] of changedBy) {
        if (byOption.has(option)) {
            assert.fail(
                `${flag} and ${byOption.get(option)} both change \`${option}\``,
            );
        }
        byOption.set(option, flag);
    }
});

test('--local is its own flag, not an alias for --no-download', () => {
    /* The specific case. A local run downloads its package like any other,
     * and the first version of this silently did not. */
    const options = parseArgs(['new', 'a diver', '--local']).options;
    assert.equal(options.local, true);
    assert.equal(options.download, true);
    assert.equal(options.localAgent, null);

    /* And the two compose. */
    const both = parseArgs(['new', 'a diver', '--local', '--no-download']).options;
    assert.equal(both.local, true);
    assert.equal(both.download, false);
});

test('--local-agent names one of the CLIs the client can actually drive', () => {
    /*
     * The list comes from cli/local-agent.js rather than being written here,
     * so the refusal cannot name a different set from the one detection walks
     * -- which is the drift the three TARGETS/VISIBILITY/SCOPES copies above
     * cannot avoid, because those mirror constants in server/ and forge/ and
     * this directory may only reach its own siblings.
     */
    assert.deepEqual(LOCAL_AGENT_NAMES, LOCAL_AGENTS.map((agent) => agent.name));
    assert.equal(parseArgs(['new', 'x', '--local-agent', 'codex']).options.localAgent, 'codex');
    assert.throws(() => parseArgs(['new', 'x', '--local-agent', 'vim']),
        /must be one of claude, codex/);
    assert.throws(() => parseArgs(['new', 'x', '--local-agent']),
        /--local-agent needs one of claude, codex/);
});

test('A FLAG WITH NO CASE IS A LOUD BUG, not a silent alias', () => {
    /*
     * The guard the explicit switches exist for, probed directly -- because
     * with every current flag named, the old catch-all is UNREACHABLE and
     * restoring it changes nothing. A mutation putting
     * `default: options.download = false` back survived every other test in
     * this file, which is precisely the shape of the bug: harmless today,
     * and it silently eats the next flag somebody adds.
     *
     * So a flag is added to the table with no case for it, which is exactly
     * what the next prompt will do by accident.
     */
    BOOLEAN.add('--invented');
    try {
        assert.throws(() => parseArgs(['new', 'a diver', '--invented']), (error) => {
            assert.match(error.message, /nothing reads it/);
            assert.match(error.message, /a bug in forge, not in your command/);
            return true;
        });
    } finally {
        BOOLEAN.delete('--invented');
    }

    VALUED.set('--invented-too', 'a value');
    try {
        assert.throws(() => parseArgs(['new', 'a diver', '--invented-too', 'x']),
            /nothing reads it/);
    } finally {
        VALUED.delete('--invented-too');
    }

    /* And the tables are back as they were, so nothing after this is running
     * against a mutated parser. */
    assert.equal(BOOLEAN.has('--invented'), false);
    assert.equal(VALUED.has('--invented-too'), false);
});
