/*
 * studio-editor.js -- Studio's editor: open, edit, Save, Build, Problems.
 *
 * This is the half of Prompt 47 that closes the loop by hand. The workspace
 * panel beside it has listed a clone's files since Prompt 35 and could open
 * none of them; this opens one, edits it, commits it on the `agent/*` branch,
 * compiles the directory as it sits, and turns whatever the compiler said
 * into rows you can click back into the file.
 *
 * NO AI IS INVOLVED IN ANY OF IT. That is the prompt's done-when in its own
 * words -- "no AI involved in the loop unless I ask" -- and it is a property
 * of this file rather than a claim about it: nothing here calls /forge,
 * /studio/session, or anything that spends a token. The agent is a separate
 * button on a separate route.
 *
 * CODEMIRROR, LOADED AS UMD AND PINNED. studio.html carries the tags; the one
 * thing worth knowing here is that `window.CodeMirror` may be ABSENT -- a
 * blocked CDN, an SRI mismatch, a corporate proxy -- and the editor degrades
 * to a plain <textarea> rather than to a blank panel. Everything below works
 * either way, because `editorValue`/`setEditorValue` are the only two places
 * that know which one is on screen. An editor that silently does not appear
 * is the worst outcome available and is the one this avoids.
 *
 * NOTHING HERE ASSIGNS MARKUP, as everywhere in public/: every string goes
 * through textContent or createElement. A compiler message quotes the user's
 * own source back at them, so a Problems row really is attacker-influenced
 * text on this page.
 */

import { api, toast } from './app.js';
import { byFile, locate, parseProblems } from './problems.js';

const el = (id) => document.getElementById(id);

/** Shown and hidden together; collected once so the handlers stay short. */
let nodes = null;
let editor = null;       /* a CodeMirror instance, or null for the textarea */
let current = null;      /* {path, content} as last loaded or saved */
let project = null;      /* the repo this editor is pointed at */
let treePaths = [];      /* the listing, for resolving a problem to a file */
let streaming = null;    /* the open build EventSource */

function say(node, text) {
    node.textContent = text ?? '';
    node.hidden = !text;
}

/* --------------------------------------------------------- the editor box */

/**
 * CodeMirror if it loaded, a textarea if it did not.
 *
 * The mode is `text/x-csrc` for C and omitted otherwise -- `mode/clike` is the
 * only grammar studio.html pins, and naming a mode CodeMirror does not have
 * gives an editor with no highlighting and a console warning, which is what
 * leaving it off gives without the warning.
 */
function makeEditor(mount, { mode }) {
    if (!window.CodeMirror) {
        const area = document.createElement('textarea');
        area.className = 'edplain';
        area.spellcheck = false;
        area.setAttribute('aria-label', 'File contents');
        mount.replaceChildren(area);
        return null;
    }
    mount.replaceChildren();
    return window.CodeMirror(mount, {
        value: '',
        mode,
        lineNumbers: true,
        /* The line a Problems row points at has to be findable, and a wrapped
         * line makes the gutter lie about which line you are looking at. */
        lineWrapping: false,
        indentUnit: 4,
        theme: 'default',
    });
}

function editorValue() {
    if (editor) {
        return editor.getValue();
    }
    return nodes.mount.querySelector('textarea')?.value ?? '';
}

function setEditorValue(text, { mode }) {
    if (editor) {
        editor.setOption('mode', mode);
        editor.setValue(text);
        /* Without this the editor measures itself while hidden and renders
         * as a one-line box the first time the panel is shown. */
        setTimeout(() => editor.refresh(), 0);
        return;
    }
    const area = nodes.mount.querySelector('textarea');
    if (area) {
        area.value = text;
    }
}

function goToLine(line) {
    if (editor) {
        const at = Math.max(0, Number(line) - 1);
        editor.setCursor({ line: at, ch: 0 });
        editor.scrollIntoView({ line: at, ch: 0 }, 120);
        editor.focus();
        return;
    }
    /* The textarea fallback cannot scroll to a line without measuring it;
     * focusing is honest and better than pretending. */
    nodes.mount.querySelector('textarea')?.focus();
}

const modeFor = (path) => (/\.(c|h|cpp|hpp)$/i.test(path) ? 'text/x-csrc' : null);

/* ------------------------------------------------------------- the files */

async function openFile(path) {
    if (!project) {
        return;
    }
    const query = `repo=${encodeURIComponent(project)}&path=${encodeURIComponent(path)}`;
    let answer;
    try {
        answer = await api(`/api/v1/studio/file?${query}`);
    } catch (error) {
        say(nodes.status, error.message);
        toast(`Could not open ${path}`);
        return;
    }

    current = { path, content: answer.content };
    nodes.head.hidden = false;
    nodes.mount.hidden = false;
    nodes.path.textContent = path;
    say(nodes.meta, `${answer.lines} lines · ${answer.bytes} bytes`);
    say(nodes.status, null);
    setEditorValue(answer.content, { mode: modeFor(path) });
    markTree(path);
}

