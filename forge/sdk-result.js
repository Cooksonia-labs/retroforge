/*
 * sdk-result.js -- the SDK's terminal message, as forge's result contract.
 *
 * Its own module because this mapping IS the interface between the two agent
 * paths: run.js reads one ten-field object and must not be able to tell which
 * path produced it. A field that silently reads `undefined` here would log
 * every run as having cost nothing and taken no turns -- which is the exact bug
 * exec.js's header warns about, found once already by checking the field names
 * against a real run instead of recalling them.
 *
 * Every field name below was read off the installed package's type definitions
 * (0.3.302), and two of them contradicted the published doc page. The lines are
 * cited where that matters.
 */

import { totalTokens } from './usage.js';

/*
 * Terminal states that re-invoking cannot fix, by TYPE rather than by wording.
 *
 * This is the part of the SDK path that pays for itself immediately. Prompt
 * 18's notRepairable() had to be fixed twice because it was pattern-matching
 * English: it listed "hit your weekly limit", and the very next live run
 * returned "You've hit your session limit", so forge spent its whole repair
 * budget against a wall. Here the same condition arrives as a typed enum
 * (sdk.d.ts:5796 and :9874) and there is no prose in the path at all.
 */
const FATAL_SUBTYPES = {
    error_max_budget_usd: 'the agent exhausted its spend ceiling (--max-budget-usd)',
    error_max_turns: 'the agent ran out of turns',
};
const FATAL_TERMINAL_REASONS = {
    blocking_limit: 'the account hit a usage limit',
    rapid_refill_breaker: 'the account was rate-limited',
    budget_exhausted: 'the spend ceiling for this run was reached',
    prompt_too_long: 'the prompt was too long for the model',
};

/* What the agent actually did with its tools -- for forge-log.md, and for the
 * "did it ever call done?" question the headless path cannot answer. */
function summarise(state) {
    return state
        ? {
            builds: state.builds,
            lastBuildOk: state.lastBuildOk,
            done: state.done,
            writes: state.writes,
        }
        : null;
}

/**
 * @param {{terminal: object|null, toolCalls?: object[], state?: object|null, stderr?: string}} input
 * @returns {object} forge's result contract, as exec.js's runClaude returns it
 */
export function mapTerminalMessage({ terminal, toolCalls = [], state = null, stderr = '' }) {
    if (!terminal) {
        /*
         * The generator ended without a result. Reported as a failure with no
         * spend rather than as an empty success, so notRepairable()'s
         * structural test catches it and forge does not then blame the agent
         * for a game it never touched.
         */
        return {
            argv: [],
            exitCode: -1,
            text: '(the agent session ended without a result message)',
            stderr,
            costUsd: null,
            /* Null, not omitted. This file's header warns that "a field that
             * silently reads `undefined` here would log every run as having
             * cost nothing" -- and leaving `tokens` off this branch is exactly
             * that bug for the new field. Caught by calling it. */
            tokens: null,
            turns: null,
            sessionId: null,
            permissionDenials: [],
            isError: true,
            notRepairable: 'the agent session produced no result at all',
            toolCalls,
            agentState: summarise(state),
            raw: '',
        };
    }

    const success = terminal.subtype === 'success';
    /*
     * `is_error` DOES exist on both variants -- the doc page that says
     * otherwise is wrong, and sdk.d.ts:5799 and :5910 both carry it. On a
     * success subtype it means the turn ended on an API error and `result`
     * holds the error text.
     */
    const isError = terminal.is_error === true || !success;

    /*
     * Only the success variant has `result`; the error variants carry `errors`
     * instead (sdk.d.ts:5821). Reading `.result` unconditionally is exactly the
     * defect the headless path still has -- it dumps the raw JSON blob into the
     * log whenever the subtype is an error.
     */
    const text = success
        ? (terminal.result ?? '')
        : (Array.isArray(terminal.errors) && terminal.errors.length > 0
            ? terminal.errors.join('\n')
            : `the agent stopped: ${terminal.subtype}`);

    const fatal = FATAL_SUBTYPES[terminal.subtype]
        ?? FATAL_TERMINAL_REASONS[terminal.terminal_reason]
        ?? null;

    return {
        argv: [],
        /* Synthesised so notRepairable()'s structural test -- a non-zero exit
         * having spent nothing over at most one turn -- works identically on
         * both paths. */
        exitCode: isError ? 1 : 0,
        text,
        stderr,
        costUsd: typeof terminal.total_cost_usd === 'number' ? terminal.total_cost_usd : null,
        /* The SAME reader the headless path uses. Both replies carry `usage`
         * in the same shape -- measured, see forge/usage.js -- so this is one
         * expression rather than two that can drift. */
        tokens: totalTokens(terminal.usage),
        turns: typeof terminal.num_turns === 'number' ? terminal.num_turns : null,
        sessionId: terminal.session_id ?? null,
        permissionDenials: Array.isArray(terminal.permission_denials)
            ? terminal.permission_denials
            : [],
        isError,
        /* A typed reason, read from an enum rather than matched out of prose. */
        notRepairable: fatal
            ? `${fatal} (${terminal.subtype}${terminal.terminal_reason ? `, ${terminal.terminal_reason}` : ''})`
            : null,
        toolCalls,
        agentState: summarise(state),
        raw: JSON.stringify(terminal),
    };
}

