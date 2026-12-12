/*
 * The five tools the Agent SDK path gives the agent.
 *
 * Two of these tests exist because of a conflict between two prompts, and they
 * are checked in BOTH directions:
 *
 *   read_file MUST reach templates/common -- the system prompt tells the agent
 *   to read those headers rather than invent a libogc signature, and a literal
 *   game-folder read jail would force the invented signatures CLAUDE.md calls
 *   worse than a compile error.
 *
 *   write_file MUST NOT reach it -- that is the whole point of the jail, and
 *   the thing the headless path's --add-dir grant cannot promise.
 *
 * Testing only the refusal would let a jail that refuses everything pass;
 * testing only the allowance would let one that permits everything pass.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
    existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    DESCRIBE_MILESTONE,
    NOTE_KINDS,
    STUDIO_TOOL_NAMES,
    TOOL_DESCRIPTIONS,
    TOOL_NAMES,
    createTools,
    listProjectFiles,
} from '../../forge/tools.js';
import { NOTE_KIND_IDS } from '../../forge/memory.js';

function fixture({
    buildBudget = 4,
    buildResults = [{ ok: true, output: 'linking ... ok' }],
    art = null,
} = {}) {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'retroforge-tools-')));
    test.after(() => rmSync(root, { recursive: true, force: true }));

    const gameDir = join(root, 'games', 'a-game');
    const common = join(root, 'templates', 'common');
    const sibling = join(root, 'templates', 'platformer', 'source');
    mkdirSync(join(gameDir, 'source'), { recursive: true });
    mkdirSync(common, { recursive: true });
    mkdirSync(sibling, { recursive: true });

    writeFileSync(join(gameDir, 'source', 'main.c'), 'int main(void){return 0;}\n');
    writeFileSync(join(gameDir, 'source', 'config.h'), '#define GAME_TITLE "X"\n');
    writeFileSync(join(gameDir, 'Makefile'), 'TARGET := a-game\n');
    writeFileSync(join(common, 'sprite.h'), 'void sprite_integrate(Sprite *s);\n');
    writeFileSync(join(sibling, 'physics.c'), '/* another game */\n');
    /*
     * Build output that listings and reads must skip.
     *
     * TWO EXCLUSIONS, AND THEY MUST BE TESTABLE SEPARATELY. `main.o` and
     * `a-game.dol` are each caught by BOTH the directory rule
     * (SKIP_IN_LISTING) and the extension rule (SKIP_EXTENSIONS), so with
     * only those two files the listing assertions pass whichever guard is
     * working -- deleting the directory rule entirely left every test green.
     * `build/stale.c` has a source extension, so only the DIRECTORY rule can
     * exclude it; `.secret.c` likewise isolates the dotfile rule.
     */
    mkdirSync(join(gameDir, 'build'), { recursive: true });
    writeFileSync(join(gameDir, 'build', 'main.o'), 'object');
    writeFileSync(join(gameDir, 'build', 'stale.c'), '/* a stale copy */\n');
    writeFileSync(join(gameDir, '.secret.c'), '/* dotfile */\n');
    writeFileSync(join(gameDir, 'a-game.dol'), 'binary');

    const calls = [];
    let buildIndex = 0;
    const { handlers, state } = createTools({
        gameDir,
        readRoots: [common],
        buildBudget,
        runBuild: () => buildResults[Math.min(buildIndex++, buildResults.length - 1)],
        record: (call) => calls.push(call),
        art,
    });

    return { root, gameDir, common, sibling, handlers, state, calls };
}

const text = (result) => result.content[0].text;

/*
 * The studio variant of the fixture: the seventh tool, and the done contract
 * that requires a verdict. A separate helper rather than an option on
 * fixture(), so that every test above keeps asserting the SIX-tool set --
 * which is what makes "record_note is not in the game pipeline" a tested
 * property rather than an intention.
 */
