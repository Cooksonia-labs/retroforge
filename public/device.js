/*
 * device.js -- wiring for the approval page.
 *
 * NO innerHTML, like every other file here. test/public/no-html-sinks.test.js
 * scans this directory and generates a test per file, so a new one is covered
 * the moment it lands. The scope list is built with createElement and filled
 * with textContent.
 *
 * TWO STEPS, NOT ONE, AND THE FIRST ONE IS THE POINT. "Check this code" looks
 * the code up and shows what approving it would grant; only then does "Allow"
 * appear. A single button would be asking somebody to agree to a list they
 * have not seen -- and the thing being handed over is a credential that can
 * spend money on their account.
 *
 * Every decision about words and typing is in device-view.js, which touches
 * no DOM and is therefore the half a test can import.
 */

import { api, initChrome, postJson, toast } from './app.js';
import {
    codeLooksComplete,
    expiryWords,
    grantLines,
    tidyCode,
} from './device-view.js';

initChrome();

const $ = (id) => document.getElementById(id);

/** The code the Allow button would send. Set only by a successful lookup. */
let checked = null;

function say(message, { bad = false } = {}) {
    const note = $('d-msg');
    note.textContent = message;
    note.style.color = bad ? 'var(--bad, inherit)' : '';
}

function showGrant(answer) {
    const list = $('d-scopes');
    list.replaceChildren();
    const lines = grantLines(answer.scopes);
    for (const line of lines) {
        const item = document.createElement('li');
        item.textContent = line;
        list.appendChild(item);
    }
    if (lines.length === 0) {
        /* A request for nothing is a bug upstream, not a safe default -- said
         * out loud rather than rendered as an empty list. */
        const item = document.createElement('li');
        item.textContent = 'nothing at all, which means something went wrong '
            + 'on the machine that asked. Run `forge login` again.';
        list.appendChild(item);
    }

    $('d-granth').textContent = answer.approved
        ? `You already allowed ${answer.user_code}. It is asking to`
        : `${answer.user_code} is asking to`;
    $('d-grant').hidden = false;
    $('d-allow').hidden = lines.length === 0;
    $('d-check').textContent = 'Check a different code';
    say(`Found it — ${expiryWords(answer.expires_in)}.`);
}

function resetGrant() {
    checked = null;
    $('d-grant').hidden = true;
    $('d-allow').hidden = true;
    $('d-check').textContent = 'Check this code';
}

async function check() {
    const typed = tidyCode($('d-code').value);
    if (!codeLooksComplete(typed)) {
        resetGrant();
        say('That is not eight characters yet.', { bad: true });
        return;
    }

    resetGrant();
    say('Checking…');
    try {
        const answer = await api(`/api/device/pending?code=${encodeURIComponent(typed)}`);
        checked = typed;
        showGrant(answer);
    } catch (error) {
        /* app.js's api() has already turned the body's sentence into the
         * message, so the server's words reach the page unchanged -- which
         * matters because those sentences name what to do next. */
        say(error.message, { bad: true });
    }
}

async function allow() {
    if (checked === null) {
        say('Check the code first.', { bad: true });
        return;
    }
    $('d-allow').disabled = true;
    try {
        const answer = await postJson('/api/device/approve', { user_code: checked });
        $('d-form').hidden = true;
        $('d-done').hidden = false;
        $('d-done').textContent = `Done — ${answer.user_code} is connected to `
            + `${answer.owner}. You can close this tab; the terminal has it.`;
        toast('Terminal connected');
    } catch (error) {
        $('d-allow').disabled = false;
        say(error.message, { bad: true });
    }
}

$('d-code').addEventListener('input', (event) => {
    const field = event.target;
    /* Rewritten in place as it is typed, so what is on screen is what will be
     * sent. Guarded against a no-op write, which would otherwise move the
     * caret to the end on every keystroke. */
    const tidied = tidyCode(field.value);
    if (tidied !== field.value) {
        field.value = tidied;
    }
    resetGrant();
});

$('d-form').addEventListener('submit', (event) => {
    event.preventDefault();
    check();
});

$('d-allow').addEventListener('click', allow);

/*
 * The printed link lands here with ?code=XXXX-XXXX already filled in, which
 * is RFC 8628's verification_uri_complete. It is prefilled and looked up, but
 * NOT approved: a URL that granted a credential by being visited would be one
 * click from a phishing link, and the whole reason this page exists is that a
 * person says yes to a list they can read.
 */
const fromUrl = new URLSearchParams(window.location.search).get('code');
if (fromUrl) {
    $('d-code').value = tidyCode(fromUrl);
    check();
}
