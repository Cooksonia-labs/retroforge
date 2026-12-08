/*
 * studio.js -- connect a repository, give the agent one task, read the result.
 *
 * NO MARKUP IS EVER BUILT FROM A STRING. Everything here goes through
 * createElement and textContent, which test/public/no-html-sinks.test.js
 * enforces across public/ by scanning for innerHTML, outerHTML,
 * insertAdjacentHTML, document.write and createContextualFragment. That
 * matters more on this page than on any other in the site: the values rendered
 * here are repository names, branch names and a GitHub error message, none of
 * which this code authored.
 *
 * EVERY UNAVAILABLE STATE IS ITS OWN SENTENCE, and the server decides which.
 * /api/github answers with {available, signedIn, connected, reason} precisely
 * so this file does not have to re-derive why connecting is impossible -- a
 * single "not available" would send an operator to the wrong file, and send a
 * signed-out visitor looking for a setting that is not theirs to change.
 */

import { api, initChrome, postJson, toast } from './app.js';
import { connectionView } from './studio-view.js';
import { initWorkspace } from './studio-workspace.js';

const el = (id) => document.getElementById(id);

const state = el('conn-state');
const detail = el('conn-detail');
const connect = el('connect');
const disconnect = el('disconnect');
const scopeNote = el('scope-note');
const taskSection = el('task-section');
const repoSelect = el('repo');
const repoNote = el('repo-note');
const taskBox = el('task');
const runBtn = el('run');
const runState = el('run-state');
const result = el('result');

/** Replaces an element's text, and shows or hides it in one call. */
function say(node, text) {
    if (!node) {
        return;
    }
    node.textContent = text ?? '';
    node.hidden = !text;
}

/**
 * Renders a link without building markup.
 *
 * The one place this page shows a URL it did not write: the pull request the
 * server reports. An <a> assembled by hand, so the href is set as a property
 * on an element rather than interpolated into a string of HTML.
 */
function showPullRequest(url, message) {
    result.textContent = '';
    result.hidden = false;

    result.appendChild(document.createTextNode(`${message} `));
    const link = document.createElement('a');
    link.href = url;
    link.textContent = url;
    link.rel = 'noreferrer';
    result.appendChild(link);
}

/* ------------------------------------------------------------- connection */

async function loadConnection() {
    let info;
    try {
        info = await api('/api/github');
    } catch (error) {
        say(state, `Could not ask this server about GitHub: ${error.message}`);
        return;
    }

    /*
     * Which sentence, and which buttons, is decided in studio-view.js -- five
     * states including the one where a stored connection cannot be read, which
     * must not render as "not connected". It lives in its own module because
     * this file resolves its elements at import time and therefore cannot be
     * loaded by `node --test`; see test/public/studio-view.test.js.
     */
    const view = connectionView(info);

    /*
     * UNAVAILABLE IS AN OPERATOR'S PROBLEM, NOT A VISITOR'S. The reason the
     * server gives names environment variables, which is exactly what the
     * person running it needs and exactly what nobody else can use. So the
     * visitor gets one plain sentence, and the reason moves behind a
     * disclosure addressed to the operator.
     */
    if (view.kind === 'unavailable') {
        say(state, "Studio isn't switched on for this site yet. Making games from the home page works as normal.");
        detail.hidden = !view.detail;
        detail.replaceChildren();
        if (view.detail) {
            const box = document.createElement('details');
            box.className = 'operator';
            const summary = document.createElement('summary');
            summary.textContent = 'for the person running this server';
            const text = document.createElement('p');
            text.textContent = view.detail;
            box.append(summary, text);
            detail.append(box);
        }
    } else {
        say(state, view.state);
        say(detail, view.detail);
    }
    connect.hidden = !view.showConnect;
    disconnect.hidden = !view.showDisconnect;
    taskSection.hidden = !view.showTask;
    scopeNote.hidden = !view.showScopeNote;

    if (view.kind === 'connected') {
        await loadRepos();
    }
}

/* ------------------------------------------------------------------ repos */

