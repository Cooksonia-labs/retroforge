/*
 * studio-view.test.js -- the Connect panel's five states.
 *
 * THE ASSERTION THIS FILE EXISTS FOR is that a stored connection which cannot
 * be read does not render as "not connected". Those two states differ by one
 * sentence and one button, and getting them confused is not a crash: the page
 * works, the copy is fluent, and the user is sent round the connect flow to
 * fix a record that only Disconnect can clear. Nothing else in the repo could
 * catch it -- `no-html-sinks.test.js` scans this directory for XSS sinks and
 * is satisfied by any string at all.
 *
 * Before the Prompt 32-33 audit public/studio.js had no test of any kind,
 * because it resolves its elements with getElementById at module scope and so
 * cannot be imported without a DOM. The decision moved to public/studio-view.js
 * for exactly that reason; this tests the decision.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { connectionView } from '../../public/studio-view.js';

/* A fixed formatter, so no assertion here depends on the runner's locale. */
const deps = { formatDate: (iso) => `on ${iso}` };

const CONNECTED = {
    available: true,
    signedIn: true,
    connected: true,
    login: 'linden',
    scope: 'repo',
    connectedAt: '2026-11-07T00:00:00.000Z',
};

test('a broken record is NOT reported as "not connected"', () => {
    const broken = connectionView({
        available: true,
        signedIn: true,
        broken: true,
        error: 'The stored connection could not be decrypted.',
    }, deps);
    const fresh = connectionView({ available: true, signedIn: true, connected: false }, deps);

    assert.equal(broken.kind, 'broken');
    assert.equal(fresh.kind, 'notConnected');
    assert.notEqual(broken.state, fresh.state);

    /*
     * The behavioural difference, not just a different sentence: clearing an
     * unreadable record is what Disconnect is for, so `broken` is the only
     * state that offers both buttons. "Not connected" must not offer
     * Disconnect -- there is nothing to disconnect.
     */
    assert.equal(broken.showDisconnect, true, 'broken must offer Disconnect');
    assert.equal(fresh.showDisconnect, false, 'notConnected must not offer Disconnect');
    assert.equal(broken.showConnect, true);
    assert.equal(fresh.showConnect, true);

    /* And it must say what to do about it, with the server's own reason. */
    assert.match(broken.detail, /could not be decrypted/);
    assert.match(broken.detail, /Disconnect clears it/);
});

test('the task section appears in exactly one state', () => {
    /*
     * The guard against a copy-paste between the five returns. Offering the
     * task box without a connection produces a POST that can only fail, a
     * long way from the click.
     */
    const states = [
        connectionView({ available: false, reason: 'RETROFORGE_TOKEN_KEY is not set' }, deps),
        connectionView({ available: true, signedIn: false }, deps),
        connectionView({ available: true, signedIn: true, broken: true, error: 'x' }, deps),
        connectionView({ available: true, signedIn: true, connected: false }, deps),
        connectionView(CONNECTED, deps),
    ];

    assert.deepEqual(
        states.map((s) => s.kind),
        ['unavailable', 'signedOut', 'broken', 'notConnected', 'connected']);
    assert.equal(states.filter((s) => s.showTask).length, 1);
    assert.equal(states.find((s) => s.showTask).kind, 'connected');

    /* Every state says something, and no two say the same thing. */
    const sentences = states.map((s) => s.state);
    for (const sentence of sentences) {
        assert.ok(sentence && sentence.length > 0);
    }
    assert.equal(new Set(sentences).size, states.length, 'two states share a sentence');
});

test('each impossibility is its own sentence, and carries the server\'s reason', () => {
    /*
     * Three different people's problems: an operator who has not set a
     * variable, a visitor who is not signed in, and a user whose key rotated.
     * A single "not available" would send each of them to the wrong place --
     * which is why /api/github reports `reason` rather than this file guessing.
     */
    const unavailable = connectionView(
        { available: false, reason: 'RETROFORGE_TOKEN_KEY is not set' }, deps);
    assert.equal(unavailable.detail, 'RETROFORGE_TOKEN_KEY is not set');
    assert.equal(unavailable.showConnect, false, 'nothing to click when it cannot work');
    assert.equal(unavailable.showScopeNote, false);

    const signedOut = connectionView({ available: true, signedIn: false }, deps);
    assert.match(signedOut.state, /Sign in first/);
    assert.equal(signedOut.showConnect, false);
    assert.equal(signedOut.showScopeNote, false);

    /* The scope disclosure shows only once connecting is actually possible. */
    for (const info of [
        { available: true, signedIn: true, broken: true, error: 'x' },
        { available: true, signedIn: true, connected: false },
        CONNECTED,
    ]) {
        assert.equal(connectionView(info, deps).showScopeNote, true);
    }
});

test('the connected state names the account, and degrades without the details', () => {
    const full = connectionView(CONNECTED, deps);
    assert.equal(full.state, 'Connected as linden.');
    assert.equal(
        full.detail,
        'Connected on 2026-11-07T00:00:00.000Z, with the repo permission.');
    assert.equal(full.showConnect, false, 'already connected -- nothing to connect');
    assert.equal(full.showDisconnect, true);

    /* Absent optional fields must not render "undefined" at the user. */
    const bare = connectionView({ available: true, signedIn: true, connected: true }, deps);
    assert.equal(bare.state, 'Connected as your GitHub account.');
    assert.equal(bare.detail, null, 'no connectedAt means no date sentence at all');

    const noScope = connectionView(
        { ...CONNECTED, scope: undefined, login: 'someone' }, deps);
    assert.match(noScope.detail, /with the repo permission/);

    for (const view of [full, bare, noScope]) {
        assert.doesNotMatch(view.state, /undefined|null|NaN/);
        assert.doesNotMatch(view.detail ?? '', /undefined|null|NaN/);
    }
});

test('a missing or empty answer is treated as unavailable, not as connected', () => {
    /*
     * Fails SHUT. If /api/github ever answers something unexpected, the panel
     * must not conclude a connection exists and offer to spend an agent
     * session against it.
     */
    for (const info of [undefined, null, {}, { signedIn: true, connected: true }]) {
        const view = connectionView(info, deps);
        assert.equal(view.kind, 'unavailable', `${JSON.stringify(info)} should be unavailable`);
        assert.equal(view.showTask, false);
    }
});
