/*
 * Copying a template into games/<slug>/ and renaming it.
 *
 * Two guards here are tested by being made to FAIL, which is the only way to
 * know they work: assertNoArtifacts() against a planted .dol, and
 * verifyRename() against a half-applied rename. Both of those are the kind of
 * check that passes forever once it has quietly stopped looking at anything.
 *
 * Every case runs against the real templates/ rather than a fixture, because
 * the thing being checked is this code's agreement with three hand-written
 * Makefiles, three config.h files and three main.c files that differ from each
 * other on purpose.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    ScaffoldError,
    applyRename,
    assertNoArtifacts,
    copyTemplate,
    fingerprint,
    verifyRename,
} from '../../forge/scaffold.js';
import { deriveLongDescription, deriveShortDescription, deriveTitle, slugify } from '../../forge/slug.js';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const TEMPLATES = ['pointer-shooter', 'platformer', 'top-down'];
const DONE_WHEN = 'pong but the paddles are sharks';

/* A fixed instant: meta.xml carries a release_date, and a test that compared
 * against the real clock would be asserting the time of day. */
const FIXED_NOW = new Date(Date.UTC(2026, 9, 13, 15, 20, 0));

/* mkdtemp rather than a fixed path: several of these sessions run at once on
 * this machine, and two of them sharing a scratch directory would look like a
 * bug in the code under test. */
function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-scaffold-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

function forge(templateName, prompt = DONE_WHEN, options = {}) {
    const slug = slugify(prompt);
    const title = deriveTitle(prompt);
    const dir = join(options.into ?? scratch(), slug);
    const files = copyTemplate({ from: join(REPO, 'templates', templateName), to: dir, ...options });
    const changed = applyRename({
        dir,
        slug,
        title,
        shortDescription: deriveShortDescription(prompt),
        longDescription: deriveLongDescription(prompt, templateName),
        now: FIXED_NOW,
    });
    return { dir, slug, title, files, changed };
}

const read = (dir, rel) => readFileSync(join(dir, rel), 'utf8');

test('the copy is exactly what git tracks for that template', () => {
    /*
     * An independent oracle for the deny list. git already knows which files
     * in a template are source and which are build output -- .gitignore says
     * so -- so agreeing with `git ls-files` proves the walk excludes precisely
     * the artifacts and nothing a game needs.
     */
    for (const name of TEMPLATES) {
        const tracked = execFileSync('git', ['ls-files', `templates/${name}`], { cwd: REPO })
            .toString()
            .trim()
            .split('\n')
            .map((p) => p.replace(`templates/${name}/`, ''))
            .sort();
        assert.ok(tracked.length > 5, `${name}: git tracks only ${tracked.length} files?`);

        const { files } = forge(name);
        assert.deepEqual(files, tracked, `${name}: copy set differs from the tracked set`);
    }
});

test('the copy carries no build artifacts, above all no stale .dol', () => {
    /*
     * The trap this is for: toolchain/build.sh looks for <game-name>.dol and,
     * not finding one, ACCEPTS A LONE *.dol (build.sh:108-117). A copied
     * platformer.dol is exactly that, so a run that compiled nothing at all
     * could still package and ship an unmodified Cavern Run under the new
     * game's name.
     */
    for (const name of TEMPLATES) {
        const { dir, files } = forge(name);
        for (const file of files) {
            assert.ok(!/\.(dol|elf|map|o|d)$/.test(file), `${name} copied ${file}`);
            assert.ok(!file.startsWith('build/'), `${name} copied ${file}`);
            assert.ok(!file.endsWith('icon.png'), `${name} copied ${file}`);
        }
        assert.doesNotThrow(() => assertNoArtifacts(dir));
    }
});

test('assertNoArtifacts fails on a planted .dol', () => {
    /* The guard above passing proves nothing until the guard is shown to be
     * capable of failing. */
    const { dir } = forge('platformer');
    writeFileSync(join(dir, 'platformer.dol'), 'not really a dol');
    assert.throws(() => assertNoArtifacts(dir), ScaffoldError);
});