async function loadRepos() {
    repoSelect.textContent = '';
    const loading = document.createElement('option');
    loading.value = '';
    loading.textContent = 'Loading your repositories…';
    repoSelect.appendChild(loading);

    let info;
    try {
        info = await api('/api/github/repos');
    } catch (error) {
        repoSelect.textContent = '';
        const failed = document.createElement('option');
        failed.value = '';
        failed.textContent = 'Could not list your repositories';
        repoSelect.appendChild(failed);
        say(repoNote, error.message);
        return;
    }

    repoSelect.textContent = '';
    if (info.repos.length === 0) {
        const none = document.createElement('option');
        none.value = '';
        none.textContent = 'No repositories you can push to';
        repoSelect.appendChild(none);
        /* Not an error. The list is filtered to what the token can actually
         * write to, so an empty one is a fact about the account. */
        say(repoNote, 'This only lists repositories your account can push to, because a '
            + 'task has to be able to open a pull request at the end of it.');
        return;
    }

    const first = document.createElement('option');
    first.value = '';
    first.textContent = `Pick one of ${info.repos.length}…`;
    repoSelect.appendChild(first);

    for (const repo of info.repos) {
        const option = document.createElement('option');
        option.value = repo.fullName;
        /* The default branch is shown because it is the thing the agent will
         * NOT touch, and seeing it named makes that promise concrete. */
        option.textContent = `${repo.fullName}${repo.private ? ' (private)' : ''}`
            + ` — default branch ${repo.defaultBranch}`;
        repoSelect.appendChild(option);
    }

    say(repoNote, info.truncated
        ? 'This is the first few hundred of your repositories. If the one you want is '
            + 'missing, it is past the listing limit rather than unavailable.'
        : null);
}

/* ------------------------------------------------------------------- task */

async function runTask() {
    const repo = repoSelect.value;
    const task = taskBox.value.trim();

    if (!repo) {
        toast('Pick a repository first.');
        return;
    }
    if (task === '') {
        toast('Say what the agent should do.');
        return;
    }

    runBtn.disabled = true;
    repoSelect.disabled = true;
    result.hidden = true;
    say(runState, `Working in ${repo}…`);

    try {
        const outcome = await postJson('/api/github/task', { repo, task });

        if (!outcome.changed) {
            /*
             * Not a failure, and not dressed up as a success either. The task
             * ran and the agent concluded there was nothing to change -- or
             * failed to make the edit it intended. An empty pull request would
             * be noise in somebody's repository.
             */
            say(runState, 'Finished with no changes.');
            say(result, outcome.message);
            return;
        }

        say(runState, 'Done.');
        showPullRequest(outcome.pullRequest.url, `Opened a pull request from ${outcome.branch}:`);
    } catch (error) {
        say(runState, 'That did not work.');
        say(result, error.message);
    } finally {
        runBtn.disabled = false;
        repoSelect.disabled = false;
    }
}

/* ------------------------------------------------------------- disconnect */

async function runDisconnect() {
    disconnect.disabled = true;
    try {
        const outcome = await postJson('/api/github/disconnect', {});

        /*
         * Reported in parts, because they can genuinely differ: revocation
         * needs GitHub to be reachable and the other two do not. A disconnect
         * that deleted our copy but could not reach GitHub has to say so --
         * the token may still be live until the user removes the app
         * themselves.
         */
        if (outcome.revokeError) {
            toast('Disconnected here, but GitHub could not be reached to revoke the token.');
            say(detail, `${outcome.revokeError} The token may still be valid — remove Retro `
                + 'Forge from your GitHub applications to be certain.');
        } else {
            toast(outcome.revoked
                ? 'Disconnected, token revoked, clone deleted.'
                : 'Disconnected and clone deleted.');
            say(detail, null);
        }
    } catch (error) {
        toast(`Could not disconnect: ${error.message}`);
    } finally {
        disconnect.disabled = false;
        await loadConnection();
    }
}

/* ------------------------------------------------------------------- boot */

initChrome();
runBtn?.addEventListener('click', runTask);
disconnect?.addEventListener('click', runDisconnect);
loadConnection();
initWorkspace();