function studioFixture({ buildBudget = 4 } = {}) {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'retroforge-studio-tools-')));
    test.after(() => rmSync(root, { recursive: true, force: true }));
    const gameDir = join(root, 'clone');
    mkdirSync(gameDir, { recursive: true });
    writeFileSync(join(gameDir, 'PLAN.md'), '# P\n');

    const calls = [];
    const recorded = [];
    const { handlers, state } = createTools({
        gameDir,
        buildBudget,
        runBuild: () => ({ ok: true, output: 'ok' }),
        record: (call) => calls.push(call),
        describe: DESCRIBE_MILESTONE,
        notes: (note) => recorded.push(note),
    });
    return { gameDir, handlers, state, calls, recorded };
}


test('the exported names match the handlers, so the allowlist cannot drift', () => {
    /*
     * The SDK allowlist is built from TOOL_NAMES. If a handler were renamed
     * without updating the list, the tool would simply never be callable --
     * no error, no message, just an agent with fewer tools than it was told
     * it had.
     */
    const { handlers } = fixture();
    assert.deepEqual(Object.keys(handlers).sort(), [...TOOL_NAMES].sort());
    for (const name of TOOL_NAMES) {
        assert.equal(typeof handlers[name], 'function', `${name} has no handler`);
        assert.ok(TOOL_DESCRIPTIONS[name]?.length > 40, `${name} has no real description`);
    }
});

test('read_file reads inside the game', async () => {
    const { handlers } = fixture();
    assert.match(text(await handlers.read_file({ path: 'source/main.c' })), /int main/);
    assert.match(text(await handlers.read_file({ path: 'Makefile' })), /TARGET := a-game/);
});

test('read_file CAN reach templates/common -- the headers the prompt demands', async () => {
    /* Without this the agent is forced to invent signatures. */
    const { handlers, common } = fixture();
    const relative = await handlers.read_file({ path: '../../templates/common/sprite.h' });
    assert.ok(!relative.isError, `relative read refused: ${text(relative)}`);
    assert.match(text(relative), /sprite_integrate/);

    const absolute = await handlers.read_file({ path: join(common, 'sprite.h') });
    assert.ok(!absolute.isError);
    assert.match(text(absolute), /sprite_integrate/);
});

test('read_file CANNOT reach a sibling template or anything else above', async () => {
    const { handlers, sibling } = fixture();
    for (const path of [
        '../../templates/platformer/source/physics.c',
        join(sibling, 'physics.c'),
        '../../templates/README.md',
        '../other-game/source/main.c',
        '/etc/passwd',
    ]) {
        const result = await handlers.read_file({ path });
        assert.ok(result.isError, `read_file should have refused ${path}`);
        assert.match(text(result), /outside/);
    }
});

test('write_file writes inside the game and creates parent directories', async () => {
    const { handlers, gameDir } = fixture();
    const result = await handlers.write_file({ path: 'source/shark.c', content: '/* new */\n' });
    assert.ok(!result.isError, text(result));
    assert.equal(readFileSync(join(gameDir, 'source', 'shark.c'), 'utf8'), '/* new */\n');

    await handlers.write_file({ path: 'source/deep/nested/x.c', content: 'y\n' });
    assert.ok(existsSync(join(gameDir, 'source', 'deep', 'nested', 'x.c')));
});

test('write_file CANNOT reach templates/common, even though read_file can', async () => {
    /*
     * The asymmetry is the design. On the headless path --add-dir grants write
     * access to all of templates/ and the only protection is a git diff after
     * the fact; here the shared engine is read-only by construction.
     */
    const { handlers, common } = fixture();
    const before = readFileSync(join(common, 'sprite.h'), 'utf8');

    for (const path of [
        '../../templates/common/sprite.h',
        join(common, 'sprite.h'),
        '../../templates/common/evil.c',
        '../other-game/source/main.c',
        '/tmp/retroforge-escape.c',
    ]) {
        const result = await handlers.write_file({ path, content: 'OWNED\n' });
        assert.ok(result.isError, `write_file should have refused ${path}`);
    }
    assert.equal(readFileSync(join(common, 'sprite.h'), 'utf8'), before,
        'the shared header was modified');
    assert.ok(!existsSync(join(common, 'evil.c')));
});

