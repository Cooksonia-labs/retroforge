/*
 * account.js -- wiring for the AI & usage page.
 *
 * NO innerHTML, like every other file here. test/public/no-html-sinks.test.js
 * scans this directory and generates a test per file, so this one is covered
 * the moment it lands: every row below is createElement plus textContent.
 *
 * Every decision about words and numbers is in account-view.js, which touches
 * no DOM and is therefore the half a test can import. The split is
 * device-view.js's, for its reason: jsdom is not allowed here.
 *
 * TWO REQUESTS, AND THE SECOND ONE IS ALLOWED TO FAIL. `/api/v1/me/usage` is
 * readable by a token and by a session; `/api/v1/me/key` is session-only and
 * answers 501 on an instance with no RETROFORGE_TOKEN_KEY. So the meter draws
 * from the first, and a server that stores no keys shows the two modes it can
 * honour rather than an error where the forms would be.
 */

import { api, initChrome, toast } from './app.js';
import {
    MODES,
    activeMode,
    keyFieldLabel,
    keyRows,
    localSetup,
    meter,
    modeWords,
    providerConsole,
    providerLabel,
} from './account-view.js';

initChrome();

const $ = (id) => document.getElementById(id);

const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) {
        node.className = className;
    }
    if (text !== undefined) {
        node.textContent = text;
    }
    return node;
};

function say(message, { bad = false } = {}) {
    const note = $('a-keys-msg');
    note.textContent = message;
    note.style.color = bad ? 'var(--bad, inherit)' : '';
}

/* ------------------------------------------------------------- the meter */

function drawMeter(usage) {
    const reading = meter(usage);
    $('a-meter-line').textContent = reading.line;
    $('a-meter-detail').textContent = reading.detail;

    const bar = $('a-meter-bar');
    if (reading.fraction === null) {
        /* HIDDEN, not zeroed. An instance with no daily limit has no fraction
         * to draw, and a bar at 0% reads as "none left" -- see
         * account-view.js:meter. */
        bar.hidden = true;
    } else {
        bar.hidden = false;
        $('a-meter-fill').style.width = `${Math.round(reading.fraction * 100)}%`;
        bar.setAttribute('role', 'img');
        bar.setAttribute('aria-label', reading.line);
    }

    const active = activeMode(usage);
    const words = modeWords(active);
    $('a-meter-active').textContent = `Right now: ${words.title}. ${words.pays}`;
}

/* ------------------------------------------------------------- the modes */

function drawModes(active) {
    const into = $('a-modes');
    into.replaceChildren();
    for (const mode of MODES) {
        const words = modeWords(mode);
        const card = el('div', mode === active ? 'mode on' : 'mode');
        card.appendChild(el('h3', null, words.title));
        card.appendChild(el('p', null, words.pays));
        card.appendChild(el('p', 'note', words.runs));
        if (mode === active) {
            /* Said in text as well as styled: a border is not a sentence, and
             * a person using a screen reader is entitled to the same fact. */
            card.appendChild(el('p', 'note', 'This is what your forges use now.'));
        }
        into.appendChild(card);
    }
}

/* -------------------------------------------------------------- the keys */

/** One provider's row: what is stored, a box to paste into, and the buttons. */
function keyCard(row, { onSave, onRemove }) {
    const card = el('div', 'panel block');
    card.appendChild(el('h3', null, row.label));
    card.appendChild(el('p', null, row.line));
    if (row.detail) {
        card.appendChild(el('p', 'note', row.detail));
    }

    const label = el('label', 'lab', keyFieldLabel(row.provider));
    const input = el('input');
    input.type = 'password';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.placeholder = row.provider === 'anthropic' ? 'sk-ant-…' : 'sk-…';
    /*
     * A UNIQUE id per provider, and `for` pointing at it, so two forms on one
     * page do not both claim the same label -- which is the shape of bug that
     * makes a second form unusable with a keyboard.
     */
    input.id = `a-key-${row.provider}`;
    label.setAttribute('for', input.id);
    card.appendChild(label);
    card.appendChild(input);

    const where = providerConsole(row.provider);
    if (where) {
        const note = el('p', 'note');
        note.appendChild(document.createTextNode('Keys are made at '));
        const link = el('a', null, where);
        link.href = where;
        link.rel = 'noreferrer noopener';
        link.target = '_blank';
        note.appendChild(link);
        note.appendChild(document.createTextNode('.'));
        card.appendChild(note);
    }

    const buttons = el('div', 'row');
    const save = el('button', 'btn', row.action);
    save.type = 'button';
    save.addEventListener('click', () => onSave(row.provider, input));
    buttons.appendChild(save);

    if (row.state !== 'absent') {
        const remove = el('button', 'chip', 'Remove');
        remove.type = 'button';
        remove.addEventListener('click', () => onRemove(row.provider));
        buttons.appendChild(remove);
    }
    card.appendChild(buttons);
    return card;
}

