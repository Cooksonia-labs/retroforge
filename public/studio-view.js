/*
 * studio-view.js -- what the Connect panel says, decided without a DOM.
 *
 * A SIBLING MODULE RATHER THAN AN EXPORT FROM studio.js, for the reason
 * install.js, logview.js, order.js and qr.js are all separate: studio.js
 * resolves its elements with `document.getElementById` at module scope, so
 * importing it under `node --test` throws before the first assertion, and this
 * repo is not allowed a jsdom devDependency. Keeping the DECISION here and the
 * DOM there is what makes the decision testable at all.
 *
 * FIVE STATES, AND THE INTERESTING ONE IS `broken`. A stored connection that
 * will not decrypt is NOT "not connected": saying so would send the user round
 * the connect flow to fix something that is not their problem, when what they
 * need is Disconnect to clear the unreadable record first. /api/github
 * distinguishes the two and so does this -- which is why `broken` is the only
 * state that offers BOTH buttons.
 *
 * The three impossibilities each get their own sentence rather than one "not
 * available", because they are three different people's problems: an operator
 * who has not set a variable, a visitor who is not signed in, and a user whose
 * key was rotated. `reason` comes from the server because only it knows which
 * variable is missing.
 */

/**
 * The date formatting the connected state needs, isolated so it can be fixed
 * in a test. `toLocaleDateString` answers differently per machine, which would
 * make an assertion about the sentence depend on the runner's locale.
 */
const defaultFormatDate = (iso) => new Date(iso).toLocaleDateString();

/**
 * Turns /api/github's answer into everything the panel renders.
 *
 * @param {object} info `{available, signedIn, connected, broken, reason,
 *                        error, login, scope, connectedAt}`
 * @param {{formatDate?: Function}} deps
 * @returns {{kind: string, state: string, detail: string|null,
 *            showConnect: boolean, showDisconnect: boolean,
 *            showTask: boolean, showScopeNote: boolean}}
 */
export function connectionView(info, { formatDate = defaultFormatDate } = {}) {
    const answer = info ?? {};

    if (!answer.available) {
        return {
            kind: 'unavailable',
            state: 'Connecting a repository is not available on this server.',
            detail: answer.reason ?? null,
            showConnect: false,
            showDisconnect: false,
            showTask: false,
            showScopeNote: false,
        };
    }

    if (!answer.signedIn) {
        return {
            kind: 'signedOut',
            state: 'Sign in first, then you can connect a GitHub repository.',
            detail: 'Everything you make starts private, and a connection belongs to one '
                + 'account rather than to this server.',
            showConnect: false,
            showDisconnect: false,
            showTask: false,
            showScopeNote: false,
        };
    }

    /* Past here the panel is usable, so the scope disclosure is always shown. */
    if (answer.broken) {
        return {
            kind: 'broken',
            state: 'There is a stored GitHub connection here that cannot be read.',
            detail: `${answer.error} Disconnect clears it, and then you can connect again.`,
            showConnect: true,
            showDisconnect: true,
            showTask: false,
            showScopeNote: true,
        };
    }

    if (!answer.connected) {
        return {
            kind: 'notConnected',
            state: 'No GitHub account is connected yet.',
            detail: null,
            showConnect: true,
            showDisconnect: false,
            showTask: false,
            showScopeNote: true,
        };
    }

    return {
        kind: 'connected',
        state: `Connected as ${answer.login ?? 'your GitHub account'}.`,
        detail: answer.connectedAt
            ? `Connected ${formatDate(answer.connectedAt)}, with the `
                + `${answer.scope ?? 'repo'} permission.`
            : null,
        showConnect: false,
        showDisconnect: true,
        showTask: true,
        showScopeNote: true,
    };
}
