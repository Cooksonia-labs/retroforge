/*
 * studio-workspace.js -- the Studio workspace panels, wired to the DOM.
 *
 * SPLIT OUT OF studio.js ALONG A REAL SEAM, not just to get under the
 * ~500-line rule. This page does two jobs with two gates: connecting a GitHub
 * account, which needs five things configured and a credential, and reading a
 * project already on disk, which needs neither. studio.js keeps the first,
 * this keeps the second, and the boot sequence calls both.
 *
 * NO MARKUP FROM A STRING, like every file in public/ --
 * test/public/no-html-sinks.test.js scans for the sinks. It matters here as
 * much as anywhere on the site: these panels render repository names, file
 * paths, milestone prose and a model's own words, none of which this code
 * authored.
 *
 * THE DECISIONS ARE NOT HERE. What a milestone's chip says, which row of the
 * matrix is untouched, how a flat listing becomes a tree -- all of that is in
 * studio-plan.js, studio-matrix.js and studio-tree.js, which touch no DOM and
 * are therefore the only parts CI actually executes: the express-gated server
 * tests skip there, since CI has no `npm install`. This file is wiring, and
 * wiring is all it should be.
 */

import { ago, api, postJson } from './app.js';
import { TARGETS, installNote } from './install.js';
import { appendLogLine, renderLog } from './logview.js';
import { matrixRows, projectBuild } from './studio-matrix.js';
import { planView } from './studio-plan.js';
import { mountEditor, openFromTree, showEditor } from './studio-editor.js';
import { treeView } from './studio-tree.js';

const el = (id) => document.getElementById(id);

/** Replaces an element's text, and shows or hides it in one call. */
function say(node, text) {
    if (!node) {
        return;
    }
    node.textContent = text ?? '';
    node.hidden = !text;
}


/*
 * EVERYTHING BELOW IS GATED ON requireUser, NOT ON THE CONNECTION ABOVE.
 * /api/github reports `available:false` unless five separate things are
 * configured, so a workspace behind that gate would be invisible on every
 * instance with no OAuth app -- while all of its data sits on local disk and
 * needs no credential. Two gates, one page.
 *
 * The project comes from `?repo=`, the same deep-link shape game.html already
 * uses for `?slug=`, so a project is linkable and a reload keeps its place.
 */
const wsSection = el('ws-section');
const wsState = el('ws-state');
const wsPick = el('ws-pick');
const wsDetected = el('ws-detected');
const projectSelect = el('project');
const treeList = el('tree');
const treeNote = el('tree-note');
const consoleList = el('consoles');
const planBox = el('plan');
const planBar = el('plan-bar');
const planCount = el('plan-count');
const planNote = el('plan-note');
const matrixBody = el('matrix');
const sessionNote = el('session-note');
const sessionCost = el('session-cost');
const prLink = el('pr-link');
const agentLog = el('agent-log');
const logNote = el('log-note');
const runSession = el('run-session');
const runSessionState = el('run-session-state');

/* The open EventSource, so switching project does not leave two streams
 * writing into one console. */
let watching = null;
let current = null;

const query = new URLSearchParams(location.search);

/** One <tr> of <td>s, text only. */
function row(cells) {
    const tr = document.createElement('tr');
    for (const cell of cells) {
        const td = document.createElement('td');
        if (cell && typeof cell === 'object') {
            const span = document.createElement('span');
            span.className = cell.chip;
            span.textContent = cell.text;
            td.appendChild(span);
        } else {
            td.textContent = cell ?? '';
        }
        tr.appendChild(td);
    }
    return tr;
}

