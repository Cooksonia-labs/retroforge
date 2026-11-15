/*
 * account-view.test.js -- the AI & usage page's words and its meter.
 *
 * NO DOM. account-view.js touches none, which is what makes it the half a test
 * can import -- the split device-view.test.js already relies on, for its
 * reason: jsdom is not allowed here.
 *
 * ONE NUMBER CARRIES MOST OF THIS FILE. `runsPerDay` is null on an instance
 * with no daily limit, and the obvious meter -- `${runsToday} of ${runsPerDay}`
 * -- renders "0 of 0" for it. That reads as "you have no runs left" on exactly
 * the instances that have no limit at all, and it is the kind of wrong that
 * looks like a working page.
 *
 * The rest is about not lying about who pays: a BROKEN key is not a key in
 * use, a key that cannot see the forge model is still stored, and a provider
 * the server supports must never be silently missing a form.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

import {
    MODES,
    activeMode,
    keyFieldLabel,
    keyRow,
    keyRows,
    localSetup,
    meter,
    modeWords,
    providerConsole,
    providerLabel,
} from '../../public/account-view.js';
import { KEY_PROVIDERS } from '../../server/byok.js';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

/* ------------------------------------------------------------- the meter */

test('NO DAILY LIMIT NEVER RENDERS "0 of 0"', () => {
    /*
     * The failure this file exists for. server/queue.js returns
     * `runsPerDay: null` when an instance configures no daily limit, so the
     * straightforward meter says "3 of 0" or "0 of 0" -- which reads as a
     * spent allowance on an instance that has none.
     *
     * The FRACTION is null too, and the page must then draw NO BAR. An empty
     * bar is a reading; the absence of a limit is not.
     */
    for (const runsToday of [0, 3, null]) {
        const reading = meter({ runsToday, runsPerDay: null });
        assert.equal(reading.fraction, null, `runsToday=${runsToday}`);
        assert.equal(/ of /.test(reading.line), false, reading.line);
        assert.equal(/\bof 0\b/.test(reading.line), false, reading.line);
        assert.match(reading.detail, /no daily limit/);
    }

    /* The positive control: WITH a limit, it does say "of". */
    const limited = meter({ runsToday: 3, runsPerDay: 5 });
    assert.match(limited.line, /3 of 5/);
    assert.equal(limited.fraction, 3 / 5);
});

test('a spent allowance says so, and says what to do', () => {
    for (const usage of [
        { runsToday: 5, runsPerDay: 5 },
        { runsToday: 5, runsPerDay: 5, freeTierExhausted: true },
        /* Over the limit, which happens when a limit is LOWERED. The bar must
         * not be drawn past its own end. */
        { runsToday: 9, runsPerDay: 5 },
    ]) {
        const reading = meter(usage);
        assert.equal(reading.fraction, 1, JSON.stringify(usage));
        assert.match(reading.line, /that is all of them/);
        assert.match(reading.detail, /resets at midnight UTC/);
        assert.match(reading.detail, /your own key or your own machine/i);
    }
});

test('A BYOK ACCOUNT IS NOT SHOWN A COUNT OF ZERO', () => {
    /*
     * `runsToday` is null for a BYOK account -- those runs are not counted
     * against anything -- so a meter that defaulted it to 0 would say "0 of 5
     * free forges used today" to somebody who has forged ten times on their
     * own key. True about the free tier, and read as a report on their usage.
     */
    const reading = meter({ byok: true, byokProvider: 'openai', runsToday: null, runsPerDay: 5 });
    assert.equal(reading.fraction, null);
    assert.equal(/\b0 of 5\b/.test(reading.line), false, reading.line);
    assert.match(reading.line, /Your own OpenAI key is paying/);
    assert.match(reading.detail, /monthly cap/);

    /* The vendor is NAMED when the server says which one pays, because "your
     * key" is ambiguous once an account can hold two. */
    const anthropic = meter({ byok: true, byokProvider: 'anthropic' });
    assert.match(anthropic.line, /Anthropic/);
    /* And not invented when the server does not say. */
    const unnamed = meter({ byok: true, byokProvider: null });
    assert.match(unnamed.line, /Your own key is paying/);
    assert.equal(/Anthropic|OpenAI/.test(unnamed.line), false);
});

