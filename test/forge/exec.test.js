/*
 * What forge makes of a `claude -p --output-format json` reply.
 *
 * These run the REAL runClaude() against a stub binary on disk, because the
 * thing being tested is the parse of a reply shape -- and a fake runClaude
 * would be a fake of the parse.
 *
 * The case that matters is the error subtypes. `result` is on the SUCCESS
 * subtype only; error_during_execution, error_max_turns and
 * error_max_budget_usd carry `errors[]` and no `result` at all. forge read
 * `.result ?? stdout` until Prompt 19 and therefore logged the entire JSON
 * object on exactly the failures somebody needs to read.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runClaude } from '../../forge/exec.js';

/* A stub `claude` that prints whatever this test wants on stdout. */
function withReply(stdout) {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-exec-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    const bin = join(dir, 'claude');
    writeFileSync(bin, `#!/bin/sh\ncat <<'REPLY'\n${stdout}\nREPLY\n`);
    chmodSync(bin, 0o755);

    return runClaude({
        cwd: dir,
        instructions: 'make a game',
        templatesDir: join(dir, 'templates'),
        env: { ...process.env, FORGE_CLAUDE_CMD: bin },
    });
}

test('a success reply takes its text from `result`', () => {
    const result = withReply(JSON.stringify({
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: 'I reskinned the paddles as sharks.',
        total_cost_usd: 1.25,
        num_turns: 19,
        session_id: 'abc',
        permission_denials: [],
    }));

    assert.equal(result.text, 'I reskinned the paddles as sharks.');
    assert.equal(result.costUsd, 1.25);
    assert.equal(result.turns, 19);
    assert.equal(result.sessionId, 'abc');
    assert.equal(result.isError, false);
});

test('an error subtype takes its text from `errors`, not the whole JSON object', () => {
    /*
     * THE DEFECT. A live run ended `error_max_budget_usd` at $5.17 and
     * forge-log.md got the raw object instead of a sentence -- which is the
     * entry somebody reads to find out why a twenty-minute run produced
     * nothing.
     */
    const result = withReply(JSON.stringify({
        type: 'result',
        subtype: 'error_max_budget_usd',
        is_error: true,
        errors: ['Budget of $5.00 exhausted', 'stopping'],
        total_cost_usd: 5.17,
        num_turns: 10,
        session_id: 'abc',
        permission_denials: [],
    }));

    assert.equal(result.text, 'Budget of $5.00 exhausted\nstopping');
    assert.ok(!result.text.includes('{'), 'a JSON blob is still leaking into the text');
    assert.ok(!result.text.includes('total_cost_usd'), 'the text contains the raw fields');
    assert.equal(result.isError, true);
    /* The numbers still come through -- the blob was never the problem for
     * those, and a fix that lost them would be a worse bug. */
    assert.equal(result.costUsd, 5.17);
    assert.equal(result.turns, 10);
    /* And `raw` keeps everything, so nothing is actually discarded. */
    assert.match(result.raw, /error_max_budget_usd/);
});

test('an error subtype with neither field is named in one line', () => {
    const result = withReply(JSON.stringify({
        type: 'result',
        subtype: 'error_during_execution',
        is_error: true,
        total_cost_usd: 0,
        num_turns: 1,
        session_id: 'abc',
    }));

    assert.equal(result.text, 'the agent stopped: error_during_execution');
    assert.ok(!result.text.includes('{'));
});

test('a reply that is not JSON at all keeps whatever came out', () => {
    /* A crashed or killed claude, or a different --output-format. The output
     * is information, so it must not be swallowed. */
    const result = withReply('Error: connect ECONNREFUSED 127.0.0.1:443');
    assert.equal(result.text, 'Error: connect ECONNREFUSED 127.0.0.1:443');
    assert.equal(result.costUsd, null, 'an unparseable reply must not report a cost');
    assert.equal(result.turns, null);
});

test('an empty `errors` array does not produce an empty explanation', () => {
    /* `errors.join('\n')` on [] is the empty string, which would log a blank
     * where the reason goes. */
    const result = withReply(JSON.stringify({
        type: 'result',
        subtype: 'error_max_turns',
        is_error: true,
        errors: [],
        total_cost_usd: 2,
        num_turns: 40,
    }));
    assert.equal(result.text, 'the agent stopped: error_max_turns');
    assert.notEqual(result.text.trim(), '');
});