/** The tree row for the open file, so the panel and the editor agree. */
function markTree(path) {
    for (const button of document.querySelectorAll('#tree button[data-path]')) {
        button.setAttribute('aria-current', button.dataset.path === path ? 'true' : 'false');
    }
}

/* ---------------------------------------------------------------- saving */

async function save() {
    if (!current || !project) {
        return;
    }
    const content = editorValue();
    nodes.save.disabled = true;
    say(nodes.status, 'Saving…');
    try {
        const answer = await api('/api/v1/studio/file', {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ repo: project, path: current.path, content }),
        });
        current = { path: current.path, content };
        say(nodes.status, answer.committed
            ? `Saved and committed on ${answer.branch}.`
            : 'Saved. Nothing to commit — the text is unchanged.');
    } catch (error) {
        /*
         * A refused COMMIT still wrote the file, and the message says which
         * happened. Said rather than swallowed, because "Save failed" would
         * be wrong in a way that matters: the edit IS on disk and the next
         * Build will compile it.
         */
        say(nodes.status, error.message);
        toast('The commit was refused');
    } finally {
        nodes.save.disabled = false;
    }
}

/* --------------------------------------------------------------- building */

async function build() {
    if (!project) {
        return;
    }
    nodes.build.disabled = true;
    nodes.problems.replaceChildren();
    say(nodes.problemsNote, 'Building…');

    let started;
    try {
        started = await api('/api/v1/build/project', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ repo: project }),
        });
    } catch (error) {
        say(nodes.problemsNote, error.message);
        nodes.build.disabled = false;
        return;
    }

    /*
     * THE WHOLE LOG IS COLLECTED, NOT A TAIL, and that is the reason the
     * panel is worth having. toolchain/build.sh's own comment says a long
     * cascade pushes the FIRST error -- the one that caused the rest -- off
     * the top of a tail. The stream replays from the start, so every line is
     * here by the time `done` arrives.
     */
    const lines = [];
    streaming?.close();
    const source = new EventSource(started.stream);
    streaming = source;

    source.addEventListener('log', (event) => {
        lines.push(event.data);
        say(nodes.problemsNote, `Building… ${lines.length} lines`);
    });

    source.addEventListener('done', (event) => {
        source.close();
        streaming = null;
        nodes.build.disabled = false;
        const outcome = JSON.parse(event.data);
        showProblems(lines.join('\n'), outcome);
    });

    source.addEventListener('error', () => {
        source.close();
        streaming = null;
        nodes.build.disabled = false;
        say(nodes.problemsNote, 'The build stream stopped. Reload to see the log.');
    });
}

/* -------------------------------------------------------------- problems */

function showProblems(log, outcome) {
    const { problems, errors, warnings, first } = parseProblems(log);
    nodes.problems.replaceChildren();

    if (problems.length === 0) {
        say(nodes.problemsNote, outcome.state === 'done'
            ? 'Built with no errors or warnings.'
            : (outcome.error ?? 'The build failed, and printed no diagnostics.'));
        return;
    }

    say(nodes.problemsNote, [
        errors === 1 ? '1 error' : `${errors} errors`,
        warnings === 1 ? '1 warning' : `${warnings} warnings`,
        /* WHERE TO START, named. A cascade is one cause and seven symptoms,
         * and the first error is the cause. */
        first ? `Start at ${locate(first.file, treePaths) ?? first.file}:${first.line}.` : null,
    ].filter(Boolean).join(' · '));

    for (const group of byFile(problems, treePaths)) {
        const head = document.createElement('li');
        head.className = 'pbfile';
        head.textContent = group.inTree === false
            ? `${group.file} (outside this project)`
            : group.file;
        nodes.problems.appendChild(head);

        for (const problem of group.problems) {
            nodes.problems.appendChild(problemRow(problem, group));
        }
    }
}

function problemRow(problem, group) {
    const li = document.createElement('li');
    li.className = `pb ${problem.severity}`;

    const where = `${problem.line}${problem.col === null ? '' : `:${problem.col}`}`;
    if (group.inTree) {
        /*
         * A BUTTON, not a link. It opens a file in this page's editor and
         * moves the cursor; an <a href> that did nothing but run JavaScript
         * would promise a destination it does not have.
         */
        const open = document.createElement('button');
        open.type = 'button';
        open.className = 'pbwhere';
        open.textContent = where;
        open.addEventListener('click', async () => {
            if (current?.path !== group.file) {
                await openFile(group.file);
            }
            goToLine(problem.line);
        });
        li.appendChild(open);
    } else {
        const flat = document.createElement('span');
        flat.className = 'pbwhere flat';
        flat.textContent = where;
        li.appendChild(flat);
    }

    const sev = document.createElement('span');
    sev.className = 'pbsev';
    sev.textContent = problem.severity;
    li.appendChild(sev);

    const message = document.createElement('span');
    message.className = 'pbmsg';
    message.textContent = problem.message;
    li.appendChild(message);
    return li;
}

