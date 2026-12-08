/*
 * docs.js -- /docs, rendered from the spec the server serves.
 *
 * THE PAGE IS NOT WRITTEN DOWN TWICE. It fetches /api/v1/openapi.json --
 * docs/openapi.yaml, parsed once when the server booted -- and builds the
 * DOM from it. A second hand-written list of routes in this file would be
 * the thing Prompt 37's done-when rules out: "the docs page matches
 * reality".
 *
 * NODES, NEVER MARKUP STRINGS. test/public/no-html-sinks.test.js scans every
 * public/*.js with comments and literals stripped and bans `.innerHTML =`,
 * `.insertAdjacentHTML(`, `new DOMParser(` and `eval(`. That guard is why
 * this file is all createElement: a description in the spec is text somebody
 * typed, and the one thing a documentation page must not do is execute it.
 *
 * The decisions about ORDER, GROUPING and SCOPES live in docsview.js, which
 * is pure and tested. This file is the part that touches the document.
 */

import { curlFor, errorCodes, sections } from './docsview.js';

const $ = (id) => document.getElementById(id);

/** An element with a class and text, which is most of what this page is. */
function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) {
        node.className = className;
    }
    if (text !== undefined && text !== null) {
        node.textContent = String(text);
    }
    return node;
}

/**
 * A spec description, which may be a `|` block of several paragraphs.
 *
 * Split on blank lines and rendered as separate <p>s, because the YAML
 * carries real paragraph breaks and a single <p> would run them together
 * into one wall. Still text content throughout -- no markdown renderer,
 * which this repo has no dependency for and which would be a second way for
 * authored text to become markup.
 */
function paragraphs(text, className) {
    return String(text ?? '')
        .split(/\n\s*\n/)
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => el('p', className, part));
}

function operationCard(operation) {
    const card = el('div', 'docop');

    const head = el('div', 'docop-head');
    head.append(
        el('span', `docverb v-${operation.method.toLowerCase()}`, operation.method),
        el('code', 'docpath', operation.path),
    );
    if (operation.scope !== null) {
        const badge = el('span', 'docscope', `${operation.scope} scope`);
        badge.title = `A token must carry the "${operation.scope}" scope to reach this.`;
        head.append(badge);
    }
    card.append(head);

    if (operation.summary) {
        card.append(el('p', 'docsum', operation.summary));
    }
    for (const node of paragraphs(operation.description, 'docdesc')) {
        card.append(node);
    }

    const curl = el('pre', 'doccurl');
    /* Focusable, so a keyboard user can scroll a long command sideways. */
    curl.tabIndex = 0;
    curl.setAttribute('aria-label', `Example request for ${operation.path}`);
    curl.append(el('code', null, curlFor(operation)));
    card.append(curl);

    if (operation.responses.length > 0) {
        const list = el('dl', 'docresp');
        for (const { status, description } of operation.responses) {
            list.append(el('dt', null, status), el('dd', null, description));
        }
        card.append(list);
    }

    return card;
}

function render(spec) {
    const root = $('docroot');
    const parts = [];

    for (const section of sections(spec)) {
        const block = el('section', 'docsec');
        const heading = el('h2', null, section.name);
        heading.id = `tag-${section.name}`;
        block.append(heading);
        if (section.description) {
            block.append(el('p', 'lede', section.description));
        }
        for (const operation of section.operations) {
            block.append(operationCard(operation));
        }
        parts.push(block);
    }

    const codes = errorCodes(spec);
    if (codes.length > 0) {
        const block = el('section', 'docsec');
        const heading = el('h2', null, 'Error codes');
        heading.id = 'tag-errors';
        block.append(heading);
        block.append(el('p', 'lede',
            'Every failure carries one of these as `code`. Branch on the code; '
            + 'the sentence beside it is written for a person and any release '
            + 'may improve it.'));
        const list = el('dl', 'docresp');
        for (const { code, meaning } of codes) {
            list.append(el('dt', null, code), el('dd', null, meaning));
        }
        block.append(list);
        parts.push(block);
    }

    /*
     * replaceChildren rather than clearing and appending, so the page never
     * exists in a half-rendered state -- the same call public/forge.js uses
     * to fill the console picker.
     */
    root.replaceChildren(...parts);
    $('docver').textContent = `v${spec?.info?.version ?? '?'}`;
}

/**
 * Says so, rather than showing an empty page.
 *
 * An API reference that silently rendered nothing would read as an API with
 * no routes -- which is a worse answer than an error, because a reader would
 * believe it.
 */
function explain(message) {
    const root = $('docroot');
    const block = el('section', 'docsec');
    block.append(
        el('h2', null, 'The reference could not be loaded'),
        el('p', 'lede', message),
        el('p', null, 'The spec is also served raw, at /api/v1/openapi.yaml.'),
    );
    root.replaceChildren(block);
}

async function load() {
    try {
        const response = await fetch('/api/v1/openapi.json', {
            headers: { accept: 'application/json' },
        });
        if (!response.ok) {
            const body = await response.json().catch(() => ({}));
            explain(body.error ?? `The server answered ${response.status}.`);
            return;
        }
        render(await response.json());
    } catch (cause) {
        explain(`The spec could not be fetched: ${cause.message}`);
    }
}

load();
