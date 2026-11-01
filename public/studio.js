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
     * Three different impossibilities, three different sentences. The server
     * supplies `reason` for the configuration ones because only it knows which
     * variable is missing.
     */
    if (!info.available) {
        say(state, 'Connecting a repository is not available on this server.');
        say(detail, info.reason);
        connect.hidden = true;
        disconnect.hidden = true;
        taskSection.hidden = true;
        return;
    }

    if (!info.signedIn) {
        say(state, 'Sign in first, then you can connect a GitHub repository.');
        say(detail, 'Everything you make starts private, and a connection belongs to one '
            + 'account rather than to this server.');
        connect.hidden = true;
        disconnect.hidden = true;
        taskSection.hidden = true;
        return;
    }

    scopeNote.hidden = false;

    /*
     * A record that will not decrypt is NOT "not connected", and saying so
     * would send the user round the connect flow to fix something that is not
     * their problem. The server distinguishes them; so does this.
     */
    if (info.broken) {
        say(state, 'There is a stored GitHub connection here that cannot be read.');
        say(detail, `${info.error} Disconnect clears it, and then you can connect again.`);
        connect.hidden = false;
        disconnect.hidden = false;
        taskSection.hidden = true;
        return;
    }

    if (!info.connected) {
        say(state, 'No GitHub account is connected yet.');
        say(detail, null);
        connect.hidden = false;
        disconnect.hidden = true;
        taskSection.hidden = true;
        return;
    }

    say(state, `Connected as ${info.login ?? 'your GitHub account'}.`);
    say(detail, info.connectedAt
        ? `Connected ${new Date(info.connectedAt).toLocaleDateString()}, with the `
            + `${info.scope ?? 'repo'} permission.`
        : null);
    connect.hidden = true;
    disconnect.hidden = false;
    taskSection.hidden = false;
    await loadRepos();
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
