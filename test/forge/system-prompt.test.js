/*
 * forge/system-prompt.md -- the agent's standing knowledge.
 *
 * This file is gated harder than anything else in forge, for one reason: the
 * agent TRUSTS it. A cheatsheet that names a function which does not exist is
 * worse than no cheatsheet at all -- CLAUDE.md's rule is that an invented
 * signature which happens to compile is worse than one that does not, and a
 * wrong cheatsheet manufactures exactly those. Two factual errors were caught
 * in the first draft by checking (GRRLIB_Init's failure is negative, not
 * non-zero; the sideways D-pad's UP is the player's LEFT, not right), which is
 * the argument for the gate existing.
 *
 * The oracle needs no container: every platform symbol must either appear in
 * template or common source -- which compiles with -Wall -Wextra -Werror
 * against the real headers, so its existence is proven -- or sit on an explicit
 * list saying which header it was read from.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { SYSTEM_PROMPT_PATH, claudeArgv } from '../../forge/exec.js';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const PROMPT = readFileSync(SYSTEM_PROMPT_PATH, 'utf8');

/* Every C file and header that the build compiles. These are the proof. */
function allSources() {
    const files = readdirSync(join(REPO, 'templates/common'))
        .filter((f) => /\.[ch]$/.test(f))
        .map((f) => join(REPO, 'templates/common', f));
    for (const t of ['pointer-shooter', 'platformer', 'top-down']) {
        const dir = join(REPO, 'templates', t, 'source');
        for (const f of readdirSync(dir).filter((x) => /\.[ch]$/.test(x))) {
            files.push(join(dir, f));
        }
    }
    return files.map((f) => readFileSync(f, 'utf8')).join('\n');
}

const SOURCES = allSources();
const COMMON_HEADERS = readdirSync(join(REPO, 'templates/common'))
    .filter((f) => f.endsWith('.h'))
    .map((f) => readFileSync(join(REPO, 'templates/common', f), 'utf8'))
    .join('\n');

/*
 * Real symbols the templates happen never to call, so compilation cannot vouch
 * for them. Each was read out of the named header in the toolchain container.
 * Keep this list SHORT -- the test below fails if an entry could have been
 * proven from source instead, so it cannot quietly become a dumping ground.
 */
const VERIFIED_IN_HEADERS = {
    GRRLIB_Plot: 'portlibs/wii/include/grrlib/GRRLIB_fbSimple.h',
    SYS_GetArena1Size: 'libogc/include/ogc/system.h',
    SYS_GetArena2Size: 'libogc/include/ogc/system.h',
    /*
     * WPAD_BUTTON_B and WPAD_BUTTON_MINUS left this list in Prompt 29 and the
     * list shrinking is the point: templates/common/controls.h now names every
     * Wiimote button as an RF_BTN_* alias, so the compiler vouches for all of
     * them and a hand-verified exception would be a weaker claim than the one
     * the build already makes. The test below is what noticed.
     */
    WPAD_NUNCHUK_BUTTON_C: 'libogc/include/wiiuse/wpad.h',
    WPAD_NUNCHUK_BUTTON_Z: 'libogc/include/wiiuse/wpad.h',
};

/*
 * Named ONLY to say they do not exist. The cheatsheet warns that the nunchuk's
 * buttons are not WPAD_BUTTON_C/_Z, so these two must stay unverifiable -- a
 * test that asserted they were real would be asserting the opposite of the
 * truth.
 */
const DELIBERATELY_ABSENT = ['WPAD_BUTTON_C', 'WPAD_BUTTON_Z'];

const REQUIRED_SECTIONS = ['Role', 'Scope', 'Cheatsheet', 'Hardware rules', 'Content rules'];

function platformSymbols() {
    /* PAD_ and RF_ joined in Prompt 29. PAD_ is the GameCube's own input API and
     * RF_ is templates/common/controls.h's wrapper over both consoles; a
     * cheatsheet that named an RF_ macro the shim does not define would send
     * the agent to a symbol the compiler rejects, which is exactly what this
     * gate is for. PAD before WPAD would never match -- \b anchors, and there
     * is no word boundary inside "WPAD" -- so the order here is cosmetic. */
    const found = PROMPT.match(/\b(?:WPAD|PAD|RF|GRRLIB|SYS|VIDEO|ASND)_[A-Za-z0-9_]+/g) ?? [];
    return [...new Set(found)]
        /* `WPAD_CLASSIC_BUTTON_*` is a glob in prose, not a symbol. */
        .filter((s) => !s.endsWith('_'))
        .sort();
}