test('write_file refuses a non-string body rather than writing "undefined"', async () => {
    const { handlers, gameDir } = fixture();
    const result = await handlers.write_file({ path: 'source/x.c' });
    assert.ok(result.isError);
    assert.ok(!existsSync(join(gameDir, 'source', 'x.c')));
});

test('list_files shows the game and omits build output', async () => {
    const { handlers } = fixture();
    const listing = text(await handlers.list_files({}));
    assert.match(listing, /source\/main\.c/);
    assert.match(listing, /Makefile/);
    assert.ok(!listing.includes('build/'), 'build output was listed');
    assert.ok(!listing.includes('.dol'), 'a .dol was listed');
});

test('each exclusion is load-bearing on its own, not covered by its neighbour', () => {
    /*
     * THE TEST ABOVE WAS PASSING FOR THE WRONG REASON and a mutation proved
     * it: every file it checked was caught by the directory rule AND the
     * extension rule, so deleting the directory rule outright left it green.
     *
     * Three probes, each of which exactly ONE rule can exclude:
     *   build/stale.c  -- a source extension inside a skipped directory, so
     *                     only SKIP_IN_LISTING can drop it
     *   .secret.c      -- a source extension at the root, so only the dotfile
     *                     rule can drop it
     *   a-game.dol     -- outside any skipped directory, so only
     *                     SKIP_EXTENSIONS can drop it
     *
     * And one positive control, because a listing that excluded EVERYTHING
     * would satisfy all three negatives.
     */
    const { files } = listProjectFiles({ root: fixture().gameDir });

    assert.ok(!files.includes(join('build', 'stale.c')), 'SKIP_IN_LISTING is not doing its job');
    assert.ok(!files.some((f) => f.includes('.secret.c')), 'the dotfile rule is not doing its job');
    assert.ok(!files.includes('a-game.dol'), 'SKIP_EXTENSIONS is not doing its job');
    assert.ok(files.includes(join('source', 'main.c')), 'and it still lists the game');
});

test('a truncated listing says so, rather than reading as the whole game', async () => {
    /*
     * A silent cap is worse than a small one: the agent would conclude a file
     * does not exist because it fell off the end of a listing that looked
     * complete. 200 is the cap, so 260 files must produce a notice.
     */
    const { handlers, gameDir } = fixture();
    for (let i = 0; i < 260; i += 1) {
        writeFileSync(join(gameDir, 'source', `gen${i}.c`), '/* x */\n');
    }

    const listing = text(await handlers.list_files({}));
    assert.match(listing, /listing stopped at 200 files/);
    assert.match(listing, /subdirectory/, 'it must say what to do about it');

    /* And the notice is NOT printed when everything fitted -- otherwise every
     * listing would carry a warning and the warning would mean nothing. */
    const small = fixture();
    assert.ok(!text(await small.handlers.list_files({})).includes('listing stopped'));
});

test('list_files is jailed like write_file, not like read_file', async () => {
    /* A listing of templates/ would be a directory read outside the jail. */
    const { handlers } = fixture();
    for (const path of ['../..', '../../templates/common', '/etc']) {
        const result = await handlers.list_files({ path });
        assert.ok(result.isError, `list_files should have refused ${path}`);
    }
});

test('run_build returns the compiler output and counts attempts', async () => {
    const { handlers, state } = fixture({
        buildResults: [
            { ok: false, output: "main.c:12: error: expected ';'" },
            { ok: true, output: 'linking ... a-game.elf' },
        ],
    });

    const first = text(await handlers.run_build({}));
    assert.match(first, /BUILD FAILED/);
    assert.match(first, /expected ';'/, 'the agent must see the actual compiler error');
    assert.match(first, /build 1 of 4/);

    const second = text(await handlers.run_build({}));
    assert.match(second, /BUILD SUCCEEDED/);
    assert.equal(state.builds, 2);
    assert.equal(state.lastBuildOk, true);
});

