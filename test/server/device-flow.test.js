/*
 * server/device.js -- the pending-request table, with no HTTP in the way.
 *
 * The companion to pat-routes.test.js, which drives the same machine over
 * express and therefore SKIPS on a machine with no node_modules. This one
 * does not skip, so the rules that matter -- the alphabet, the one-token
 * guarantee, the attempt limiter, expiry -- are pinned on bare Node too.
 *
 * Every clock here is injected. Nothing sleeps.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    DEVICE_CODES,
    DEVICE_EXPIRY_S,
    DEVICE_INTERVAL_S,
    MAX_APPROVAL_ATTEMPTS,
    USER_CODE_ALPHABET,
    USER_CODE_LENGTH,
    DeviceError,
    createDeviceFlow,
    formatUserCode,
    normaliseUserCode,
} from '../../server/device.js';

const ALICE = 'test:alice';
const BOB = 'test:bob';

function flowAt(isoNow = '2026-11-08T09:00:00.000Z', options = {}) {
    let when = new Date(isoNow);
    return {
        flow: createDeviceFlow({ now: () => when, ...options }),
        travel: (seconds) => { when = new Date(when.getTime() + seconds * 1000); },
    };
}

/* --------------------------------------------------------- the alphabet */

test('the alphabet excludes every character a person misreads', () => {
    for (const confusable of ['0', 'O', '1', 'I', 'L']) {
        assert.equal(USER_CODE_ALPHABET.includes(confusable), false, confusable);
    }
    assert.equal(USER_CODE_ALPHABET.length, 31);
    assert.equal(new Set(USER_CODE_ALPHABET).size, 31, 'no character twice');
});

test('a generated code is eight characters from that alphabet, shown in two groups', () => {
    /* A high ceiling: the subject here is the generator, not MAX_PENDING,
     * which has its own test below. */
    const { flow } = flowAt(undefined, { maxPending: 1000 });
    for (let i = 0; i < 40; i += 1) {
        const { user_code: shown } = flow.request({ scopes: ['forge'] });
        assert.match(shown, /^[^-]{4}-[^-]{4}$/, shown);
        const bare = shown.replace('-', '');
        assert.equal(bare.length, USER_CODE_LENGTH);
        for (const character of bare) {
            assert.ok(USER_CODE_ALPHABET.includes(character), `${shown}: ${character}`);
        }
    }
});

/*
 * The generator draws from a 31-character alphabet out of 256-valued bytes, so
 * a naive modulo would favour the first nine characters by about 3%. This
 * cannot prove a distribution from one run, but it CAN prove the tail of the
 * alphabet is reachable at all -- which is what a `% 31` on a byte stream
 * clipped at 31 (rather than at the nearest multiple) would break outright.
 */
test('every character in the alphabet is reachable, including the last', () => {
    const { flow } = flowAt(undefined, { maxPending: 1000 });
    const seen = new Set();
    for (let i = 0; i < 400; i += 1) {
        for (const character of flow.request({ scopes: ['forge'] }).user_code.replace('-', '')) {
            seen.add(character);
        }
    }
    assert.equal(seen.size, USER_CODE_ALPHABET.length,
        `missing: ${[...USER_CODE_ALPHABET].filter((c) => !seen.has(c)).join('')}`);
});

test('formatUserCode and normaliseUserCode round-trip', () => {
    assert.equal(formatUserCode('K7MT9QFX'), 'K7MT-9QFX');
    assert.equal(normaliseUserCode('K7MT-9QFX'), 'K7MT9QFX');
    assert.equal(normaliseUserCode('k7mt9qfx'), 'K7MT9QFX');
    assert.equal(normaliseUserCode('  k7mt - 9qfx '), 'K7MT9QFX');
});