/* ------------------------------------------------------- asking the agent */

/** The selected text and its line range, or nulls when nothing is selected. */
function selectionNow() {
    if (!editor || !editor.somethingSelected()) {
        return { selection: null, from: null, to: null };
    }
    const start = editor.getCursor('from');
    const end = editor.getCursor('to');
    return {
        selection: editor.getSelection(),
        /* 1-based, because that is what a compiler, a gutter and a person all
         * mean by a line number. CodeMirror counts from 0. */
        from: start.line + 1,
        to: end.line + 1,
    };
}

async function askAgent() {
    if (!current || !project) {
        say(nodes.askStatus, 'Open a file first.');
        return;
    }
    const prompt = nodes.askPrompt.value.trim();
    if (prompt === '') {
        say(nodes.askStatus, 'Say what to change.');
        nodes.askPrompt.focus();
        return;
    }

    const where = selectionNow();
    nodes.askGo.disabled = true;
    say(nodes.askStatus, 'Asking…');

    let started;
    try {
        started = await api('/api/v1/studio/ask', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
                repo: project, path: current.path, prompt, ...where,
            }),
        });
    } catch (error) {
        say(nodes.askStatus, error.message);
        nodes.askGo.disabled = false;
        return;
    }

    /*
     * Watched like a build, because it IS one as far as the queue is
     * concerned -- a spawned process with an id and a log. The same stream,
     * the same done event.
     */
    streaming?.close();
    const source = new EventSource(started.stream);
    streaming = source;
    const lines = [];

    source.addEventListener('log', (event) => {
        lines.push(event.data);
        say(nodes.askStatus, `Working… ${lines.length} lines`);
    });

    source.addEventListener('done', async (event) => {
        source.close();
        streaming = null;
        nodes.askGo.disabled = false;
        const outcome = JSON.parse(event.data);

        if (outcome.state !== 'done') {
            say(nodes.askStatus, outcome.error ?? 'The agent did not finish.');
            return;
        }
        nodes.askPrompt.value = '';
        /*
         * RELOADED FROM DISK, not merged. The agent edited the file through
         * its own tools; whatever is in this editor is the version from
         * before it ran, and keeping it on screen would mean the next Save
         * silently reverts the agent's work.
         */
        await openFile(current.path);
        say(nodes.askStatus,
            'Done — the agent committed its change, and the file above is reloaded.');
    });

    source.addEventListener('error', () => {
        source.close();
        streaming = null;
        nodes.askGo.disabled = false;
        say(nodes.askStatus, 'The stream stopped. Reload to see what happened.');
    });
}

/* ----------------------------------------------------------------- wiring */

/**
 * Turns the editor on for one project.
 *
 * @param {{repo: string, paths: string[]}} input the clone, and its listing
 */
export function showEditor({ repo, paths }) {
    project = repo;
    treePaths = Array.isArray(paths) ? paths : [];
    if (!nodes) {
        return;
    }
    nodes.panel.hidden = false;
    if (nodes.askBox) {
        nodes.askBox.hidden = false;
    }
    say(nodes.state, 'Pick a file on the left to open it.');
}

/** Called by the workspace panel when a file row is clicked. */
export function openFromTree(path) {
    return openFile(path);
}

export function mountEditor() {
    const panel = el('ed-panel');
    if (!panel) {
        return;
    }
    nodes = {
        panel,
        state: el('ed-state'),
        head: el('ed-head'),
        path: el('ed-path'),
        meta: el('ed-meta'),
        mount: el('ed-mount'),
        status: el('ed-status'),
        save: el('ed-save'),
        build: el('ed-build'),
        problems: el('pb-list'),
        problemsNote: el('pb-note'),
        askBox: el('ask-box'),
        askPrompt: el('ask-prompt'),
        askGo: el('ask-go'),
        askStatus: el('ask-status'),
    };
    editor = makeEditor(nodes.mount, { mode: null });
    if (!window.CodeMirror) {
        /* Said out loud. A plain textarea with no line numbers is a different
         * thing from the editor the page promises, and a user who cannot see
         * why should not have to guess. */
        say(nodes.state,
            'The code editor did not load, so this is a plain text box: '
            + 'saving and building still work.');
    }
    nodes.save.addEventListener('click', save);
    nodes.build.addEventListener('click', build);
    nodes.askGo?.addEventListener('click', askAgent);
    nodes.askPrompt?.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
            event.preventDefault();
            askAgent();
        }
    });
}