function renderTree(view) {
    treeList.replaceChildren();
    for (const entry of view.rows) {
        const li = document.createElement('li');
        /* The indent is a custom property rather than one class per depth. */
        li.style.setProperty('--d', String(entry.depth));
        if (entry.dir) {
            li.className = 'd';
            li.textContent = `${entry.name}/`;
            treeList.appendChild(li);
            continue;
        }
        /*
         * Prompt 47: a FILE row is a button, because clicking it opens the
         * editor. A directory is still plain text -- there is nothing to open
         * -- and making every row a control would put a dozen empty stops in
         * the keyboard order for no destination.
         */
        const open = document.createElement('button');
        open.type = 'button';
        open.dataset.path = entry.path;
        open.setAttribute('aria-current', 'false');
        open.textContent = entry.name;
        open.addEventListener('click', () => openFromTree(entry.path));
        li.appendChild(open);
        treeList.appendChild(li);
    }
    say(treeNote, view.empty
        ? 'Nothing to list yet — this project has no clone on this server.'
        : (view.truncated ? `Showing ${view.total} files; there are more.` : null));
}

function renderConsoles(strip) {
    consoleList.replaceChildren();
    for (const target of TARGETS) {
        const li = document.createElement('li');
        const mine = strip.known && strip.target === target;
        li.className = mine ? 'd' : '';
        li.textContent = `${mine ? '▸ ' : '  '}${installNote(target).pickerLabel}`;
        consoleList.appendChild(li);
    }

    if (strip.known) {
        say(wsDetected, `Builds as ${strip.label} — ${strip.declared
            ? 'the project declares it'
            : `from ${strip.marker} in ${strip.file}`}.`);
        return;
    }
    /* The refusal, with its reason. On this repository that is the usual
     * answer, not an edge case, so it must read as information. */
    say(wsDetected, strip.reason);
}

function renderPlan(answer) {
    const view = planView(answer.plan, { warnings: answer.warnings ?? [] });

    planBar.max = Math.max(view.progress.total, 1);
    planBar.value = view.progress.done;
    planCount.textContent = view.progress.label;

    planBox.replaceChildren();
    for (const milestone of view.rows) {
        const details = document.createElement('details');
        details.open = milestone.expanded;

        const summary = document.createElement('summary');
        const id = document.createElement('span');
        id.className = 'mid';
        id.textContent = milestone.id;
        const title = document.createElement('span');
        title.textContent = milestone.title;
        const chip = document.createElement('span');
        chip.className = `${milestone.chip} spacer`;
        chip.textContent = milestone.label;
        summary.append(id, title, chip);

        const body = document.createElement('div');
        body.className = 'mbody';
        const prose = document.createElement('p');
        prose.textContent = milestone.prose;
        body.appendChild(prose);
        if (milestone.acceptance) {
            const label = document.createElement('span');
            label.className = 'fieldlab';
            label.textContent = 'Acceptance';
            const acc = document.createElement('p');
            acc.textContent = milestone.acceptance;
            body.append(label, acc);
        }

        details.append(summary, body);
        planBox.appendChild(details);
    }

    const notes = [];
    if (answer.error) {
        /* parsePlan refuses a malformed plan BY NAME, and that message is the
         * most useful thing on the page when it happens. */
        notes.push(answer.error);
    } else if (!answer.exists) {
        notes.push(`No ${answer.path} in this project yet — a plan is how a studio `
            + 'session knows what to work on.');
    }
    notes.push(...(answer.warnings ?? []));
    say(planNote, notes.join(' '));
}

function renderMatrix(games, strip) {
    matrixBody.replaceChildren();
    for (const entry of matrixRows(games, { targets: TARGETS })) {
        matrixBody.appendChild(row([
            entry.label,
            entry.built ? (entry.when || '—') : '—',
            { chip: entry.chip, text: entry.words },
        ]));
    }
    /* The strip is rendered beside the picker, not in the table, so the
     * table's subject stays unambiguous. */
    void strip;
}