test('a PAUSED instance outranks a personal allowance', () => {
    /*
     * The monthly cap pauses the whole free tier, so a per-day count is not
     * the fact that matters -- and "2 of 5 used" beside a tier that will
     * refuse the next request is a page contradicting itself.
     */
    const reading = meter({ freeTierPaused: true, runsToday: 2, runsPerDay: 5 });
    assert.match(reading.line, /free tier is paused/);
    assert.equal(/2 of 5/.test(reading.line), false);
    assert.equal(reading.fraction, null);
    /* It names the two modes that still work, because this is the one state
     * where the page has to offer a way out. */
    assert.match(reading.detail, /your own key/i);
    assert.match(reading.detail, /your own machine/i);
});

test('a usage body with nothing in it still reads as a sentence', () => {
    /* A server too old to answer some of these fields, or a request that
     * half-failed, must not produce "undefined of undefined". */
    for (const usage of [{}, null, undefined, { runsToday: 'three' }]) {
        const reading = meter(usage);
        assert.equal(typeof reading.line, 'string');
        assert.ok(reading.line.length > 0, JSON.stringify(usage));
        assert.equal(/undefined|NaN|null/.test(reading.line), false, reading.line);
        assert.equal(/undefined|NaN/.test(reading.detail), false, reading.detail);
    }
});

/* -------------------------------------------------------------- the modes */

test('EVERY MODE SAYS WHO PAYS AND WHERE THE MODEL RUNS', () => {
    /*
     * The prompt's requirement in its own words, and the thing a user cannot
     * find out any other way. Asserted as two DISTINCT sentences per mode
     * because they are two different questions -- "your key, our server" is
     * not the same promise as "your subscription, your machine", and a user
     * choosing between them is choosing exactly that.
     */
    assert.deepEqual([...MODES], ['free', 'key', 'local']);
    const seen = new Set();
    for (const mode of MODES) {
        const words = modeWords(mode);
        assert.ok(words.title.length > 0, mode);
        assert.ok(words.pays.length > 20, `${mode} does not say who pays`);
        assert.ok(words.runs.length > 20, `${mode} does not say where it runs`);
        assert.notEqual(words.pays, words.runs, `${mode} says one thing twice`);
        assert.equal(seen.has(words.pays), false, `${mode} reuses another mode's sentence`);
        seen.add(words.pays);
    }

    /* The three claims, named, so a copy edit cannot quietly reverse one. */
    assert.match(modeWords('free').pays, /We pay/);
    assert.match(modeWords('key').pays, /You pay your AI provider directly/);
    assert.match(modeWords('key').runs, /this server/i);
    assert.match(modeWords('local').pays, /nothing extra/);
    assert.match(modeWords('local').runs, /ON YOUR MACHINE/);

    /* An unknown mode is NAMED rather than dropped -- a missing card reads as
     * a mode that does not exist. */
    const unknown = modeWords('something-new');
    assert.equal(unknown.title, 'something-new');
    assert.match(unknown.pays, /does not recognise/);
});

test('the active mode is read off the usage, and a BROKEN key is not in use', () => {
    assert.equal(activeMode({ byok: true }), 'key');
    assert.equal(activeMode({ byok: false }), 'free');
    assert.equal(activeMode({}), 'free');
    assert.equal(activeMode(null), 'free');
    /*
     * server/create.js falls back to the house tier for a key it cannot
     * decrypt, and the usage route reports `byok: false` for it. So this
     * answers `free`, and the page agrees with the run that is about to
     * happen rather than contradicting it.
     */
    assert.equal(activeMode({ byok: false, byokBroken: true }), 'free');
    /* `local` is never the answer: it is something a person does from a
     * terminal, not a setting on an account. */
    assert.notEqual(activeMode({ byok: true }), 'local');
});