test('assertNoArtifacts fails on a planted build/ directory', () => {
    const { dir } = forge('platformer');
    mkdirSync(join(dir, 'build'), { recursive: true });
    writeFileSync(join(dir, 'build', 'main.o'), 'object');
    assert.throws(() => assertNoArtifacts(dir), ScaffoldError);
});

test('the Makefile TARGET becomes the slug', () => {
    for (const name of TEMPLATES) {
        const { dir, slug } = forge(name);
        const target = read(dir, 'Makefile').match(/^TARGET\s*:=\s*(\S+)$/m);
        assert.ok(target, `${name}: no TARGET line`);
        assert.equal(target[1], slug);
    }
});

test('the copied Makefile can still find templates/common', () => {
    /*
     * The COMMON line has to list both ../common and ../../templates/common,
     * or a game in games/<slug>/ compiles with no shared sources at all --
     * and $(wildcard) finding nothing is silent, so the first symptom is an
     * unresolved #include a long way from the cause.
     */
    for (const name of TEMPLATES) {
        const { dir } = forge(name);
        const makefile = read(dir, 'Makefile');
        assert.match(makefile, /\.\.\/\.\.\/templates\/common/,
            `${name}: the copy cannot reach templates/common from games/<slug>/`);
        assert.match(makefile, /^COMMON\s*:=/m);
    }
});

/*
 * WHERE A TEMPLATE KEEPS ITS TITLE, resolved rather than assumed.
 *
 * Prompt 46 split top-down's config.h, moving the console-independent half
 * -- the title, the save name, the counts, the scores and every colour --
 * into a theme.h the console trees share. platformer and pointer-shooter
 * are not split and still keep both in config.h. A test that named one file
 * would be blind to a split template or wrong about an unsplit one, which is
 * the same mistake forge/scaffold.js resolves per game.
 */
const reskinHeader = (dir) => (existsSync(join(dir, 'source', 'theme.h'))
    ? 'source/theme.h'
    : 'source/config.h');