function renderSession(project, log) {
    const last = project.lastSession;
    if (!last) {
        say(sessionNote, 'No session has run against this project yet.');
        say(sessionCost, null);
        prLink.hidden = true;
    } else {
        /*
         * NO PREPOSITION BEFORE ago(). Its vocabulary is `today`, `yesterday`,
         * `N days ago`, `N weeks ago` -- all standalone adverbials, so "opened
         * on today" is what a stray "on" produces. Caught by reading the
         * rendered sentence in a browser rather than the code that built it;
         * every other caller in public/ uses it bare for the same reason. The
         * raw timestamp is the fallback, and that one DOES want a preposition,
         * so the two cases are built separately.
         */
        const when = ago(last.at) ? ago(last.at) : `on ${last.at}`;
        say(sessionNote, `${last.milestone ?? 'A milestone'} — ${last.outcome} ${when}. `
            + `${project.sessionCount} session`
            + `${project.sessionCount === 1 ? '' : 's'} recorded.`);
        /*
         * null, never 0, when unmeasured -- forge/ledger.js's invariant. A
         * panel printing "$0.00" for an unmeasured session is exactly the
         * reading that invariant exists to prevent.
         */
        say(sessionCost, typeof last.costUsd === 'number'
            ? `Cost $${last.costUsd.toFixed(2)} over ${last.turns ?? '?'} turns.`
            : 'Cost was not measured for this session.');

        prLink.hidden = !last.pullRequest;
        if (last.pullRequest) {
            prLink.href = last.pullRequest;
        }
    }

    renderLog(agentLog, log.exists ? log.lines : ['(no session log on this server yet)']);
    say(logNote, log.exists
        ? `The last session's log, written when it finished${log.truncated
            ? `, last ${log.lines.length} of ${log.total} lines` : ''}.`
        : null);
}

async function loadProject(repo) {
    if (!repo) {
        say(wsState, 'Pick a project to see its plan, files and build history.');
        return;
    }
    say(wsState, null);
    current = repo;

    const q = `repo=${encodeURIComponent(repo)}`;
    try {
        /*
         * Together rather than in sequence: five independent reads, and
         * awaiting them one at a time would draw the page in five steps for
         * no reason. allSettled, not all -- one endpoint failing must not
         * blank every panel.
         */
        const [project, plan, files, log, games] = await Promise.allSettled([
            api(`/api/studio/project?${q}`),
            api(`/api/studio/plan?${q}`),
            api(`/api/studio/files?${q}`),
            api(`/api/studio/log?${q}`),
            api('/api/games'),
        ]);

        if (project.status !== 'fulfilled') {
            say(wsState, `Could not read that project: ${project.reason.message}`);
            return;
        }

        const strip = projectBuild(project.value.detected);
        renderConsoles(strip);
        const listed = files.status === 'fulfilled' ? files.value.entries : [];
        renderTree(treeView(listed, {
            truncated: files.status === 'fulfilled' && files.value.truncated,
        }));
        /*
         * Prompt 47: the editor is pointed at this project and handed the
         * listing. The listing is what resolves a compiler's container path
         * -- `/work/games/x/source/main.c` -- to a row it can open, so the
         * Problems panel is only clickable because of this line.
         */
        showEditor({ repo, paths: listed.map((entry) => entry.path) });
        renderPlan(plan.status === 'fulfilled' ? plan.value : { plan: null, warnings: [] });
        renderMatrix(games.status === 'fulfilled' ? games.value.games : [], strip);
        renderSession(
            project.value,
            log.status === 'fulfilled' ? log.value : { exists: false, lines: [] },
        );
    } catch (error) {
        say(wsState, `Could not read that project: ${error.message}`);
    }
}

async function loadWorkspace() {
    let answer;
    try {
        answer = await api('/api/studio/projects');
    } catch (error) {
        /* A signed-out visitor on a configured instance lands here, which is
         * not a fault: the connect panel above already says what to do. */
        say(wsState, `Projects are not readable here: ${error.message}`);
        return;
    }

    wsSection.hidden = false;
    const projects = answer.projects ?? [];

    if (projects.length === 0) {
        say(wsState, 'No projects on this server yet. Connect a repository and give '
            + 'the agent a task, or run `forge studio <owner/repo>` from a terminal; '
            + 'its clone appears here.');
        wsPick.hidden = true;
        /* No project means every panel below would be an empty box: hide
         * them rather than draw a file list, a plan and a log with nothing
         * in any of them. */
        el('ws-body').hidden = true;
        return;
    }

    el('ws-body').hidden = false;
    wsPick.hidden = false;
    projectSelect.replaceChildren();
    for (const project of projects) {
        const option = document.createElement('option');
        option.value = project.repo;
        option.textContent = project.cloned ? project.repo : `${project.repo} (no clone)`;
        projectSelect.appendChild(option);
    }

    /* ?repo= wins when it names something real, so a link is honoured; the
     * newest clone otherwise, which is what somebody was last working on. */
    const wanted = query.get('repo');
    const chosen = projects.some((p) => p.repo === wanted) ? wanted : projects[0].repo;
    projectSelect.value = chosen;
    await loadProject(chosen);
}

