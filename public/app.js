/*
 * app.js -- everything the three pages share.
 *
 * Plain ES modules, no bundler, no framework: CLAUDE.md allows the front end
 * exactly HTML, CSS and JS with no build step, so this is loaded with a bare
 * <script type="module"> and imported by each page.
 *
 * ON TRUST. Everything here is drawn from the API, and some of it is text a
 * stranger typed: the prompt is echoed verbatim into forge-log.md and comes
 * back down the log stream. **Nothing is ever assigned to innerHTML.** Every
 * value that came from the server goes in through textContent or as an
 * element built with createElement -- which is the client half of the
 * contract server/stream.js documents.
 */

import { initAccount } from './auth.js';
import { consoleLabel } from './install.js';

/* ------------------------------------------------------------------ */
/* Theme                                                               */
/* ------------------------------------------------------------------ */

/*
 * ONE THEME. The redesign is clean paper with a terminal feel and nothing
 * else, so there is no toggle any more. The attribute is still set, because
 * app.css keeps its three token blocks (see its header) and an explicit
 * data-theme is what makes every machine read the same one.
 */
export const THEME_KEY = 'forge-theme';

export function currentTheme() {
    return 'light';
}

export function applyTheme(theme = 'light') {
    document.documentElement.dataset.theme = theme;
}

export function initTheme() {
    applyTheme('light');
    /* A choice saved by the old toggle would mean nothing now. */
    try { localStorage.removeItem(THEME_KEY); } catch { /* storage may be off */ }
}

/* ------------------------------------------------------------------ */
/* Toast                                                               */
/* ------------------------------------------------------------------ */

let toastTimer = null;

export function toast(message) {
    const el = document.getElementById('toast');
    if (!el) {
        return;
    }
    el.textContent = message;
    el.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('on'), 5000);
}

/* ------------------------------------------------------------------ */
/* The API                                                             */
/* ------------------------------------------------------------------ */

/**
 * Fetch JSON, or throw an Error whose message is something a person can act
 * on. The server already writes those sentences -- `{error}` on every
 * failure -- so the job here is to not replace them with "Request failed".
 */
export async function api(path, options) {
    let response;
    try {
        response = await fetch(path, options);
    } catch {
        throw new Error('Could not reach the forge. Check it is still running and try again.');
    }

    let body = null;
    try {
        body = await response.json();
    } catch {
        /* A non-JSON body on an error is still an error. */
    }
    if (!response.ok) {
        throw new Error(body?.error ?? `The forge answered ${response.status}.`);
    }
    return body;
}

export const postJson = (path, payload) => api(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
});

/* ------------------------------------------------------------------ */
/* Words                                                               */
/* ------------------------------------------------------------------ */

/*
 * The status vocabulary, in plain words.
 *
 * server/games.js has seven states and every one of them can appear. "no
 * record" and "interrupted" are the two nobody would guess, and they are
 * different facts: one is a game older than the record format, the other is
 * a run that was stopped. Neither is "broken".
 */
const STATE_WORDS = {
    ok: 'Ready to play',
    failed: 'Did not build',
    building: 'Being forged now',
    queued: 'Waiting its turn',
    interrupted: 'Stopped partway',
    'no-record': 'No build record',
    unreadable: 'Its notes are damaged',
};

export const stateWords = (status) => STATE_WORDS[status] ?? status;

/** ok / failed / neither — for the colour of a state chip. */
export const stateKind = (status) => (status === 'ok' ? 'ok' : (status === 'failed' ? 'failed' : ''));

export function ago(iso) {
    if (!iso) {
        return '';
    }
    const days = (Date.now() - Date.parse(iso)) / 86400000;
    if (!Number.isFinite(days)) {
        return '';
    }
    if (days < 1) return 'today';
    if (days < 2) return 'yesterday';
    if (days < 14) return `${Math.floor(days)} days ago`;
    return `${Math.floor(days / 7)} weeks ago`;
}

export const remixWords = (n) => (n === 1 ? '1 remix' : `${n} remixes`);

/** A game's display name. A game with no record has only its folder name. */
export const displayTitle = (game) => game.title ?? humanSlug(game.slug);

/** "pong-but-the-paddles-are-sharks" -> "Pong but the paddles are sharks". */
export function humanSlug(slug) {
    const words = String(slug ?? '').replace(/[-_]+/g, ' ').trim();
    return words ? words[0].toUpperCase() + words.slice(1) : '';
}

/* ------------------------------------------------------------------ */
/* Procedural thumbnails                                               */
/* ------------------------------------------------------------------ */

/*
 * Kept from the demo, deliberately and for a stated reason: no game has a
 * screenshot, because Dolphin never starts the emulated machine on the
 * machine that builds these, so every preview/ directory is empty. A drawn
 * placeholder seeded from the slug is honest (it is plainly not a photo of
 * the game), stable (the same game always looks the same), and free.
 *
 * The day a real frame is captured, game.html prefers it -- see
 * `screenshots` on the detail endpoint.
 */
