/*
 * forge/studio-prompt.md -- the standing knowledge of a STUDIO session.
 *
 * Gated for the same reason as the game prompt beside it: the agent trusts it,
 * so a cheatsheet naming a function that does not exist is worse than no
 * cheatsheet. CLAUDE.md's rule is that an invented signature which happens to
 * compile is worse than one that does not, and a wrong cheatsheet manufactures
 * exactly those.
 *
 * BUT THE ASSERTION THAT MATTERS MOST HERE IS THE WIRING ONE, at the bottom.
 *
 * This file exists because the studio path was sending the GAME prompt. There
 * was no `systemPromptPath` on the studio branch, so it took
 * runClaudeViaSdk's default -- 21,772 bytes of "customise a Wii game
 * template", complete with a `request_art` contract and an instruction to
 * finish by writing `description.md`, which the studio pipeline explicitly
 * refuses because that write root is a stranger's checkout.
 *
 * CORRECTED: `request_art` IS on the studio tool list. STUDIO_TOOL_NAMES is
 * derived from TOOL_NAMES, so it inherits all six -- and studio-worker.js
 * leaves it unwired, which createTools turns into a tool that REFUSES
 * legibly. Present-and-refusing is deliberate and CLAUDE.md contrasts it with
 * record_note for exactly that reason. The conclusion is unchanged and the
 * reason is sharper: sending an agent the CONTRACT for a tool that will refuse
 * is worse than not mentioning the tool, because it reads as a promise. The
 * studio prompt names it in one line, as a refusal.
 *
 * None of that fails anything. A wrong-but-plausible system prompt produces a
 * session that merely works less well, and the only way it was found was by
 * reading the bytes a real session was actually sent. So the test that keeps
 * it fixed is not "the file is good" -- it is "the studio path passes THIS
 * file, and is not sent the game one".
 *
 * The symbol oracle needs no container: every platform symbol must appear in
 * source the build compiles with -Wall -Wextra -Werror against the real
 * headers -- which proves it exists -- or sit on a list naming the header it
 * was read from.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { STUDIO_PROMPT_PATH, SYSTEM_PROMPT_PATH } from '../../forge/exec.js';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const PROMPT = readFileSync(STUDIO_PROMPT_PATH, 'utf8');
const GAME_PROMPT = readFileSync(SYSTEM_PROMPT_PATH, 'utf8');

/*
 * THE SAME TEXT WITH ITS LINE BREAKS FLATTENED, and prose is asserted against
 * THIS rather than against PROMPT.
 *
 * Every document in this repository is hard-wrapped at about 79 columns, so a
 * sentence worth asserting on is almost always split across two lines --
 * `/halves the frame rate/` does not match "halves the frame\nrate", and the
 * failure looks exactly like a missing rule rather than a missing `\s+`. Five
 * assertions in the first draft of this file failed that way, which is the
 * same mistake forge/plan.js made about the acceptance paragraph one commit
 * earlier: an inline pattern cannot hold a newline.
 *
 * Code blocks are still matched against PROMPT, because there the line breaks
 * ARE the content.
 */
const FLAT = PROMPT.replace(/\s+/g, ' ');
const GAME_FLAT = GAME_PROMPT.replace(/\s+/g, ' ');

/*
 * The proof set. Every C file the build compiles, INCLUDING stealth-3d --
 * which is the whole point here, because it is the only 3D source in the
 * repository and therefore the only thing that can vouch for a GX symbol.
 */
function allSources() {
    const files = [];
    const common = join(REPO, 'templates/common');
    for (const f of readdirSync(common).filter((x) => /\.[ch]$/.test(x))) {
        files.push(join(common, f));
    }
    for (const t of ['pointer-shooter', 'platformer', 'top-down', 'stealth-3d']) {
        const dir = join(REPO, 'templates', t, 'source');
        for (const f of readdirSync(dir).filter((x) => /\.[ch]$/.test(x))) {
            files.push(join(dir, f));
        }
    }
    return files.map((f) => readFileSync(f, 'utf8')).join('\n');
}

const SOURCES = allSources();

/*
 * Real symbols no template calls, so compilation cannot vouch for them. Each
 * was read out of the named header in retroforge/toolchain:dev. Keep this
 * SHORT -- a test below fails if an entry could have been proven from source
 * instead, so it cannot quietly become a dumping ground.
 */
