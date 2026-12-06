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

/* Shared with Studio, per the design notes. Changing it orphans everyone's
 * saved choice, so it is written down here rather than typed twice. */
export const THEME_KEY = 'forge-theme';

function systemPrefersLight() {
    return window.matchMedia?.('(prefers-color-scheme: light)').matches === true;
}

/** What the button should say: it names the theme you would GET by pressing it. */
function themeLabel(current) {
    return current === 'light' ? 'Dark mode' : 'Light mode';
}

export function currentTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'light' || saved === 'dark') {
        return saved;
    }
    return systemPrefersLight() ? 'light' : 'dark';
}

export function applyTheme(theme) {
    /*
     * The attribute is set for BOTH values, not just light. Leaving it off
     * for dark would let the prefers-color-scheme block win on a machine set
     * to light, so somebody who deliberately chose dark would get light back
     * on the next page -- the exact bug the three-block pattern exists to
     * avoid.
     */
    document.documentElement.dataset.theme = theme;
    const button = document.getElementById('themeBtn');
    if (button) {
        button.textContent = themeLabel(theme);
    }
}

export function initTheme() {
    applyTheme(currentTheme());
    document.getElementById('themeBtn')?.addEventListener('click', () => {
        const next = currentTheme() === 'light' ? 'dark' : 'light';
        localStorage.setItem(THEME_KEY, next);
        applyTheme(next);
    });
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
    'no-record': 'Made before we kept notes',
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
export const displayTitle = (game) => game.title ?? game.slug;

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

function roundRect(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
}

export function drawShot(canvas, game, hud = true) {
    const c = canvas.getContext('2d');
    const W = canvas.width;
    const H = canvas.height;
    const r = rng(hash(game.slug));
    const hue = hash(game.slug) % 360;

    const sky = c.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, `hsl(${hue} 70% 88%)`);
    sky.addColorStop(1, `hsl(${(hue + 40) % 360} 60% 68%)`);
    c.fillStyle = sky;
    c.fillRect(0, 0, W, H);
    c.fillStyle = 'rgba(255,255,255,.35)';
    for (let i = 0; i < 5; i += 1) {
        const x = r() * W;
        const y = r() * H * 0.4;
        const s = 20 + r() * 50;
        c.beginPath();
        c.ellipse(x, y, s, s * 0.45, 0, 0, 7);
        c.fill();
    }

    if (game.template === 'pointer-shooter') {
        for (let i = 0; i < 7; i += 1) {
            const x = 40 + r() * (W - 80);
            const y = 40 + r() * (H - 120);
            const s = 14 + r() * 22;
            c.fillStyle = `hsl(${(hue + 120 + r() * 80) % 360} 70% 55%)`;
            c.beginPath();
            c.arc(x, y, s, 0, 7);
            c.fill();
            c.fillStyle = 'rgba(255,255,255,.5)';
            c.beginPath();
            c.arc(x - s * 0.3, y - s * 0.3, s * 0.35, 0, 7);
            c.fill();
        }
        const cx = W * 0.55;
        const cy = H * 0.5;
        c.strokeStyle = '#ffffff';
        c.lineWidth = 5;
        c.beginPath();
        c.arc(cx, cy, 26, 0, 7);
        c.moveTo(cx - 40, cy); c.lineTo(cx + 40, cy);
        c.moveTo(cx, cy - 40); c.lineTo(cx, cy + 40);
        c.stroke();
    } else if (game.template === 'platformer') {
        c.fillStyle = `hsl(${(hue + 140) % 360} 45% 42%)`;
        for (let i = 0; i < 6; i += 1) {
            const x = i * (W / 6) + r() * 20;
            const y = H * 0.55 + ((i % 2) ? 60 : 0) + r() * 30;
            const w = 90 + r() * 60;
            c.fillRect(x, y, w, 22);
            c.fillStyle = `hsl(${(hue + 140) % 360} 45% ${38 + r() * 12}%)`;
        }
        c.fillStyle = '#fff';
        roundRect(c, W * 0.22, H * 0.38, 34, 44, 8);
        c.fill();
        c.fillStyle = `hsl(${(hue + 200) % 360} 70% 55%)`;
        roundRect(c, W * 0.22, H * 0.38, 34, 24, 8);
        c.fill();
        c.fillStyle = 'hsl(48 90% 60%)';
        for (let i = 0; i < 4; i += 1) {
            c.beginPath();
            c.arc(W * 0.45 + i * 60, H * 0.42 - (i % 2) * 34, 9, 0, 7);
            c.fill();
        }
    } else {
        c.fillStyle = `hsl(${(hue + 90) % 360} 40% 72%)`;
        c.fillRect(30, 50, W - 60, H - 100);
        c.strokeStyle = 'rgba(255,255,255,.6)';
        c.lineWidth = 4;
        c.strokeRect(30, 50, W - 60, H - 100);
        for (let i = 0; i < 6; i += 1) {
            c.fillStyle = `hsl(${(hue + 330) % 360} 65% 50%)`;
            c.beginPath();
            c.arc(60 + r() * (W - 120), 80 + r() * (H - 160), 11, 0, 7);
            c.fill();
        }
        c.fillStyle = '#fff';
        c.beginPath();
        c.arc(W * 0.5, H * 0.55, 18, 0, 7);
        c.fill();
        c.fillStyle = `hsl(${(hue + 200) % 360} 75% 50%)`;
        c.beginPath();
        c.arc(W * 0.5, H * 0.55, 11, 0, 7);
        c.fill();
    }

    if (!hud) {
        return;
    }
    c.fillStyle = 'rgba(16,34,46,.78)';
    c.fillRect(0, 0, W, 34);
    c.fillStyle = '#fff';
    c.font = '700 17px Chakra Petch,sans-serif';
    c.fillText(displayTitle(game).toUpperCase(), 12, 23);
    c.textAlign = 'right';
    c.fillText('SCORE 0120', W - 12, 23);
    c.textAlign = 'left';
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
    console_.textContent = consoleLabel(game.target);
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
};

export const templateWords = (name) => TEMPLATE_WORDS[name] ?? name;

/* ------------------------------------------------------------------ */
/* The first-visit explainer                                           */
/* ------------------------------------------------------------------ */

export const INTRO_KEY = 'forge-seen-intro';

/**
 * Show the three steps once, to somebody who has never been here.
 *
 * A static panel rather than a modal: it blocks nothing, animates nothing,
 * and is dismissed with a button that says what it does. Escape closes it
 * too, because a thing that appears unasked should be dismissible from the
 * keyboard without hunting for the control.
 */
export function initIntro() {
    const intro = document.getElementById('intro');
    if (!intro) {
        return;
    }
    if (localStorage.getItem(INTRO_KEY) === 'yes') {
        intro.hidden = true;
        return;
    }
    intro.hidden = false;

    const dismiss = () => {
        localStorage.setItem(INTRO_KEY, 'yes');
        intro.hidden = true;
        document.getElementById('prompt')?.focus();
    };
    intro.querySelector('[data-dismiss]')?.addEventListener('click', dismiss);
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && !intro.hidden) {
            dismiss();
        }
    });
}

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