function hash(text) {
    let h = 2166136261;
    for (const c of String(text)) {
        h ^= c.charCodeAt(0);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

function rng(seed) {
    let x = seed || 1;
    return () => {
        x = Math.imul(x ^ (x >>> 15), 2246822507);
        x = Math.imul(x ^ (x >>> 13), 3266489909);
        return ((x ^= x >>> 16) >>> 0) / 4294967296;
    };
}

export function drawShot(canvas, game, hud = true) {
    /*
     * PAPER AND INK, like the rest of the site: a light screen with faint
     * scanlines, the game's shapes drawn as flat pixel blocks in ink with one
     * amber accent, and a title bar in the mono face. Still plainly a drawing
     * and not a photo of the game -- see the note above -- and still seeded
     * from the slug, so a game always looks the same.
     */
    const c = canvas.getContext('2d');
    const W = canvas.width;
    const H = canvas.height;
    const r = rng(hash(game.slug));
    const INK = '#1A1A1A';
    const AMBER = '#D97706';
    const SOFT = '#C9C4B8';
    const px = Math.max(4, Math.round(W / 64));
    const block = (x, y, w, h, colour) => {
        c.fillStyle = colour;
        c.fillRect(Math.round(x / px) * px, Math.round(y / px) * px, Math.max(px, Math.round(w / px) * px), Math.max(px, Math.round(h / px) * px));
    };

    c.fillStyle = '#F3F1EC';
    c.fillRect(0, 0, W, H);
    c.fillStyle = 'rgba(26,26,26,.045)';
    for (let y = 0; y < H; y += 4) {
        c.fillRect(0, y, W, 1);
    }

    const top = hud ? 34 : 0;
    if (game.template === 'pointer-shooter') {
        for (let i = 0; i < 7; i += 1) {
            const x = 30 + r() * (W - 60);
            const y = top + 20 + r() * (H - top - 60);
            const s = px * (3 + Math.floor(r() * 3));
            block(x, y, s, s, i === 0 ? AMBER : INK);
            block(x + px, y + px, s - 2 * px, s - 2 * px, '#F3F1EC');
        }
        const cx = W * 0.55;
        const cy = top + (H - top) * 0.5;
        block(cx - px * 6, cy, px * 12, px, INK);
        block(cx, cy - px * 6, px, px * 12, INK);
    } else if (game.template === 'platformer') {
        for (let i = 0; i < 6; i += 1) {
            const x = i * (W / 6) + r() * 20;
            const y = top + (H - top) * 0.55 + ((i % 2) ? 40 : 0) + r() * 20;
            block(x, y, 70 + r() * 50, px * 3, i % 2 ? INK : SOFT);
        }
        block(W * 0.22, top + (H - top) * 0.36, px * 5, px * 7, INK);
        block(W * 0.22 + px, top + (H - top) * 0.36 + px, px * 3, px * 2, AMBER);
        for (let i = 0; i < 4; i += 1) {
            block(W * 0.45 + i * 60, top + (H - top) * 0.36 - (i % 2) * 24, px * 2, px * 2, AMBER);
        }
    } else {
        block(24, top + 16, W - 48, px, INK);
        block(24, H - 20 - px, W - 48, px, INK);
        block(24, top + 16, px, H - top - 36, INK);
        block(W - 24 - px, top + 16, px, H - top - 36, INK);
        for (let i = 0; i < 6; i += 1) {
            block(50 + r() * (W - 100), top + 34 + r() * (H - top - 80), px * 2, px * 2, i % 3 === 0 ? SOFT : INK);
        }
        block(W * 0.5 - px * 2, top + (H - top) * 0.52 - px * 2, px * 4, px * 4, AMBER);
    }

    if (!hud) {
        return;
    }
    c.fillStyle = INK;
    c.fillRect(0, 0, W, 34);
    c.fillStyle = '#FBFAF7';
    c.font = '600 15px "JetBrains Mono", ui-monospace, monospace';
    c.textBaseline = 'alphabetic';
    c.textAlign = 'right';
    c.fillText('SCORE 0120', W - 12, 22);
    c.textAlign = 'left';
    /* Truncate the title so it never runs into the score. */
    const room = W - 24 - c.measureText('SCORE 0120').width - 16;
    let title = displayTitle(game).toUpperCase();
    if (c.measureText(title).width > room) {
        while (title.length > 1 && c.measureText(`${title}…`).width > room) {
            title = title.slice(0, -1);
        }
        title = `${title.trimEnd()}…`;
    }
    c.fillText(title, 12, 22);
}

/* ------------------------------------------------------------------ */
/* Cards                                                               */
/* ------------------------------------------------------------------ */

/** One gallery card. Everything is set with textContent. */
/*
 * THE ONLY CLAIM ON A CARD ABOUT THE PHYSICAL WORLD, so it is a pure function
 * and tested as one -- the node-building around it is view.
 *
 * BOTH FIELDS REQUIRED, and that is the whole reason this is not
 * `if (game.hardwareTested)`. forge/game-json.js's note records how a stamp
 * can serialise as a truthy, EMPTY `{}` -- the nested keys filtered out at
 * depth by an array replacer -- and `readGameJson` hands that back as an
 * object. A presence check would render "Hardware verified" for a game whose
 * device and date were thrown away on write, which is a false claim about
 * hardware and the exact failure the schema work on this branch exists to
 * prevent. Two guards, neither trusting the other.
 *
 * The title carries the device and the date so the badge is CHECKABLE by
 * hovering it: a reader can see which machine, and when. A badge driven by a
 * boolean would be unfalsifiable from the front end.
 */
export function hardwareBadge(stamp) {
    if (!stamp || typeof stamp !== 'object') return null;
    const device = typeof stamp.device === 'string' ? stamp.device.trim() : '';
    const date = typeof stamp.date === 'string' ? stamp.date.trim() : '';
    /* "verified on something, at some point" is not what the badge says. */
    if (device === '' || date === '') return null;
    return { text: 'Hardware verified', title: `Ran on ${device} on ${date}` };
}

export function makeCard(game) {
    const a = document.createElement('a');
    a.className = 'card';
    a.href = `game.html?slug=${encodeURIComponent(game.slug)}`;

    const canvas = document.createElement('canvas');
    canvas.width = 460;
    canvas.height = 270;
    drawShot(canvas, game);

    const meta = document.createElement('div');
    meta.className = 'meta';

    const h3 = document.createElement('h3');
    h3.textContent = displayTitle(game);

    const sub = document.createElement('div');
    sub.className = 'sub';

    if (game.template) {
        const badge = document.createElement('span');
        badge.className = 'badge';
        badge.textContent = templateWords(game.template);
        sub.append(badge);
    }

    /*
     * WHICH CONSOLE, on every card.
     *
     * `game.target` has been on every /api/games row since Prompt 29 and this
     * renderer ignored it, so a gallery of five consoles' games looked like
     * one undifferentiated list -- and the only way to find out what a game
     * ran on was to open it. With five targets that is the difference between
     * a gallery and a pile.
     *
     * `.badge.mute` is the secondary variant already defined in app.css and
     * until now unused, which is exactly what this wants: present but quieter
     * than the template badge beside it, because the kind of game is what
     * somebody is browsing for and the console is what they filter by.
     *
     * Unconditional, unlike the template badge above -- server/games.js
     * guarantees a real target for every row, including records written before
     * the field existed, so there is no absent case to skip.
     */
    const console_ = document.createElement('span');
    console_.className = 'badge mute';
    console_.textContent = game.platform === 'desktop' ? 'PC · Mac · Linux' : consoleLabel(game.target);
    sub.append(console_);

    /* Only when it is not simply ready -- a chip on every card would be
     * noise, but silence about a game that did not build would be a lie. */
    if (game.status !== 'ok') {
        const state = document.createElement('span');
        state.className = `state ${stateKind(game.status)}`.trim();
        state.textContent = stateWords(game.status);
        sub.append(state);
    }

    const when = document.createElement('span');
    when.className = 'when';
    when.textContent = ago(game.createdAt);
    sub.append(when);

    if (game.remixCount > 0) {
        const remixes = document.createElement('span');
        remixes.className = 'remixes';
        remixes.textContent = remixWords(game.remixCount);
        sub.append(remixes);
    }

    /*
     * THE ONLY CLAIM ON THIS CARD ABOUT THE PHYSICAL WORLD, which is why it
     * is rendered from the stamp's own fields rather than from its presence.
     *
     * `title` carries the device and the date, so the badge is checkable by
     * hovering it: a reader can see WHICH machine and WHEN. A badge driven by
     * a boolean would be unfalsifiable from here, and game-json.js's note
     * explains how a stamp can serialise as a truthy `{}` with both fields
     * thrown away -- exactly the case this guard refuses to render.
     *
     * Both fields required. A stamp missing either is not displayed at all,
     * because "verified on something, at some point" is not what the badge
     * says.
     */
    const badge = hardwareBadge(game.hardwareTested);
    if (badge) {
        const verified = document.createElement('span');
        verified.className = 'badge verified';
        verified.textContent = badge.text;
        verified.title = badge.title;
        sub.append(verified);
    }

    meta.append(h3, sub);
    a.append(canvas, meta);
    return a;
}

/* The three templates, in words a player would use. Kept short because they
 * sit in a badge. */
const TEMPLATE_WORDS = {
    'pointer-shooter': 'Pointer shooter',
    platformer: 'Platformer',
    'top-down': 'Top-down',
    stealth: '3D stealth',
    'cinematic-stealth': 'Cinematic story',
};

export const templateWords = (name) => TEMPLATE_WORDS[name] ?? name;

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */

/** Every page calls this first. */
export function initChrome() {
    initTheme();
    const year = document.getElementById('year');
    if (year) {
        year.textContent = String(new Date().getFullYear());
    }
    /*
     * The account chip, injected rather than marked up: the header is copied
     * verbatim into all four pages and a control pasted four times is three
     * places to forget. Deliberately NOT awaited -- it is one fetch, and
     * holding up the theme and the year for it would make every page wait on
     * the network to render its own furniture.
     */
    initAccount();
}
