/*
 * playtest-godot.test.js -- the script the studio agent's run_playtest runs
 * (Prompt 57). It runs a stranger's game, so the sandbox and the safety check
 * are asserted the way build-godot.sh's are; it must also never EXPORT, which
 * is what keeps it cheap enough to run after every change.
 *
 * The two real runs stop before Docker on purpose: CI's fast jobs have none.
 * The play itself was run with Godot 4.7.2 for this prompt, and its output is
 * test/fixtures/playtest-{pass,fail}.txt (read by test/forge/playtest.test.js).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SCRIPT = 'toolchain/playtest-godot.sh';
const source = () => readFileSync(SCRIPT, 'utf8');

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'quovel-playtest-sh-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

const run = (...args) => {
    const r = spawnSync('bash', [SCRIPT, ...args], { encoding: 'utf8' });
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
};

test('the game runs in the same sandbox as a build, with no network', () => {
    const script = source();
    assert.match(script, /"\$\{RETROFORGE_SANDBOX\[@\]\}"/);
    assert.match(script, /"\$\{RETROFORGE_NO_NETWORK\[@\]\}"/);
});

test('the safety check runs before the game does', () => {
    const script = source();
    const check = script.indexOf('check-godot-safety.py');
    const docker = script.indexOf('docker run');
    assert.ok(check > 0 && check < docker, 'a game is scanned before any of its code runs');
});

test('it plays the self-test and exports nothing', () => {
    /* CODE only: the header says in words that nothing goes to dist/, and a
     * scan of the raw text matched the sentence that denies it. */
    const code = source().split('\n').filter((l) => !l.trimStart().startsWith('#')).join('\n');
    assert.match(code, /--script res:\/\/tests\/selftest\.gd/);
    assert.doesNotMatch(code, /--export-(release|debug)/);
    assert.doesNotMatch(code, /\bdist\//);
});

test('the import\'s progress lines are kept out of the output the agent reads', () => {
    /* About 150 lines for the stealth template, which pushed the FAIL lines
     * off the tail on the first real run. */
    assert.match(source(), /--import >\/tmp\/import\.log 2>&1/);
});

test('a folder that is not a Godot game exits 2: nothing was played', () => {
    const { code, out } = run(scratch());
    assert.equal(code, 2, out);
    assert.match(out, /no project\.godot/);
});

test('a Godot game with no self-test exits 2, not 1', () => {
    /* forge/playtest.js reads 2 as "nothing was played" and does not charge
     * the agent's budget for it; 1 is reserved for a game that was played and
     * failed. */
    const dir = scratch();
    writeFileSync(join(dir, 'project.godot'), 'config_version=5\n');
    mkdirSync(join(dir, 'scripts'));
    const { code, out } = run(dir);
    assert.equal(code, 2, out);
    assert.match(out, /no tests\/selftest\.gd/);
});