/* --------------------------------------------------------------- the keys */

test('A BROKEN KEY IS ITS OWN STATE, never collapsed into "no key"', () => {
    /*
     * The failure: a record that will not decrypt means the user HAS a key and
     * their runs are quietly going out on the house tier. Told "no key
     * stored", they would re-paste a credential that is already there and the
     * real problem would go unmentioned.
     */
    const broken = keyRow('anthropic', { byok: false, broken: true, error: 'will not decrypt' });
    assert.equal(broken.state, 'broken');
    assert.match(broken.line, /cannot be read/);
    assert.match(broken.detail, /going out on the free tier/);
    assert.equal(/no key/i.test(broken.line), false, broken.line);

    /* NO LITERAL DOUBLE HYPHEN in anything shown to a person: the rest of
     * this site's prose uses an em dash, and `--` renders as exactly that on
     * screen. Caught by looking at the page, not by a test -- so now both. */
    for (const value of [broken.line, broken.detail]) {
        assert.equal(value.includes('--'), false, value);
    }

    const stored = keyRow('openai', { byok: true, keyHint: 'CD34', addedAt: '2026-11-14T10:00:00Z' });
    assert.equal(stored.state, 'stored');
    assert.match(stored.line, /ending CD34/);
    /* The card's heading carries the vendor, so the line must not repeat it:
     * "OpenAI" above "OpenAI: a key ending CD34" is a stutter on screen. */
    assert.equal(stored.line.includes('OpenAI'), false, stored.line);
    assert.equal(stored.label, 'OpenAI', 'the label still names the vendor');
    assert.match(stored.detail, /2026-11-14/);

    const absent = keyRow('openai', { byok: false, broken: false });
    assert.equal(absent.state, 'absent');
    assert.match(absent.line, /no key stored/i);
    assert.equal(absent.action, 'Save');

    /* Three distinct states, three distinct sentences. */
    assert.equal(new Set([broken.line, stored.line, absent.line]).size, 3);
});

test('a key row never carries the key, or more of it than the hint', () => {
    const row = keyRow('anthropic', {
        byok: true,
        keyHint: 'AB12',
        addedAt: '2026-11-14T10:00:00Z',
        /* A server that leaked one would not be helped by a page that passed
         * it through. */
        apiKey: 'sk-ant-api03-the-whole-thing',
    });
    const text = JSON.stringify(row);
    assert.equal(text.includes('sk-ant'), false);
    assert.equal(text.includes('the-whole-thing'), false);
    assert.ok(text.includes('AB12'));
});

test('EVERY PROVIDER THE SERVER REPORTS GETS A ROW', () => {
    /*
     * Driven off the server's answer rather than a list here, so a vendor this
     * page has never heard of still gets a form -- and `providerLabel` names
     * it rather than hiding it. A silently omitted provider reads as "not
     * supported".
     */
    const described = Object.fromEntries(
        KEY_PROVIDERS.map((name) => [name, { byok: false, broken: false }]),
    );
    const rows = keyRows(described);
    assert.deepEqual(rows.map((row) => row.provider).sort(), [...KEY_PROVIDERS].sort());

    /* A third vendor appears without this file being edited. */
    const future = keyRows({ ...described, gemini: { byok: true, keyHint: 'EF56' } });
    assert.ok(future.some((row) => row.provider === 'gemini'));
    assert.equal(future.find((row) => row.provider === 'gemini').label, 'gemini');

    /* And an empty or missing answer is no rows, not a crash. */
    assert.deepEqual(keyRows({}), []);
    assert.deepEqual(keyRows(null), []);
});