test('run_build refuses past its budget, and says what to do instead', async () => {
    /*
     * The cap the headless path gets for free by counting invocations. Without
     * it the agent can compile forever; the refusal has to tell it how to
     * finish rather than just saying no.
     */
    const { handlers, state } = fixture({
        buildBudget: 2,
        buildResults: [{ ok: false, output: 'error' }],
    });

    assert.ok(!text(await handlers.run_build({})).includes('all 2 builds'));
    await handlers.run_build({});

    const refused = await handlers.run_build({});
    assert.ok(refused.isError);
    assert.match(text(refused), /used all 2 builds/);
    assert.match(text(refused), /description\.md/, 'it should still be told how to finish');
    assert.equal(state.builds, 2, 'a refused build must not count against the budget twice');
});

test('done writes description.md and marks the session finished', async () => {
    const { handlers, state, gameDir } = fixture();
    const paragraph =
        'Two hungry sharks patrol a narrow pool and the ball between them never slows down. '
        + 'Move your shark to keep the rally alive and slip the ball past the far side.';

    const result = await handlers.done({ description: paragraph });
    assert.ok(!result.isError, text(result));
    assert.equal(readFileSync(join(gameDir, 'description.md'), 'utf8'), `${paragraph}\n`);
    assert.equal(state.done, true);
    assert.equal(state.description, paragraph);
});

test('done refuses a missing or token description, so the run cannot end without one', async () => {
    /*
     * This is the structural half of Prompt 17's requirement. On the headless
     * path a truncated invocation skips description.md and forge catches it
     * after the build; here there is no way to finish without writing one.
     */
    const { handlers, state, gameDir } = fixture();
    for (const description of [undefined, '', '   ', 'A game.', 'short and not a paragraph', 42]) {
        const result = await handlers.done({ description });
        assert.ok(result.isError, `done should have refused ${JSON.stringify(description)}`);
        assert.match(text(result), /one paragraph/);
    }
    assert.equal(state.done, false);
    assert.ok(!existsSync(join(gameDir, 'description.md')));
});

test('every call is recorded, so the log can show what the agent actually did', () => {
    /* Evidence the headless path could not produce: it saw only the agent's
     * closing summary, never the individual edits. */
    return (async () => {
        const { handlers, calls } = fixture();
        await handlers.list_files({});
        await handlers.read_file({ path: 'source/main.c' });
        await handlers.write_file({ path: 'source/main.c', content: 'x\n' });
        await handlers.read_file({ path: '/etc/passwd' });
        await handlers.run_build({});

        assert.deepEqual(calls.map((c) => c.tool),
            ['list_files', 'read_file', 'write_file', 'read_file', 'run_build']);
        assert.deepEqual(calls.map((c) => c.ok), [true, true, true, false, true]);
        assert.match(calls[3].detail, /refused/, 'a refusal must be recorded as one');
        assert.match(calls[2].detail, /bytes/, 'a write should record its size');
    })();
});

/* --------------------------------------------------------- request_art */

/* A stand-in for forge/art.js. The real engine is covered in art.test.js;
 * what matters here is what the TOOL does with its answer. */
function fakeArt({ fellBack = false, throws = null } = {}) {
    const asked = [];
    return {
        asked,
        generate(request) {
            asked.push(request);
            if (throws) {
                throw new Error(throws);
            }
            return {
                path: join(request.gameDir, 'data', `${request.name}.png`),
                symbol: `${request.name}_png`,
                header: `${request.name}_png.h`,
                provider: fellBack ? 'procedural' : 'higgsfield',
                fellBack,
                reason: fellBack ? 'higgsfield refused the prompt as nsfw' : null,
            };
        },
    };
}

