/*
 * How a forge log line is coloured, and why the fixtures are real.
 *
 * Every line asserted below is COPIED OUT OF A REAL forge-log.md in games/,
 * with its line number recorded. That is deliberate: a mis-classified line is
 * not an error anywhere -- it renders in the wrong colour and nothing
 * complains -- so invented fixtures would only prove the regexes match the
 * strings I thought of while writing them. The real logs contain prose,
 * because forge echoes its own system prompt into them, and the prose is where
 * the false positives live.
 *
 * It immediately earned its keep: `/verified/` matched inside
 * `**unverified on hardware**`, so a caveat had been rendering green since
 * Prompt 22.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { appendLogLine, classifyLogLine, renderLog } from '../../public/logview.js';

/* ---- real lines, with their provenance ---- */

/* games/forge-smoke-test-deliberate-failure/forge-log.md */
const REAL_ERR = [
    /* :506 -- the compiler, which is the whole point of the panel */
    '/work/games/forge-smoke-test-deliberate-failure/source/main.c:1:2: '
        + 'error: #error forge-smoke.sh broke this on purpose',
    /* :510 */
    'make: *** [Makefile:113: build] Error 2',
];

const REAL_OK = [
    /* :674 */
    '- **Result:** BUILT in 3.8s',
    /* :692 */
    'build.sh: forge-smoke-test-deliberate-failure.dol -> '
        + 'dist/forge-smoke-test-deliberate-failure/boot.dol (1569584 bytes)',
];

/* :206 -- prose from the system prompt, echoed into every log. */
const REAL_PROSE =
    "`input_from_stick()`'s angle convention is **unverified on hardware** — there is";

/* ---- classification ---- */

test('a real compiler error reads as an error', () => {
    for (const line of REAL_ERR) {
        assert.equal(classifyLogLine(line), 'err', line.slice(0, 60));
    }
});

test('a real success line reads as success', () => {
    for (const line of REAL_OK) {
        assert.equal(classifyLogLine(line), 'ok', line.slice(0, 60));
    }
});

test('UNVERIFIED does not read as verified', () => {
    /*
     * The bug this file found. `/verified/` matches inside "unverified", so
     * this line -- which says something was NOT confirmed -- rendered in the
     * success colour. It is a caveat, and it is prose, so it gets no class at
     * all: it starts with a backtick, not with any of the dim markers.
     */
    assert.notEqual(classifyLogLine(REAL_PROSE), 'ok');
    assert.equal(classifyLogLine(REAL_PROSE), '');
});

test('-Werror in prose does not read as an error', () => {
    /* forge-log.md:445, same system-prompt prose. The \b in the error pattern
     * is what stops it, and this pins that it keeps doing so. */
    const line = '  cannot reach it and `-Wall -Wextra -Werror` says nothing, '
        + 'because the code is';
    assert.equal(classifyLogLine(line), '');
});

test('an error beats a success on the same line', () => {
    /*
     * Order matters and the worst news wins. A link failure can mention both
     * -- "BUILT" from the attempt and "undefined reference" from the linker --
     * and colouring it green would be the one colour that misleads.
     */
    assert.equal(classifyLogLine('BUILT, then: undefined reference to `foo`'), 'err');
});

test('headings, quotes and blank lines are dimmed', () => {
    for (const line of ['# Forge log: maze', '> make everything tiny', '- **Took:** 47.4s', '', '   ']) {
        assert.equal(classifyLogLine(line), 'dim', JSON.stringify(line));
    }
});

test('ordinary output gets no class', () => {
    assert.equal(classifyLogLine('powerpc-eabi-gcc -c source/main.c'), '');
});

test('a non-string does not throw', () => {
    /* It comes off an SSE event or a JSON array; a null would otherwise take
     * out the whole panel. */
    assert.equal(classifyLogLine(undefined), '');
    assert.equal(classifyLogLine(null), '');
    assert.equal(classifyLogLine(42), '');
});

test('every classification is one of the four', () => {
    const allowed = new Set(['err', 'ok', 'dim', '']);
    for (const line of [...REAL_ERR, ...REAL_OK, REAL_PROSE, '', 'x']) {
        assert.ok(allowed.has(classifyLogLine(line)), JSON.stringify(line));
    }
});

/* ---- the DOM half ---- */

/*
 * A container just large enough for appendLogLine. Recording attributes
 * rather than parsing is the point: if this module ever reached for innerHTML
 * the fake would not have it and the test would throw rather than quietly
 * pass. (test/public/no-html-sinks.test.js also scans the file.)
 */
function fakeContainer() {
    return {
        scrollHeight: 0,
        scrollTop: 0,
        clientHeight: 0,
        children: [],
        append(...kids) { this.children.push(...kids); },
        replaceChildren(...kids) { this.children = [...kids]; },
    };
}

function withFakeDocument(run) {
    const made = [];
    const previous = globalThis.document;
    globalThis.document = {
        createElement(name) {
            const node = { name, className: '', textContent: '' };
            made.push(node);
            return node;
        },
    };
    try {
        return run(made);
    } finally {
        if (previous === undefined) {
            delete globalThis.document;
        } else {
            globalThis.document = previous;
        }
    }
}

test('a line becomes one div with textContent, never markup', () => {
    withFakeDocument(() => {
        const box = fakeContainer();
        const line = appendLogLine(box, '<script>alert(1)</script>');

        assert.equal(box.children.length, 1);
        assert.equal(line.name, 'div');
        /* The string arrives verbatim as TEXT -- this is a prompt a stranger
         * typed, echoed through forge-log.md and back out. */
        assert.equal(line.textContent, '<script>alert(1)</script>');
    });
});

test('a classified line carries its class and an ordinary one carries none', () => {
    withFakeDocument(() => {
        const box = fakeContainer();
        assert.equal(appendLogLine(box, REAL_ERR[1]).className, 'err');
        assert.equal(appendLogLine(box, 'plain output').className, '');
    });
});

test('renderLog replaces rather than appends', () => {
    /* Re-rendering a game page must not double the log. */
    withFakeDocument(() => {
        const box = fakeContainer();
        renderLog(box, ['one', 'two']);
        renderLog(box, ['one', 'two']);
        assert.equal(box.children.length, 2);
        assert.deepEqual(box.children.map((c) => c.textContent), ['one', 'two']);
    });
});

test('a log already scrolled up is not yanked to the bottom', () => {
    /*
     * The sticky-scroll rule, measured BEFORE the append: somebody reading
     * further up a live build log must not have the view pulled away.
     */
    withFakeDocument(() => {
        const box = fakeContainer();
        box.scrollHeight = 1000;
        box.clientHeight = 300;
        box.scrollTop = 0; /* parked at the top, 700px from the bottom */
        appendLogLine(box, 'another line');
        assert.equal(box.scrollTop, 0, 'should not have jumped');

        box.scrollTop = 700; /* at the bottom */
        appendLogLine(box, 'and another');
        assert.equal(box.scrollTop, box.scrollHeight, 'should have followed');
    });
});