test('each vendor is labelled and linked to its own console', () => {
    assert.equal(providerLabel('anthropic'), 'Anthropic');
    assert.equal(providerLabel('openai'), 'OpenAI');
    /* Named, never dropped. */
    assert.equal(providerLabel('gemini'), 'gemini');

    assert.match(providerConsole('anthropic'), /console\.anthropic\.com/);
    assert.match(providerConsole('openai'), /platform\.openai\.com/);
    /* No link rather than a guessed one: a wrong URL is worse than none. */
    assert.equal(providerConsole('gemini'), null);

    /*
     * Every provider the server stores keys for HAS a console link and a
     * human label, or the form tells somebody to paste a key and not where to
     * get it -- which is a dead end that looks like a validation error.
     */
    const labels = new Set();
    for (const provider of KEY_PROVIDERS) {
        assert.ok(providerConsole(provider), `${provider} has no console link`);
        const label = providerLabel(provider);
        assert.ok(label.length > 0, `${provider} has no label`);
        assert.equal(labels.has(label), false, `${label} labels two providers`);
        labels.add(label);
    }
    assert.equal(labels.size, KEY_PROVIDERS.length);
});

/* -------------------------------------------------------------- mode three */

test('the local setup commands are the ones that actually work', () => {
    /*
     * Copy-paste is the whole of this mode's setup, so a wrong command here is
     * the mode not working. The install and the sign-in are SEPARATE steps on
     * purpose: `npm i -g` succeeding is the easy half, and somebody who stops
     * there gets "found an agent CLI, but cannot use it".
     */
    const groups = localSetup();
    const all = groups.flatMap((group) => group.steps).join('\n');

    assert.match(all, /npm i -g @anthropic-ai\/claude-code/);
    assert.match(all, /^claude login$/m);
    assert.match(all, /npm i -g @openai\/codex/);
    assert.match(all, /^codex login$/m);
    assert.match(all, /forge new ".*" --local/);

    /* Every group has a label and at least one step -- a bare block of
     * commands with no sentence over it is a block nobody knows the order of. */
    for (const group of groups) {
        assert.ok(group.label.length > 0);
        assert.ok(group.steps.length > 0);
        for (const step of group.steps) {
            assert.equal(step.includes('\n'), false, 'a step spans two lines');
        }
    }
});

test('THE SIGN-IN COMMANDS MATCH WHAT THE CLIENT ACTUALLY TELLS PEOPLE', () => {
    /*
     * cli/local-agent.js prints `signIn` in its own refusals, and this page
     * prints these. Two places telling somebody to run two different commands
     * is the drift worth a test -- and the CLI's copy is the one measured
     * against a real binary, so IT is the source and this is checked against
     * it.
     *
     * Read from the source text rather than imported: public/ is loaded by a
     * browser and cli/ is a published package, and importing one from the
     * other would be a dependency neither wants.
     */
    const cliSource = readFileSync(join(REPO_ROOT, 'cli', 'local-agent.js'), 'utf8');
    const commands = [...cliSource.matchAll(/signIn: '([^']+)'/g)].map((match) => match[1]);
    assert.equal(commands.length, 2, `expected two signIn commands, found ${commands.length}`);

    const all = localSetup().flatMap((group) => group.steps);
    for (const command of commands) {
        assert.ok(all.includes(command),
            `the CLI tells people to run \`${command}\` and this page does not`);
    }

    /* The install commands too, for the same reason. */
    const installs = [...cliSource.matchAll(/install: '([^']+)'/g)].map((match) => match[1]);
    assert.equal(installs.length, 2);
    for (const command of installs) {
        assert.ok(all.includes(command),
            `the CLI tells people to run \`${command}\` and this page does not`);
    }
});

/* ------------------------------------------------- the page and its ids */