test('request_art returns the C symbol, not the image', async () => {
    /*
     * The agent never handles bytes. What it cannot guess -- and what nothing
     * warns it about -- is that data/player.png becomes `player_png` through
     * bin2s, so the tool says it outright, along with the header to include
     * and the load/free lifetime.
     */
    const art = fakeArt();
    const { handlers } = fixture({ art });

    const result = await handlers.request_art({
        name: 'player', kind: 'creature', width: 32, height: 32,
        description: 'a lone diver',
    });

    assert.ok(!result.isError, JSON.stringify(result));
    const text = result.content[0].text;
    assert.match(text, /player_png\.h/);
    assert.match(text, /art_load_png\(player_png, 32, 32\)/);
    assert.match(text, /sprite_draw_texture/);
    assert.match(text, /art_free/);
    /* The hardware rule, where the agent will actually read it. */
    assert.match(text, /no malloc in the frame loop/i);

    assert.deepEqual(art.asked[0].name, 'player');
    assert.deepEqual(art.asked[0].kind, 'creature');
});

test('request_art says when it did not get the art that was asked for', async () => {
    /* A silent substitution leaves somebody puzzled about why their sprite
     * looks nothing like their prompt. */
    const { handlers } = fixture({ art: fakeArt({ fellBack: true }) });
    const result = await handlers.request_art({ name: 'boss', description: 'a shark' });

    assert.ok(!result.isError);
    assert.match(result.content[0].text, /procedural was used|Note: procedural/);
    assert.match(result.content[0].text, /nsfw/);
});

test('a refusal for a missing art engine is RECORDED, not silent', async () => {
    /*
     * The bug this exists for: runSdkQuery accepted an `art` option and
     * never forwarded it to createTools, so the engine was always null in
     * the real pipeline -- and because this path returned without calling
     * note(), the refusals left no trace at all. An entire end-to-end run
     * read as "the agent never asked for art".
     */
    const { handlers, calls } = fixture({ art: null });
    await handlers.request_art({ name: 'player' });

    const recorded = calls.filter((c) => c.tool === 'request_art');
    assert.equal(recorded.length, 1, 'the refusal left no trace in the log');
    assert.equal(recorded[0].ok, false);
    assert.match(recorded[0].detail, /no art engine/);
});

test('request_art without an art engine refuses with something actionable', async () => {
    /*
     * Not an absent tool. A tool that exists on some runs and not others
     * leaves the agent unable to tell which it is in; a refusal that names
     * the alternative is something it can act on.
     */
    const { handlers } = fixture({ art: null });
    const result = await handlers.request_art({ name: 'player' });

    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /GRRLIB_Rectangle/);
});

test('a bad art request fails the tool, not the run', async () => {
    /* guarded() turns it into a message the agent can read and retry from --
     * the same contract as a jail refusal. */
    const { handlers, calls } = fixture({
        art: fakeArt({ throws: 'width must be one of 8, 16, 32, 64, not 30' }),
    });
    const result = await handlers.request_art({ name: 'player', width: 30 });

    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /width must be one of/);
    assert.ok(calls.some((c) => c.tool === 'request_art' && c.ok === false),
        'the failed call was not recorded');
});

test('every tool name in every set has a description, and no description is an orphan', () => {
    /*
     * The allowlist and the descriptions are read from the same list, so a
     * tool added to one and not the other is silently uncallable.
     *
     * BOTH SETS since Prompt 34, which added a seventh tool to the studio
     * pipeline only. Checking TOOL_NAMES alone would have let record_note ship
     * with no description -- the SDK would register a tool the agent is told
     * nothing about -- and the equality is still asserted against the UNION so
     * that a description for a tool no set contains is caught too.
     */
    assert.ok(TOOL_NAMES.includes('request_art'));
    assert.ok(STUDIO_TOOL_NAMES.includes('record_note'));

    const everyName = [...new Set([...TOOL_NAMES, ...STUDIO_TOOL_NAMES])];
    for (const name of everyName) {
        assert.equal(typeof TOOL_DESCRIPTIONS[name], 'string', `${name} has no description`);
        assert.ok(TOOL_DESCRIPTIONS[name].length > 40, `${name}'s description is a stub`);
    }
    assert.deepEqual(Object.keys(TOOL_DESCRIPTIONS).sort(), everyName.sort());
});