const VERIFIED_IN_HEADERS = {
    GX_LoadProjectionMtx: 'libogc/include/ogc/gx.h',
    GX_PERSPECTIVE: 'libogc/include/ogc/gx.h',
    GX_SetNumChans: 'libogc/include/ogc/gx.h',
    GX_SetChanCtrl: 'libogc/include/ogc/gx.h',
    GRRLIB_SetLightAmbient: 'portlibs/wii/include/grrlib/GRRLIB__lib.h',
    GRRLIB_SetLightDiff: 'portlibs/wii/include/grrlib/GRRLIB__lib.h',
};

/*
 * `guMtxConcat` is not a function and a grep for `void guMtxConcat(` finds
 * nothing -- gu.h:446 and :483 `#define` it to `c_guMtxConcat` or
 * `ps_guMtxConcat` depending on how libogc was built. The prompt says so, and
 * this list is what stops a later cleanup "correcting" that paragraph.
 */
const MACRO_NOT_FUNCTION = ['guMtxConcat'];

const REQUIRED_SECTIONS = [
    'Role', 'Scope', 'What you can and cannot verify', 'The verdict',
    'Content rules', 'Cheatsheet',
];

function platformSymbols() {
    const found = PROMPT.match(/\b(?:GX|GRRLIB|VIDEO|SYS|DC)_[A-Za-z0-9_]+/g) ?? [];
    return [...new Set(found)].filter((s) => !s.endsWith('_')).sort();
}