test('the five required sections exist and have bodies', () => {
    /* A heading with nothing under it reads to the agent as "there are no rules
     * here" -- the same failure extractSections() already guards in CLAUDE.md. */
    const sections = PROMPT.split(/^## /m).slice(1);
    const titles = sections.map((s) => s.split('\n')[0].replace(/^\d+\.\s*/, '').trim());

    for (const want of REQUIRED_SECTIONS) {
        const i = titles.findIndex((t) => t.toLowerCase().startsWith(want.toLowerCase()));
        assert.ok(i !== -1, `no "${want}" section; found ${JSON.stringify(titles)}`);
        assert.ok(sections[i].length > 300,
            `"${want}" is only ${sections[i].length} characters`);
    }
});

test('every platform symbol is proven, listed, or flagged as non-existent', () => {
    /*
     * The gate. A new API name added to the cheatsheet that is in none of the
     * three buckets fails here, which is what stops the cheatsheet drifting
     * into things somebody half-remembered.
     */
    const unaccounted = [];
    for (const symbol of platformSymbols()) {
        if (DELIBERATELY_ABSENT.includes(symbol)) continue;
        if (SOURCES.includes(symbol)) continue;
        if (Object.hasOwn(VERIFIED_IN_HEADERS, symbol)) continue;
        unaccounted.push(symbol);
    }
    assert.deepEqual(unaccounted, [],
        'these cheatsheet symbols are backed by nothing: add them to a template, '
        + 'or to VERIFIED_IN_HEADERS with the header they were read from');
});

test('the verified-in-headers list cannot grow lazily', () => {
    /* If a template starts using one of these, compilation proves it and the
     * exception is no longer an exception. Without this the list would slowly
     * absorb everything and the gate above would stop meaning anything. */
    for (const [symbol, header] of Object.entries(VERIFIED_IN_HEADERS)) {
        assert.ok(!SOURCES.includes(symbol),
            `${symbol} IS used in template source now -- drop it from VERIFIED_IN_HEADERS`);
        assert.match(header, /\.h$/, `${symbol} must name the header it came from`);
        assert.ok(PROMPT.includes(symbol), `${symbol} is listed but not in the cheatsheet`);
    }
});

test('the symbols named as non-existent are not claimed to exist', () => {
    for (const symbol of DELIBERATELY_ABSENT) {
        assert.ok(PROMPT.includes(symbol), `${symbol} should be mentioned, as a warning`);
        assert.ok(!SOURCES.includes(symbol),
            `${symbol} appears in real source, so the warning is wrong`);
    }
    /* And the warning has to actually read as a prohibition. */
    assert.match(PROMPT, /There is no `WPAD_BUTTON_C` or `WPAD_BUTTON_Z`/);
});

test('every common/ function the cheatsheet names exists in a common header', () => {
    /* The cheatsheet quotes our own API with exact signatures. A renamed or
     * deleted function here sends the agent to a symbol the linker will not
     * find -- and it would look like the agent's mistake. */
    const named = [...new Set(
        (PROMPT.match(/\b(?:gs|sprite|rect|circle|point|sound|music|text|hiscore)_[a-z_]+(?=\()/g) ?? []),
    )].sort();

    assert.ok(named.length > 25, `only found ${named.length} common/ functions to check`);
    const missing = named.filter((fn) => !new RegExp(`\\b${fn}\\s*\\(`).test(COMMON_HEADERS));
    assert.deepEqual(missing, [], 'cheatsheet names these, templates/common declares them nowhere');
});

test('every enum member the cheatsheet names exists', () => {
    const named = [...new Set((PROMPT.match(/\b(?:GS|SFX|MUSIC)_[A-Z_]+/g) ?? []))].sort();
    assert.ok(named.length >= 10, `only found ${named.length} enum members`);
    const missing = named.filter((m) => !COMMON_HEADERS.includes(m));
    assert.deepEqual(missing, [], 'cheatsheet names these enum members, headers lack them');
});

test('the vsync rule matches the templates, in both directions', () => {
    /*
     * The finding that changed this prompt. Prompt 17's own text says the frame
     * loop "ends in VIDEO_WaitVSync" -- but all three templates carry an
     * explicit warning against exactly that, because GRRLIB_Render() already
     * flips AND waits, and the extra wait halves the frame rate. Since every
     * timer in these games counts frames, the whole game runs at half speed:
     * it compiles, links, passes all 28,934 host checks, and only shows up as
     * sluggishness on hardware.
     *
     * Checked in both directions on purpose. "Does it mention vsync" would pass
     * against a file that got it backwards and told the agent to add one.
     */
    assert.match(PROMPT, /Do not add `VIDEO_WaitVSync\(\)`/,
        'the prohibition must be explicit');
    assert.match(PROMPT, /GRRLIB_Render\(\)[^.]*\bis\b[^.]*that boundary|flips the framebuffer and waits for vsync/,
        'it must say WHY -- that GRRLIB_Render is itself the vsync');
    assert.match(PROMPT, /halves the frame rate|half speed/,
        'it must say what goes wrong, or the rule reads as arbitrary');

    /* And it must never instruct the agent to end the loop with one. */
    for (const bad of [
        /end(?:s|ing)? (?:the )?(?:frame )?loop (?:in|with) `?VIDEO_WaitVSync/i,
        /call `?VIDEO_WaitVSync`? at the end/i,
        /add `?VIDEO_WaitVSync`? (?:at|to) the end/i,
    ]) {
        assert.ok(!bad.test(PROMPT), `the file instructs the agent to add a vsync: ${bad}`);
    }

    /* The templates are the authority; confirm they still say so, or this test
     * is pinning a rule its source has abandoned. */
    const mainC = readFileSync(join(REPO, 'templates/top-down/source/main.c'), 'utf8');
    assert.match(mainC, /Do not add VIDEO_WaitVSync\(\)/);
});

test('the memory rule does not pretend the Wii has one flat arena', () => {
    /* ~88 MB is MEM1 + MEM2, two separate pools. Stating a flat 88 invites an
     * allocation that cannot succeed. */
    assert.match(PROMPT, /two separate pools/);
    assert.match(PROMPT, /SYS_GetArena1Size\(\)/);
    assert.match(PROMPT, /SYS_GetArena2Size\(\)/);
    assert.match(PROMPT, /no `malloc` or `free` in the frame loop/i);
    assert.match(PROMPT, /power-of-two/);
});

test('every REAL-GAME BAR clause is present', () => {
    /* One assertion per clause, so a dropped one names itself rather than
     * hiding inside a single "mentions the bar" check. */
    const clauses = {
        'title screen': /title screen/i,
        'progression': /three or more levels|escalating waves/i,
        'difficulty curve': /difficulty curve/i,
        'boss or climax': /boss or climax/i,
        'win and lose': /win and lose/i,
        'ending screen': /ending screen/i,
        'persistent high score': /persists across power-off/i,
        'native save path': /NATIVE save\s+(?:>\s*)?path/i,
        'looping music': /looping music/i,
        'sound effects': /sound effects/i,
        'pause': /\bpause\b/i,
        'fifteen minutes': /fifteen\s+(?:>\s*)?minutes/i,
    };
    for (const [name, pattern] of Object.entries(clauses)) {
        assert.match(PROMPT, pattern, `the REAL-GAME BAR is missing: ${name}`);
    }
    /* And it must be framed as "do not break this", since the template already
     * satisfies it -- an agent told to BUILD all of it might rebuild what is
     * already there. */
    assert.match(PROMPT, /already has all of it/i);
    assert.match(PROMPT, /stripped-down demo|prototype/i);
});

test('the scope rules name the Makefile and common/ as off limits', () => {
    assert.match(PROMPT, /`\.\/Makefile`/);
    assert.match(PROMPT, /\.\.\/\.\.\/templates\/common\//);
    assert.match(PROMPT, /\bNo\b/);
    assert.match(PROMPT, /aborted/, 'the agent should know the scope rule is enforced');
});

test('the copy-a-shared-file guidance distinguishes .c from .h', () => {
    /*
     * Prompt 17 says the agent may "copy a file in if it must change". For a
     * .c that works -- source/ shadows common/ through VPATH order. For a .h it
     * is a trap, verified from a real build's dependency output: collide.o saw
     * source/collide.h, sprite.o saw common/collide.h, and run.o/main.o saw
     * BOTH. Same include guard, so only the first one a file includes is
     * parsed, and the struct layout a translation unit gets depends on its own
     * directory and include order. One binary, two layouts, links clean.
     */
    assert.match(PROMPT, /copy a `common\/` \*\*`\.c`\*\* file/);
    assert.match(PROMPT, /\*\*Never copy a `common\/` `\.h` file\.\*\*/);
    assert.match(PROMPT, /include guard/);
    assert.match(PROMPT, /links cleanly|It links cleanly/);
});

test('description.md is required, and described well enough to write', () => {
    assert.match(PROMPT, /description\.md/);
    assert.match(PROMPT, /one paragraph/i);
    assert.match(PROMPT, /player-facing/i);
    assert.match(PROMPT, /fails\*\* if it is missing or empty|run \*\*fails\*\*/);
    /* It must say what NOT to put in, or it comes back as a README. */
    assert.match(PROMPT, /no headings/i);
});

test('the content rules forbid other people\'s IP in every output channel', () => {
    assert.match(PROMPT, /Original content only/i);
    assert.match(PROMPT, /legal boundary/);
    /* Strings and comments are the channels people forget. */
    for (const channel of ['strings', 'comments', 'meta.xml', 'description.md']) {
        assert.ok(new RegExp(channel.replace('.', '\\.')).test(PROMPT),
            `the IP rule should name ${channel}`);
    }
});

test('claudeArgv appends the system prompt from a file that exists', () => {
    const argv = claudeArgv({ instructions: '<i>', templatesDir: '/t', maxUsd: 5 });
    const i = argv.indexOf('--append-system-prompt-file');
    assert.ok(i !== -1, 'the system prompt is not passed at all');
    assert.equal(argv[i + 1], SYSTEM_PROMPT_PATH);
    assert.ok(readFileSync(argv[i + 1], 'utf8').length > 1000, 'the file is suspiciously small');

    /* APPEND, not replace: --system-prompt would discard Claude Code's own
     * system prompt and everything it knows about using its tools. */
    assert.ok(!argv.includes('--system-prompt'),
        'replacing the system prompt would strip the agent of its tool knowledge');
});

test('the prompt does not duplicate what the per-run instructions say', () => {
    /*
     * The per-run message now points at the system prompt rather than
     * restating it. Two statements of one rule cannot be kept in agreement, and
     * nothing would notice when they diverged.
     */
    const instructions = readFileSync(join(REPO, 'forge/instructions.js'), 'utf8');

    /* Each rule, as the system prompt phrases it and as instructions.js used
     * to. Matched separately because the two files were never word-identical --
     * what matters is that exactly one of them carries each rule now. */
    const moved = [
        { rule: 'invented signatures',
          inPrompt: /Never invent a libogc, GRRLIB or asndlib signature/,
          goneFrom: /Never invent a libogc/ },
        { rule: 'the 500-line limit',
          inPrompt: /under 500 lines/i,
          goneFrom: /under 500 lines/ },
        { rule: 'integer widths',
          inPrompt: /Never assume a C type's width/,
          goneFrom: /assume a C type's width/ },
        { rule: 'original content',
          inPrompt: /Original content only/i,
          goneFrom: /Original content only/ },
        { rule: 'the REAL-GAME BAR',
          inPrompt: /fifteen\s+(?:>\s*)?minutes/i,
          goneFrom: /fifteen minutes of play/ },
    ];

    for (const { rule, inPrompt, goneFrom } of moved) {
        assert.match(PROMPT, inPrompt, `the system prompt should own ${rule}`);
        /* Scoped to the hand-authored constraints template literal, not the
         * whole file: instructions.js also inlines CLAUDE.md's Hard rules,
         * extracted live on every run, which cannot drift from its source. */
        const authored = instructions.slice(instructions.indexOf('## Constraints for this run'));
        assert.ok(!goneFrom.test(authored),
            `${rule} is still duplicated in instructions.js`);
    }

    /* But the per-run message must still POINT at them, or it is silently
     * thinner than it looks and nobody reading it knows the rules exist. */
    assert.match(instructions, /system prompt/i);
});

test('the prompt stays a readable size', () => {
    const lines = PROMPT.split('\n').length;
    assert.ok(lines < 500, `${lines} lines -- the repo's limit is 500`);
    /* It is prepended to every invocation, so its size is a per-run cost. */
    assert.ok(Buffer.byteLength(PROMPT, 'utf8') < 40_000,
        `${Buffer.byteLength(PROMPT, 'utf8')} bytes is a lot to send every run`);
});