test('the studio set is the game set plus record_note and run_playtest, and nothing else', () => {
    /*
     * Derived rather than written out, so a tool added to TOOL_NAMES reaches
     * both pipelines. This asserts the derivation, which is the thing that
     * would silently stop being true if somebody replaced it with a literal.
     */
    const STUDIO_ONLY = ['record_note', 'run_playtest'];
    assert.deepEqual(
        STUDIO_TOOL_NAMES.filter((n) => !STUDIO_ONLY.includes(n)),
        TOOL_NAMES,
    );
    assert.equal(STUDIO_TOOL_NAMES.length, TOOL_NAMES.length + STUDIO_ONLY.length);
    /* The game set never gets them: a forge has no next session to carry a
     * note to, and builds consoles, not Godot games. */
    for (const name of STUDIO_ONLY) {
        assert.ok(!TOOL_NAMES.includes(name), `${name} leaked into the game set`);
    }
    /* Beside run_build (Prompt 57): both are how the agent checks its work. */
    assert.equal(
        STUDIO_TOOL_NAMES.indexOf('run_playtest'),
        STUDIO_TOOL_NAMES.indexOf('run_build') + 1,
    );
    /* Beside done, because both are things the agent does at the end. */
    assert.equal(
        STUDIO_TOOL_NAMES.indexOf('record_note'),
        STUDIO_TOOL_NAMES.indexOf('done') - 1,
    );
});

test('the note kinds the tool accepts are the kinds the memory file has headings for', () => {
    /*
     * tools.js duplicates this list as a literal rather than importing
     * memory.js, so that the tool set stays testable with no filesystem module
     * in the graph. This is the test that makes the duplication safe: a fourth
     * kind added to memory.js fails here instead of becoming a tool argument
     * with nowhere to be written.
     */
    assert.deepEqual([...NOTE_KINDS].sort(), [...NOTE_KIND_IDS].sort());
});

/* ---- record_note, and the pipeline that does not have it ---- */

test('record_note is NOT in the game pipeline at all', () => {
    /*
     * Absent, not present-and-refusing -- which is the opposite of how
     * request_art handles a missing art engine, and deliberately so. An agent
     * told to make art with no engine can carry on without it; an agent that
     * can SEE record_note has been promised its notes reach the next session,
     * and a tool that accepted them and dropped them would be a lie it had no
     * way to detect. A game forge has no next session.
     */
    const { handlers } = fixture();
    assert.equal(handlers.record_note, undefined);
    assert.ok(!TOOL_NAMES.includes('record_note'));
});

test('record_note hands the note to the sink and says where it went', async () => {
    const { handlers, recorded, state } = studioFixture();

    const result = await handlers.record_note({
        kind: 'constant',
        text: 'CAMERA_LAG 0.18 -- at 0.30 the camera reads as ice.',
    });

    assert.ok(!result.isError, text(result));
    /* The confirmation names the destination: an agent told only "ok" cannot
     * tell whether the thing it recorded will actually be read. */
    assert.match(text(result), /next session on this project will be told it/);
    assert.deepEqual(recorded, [{
        kind: 'constant',
        text: 'CAMERA_LAG 0.18 -- at 0.30 the camera reads as ice.',
    }]);
    assert.equal(state.notes, 1);
});

test('record_note can be called repeatedly and does not end the session', async () => {
    const { handlers, recorded, state } = studioFixture();
    await handlers.record_note({ kind: 'decision', text: 'One.' });
    await handlers.record_note({ kind: 'decision', text: 'Two.' });
    await handlers.record_note({ kind: 'hardware', text: 'Three.' });

    assert.equal(recorded.length, 3);
    assert.equal(state.notes, 3);
    assert.equal(state.done, false, 'record_note must not finish the session');
});