test('the required sections exist and have bodies', () => {
    /* A heading with nothing under it reads to the agent as "there are no
     * rules here", which is worse than the heading's absence. */
    const sections = PROMPT.split(/^## /m).slice(1);
    const titles = sections.map((s) => s.split('\n')[0].replace(/^\d+\.\s*/, '').trim());

    for (const want of REQUIRED_SECTIONS) {
        const i = titles.findIndex((t) => t.toLowerCase().startsWith(want.toLowerCase()));
        assert.ok(i !== -1, `no "${want}" section; found ${JSON.stringify(titles)}`);
        assert.ok(sections[i].length > 250,
            `"${want}" is only ${sections[i].length} characters`);
    }
});

test('every platform symbol is proven from source or named with its header', () => {
    const unaccounted = [];
    for (const symbol of platformSymbols()) {
        if (SOURCES.includes(symbol)) continue;
        if (Object.hasOwn(VERIFIED_IN_HEADERS, symbol)) continue;
        unaccounted.push(symbol);
    }
    assert.deepEqual(unaccounted, [],
        'these cheatsheet symbols are backed by nothing: use them in a template, '
        + 'or add them to VERIFIED_IN_HEADERS with the header they were read from');
});

test('the verified-in-headers list cannot grow lazily', () => {
    for (const [symbol, header] of Object.entries(VERIFIED_IN_HEADERS)) {
        assert.ok(!SOURCES.includes(symbol),
            `${symbol} IS used in template source now -- drop it from VERIFIED_IN_HEADERS`);
        assert.match(header, /\.h$/, `${symbol} must name the header it came from`);
        assert.ok(PROMPT.includes(symbol), `${symbol} is listed but not in the cheatsheet`);
    }
});

test('the gu* signatures match the installed header, including the macro case', () => {
    /* Quoted exactly as gu.h declares them. A `const` dropped from guLookAt's
     * parameters, or the argument order of guMtxConcat reversed, is the class
     * of error that compiles and then means something else. */
    assert.match(PROMPT, /void guPerspective\(Mtx44 mt, f32 fovy, f32 aspect, f32 n, f32 f\);/);
    assert.match(
        FLAT,
        /void guLookAt\(Mtx mt, const guVector \*camPos, const guVector \*camUp, const guVector \*target\);/,
    );
    for (const name of MACRO_NOT_FUNCTION) {
        assert.ok(PROMPT.includes(name), `${name} should be in the cheatsheet`);
        /* And described as a macro, not quoted as a prototype -- the reason the
         * exception exists at all. */
        assert.match(FLAT, new RegExp(`\`${name}\` is a \\*\\*macro\\*\\*`),
            `${name} must be described as a macro, since grepping for a prototype fails`);
    }
});

test('the vsync rule is here too, and says why', () => {
    /* The same rule as the game prompt's, and load-bearing for the same
     * reason: a raw-GX loop's natural ending halves the frame rate under
     * GRRLIB, and halves every frame-counted timer with it. */
    assert.match(FLAT, /Do not add `VIDEO_WaitVSync\(\)`/);
    assert.match(FLAT, /GRRLIB_Render\(\)` already flips \*and\* waits/);
    assert.match(FLAT, /halves the frame rate/);
    assert.match(PROMPT, /GRRLIB_Render\(\); *\/\* flips AND waits for vsync \*\//);
});

test('the two silent 3D traps are both stated', () => {
    /* Neither produces a warning, a build failure or a size change, so an
     * agent that has not been told will debug the wrong thing for hours. */
    assert.match(FLAT, /DCFlushRange/);
    assert.match(FLAT, /draws as nothing|draw as nothing/);
    assert.match(FLAT, /linker discards sections nothing references/);
});

test('it does NOT carry the game prompt\'s subjects', () => {
    /*
     * THE POINT OF A SEPARATE FILE. Each of these is in the game prompt and
     * would be an instruction the studio pipeline then refuses -- which is
     * worse than silence, because the agent spends turns fighting its tooling.
     */
    const gameOnly = [
        'description.md',       // DESCRIBE_MILESTONE turns this off
        'REAL-GAME BAR',        // a studio project is judged by its acceptance
        "game's identity",      // a user's repository has no forge identity
        'power-of-two',         // part of request_art's contract
    ];
    /* `game.json` was in this list and the vacuity guard below REJECTED it --
     * the game prompt never names the file, it talks about identity instead.
     * The guard working is why the list is right. */
    for (const subject of gameOnly) {
        assert.ok(GAME_FLAT.includes(subject),
            `${subject} is not in the game prompt, so this assertion is vacuous`);
        assert.ok(!FLAT.includes(subject),
            `the studio prompt should not mention ${subject}`);
    }
});

test('request_art is named as a REFUSAL, never with its contract', () => {
    /*
     * It IS on the studio tool list -- STUDIO_TOOL_NAMES derives from
     * TOOL_NAMES -- and studio-worker.js leaves it unwired, so createTools
     * gives the agent a tool that refuses. An agent that can SEE a tool and
     * has been told how to use it will plan around it and lose turns, so the
     * prompt names it once, as a refusal, and never teaches the contract.
     */
    const tools = readFileSync(join(REPO, 'forge/tools.js'), 'utf8');
    assert.match(tools, /export const STUDIO_TOOL_NAMES = TOOL_NAMES\.flatMap/,
        'if the studio set stops deriving from TOOL_NAMES, re-check whether '
        + 'request_art is still on it before changing the prompt');

    assert.match(FLAT, /`request_art` is on your tool list and will refuse/);
    /* The contract's giveaway details must be absent. */
    for (const detail of ['power-of-two', 'creature', '_png']) {
        assert.ok(!FLAT.includes(detail),
            `the prompt should not teach request_art's contract (${detail})`);
    }
});

test('it requires a verdict and forbids a default', () => {
    assert.match(FLAT, /verdict is required and has no default/i);
    /* And says what the verdict COSTS if it is wrong -- a rule without its
     * consequence is one a model will trade away under time pressure. */
    assert.match(FLAT, /the next session believes it/);
    assert.match(FLAT, /Not met.*honest/);
});

test('it tells the agent to verify, and how not to be fooled by a wrapper', () => {
    /*
     * The gap this section was written for: forge does not run the project's
     * tests before committing, so the agent's verdict is the only evidence
     * attached to the work until CI runs -- and the old prompt never once said
     * to run anything.
     */
    /*
     * REWRITTEN after session 1 of the real run reported that it had "only
     * file tools (no shell, and run_build refuses this repo because the root
     * Makefile has no toolchain markers)".
     *
     * The first draft of this section told the agent to run the project's
     * tests and warned it not to read a pipeline's exit code -- instructions
     * it has NO TOOL to follow. That is the same error the game prompt was
     * replaced for: telling an agent to do what its tooling blocks. The honest
     * version says there is no shell, names the one executable tool, and makes
     * the deliverable a report that says what was not verified.
     */
    assert.match(FLAT, /\*\*You have no shell\.\*\*/);
    assert.match(FLAT, /cannot run the test suite at all/);
    assert.match(FLAT, /`run_build` is the one thing you can execute for a console project/);
    /* Prompt 57: and the Godot half, as a LOOP with an honest verdict -- the
     * prompt must say a failed last play-test means the milestone is not met,
     * because that is the claim the pull request body checks it against. */
    assert.match(FLAT, /`run_playtest` is the one thing you can execute for a Godot game/);
    assert.match(FLAT, /Use it as a loop/);
    assert.match(FLAT, /last play-test failed is \*\*not met\*\*/);
    assert.match(FLAT, /refuses legibly/);
    assert.match(FLAT, /Say what you did not verify, by name/);
    /*
     * And it must NOT carry shell advice it cannot act on. These are real
     * rules -- they are in CLAUDE.md and they matter to a human reading a
     * gate -- but an agent with no shell cannot pipe anything anywhere, so
     * here they are padding that makes the actionable lines harder to find.
     */
    /*
     * NARROWED TWICE, and both times for the same reason: a denylist over
     * PROSE matches the sentence that DENIES the thing as readily as the one
     * that recommends it.
     *
     * `grep` hit the guMtxConcat paragraph, which explains why grepping for a
     * prototype fails. `npm test` hit "There is no `make`, no `npm test`" --
     * the honest line this section was rewritten to add. So the patterns have
     * to be advice-SHAPED, not the bare names of the things being advised
     * against.
     */
    for (const shellism of [
        'pipeline reports', 'pipe a test run', 'Write the output to a file',
    ]) {
        assert.ok(!FLAT.includes(shellism),
            `the prompt gives shell advice (${shellism}) to an agent with no shell`);
    }
});

test('the content rule covers every output channel, not just code', () => {
    assert.match(FLAT, /Original content only/);
    for (const channel of ['comments', 'asset filenames', 'documentation', 'test fixture']) {
        assert.ok(FLAT.includes(channel), `the content rule should name ${channel}`);
    }
    /* "in the style of" is the loophole somebody will reach for. */
    assert.match(FLAT, /never a licence to use that game's cast or world/);
});

test('it says the agent has no git tool, and not to shell around it', () => {
    assert.match(FLAT, /You have no git tool/);
    assert.match(FLAT, /Do not run git through a shell/);
    /* And that the plan file has exactly one writer. */
    assert.match(FLAT, /Do not edit the plan file/);
});

/* ------------------------------------------------------- the wiring, which is
 * the only assertion here that would have caught the original bug.
 */

test('THE STUDIO PATH SENDS THIS FILE, not the game prompt', () => {
    /*
     * Asserted against forge/studio.js's source because the alternative --
     * running a session -- costs money and needs the SDK. A source assertion
     * is weaker in general, but for "which of two constants is passed" it is
     * exact, and it fails the moment somebody deletes the line.
     */
    const studio = readFileSync(join(REPO, 'forge/studio.js'), 'utf8');

    assert.match(studio, /systemPromptPath: STUDIO_PROMPT_PATH/,
        'forge/studio.js must pass STUDIO_PROMPT_PATH -- without it the studio '
        + 'session silently takes runClaudeViaSdk\'s default, which is the game prompt');
    assert.match(studio, /import \{ STUDIO_PROMPT_PATH \} from '\.\/exec\.js'/,
        'and must import it, rather than relying on a bare identifier');
    assert.ok(!studio.includes('SYSTEM_PROMPT_PATH'),
        'forge/studio.js should not reference the game prompt at all');
});

test('the two prompts are different files with different content', () => {
    /* A guard against the laziest possible "fix" to the test above: pointing
     * STUDIO_PROMPT_PATH at system-prompt.md. */
    assert.notEqual(STUDIO_PROMPT_PATH, SYSTEM_PROMPT_PATH);
    assert.notEqual(PROMPT, GAME_PROMPT);
    assert.match(STUDIO_PROMPT_PATH, /studio-prompt\.md$/);
});

test('the prompt stays a readable size', () => {
    /*
     * Billed per session, and a long session re-sends it on every turn. The
     * ceiling is well above the current size so ordinary edits do not trip it,
     * and well below the game prompt's -- if this one grows to 21 KB, the
     * argument for it being a separate file has gone.
     */
    const bytes = Buffer.byteLength(PROMPT, 'utf8');
    assert.ok(bytes > 4000, `only ${bytes} bytes -- too thin to be the standing knowledge`);
    assert.ok(bytes < 16000, `${bytes} bytes; trim it or move something into the cheatsheet`);
    assert.ok(bytes < Buffer.byteLength(GAME_PROMPT, 'utf8'),
        'the studio prompt has grown past the game prompt it exists to be smaller than');
});