test('EVERY ELEMENT account.js REACHES FOR EXISTS IN account.html', () => {
    /*
     * There is no templating here and no build step, so a renamed id is a
     * `null.textContent` at runtime -- on the page, in front of a user, with
     * nothing in any test suite between the two files. Scanned rather than
     * listed, so an id added tomorrow is covered.
     */
    const script = readFileSync(join(REPO_ROOT, 'public', 'account.js'), 'utf8');
    const page = readFileSync(join(REPO_ROOT, 'public', 'account.html'), 'utf8');

    const wanted = [...script.matchAll(/\$\('([^']+)'\)/g)].map((match) => match[1]);
    assert.ok(wanted.length >= 6, `only found ${wanted.length} ids; the scan is not working`);

    for (const id of new Set(wanted)) {
        assert.ok(page.includes(`id="${id}"`), `account.html has no element with id="${id}"`);
    }

    /* And the page loads the module it needs, with the ids above. */
    assert.match(page, /<script type="module" src="account\.js">/);
    /* Never indexed: this page shows one account's usage and key hints. */
    assert.match(page, /name="robots" content="noindex/);
});

test('NOTHING SHOWN TO A PERSON CONTAINS A LITERAL `--`', () => {
    /*
     * Found by LOOKING at the rendered page, not by any assertion: the mode
     * cards read "You pay nothing extra -- it uses the Claude plan…" while
     * every other sentence on the site uses an em dash. `--` is this repo's
     * convention inside COMMENTS, where it never reaches a screen; in a string
     * that becomes page copy it is just a typo that passes every test.
     *
     * So the sweep is over every string this module hands the DOM. Comments
     * are not scanned -- they are supposed to look like that.
     */
    const strings = [];
    for (const mode of MODES) {
        const words = modeWords(mode);
        strings.push(words.title, words.pays, words.runs);
    }
    for (const usage of [
        { runsToday: 2, runsPerDay: 5 },
        { runsToday: 5, runsPerDay: 5 },
        { runsToday: 2, runsPerDay: null },
        { byok: true, byokProvider: 'openai' },
        { freeTierPaused: true },
    ]) {
        const reading = meter(usage);
        strings.push(reading.line, reading.detail);
    }
    for (const described of [
        { byok: true, keyHint: 'AB12', addedAt: '2026-11-14T10:00:00Z' },
        { byok: false, broken: true },
        { byok: false, broken: false },
    ]) {
        const row = keyRow('anthropic', described);
        strings.push(row.line, row.detail, row.action, row.label);
    }
    for (const group of localSetup()) {
        strings.push(group.label);
    }

    assert.ok(strings.length > 25, `only ${strings.length} strings; the sweep is too narrow`);
    for (const value of strings) {
        assert.equal(typeof value, 'string');
        assert.equal(value.includes('--'), false, `"${value}" has a literal --`);
    }

    /*
     * The COMMANDS are exempt and must be: `npm i -g` is two single hyphens
     * and `forge new "…" --local` is a real flag. An em dash there would be a
     * command nobody can run.
     */
    const commands = localSetup().flatMap((group) => group.steps);
    assert.ok(commands.some((step) => step.includes('--local')),
        'the exemption is vacuous if no command has a flag in it');
    for (const step of commands) {
        assert.equal(step.includes('—'), false, `"${step}" has an em dash in a command`);
    }
});

test('NO FIELD LABEL SAYS "a Anthropic"', () => {
    /*
     * Found by reading the rendered page: `Paste a ${label} API key` produces
     * "Paste a Anthropic API key" and "Paste a OpenAI API key" -- and BOTH
     * vendors this server supports begin with a vowel sound, so the obvious
     * article is wrong for every single one of them.
     *
     * The fix is to drop the indefinite article rather than choose it per
     * vendor, because choosing it is wrong again the first time somebody adds
     * a provider and forgets. The test asserts the RULE, so it holds for a
     * vendor nobody has thought of yet.
     */
    for (const provider of [...KEY_PROVIDERS, 'gemini', 'openrouter', 'xai']) {
        const label = keyFieldLabel(provider);
        assert.match(label, /Paste your /, provider);
        assert.equal(/\ba (?=[AEIOUaeiou])/.test(label), false,
            `"${label}" puts "a" before a vowel`);
        /* And it names the vendor, or two forms on one page are the same. */
        assert.ok(label.includes(providerLabel(provider)), label);
    }

    /* Two providers, two distinct labels. */
    const labels = KEY_PROVIDERS.map((name) => keyFieldLabel(name));
    assert.equal(new Set(labels).size, labels.length);
});