test('a character outside the alphabet is a misread, so the code is refused', () => {
    /*
     * NO LOOKALIKE FOLDING, on purpose: since none of 0/O/1/I/L can appear in
     * a code, accepting one by mapping it would accept a code that was never
     * issued. The refusal is the honest answer and the alphabet is what stops
     * it arising.
     */
    for (const bad of ['K0MT9QFX', 'KOMT9QFX', 'K1MT9QFX', 'KIMT9QFX', 'KLMT9QFX']) {
        assert.equal(normaliseUserCode(bad), null, bad);
    }
    for (const bad of ['', 'K7MT9QF', 'K7MT9QFXX', 'K7MT_9QFX', null, undefined, 42]) {
        assert.equal(normaliseUserCode(bad), null, JSON.stringify(bad));
    }
});

/* ----------------------------------------------------------- the request */

test('a request validates its scopes up front', () => {
    const { flow } = flowAt();
    assert.throws(() => flow.request({ scopes: ['publsh'] }), /"publsh"/);
    assert.throws(() => flow.request({ scopes: [] }), /at least one scope/);
    assert.deepEqual(flow.request({ scopes: ['publish', 'forge'] }).scopes,
        ['forge', 'publish']);
});

test('the ceiling on pending requests is enforced and recovers as they expire', () => {
    const { flow, travel } = flowAt(undefined, { maxPending: 3 });
    for (let i = 0; i < 3; i += 1) {
        flow.request({ scopes: ['forge'] });
    }
    assert.throws(() => flow.request({ scopes: ['forge'] }), DeviceError);

    travel(DEVICE_EXPIRY_S + 1);
    assert.equal(flow.sweep(), 3);
    assert.equal(flow.size, 0);
    assert.ok(flow.request({ scopes: ['forge'] }), 'room again once they age out');
});

test('two live requests never share a user code', () => {
    const { flow } = flowAt(undefined, { maxPending: 32 });
    const codes = new Set();
    for (let i = 0; i < 32; i += 1) {
        codes.add(flow.request({ scopes: ['forge'] }).user_code);
    }
    assert.equal(codes.size, 32);
});

/* ---------------------------------------------------------- the approval */

test('approve requires an approver, because this function cannot check one', () => {
    const { flow } = flowAt();
    const started = flow.request({ scopes: ['forge'] });
    for (const bad of ['', null, undefined]) {
        assert.throws(() => flow.approve({ userCode: started.user_code, approver: bad }),
            /approver is required/, JSON.stringify(bad));
    }
});

test('the attempt limiter is keyed on the APPROVER, so guessing cannot lock out a victim', () => {
    const { flow } = flowAt();

    for (let i = 0; i < MAX_APPROVAL_ATTEMPTS; i += 1) {
        assert.equal(flow.approve({ userCode: 'AAAA-AAAA', approver: BOB }).code,
            DEVICE_CODES.UNKNOWN_USER_CODE, `attempt ${i}`);
    }
    assert.equal(flow.approve({ userCode: 'AAAA-AAAA', approver: BOB }).code,
        DEVICE_CODES.TOO_MANY_ATTEMPTS);

    /* THE CONTROL, and the reason the limiter is shaped this way. */
    const started = flow.request({ scopes: ['forge'] });
    assert.equal(flow.approve({ userCode: started.user_code, approver: ALICE }).ok, true);
});

test('the limiter forgets, so a mistyped code is not a permanent lockout', () => {
    const { flow, travel } = flowAt();
    for (let i = 0; i <= MAX_APPROVAL_ATTEMPTS; i += 1) {
        flow.approve({ userCode: 'AAAA-AAAA', approver: BOB });
    }
    assert.equal(flow.approve({ userCode: 'AAAA-AAAA', approver: BOB }).code,
        DEVICE_CODES.TOO_MANY_ATTEMPTS);

    travel(DEVICE_EXPIRY_S + 1);

    const started = flow.request({ scopes: ['forge'] });
    assert.equal(flow.approve({ userCode: started.user_code, approver: BOB }).ok, true);
});