/* ------------------------------------------------------ running a session */

/*
 * WATCHING IS THE SAME SHAPE AS THE BUILD THEATER'S, deliberately: named
 * `log` / `status` / `restart` / `done` events, and the transport's own
 * `error` told apart from a server-sent one by whether `event.data` is a
 * string. forge.js does it that way and the two must not drift, since both
 * now go through server/sse.js.
 */
function watch(repo) {
    watching?.close();
    agentLog.replaceChildren();

    const source = new EventSource(`/api/studio/stream?repo=${encodeURIComponent(repo)}`);
    watching = source;

    source.addEventListener('log', (event) => appendLogLine(agentLog, event.data));

    source.addEventListener('status', (event) => {
        const { state, milestone } = JSON.parse(event.data);
        if (state === 'running') {
            say(runSessionState, `Working on ${milestone ?? 'the next milestone'}…`);
        }
    });

    source.addEventListener('restart', () => {
        agentLog.replaceChildren();
        appendLogLine(agentLog, '— a new session started; beginning again —');
    });

    source.addEventListener('done', (event) => {
        const outcome = JSON.parse(event.data);
        source.close();
        watching = null;
        runSession.disabled = false;

        if (outcome.state === 'failed') {
            say(runSessionState, outcome.error ?? 'The session failed.');
        } else if (outcome.changed === false) {
            /* A real outcome, not a failure: the agent concluded there was
             * nothing to do, and an empty pull request would be noise. */
            say(runSessionState, `Finished with no changes. ${outcome.error ?? ''}`.trim());
        } else {
            say(runSessionState, 'Done.');
        }

        if (outcome.pullRequest) {
            prLink.href = outcome.pullRequest;
            prLink.hidden = false;
        }
        /* The plan, the matrix and the ledger have all moved on. */
        loadProject(repo);
    });

    source.addEventListener('error', (event) => {
        if (typeof event.data === 'string') {
            appendLogLine(agentLog, event.data);
            return;
        }
        if (source.readyState === EventSource.CLOSED) {
            say(runSessionState, 'Lost contact with the session. Reload to pick it back up.');
            runSession.disabled = false;
        }
    });
}

async function startSession() {
    if (!current) {
        return;
    }
    runSession.disabled = true;
    say(runSessionState, 'Starting…');
    prLink.hidden = true;

    try {
        const started = await postJson('/api/studio/session', { repo: current });
        say(runSessionState, `Started ${started.milestone ?? 'the next milestone'}.`);
        watch(current);
    } catch (error) {
        /*
         * A 409 is not a fault: something else holds the one slot, and the
         * server says which repository. Shown rather than toasted, because it
         * is the answer to the click rather than an aside.
         */
        say(runSessionState, error.message);
        runSession.disabled = false;
    }
}

/** Wires the picker and draws the first project. Called from studio.js. */
export function initWorkspace() {
    runSession?.addEventListener('click', startSession);
    projectSelect?.addEventListener('change', () => {
        /* Switching project must not leave the previous stream writing into
         * the console the new one is about to use. */
        watching?.close();
        watching = null;
        const repo = projectSelect.value;
        /* The URL follows the picker, so a reload and a shared link agree. */
        history.replaceState(
            null, '',
            repo ? `studio.html?repo=${encodeURIComponent(repo)}` : 'studio.html',
        );
        loadProject(repo);
    });
    /* Once, before anything loads: it only builds the editor box and binds
     * Save and Build. Nothing is fetched until a file is opened. */
    mountEditor();
    loadWorkspace();
}