function drawKeys(described, handlers) {
    const into = $('a-keys');
    into.replaceChildren();
    for (const row of keyRows(described)) {
        into.appendChild(keyCard(row, handlers));
    }
}

/* ------------------------------------------------------------- mode three */

function drawLocal() {
    const into = $('a-local');
    into.replaceChildren();
    for (const group of localSetup()) {
        const block = el('div', 'block');
        block.appendChild(el('p', null, group.label));
        const pre = el('pre', 'code');
        pre.tabIndex = 0;
        /* One <pre> per group with a newline between steps, so a copy takes
         * the whole sequence rather than one line of it. */
        pre.textContent = group.steps.join('\n');
        block.appendChild(pre);
        into.appendChild(block);
    }
}

/* ------------------------------------------------------------- the loads */

async function loadUsage() {
    try {
        /* ONE request, and its answer is both drawn and returned. The first
         * version asked twice -- once to draw and once to return -- which is
         * two round trips for one fact and two chances for them to disagree. */
        const usage = await api('/api/v1/me/usage');
        drawMeter(usage);
        return usage;
    } catch (cause) {
        $('a-meter-line').textContent = 'Sign in to see how you are being metered.';
        $('a-meter-detail').textContent = cause?.message ?? '';
        return null;
    }
}

async function loadKeys() {
    let described;
    try {
        described = await api('/api/v1/me/key');
    } catch (cause) {
        /*
         * 501 means this instance stores no keys at all, which is a real and
         * supported configuration -- not an error to apologise for. The other
         * two modes still work, so the forms go away and a sentence explains
         * why rather than leaving an empty panel.
         */
        /* The server's sentence names an environment variable -- right for
         * the operator, meaningless to everyone else -- so visitors get the
         * plain version and the operator still finds the cause in the
         * server log and in docs/COMPUTE.md. */
        say(cause?.status === 501 || /RETROFORGE_TOKEN_KEY/.test(cause?.message ?? '')
            ? "This site doesn't store personal API keys yet. The free tier and your own terminal still work."
            : cause?.message ?? 'This server cannot store API keys.', { bad: true });
        $('a-keys').replaceChildren();
        return;
    }
    drawKeys(described.providers ?? {}, { onSave: save, onRemove: remove });
}

async function save(provider, input) {
    const apiKey = input.value.trim();
    if (apiKey === '') {
        say(`Paste a ${providerLabel(provider)} key first.`, { bad: true });
        return;
    }
    say(`Checking that key with ${providerLabel(provider)}…`);
    try {
        const stored = await api(`/api/v1/me/key/${provider}`, {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ apiKey }),
        });
        /* CLEARED on success, so a key is not left sitting in a form field
         * for the next person at this screen. */
        input.value = '';
        /*
         * A `note` rides a SUCCESS: the key is valid and stored, and it
         * cannot see the model a forge asks for. Shown rather than swallowed
         * -- see server/byok.js:modelNote -- because the alternative is a
         * build failing twenty minutes later for a reason nothing mentioned.
         */
        say(stored.note ?? `Stored. Forges now bill to your ${providerLabel(provider)} account.`);
        toast('Key stored');
        await Promise.all([loadKeys(), loadUsage()]);
    } catch (cause) {
        say(cause?.message ?? 'That key could not be stored.', { bad: true });
    }
}

async function remove(provider) {
    say(`Removing your ${providerLabel(provider)} key…`);
    try {
        await api(`/api/v1/me/key/${provider}`, { method: 'DELETE' });
        say('Removed. Forges go back to the free tier unless another key is stored.');
        toast('Key removed');
        await Promise.all([loadKeys(), loadUsage()]);
    } catch (cause) {
        say(cause?.message ?? 'That key could not be removed.', { bad: true });
    }
}

/* Prompt 55: end every session this account holds, on every device. */
const everywhere = document.getElementById('a-signout-all');
everywhere?.addEventListener('click', async () => {
    everywhere.disabled = true;
    try {
        const res = await fetch('/auth/signout-everywhere', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
        });
        if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.error ?? `HTTP ${res.status}`);
        location.href = '/';
    } catch (cause) {
        everywhere.disabled = false;
        say(`Could not sign out everywhere: ${cause?.message ?? cause}`, { bad: true });
    }
});

drawLocal();
const usage = await loadUsage();
drawModes(activeMode(usage));
await loadKeys();