test('describe() says what approving would grant, and counts a wrong code too', () => {
    const { flow } = flowAt();
    const started = flow.request({ scopes: ['forge', 'build'] });

    const shown = flow.describe({ userCode: started.user_code, approver: ALICE });
    assert.deepEqual(shown.scopes, ['forge', 'build']);
    assert.equal(shown.approved, false);
    assert.equal(shown.expires_in, DEVICE_EXPIRY_S);

    flow.approve({ userCode: started.user_code, approver: ALICE });
    assert.equal(flow.describe({ userCode: started.user_code, approver: ALICE }).approved,
        true);

    /* Otherwise this route would be the unlimited code oracle approval is
     * deliberately not. */
    for (let i = 0; i < MAX_APPROVAL_ATTEMPTS; i += 1) {
        flow.describe({ userCode: 'AAAA-AAAA', approver: BOB });
    }
    assert.equal(flow.describe({ userCode: 'AAAA-AAAA', approver: BOB }).code,
        DEVICE_CODES.TOO_MANY_ATTEMPTS);
});

/* ------------------------------------------------------------- the claim */

test('a claim is PENDING until approved and then yields exactly one token', () => {
    const { flow, travel } = flowAt();
    const started = flow.request({ scopes: ['forge'] });

    assert.equal(flow.claim({ deviceCode: started.device_code }).code,
        DEVICE_CODES.PENDING);
    flow.approve({ userCode: started.user_code, approver: ALICE });

    travel(DEVICE_INTERVAL_S + 1);
    const first = flow.claim({ deviceCode: started.device_code });
    assert.deepEqual(first, { ok: true, owner: ALICE, scopes: ['forge'] });

    travel(DEVICE_INTERVAL_S + 1);
    assert.equal(flow.claim({ deviceCode: started.device_code }).code,
        DEVICE_CODES.UNKNOWN_DEVICE, 'a device code is good for one token');
    assert.equal(flow.size, 0, 'and the record is gone, not just marked');
});

test('a rejected fast poll does not move the window', () => {
    const { flow, travel } = flowAt();
    const started = flow.request({ scopes: ['forge'] });

    flow.claim({ deviceCode: started.device_code });
    travel(1);
    assert.equal(flow.claim({ deviceCode: started.device_code }).code,
        DEVICE_CODES.SLOW_DOWN);
    travel(DEVICE_INTERVAL_S - 1);
    /* Had the rejected poll reset the clock, this would still be slow_down --
     * and a client ignoring slow_down would never get in. */
    assert.equal(flow.claim({ deviceCode: started.device_code }).code,
        DEVICE_CODES.PENDING);
});

test('the FIRST poll is never too fast', () => {
    const { flow } = flowAt();
    const started = flow.request({ scopes: ['forge'] });
    assert.equal(flow.claim({ deviceCode: started.device_code }).code,
        DEVICE_CODES.PENDING, '`forge login` polls immediately and must not be slowed');
});

test('an expired request is gone, approved or not', () => {
    const { flow, travel } = flowAt();
    const unapproved = flow.request({ scopes: ['forge'] });
    const approved = flow.request({ scopes: ['forge'] });
    flow.approve({ userCode: approved.user_code, approver: ALICE });

    travel(DEVICE_EXPIRY_S + 1);

    assert.equal(flow.claim({ deviceCode: unapproved.device_code }).code,
        DEVICE_CODES.UNKNOWN_DEVICE);
    assert.equal(flow.claim({ deviceCode: approved.device_code }).code,
        DEVICE_CODES.UNKNOWN_DEVICE,
        'an approval does not make a request live forever');
});

test('a claim with nonsense in it answers rather than throwing', () => {
    const { flow } = flowAt();
    for (const bad of [undefined, null, '', 42, {}]) {
        assert.equal(flow.claim({ deviceCode: bad }).code, DEVICE_CODES.UNKNOWN_DEVICE,
            JSON.stringify(bad));
    }
});