test('record_note refuses an unknown kind, listing the kinds there are', async () => {
    const { handlers, recorded, calls } = studioFixture();
    const result = await handlers.record_note({ kind: 'opinion', text: 'I like it.' });

    assert.ok(result.isError);
    assert.match(text(result), /decision, constant, hardware/);
    assert.deepEqual(recorded, [], 'nothing should have been recorded');
    assert.ok(calls.some((c) => c.tool === 'record_note' && c.ok === false),
        'the refusal was not recorded as a call');
});

test('record_note refuses an empty note rather than writing a blank bullet', async () => {
    const { handlers, recorded } = studioFixture();
    for (const empty of [undefined, '', '   ', '\n']) {
        const result = await handlers.record_note({ kind: 'decision', text: empty });
        assert.ok(result.isError, `"${empty}" should have been refused`);
    }
    assert.deepEqual(recorded, []);
});

/* ---- the acceptance verdict ---- */

test('done refuses without an acceptance verdict, and the session stays unfinished', async () => {
    /*
     * Checked before anything is recorded, so a done() missing the verdict is
     * retryable rather than finished-with-the-verdict-absent -- which the
     * caller would then have to guess, and guessing either way is the bug the
     * field exists to prevent.
     */
    const { handlers, state } = studioFixture();
    const paragraph = 'Added the watchman, its patrol waypoints and the vision cone, '
        + 'and tuned the cone to half a radian after the crate stopped hiding the courier.';

    const result = await handlers.done({ description: paragraph });
    assert.ok(result.isError);
    assert.match(text(result), /acceptance_met/);
    assert.equal(state.done, false);
    assert.equal(state.acceptanceMet, null);
});

test('done refuses a non-boolean verdict rather than coercing it', async () => {
    /*
     * "false", 0 and "no" are all truthy-or-falsy in ways that disagree with
     * each other. A coerced verdict is how an unfinished milestone gets marked
     * done.
     */
    const { handlers, state } = studioFixture();
    const paragraph = 'Added the watchman, its patrol waypoints and the vision cone, '
        + 'and tuned the cone to half a radian after the crate stopped hiding the courier.';

    for (const bad of ['true', 'false', 1, 0, null, 'yes']) {
        const result = await handlers.done({ description: paragraph, acceptance_met: bad });
        assert.ok(result.isError, `${JSON.stringify(bad)} should have been refused`);
        assert.equal(state.done, false);
    }
});

test('done records both halves of the verdict, true and false alike', async () => {
    const paragraph = 'Added the watchman, its patrol waypoints and the vision cone, '
        + 'and tuned the cone to half a radian after the crate stopped hiding the courier.';

    for (const verdict of [true, false]) {
        const { handlers, state } = studioFixture();
        const result = await handlers.done({ description: paragraph, acceptance_met: verdict });
        assert.ok(!result.isError, text(result));
        assert.equal(state.done, true);
        assert.equal(state.acceptanceMet, verdict);
        assert.match(state.description, /^Added the watchman/);
    }
});

test('done on the studio path writes no file into the checkout', async () => {
    /*
     * The description.md lesson, which cost a live run to find. Here the
     * agent's write root is a CLONE and forge commits with `git add --all`, so
     * a file written by done() would land in somebody's pull request.
     */
    const { handlers, gameDir } = studioFixture();
    const paragraph = 'Added the watchman, its patrol waypoints and the vision cone, '
        + 'and tuned the cone to half a radian after the crate stopped hiding the courier.';

    await handlers.done({ description: paragraph, acceptance_met: true });
    assert.equal(DESCRIBE_MILESTONE.file, null);
    assert.ok(!existsSync(join(gameDir, 'description.md')));
});

test('done still refuses a one-line description on the studio path', async () => {
    /* It becomes the project's permanent log entry as well as the PR body, so
     * the word count is higher here than DESCRIBE_CHANGE's. */
    const { handlers, state } = studioFixture();
    const result = await handlers.done({ description: 'Did the thing.', acceptance_met: true });
    assert.ok(result.isError);
    assert.equal(state.done, false);
    assert.equal(state.acceptanceMet, null, 'a refused done must not record a verdict');
});