test('the title screen and the Homebrew Channel name agree with the title', () => {
    for (const name of TEMPLATES) {
        const { dir, title } = forge(name);
        const header = read(dir, reskinHeader(dir));
        const found = header.match(/^#define\s+GAME_TITLE\s+"([^"]*)"/m);
        assert.ok(found, `${name}: no GAME_TITLE in ${reskinHeader(dir)}`);
        assert.equal(found[1], title, `${name}: GAME_TITLE`);
        assert.equal(read(dir, 'meta.xml').match(/<name>([^<]*)<\/name>/)[1], title);
    }
});

test('the save file is this game\'s, wherever the template keeps its name', () => {
    /*
     * The per-template split that makes a hand-written rename unreliable:
     * platformer has SAVE_NAME in config.h and top-down has it in theme.h
     * since Prompt 46, while pointer-shooter passes a literal to
     * hiscore_mount() in main.c. Miss any of the three and the new game loads
     * and overwrites the high score of the template it came from.
     */
    const viaConfig = [];
    const viaMain = [];

    for (const name of TEMPLATES) {
        const { dir, slug } = forge(name);
        const saveName = read(dir, reskinHeader(dir)).match(/^#define\s+SAVE_NAME\s+"([^"]*)"/m);
        const mounted = read(dir, 'source/main.c').match(/hiscore_mount\("([^"]*)"/);

        if (saveName) {
            assert.equal(saveName[1], slug, `${name}: SAVE_NAME`);
            viaConfig.push(name);
            /* And main.c must still reference the constant rather than have
             * been turned into a duplicate literal. */
            assert.match(read(dir, 'source/main.c'), /hiscore_mount\(SAVE_NAME\)/);
        } else {
            assert.ok(mounted, `${name}: has neither SAVE_NAME nor a literal mount name`);
            assert.equal(mounted[1], slug, `${name}: hiscore_mount() literal`);
            viaMain.push(name);
        }
    }

    /* Both branches must have been exercised, or one of them is dead code that
     * nothing here is checking. */
    assert.deepEqual(viaConfig, ['platformer', 'top-down']);
    assert.deepEqual(viaMain, ['pointer-shooter']);
});

test('meta.xml descriptions stop describing the template', () => {
    /*
     * A stale long_description is a lying string shipped to the Homebrew
     * Channel, and no build, test or lint in this repo can see it: it compiles
     * and packages perfectly while telling the player about six levels of
     * coins and spikes in a game about sharks.
     */
    const { dir } = forge('platformer');
    const meta = read(dir, 'meta.xml');
    assert.ok(!meta.includes('Cavern Run'), 'the working title survived');
    assert.ok(!meta.includes('D-pad runs and 2 jumps'), 'the template blurb survived');
    assert.ok(meta.includes(DONE_WHEN), 'the prompt is nowhere in meta.xml');
    assert.match(meta, /<release_date>20261013152000<\/release_date>/, 'the injected clock');
    assert.match(meta, /<coder>Quovel<\/coder>/);
});

test('a prompt full of XML metacharacters produces a parseable meta.xml', () => {
    const nasty = 'tom & jerry <script> "quoted" pong';
    const { dir } = forge('top-down', nasty);
    const meta = read(dir, 'meta.xml');

    assert.ok(meta.includes('&amp;'), 'the ampersand is escaped');
    assert.ok(!/<script>/.test(meta), 'the angle brackets are escaped');

    /*
     * Parsed rather than pattern-matched: an escaping bug that happens to look
     * fine to a regex still breaks the Homebrew Channel's parser. Python's
     * stdlib is already what package-sd.sh and make-icon.sh verify themselves
     * with, so this adds no dependency.
     *
     * stdlib ElementTree, not defusedxml: the usual XXE and entity-expansion
     * worries need attacker-controlled XML, and this file is the output of the
     * escaper two lines up, from a string literal in this test. escapeXml()
     * turns every & into &amp;, so no DOCTYPE or entity reference can exist in
     * what gets parsed -- and adding a third-party Python package to run one
     * assertion is against the language rules in CLAUDE.md anyway.
     */
    const parsed = execFileSync('python3', [
        '-c',
        'import sys,xml.etree.ElementTree as ET;' +
        'r=ET.parse(sys.argv[1]).getroot();' +
        'print(r.findtext("short_description"))',
        join(dir, 'meta.xml'),
    ]).toString().trim();
    assert.ok(parsed.includes('&'), `round-tripped text was "${parsed}"`);
    assert.ok(parsed.includes('<script>'), 'the literal text should survive unescaping');
});

test('a C-metacharacter prompt produces a compilable GAME_TITLE', () => {
    /* slugify/deriveTitle fold everything to [A-Z0-9 ], so there should be no
     * quote or backslash to escape -- asserted rather than assumed, because a
     * stray " in a #define is a compile error inside the container, which is
     * the slowest possible place to find out. */
    const { dir } = forge('platformer', 'a game about "quotes" and \\backslashes\\ and 100%');
    const title = read(dir, 'source/config.h').match(/^#define\s+GAME_TITLE\s+"([^"]*)"/m)[1];
    assert.match(title, /^[A-Z0-9 ]+$/, `GAME_TITLE was "${title}"`);
});

test('verifyRename passes on a correctly renamed game', () => {
    for (const name of TEMPLATES) {
        const { dir, slug, title } = forge(name);
        assert.deepEqual(verifyRename(dir, { slug, title }), [], `${name}`);
    }
});

test('verifyRename fails on each field it is supposed to cover', () => {
    /*
     * One corruption at a time, each wrong in exactly one way, so a pass can
     * only mean that particular check fired. Breaking several at once would let
     * a single working check stand in for all of them.
     */
    const corruptions = [
        ['Makefile', /^TARGET\s*:=.*$/m, 'TARGET      := platformer', /TARGET/],
        ['meta.xml', /<name>[^<]*<\/name>/, '<name>Cavern Run</name>', /<name>/],
        ['source/config.h', /^#define\s+GAME_TITLE\s+".*"$/m,
            '#define GAME_TITLE "CAVERN RUN"', /GAME_TITLE/],
        ['source/config.h', /^#define\s+SAVE_NAME\s+".*"$/m,
            '#define SAVE_NAME "platformer"', /SAVE_NAME/],
    ];

    for (const [file, pattern, wrong, expected] of corruptions) {
        const { dir, slug, title } = forge('platformer');
        const path = join(dir, file);
        const before = readFileSync(path, 'utf8');
        assert.match(before, pattern, `${file}: the corruption target must exist`);
        writeFileSync(path, before.replace(pattern, wrong));

        const problems = verifyRename(dir, { slug, title });
        assert.equal(problems.length, 1, `${file}/${expected}: got ${JSON.stringify(problems)}`);
        assert.match(problems[0], expected);
    }
});

test('verifyRename fails when a game has no save name at all', () => {
    /* Not a corruption of a value but a removal of the whole field, which is
     * the case that would otherwise pass by having nothing to check. */
    const { dir, slug, title } = forge('pointer-shooter');
    const mainC = join(dir, 'source/main.c');
    writeFileSync(mainC, readFileSync(mainC, 'utf8')
        .replace(/hiscore_mount\("[^"]*"\)/, 'hiscore_mount(NULL)'));

    const problems = verifyRename(dir, { slug, title });
    assert.equal(problems.length, 1, JSON.stringify(problems));
    assert.match(problems[0], /save file is not this game's/);
});

test('applying the rename twice changes nothing', () => {
    /*
     * Forge re-runs on the same prompt with --force, and a rename that was not
     * idempotent would compound: a title inside a title, an escaped ampersand
     * escaped again.
     */
    const prompt = 'tom & jerry pong';
    const { dir, slug, title } = forge('top-down', prompt);
    const snapshot = ['Makefile', 'meta.xml', 'source/config.h', 'source/main.c']
        .map((f) => read(dir, f));

    applyRename({
        dir,
        slug,
        title,
        shortDescription: deriveShortDescription(prompt),
        longDescription: deriveLongDescription(prompt, 'top-down'),
        now: FIXED_NOW,
    });

    const after = ['Makefile', 'meta.xml', 'source/config.h', 'source/main.c']
        .map((f) => read(dir, f));
    assert.deepEqual(after, snapshot);
});

test('copyTemplate refuses to overwrite an existing game', () => {
    const into = scratch();
    const { dir } = forge('platformer', DONE_WHEN, { into });
    assert.ok(existsSync(dir));

    /* Half-overwriting a game somebody has since edited by hand would leave a
     * mixture that neither version would build from. */
    assert.throws(() => forge('platformer', DONE_WHEN, { into }), ScaffoldError);
    assert.throws(() => forge('platformer', DONE_WHEN, { into }), /--force/);
});

test('--force replaces a game rather than merging into it', () => {
    const into = scratch();
    const first = forge('platformer', DONE_WHEN, { into });
    writeFileSync(join(first.dir, 'source', 'leftover.c'), '/* from the old game */');

    const second = forge('top-down', DONE_WHEN, { into, force: true });
    assert.equal(second.dir, first.dir, 'same slug, same directory');
    assert.ok(!existsSync(join(second.dir, 'source', 'leftover.c')),
        'a file from the replaced game survived');
    assert.ok(existsSync(join(second.dir, 'source', 'arena.c')), 'top-down was not copied');
});

test('fingerprint changes on a source edit and not on log or build noise', () => {
    /*
     * This is what tells forge whether the agent did any work at all, so it has
     * to be sensitive to a one-character source edit and blind to everything
     * that moves on its own during a run. If it were blind to the edit, forge
     * would refuse every real forge; if it were sensitive to the log -- which is
     * written DURING the run, inside the same directory -- it would accept an
     * agent that did nothing, which is the case it exists to catch.
     */
    const { dir } = forge('platformer');
    const scaffolded = fingerprint(dir);

    assert.equal(fingerprint(dir), scaffolded, 'not deterministic');

    writeFileSync(join(dir, 'forge-log.md'), '# a log being written during the run\n');
    assert.equal(fingerprint(dir), scaffolded, 'the forge log moved the fingerprint');

    mkdirSync(join(dir, 'build'), { recursive: true });
    writeFileSync(join(dir, 'build', 'main.o'), 'object code');
    writeFileSync(join(dir, 'platformer.dol'), 'a binary');
    assert.equal(fingerprint(dir), scaffolded, 'build output moved the fingerprint');

    const configH = join(dir, 'source', 'config.h');
    writeFileSync(configH, `${readFileSync(configH, 'utf8')}\n/* one edit */\n`);
    assert.notEqual(fingerprint(dir), scaffolded, 'a source edit did not move it');
});

test('fingerprint notices a new file and a deleted one', () => {
    const { dir } = forge('top-down');
    const scaffolded = fingerprint(dir);

    const added = join(dir, 'source', 'shark.c');
    writeFileSync(added, '/* a new behaviour file */\n');
    const withAdded = fingerprint(dir);
    assert.notEqual(withAdded, scaffolded, 'an added file did not move it');

    rmSync(added);
    assert.equal(fingerprint(dir), scaffolded, 'removing the file did not restore it');

    rmSync(join(dir, 'source', 'enemy.c'));
    assert.notEqual(fingerprint(dir), scaffolded, 'a deleted file did not move it');
});

test('copyTemplate refuses a directory that is not a template', () => {
    const empty = join(scratch(), 'empty');
    mkdirSync(empty, { recursive: true });
    assert.throws(() => copyTemplate({ from: empty, to: join(scratch(), 'out') }), ScaffoldError);
    assert.throws(() => copyTemplate({ from: join(scratch(), 'nope'), to: join(scratch(), 'out') }),
        ScaffoldError);
});

test('applyRename refuses a directory missing the files it has to edit', () => {
    const dir = join(scratch(), 'not-a-game');
    mkdirSync(join(dir, 'source'), { recursive: true });
    writeFileSync(join(dir, 'Makefile'), 'TARGET := x\n');
    assert.throws(() => applyRename({
        dir,
        slug: 'x',
        title: 'X',
        shortDescription: 'x',
        longDescription: 'x',
        now: FIXED_NOW,
    }), ScaffoldError);
});

/*
 * December 2026 review. substitute() takes a replacement STRING, and in one
 * of those $$ $' $` and $& are patterns -- so a title from a stranger's prompt
 * was not written as typed. "Make $$$ Fast" lost a dollar sign in meta.xml,
 * and "$'" pasted the rest of the file into the in-game title's C string,
 * which then does not compile. Every value is now written literally.
 */
test('a title, coder or description with $ in it is written exactly as given', () => {
    const dir = join(scratch(), 'cash-game');
    copyTemplate({ from: join(REPO, 'templates', 'top-down'), to: dir });
    const title = "Make $$$ Fast $' $& $` $1";
    applyRename({
        dir,
        slug: 'cash-game',
        title,
        coder: 'Pay $$ Me',
        shortDescription: 'Short $& one',
        longDescription: "Long $' one",
        now: FIXED_NOW,
    });
    const meta = read(dir, 'meta.xml');
    assert.ok(meta.includes('<name>Make $$$ Fast $&apos; $&amp; $` $1</name>'), meta);
    assert.ok(meta.includes('<coder>Pay $$ Me</coder>'), meta);
    assert.ok(meta.includes('Long $&apos; one'), meta);
    assert.ok(meta.includes('Short $&amp; one'), meta);
    assert.equal(meta.split('<name>').length, 2, 'the file was pasted into itself');
    const theme = read(dir, 'source/theme.h');
    assert.ok(theme.includes('#define GAME_TITLE "Make $$$ Fast $\' $& $` $1"'), 'the C string holds the title as typed');
    assert.equal(theme.split('#define').length, read(join(REPO, 'templates', 'top-down'), 'source/theme.h').split('#define').length,
        'theme.h was not pasted into itself');
});

test('a prompt with $ in it forges a game whose metadata says what was typed', () => {
    /* The real path: deriveTitle drops $, but both descriptions keep it. */
    const { dir } = forge('top-down', "a heist where you steal $$$ and $' coins");
    const meta = read(dir, 'meta.xml');
    assert.ok(meta.includes('steal $$$ and $&apos; coins'), meta);
    assert.equal(meta.split('<long_description>').length, 2);
});
