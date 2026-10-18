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

import { TOOL_DESCRIPTIONS, TOOL_NAMES, createTools } from '../../forge/tools.js';

function fixture({ buildBudget = 4, buildResults = [{ ok: true, output: 'linking ... ok' }] } = {}) {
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
    /* Build output that listings and reads must skip. */
    mkdirSync(join(gameDir, 'build'), { recursive: true });
    writeFileSync(join(gameDir, 'build', 'main.o'), 'object');
    writeFileSync(join(gameDir, 'a-game.dol'), 'binary');

    const calls = [];
    let buildIndex = 0;
    const { handlers, state } = createTools({
        gameDir,
        readRoots: [common],
        buildBudget,
        runBuild: () => buildResults[Math.min(buildIndex++, buildResults.length - 1)],
        record: (call) => calls.push(call),
    });

    return { root, gameDir, common, sibling, handlers, state, calls };
}

const text = (result) => result.content[0].text;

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
