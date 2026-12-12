/*
 * playtest.js -- PLAY a Godot game headless and tell the agent what broke.
 *
 * Prompt 57. Story mode writes a PLAN.md whose every milestone says the same
 * thing in its acceptance line: "`godot --headless --path . --script
 * res://tests/selftest.gd` passes -- which proves every objective and guard
 * route can be reached and the mission runs". And until this file, the studio
 * agent that was handed that plan had no way to run it. It has no shell, and
 * its one executable tool, run_build, detects a CONSOLE toolchain from
 * makefile markers -- so on a Godot project it refused. Every mission in every
 * story was therefore written blind and reported "not met", or worse, "met".
 *
 * This closes the loop: change, play, read the failures, fix, play again.
 * The agent calls `run_playtest`; this finds the game, runs
 * toolchain/playtest-godot.sh (the self-test, in the sandboxed Godot box, no
 * export), and turns the output into a report whose FIRST lines are the
 * verdict and the failures, because that is what the agent acts on.
 *
 * WHAT A PASS PROVES is exactly what the game's own self-test checks -- for
 * the stealth templates that is every rule, every mission's layout and
 * reachability, and both endings -- and nothing about how it LOOKS or FEELS.
 * The report says so, so the agent's own report can.
 *
 * PURE EXCEPT FOR `run`, which is injected, so every branch is covered by
 * `make test` with no Docker and no Godot.
 */

import { existsSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

import { runScript } from './exec.js';

/* Long enough for a first run that has to build the Godot image (it pulls the
 * engine and ~500 MB of export templates); a warm play-test is seconds. */
export const DEFAULT_PLAYTEST_TIMEOUT_MS = 20 * 60 * 1000;

/* How deep to look for a project.godot below the checkout. games/<slug>/ is
 * two levels; three leaves room for one more folder without walking a
 * monorepo. */
const MAX_DEPTH = 3;
const SKIP_DIRS = new Set(['node_modules', 'build', 'dist', 'workspace', 'state', 'addons']);

/* Enough failure lines for the agent to see the pattern; past this they are
 * nearly always the same root cause echoed by every later check. */
const MAX_LISTED_FAILURES = 20;
/* The raw tail the agent also gets, for the backtraces. The script already
 * trims to its last 120 lines; this caps a pathological line length too. */
const MAX_RAW_BYTES = 12 * 1024;

/* Godot colours its own progress lines; the agent reads plain text. */
const ANSI = /\x1b\[[0-9;]*m/g;

/**
 * Where is the Godot game in this checkout?
 *
 * The root first, because a story made by story mode IS the repository. Then
 * a short walk, because a repository can keep its game in a folder. More than
 * one game is REFUSED by name rather than guessed -- the same rule
 * forge/toolchain-detect.js keeps for a project with two consoles: a guess
 * would play the wrong game and report its result as this one's.
 *
 * @param {string} root
 * @returns {{ok: true, dir: string, rel: string} | {ok: false, reason: string}}
 */
export function findPlaytestable(root) {
    const found = [];
    const walk = (dir, depth) => {
        if (existsSync(join(dir, 'project.godot'))) {
            found.push(dir);
            return; /* a Godot project does not nest another */
        }
        if (depth >= MAX_DEPTH) return;
        let entries;
        try {
            entries = readdirSync(dir, { withFileTypes: true });
        } catch {
            return;
        }
        for (const entry of entries) {
            if (!entry.isDirectory() || entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) {
                continue;
            }
            walk(join(dir, entry.name), depth + 1);
        }
    };
    walk(root, 0);

    if (found.length === 0) {
        return {
            ok: false,
            reason: 'There is no Godot game in this checkout (no project.godot within '
                + `${MAX_DEPTH} folders of the root), so there is nothing to play. `
                + 'run_playtest is for Godot games; use run_build for a console project.',
        };
    }
    const rels = found.map((dir) => relative(root, dir) || '.').sort();
    if (found.length > 1) {
        return {
            ok: false,
            reason: `This checkout holds ${found.length} Godot games (${rels.join(', ')}), `
                + 'and nothing says which one this session is about, so none was played '
                + 'rather than the wrong one.',
        };
    }
    const dir = found[0];
    const rel = rels[0];
    if (!existsSync(join(dir, 'tests', 'selftest.gd'))) {
        return {
            ok: false,
            reason: `${rel}/ is a Godot game with no tests/selftest.gd, so there is nothing `
                + 'that plays it. Every Quovel template ships one; if this game was made '
                + 'from one, it has been deleted.',
        };
    }
    return { ok: true, dir, rel };
}

/**
 * What did the self-test say?
 *
 * Read from the two lines every Quovel self-test prints -- "quovel selftest:
 * PASS (N missions)" and "quovel selftest: FAIL -- <what>" -- rather than from
 * the exit code alone, because the exit code says THAT it failed and the agent
 * needs WHAT. The exit code still decides the verdict (see runPlaytest): a
 * self-test that crashed before printing a FAIL line has still failed.
 *
 * @param {string} output
 */
export function parsePlaytest(output) {
    const text = String(output ?? '').replace(ANSI, '');
    const pass = text.match(/quovel selftest: PASS(?: \((\d+) missions?\))?/);
    const failures = [];
    for (const line of text.split('\n')) {
        const m = line.match(/quovel selftest: FAIL -- (.*)$/);
        if (m) failures.push(m[1].trim());
    }
    return {
        passed: Boolean(pass) && failures.length === 0,
        missions: pass?.[1] ? Number(pass[1]) : null,
        failures,
        importFailed: /did not IMPORT/.test(text),
        castMissing: /downloaded cast is not present/.test(text),
        text,
    };
}

/**
 * The agent-facing report: verdict first, then failures, then the raw tail.
 *
 * Engine errors are listed AFTER the rule failures, because a rule failure
 * names the thing to fix in the game's own words and an engine error is
 * usually its cause one level down -- the agent wants both, in that order of
 * reading.
 */
export function playtestReport({ ok, parsed, rel, attempt, budget }) {
    const counter = attempt ? ` (play-test ${attempt} of ${budget})` : '';
    const lines = [];
    if (ok) {
        lines.push(
            `PLAYTEST PASSED${counter} -- ${rel}`
            + (parsed.missions !== null ? `, ${parsed.missions} mission(s) played` : ''),
            '',
            'The self-test drove every rule it checks and every mission end to end. That '
            + 'proves the rules and the layouts, not how the game looks or feels -- say so '
            + 'in your report rather than calling it play-tested by a person.',
        );
    } else {
        const rules = parsed.failures.filter((f) => !f.startsWith('engine error:'));
        const engine = parsed.failures.filter((f) => f.startsWith('engine error:'));
        lines.push(`PLAYTEST FAILED${counter} -- ${rel}`);
        if (parsed.importFailed) {
            lines.push('', 'The project did not import, so the game was never started.');
        }
        if (rules.length > 0) {
            lines.push('', `${rules.length} check(s) failed:`);
            rules.slice(0, MAX_LISTED_FAILURES).forEach((f) => lines.push(`- ${f}`));
        }
        if (engine.length > 0) {
            lines.push('', `${engine.length} engine error(s), usually the cause of the above:`);
            engine.slice(0, MAX_LISTED_FAILURES).forEach((f) => lines.push(`- ${f}`));
        }
        if (parsed.failures.length > MAX_LISTED_FAILURES * 2) {
            lines.push(`- ... and more; fix the first ones and play again.`);
        }
        if (parsed.failures.length === 0 && !parsed.importFailed) {
            lines.push('', 'No FAIL line was printed: the self-test stopped before it could '
                + 'report. Read the output below for the first ERROR.');
        }
        lines.push('', engine.length > 0
            ? 'Start with the FIRST engine error -- the failed checks are usually its '
                + 'consequences -- then call run_playtest again.'
            : 'Fix the FIRST failed check, then call run_playtest again.');
    }
    if (parsed.castMissing) {
        lines.push('', 'Note: the downloaded cast is not present, so people were grey '
            + 'stand-ins. A pass does not prove the cast loads.');
    }
    const raw = parsed.text.length > MAX_RAW_BYTES
        ? `[... earlier output cut]\n${parsed.text.slice(-MAX_RAW_BYTES)}`
        : parsed.text;
    lines.push('', '--- output ---', raw.trim());
    return lines.join('\n');
}

/**
 * Find the game, play it, report.
 *
 * `ran: false` means nothing was played -- no game, an ambiguous checkout, or
 * the script refused (exit 2) -- and the tool does NOT count it against the
 * budget, because the agent learned nothing about its game and should not pay
 * for the lesson.
 *
 * @param {{root: string, repoRoot: string, run?: Function, timeoutMs?: number,
 *          attempt?: number, budget?: number, env?: object}} input
 * @returns {{ran: boolean, ok: boolean, passed: boolean, missions: number|null,
 *            failures: string[], rel: string|null, output: string}}
 */
export function runPlaytest({
    root, repoRoot, run = runScript, timeoutMs = DEFAULT_PLAYTEST_TIMEOUT_MS,
    attempt = null, budget = null, env = process.env,
}) {
    const found = findPlaytestable(root);
    if (!found.ok) {
        return {
            ran: false, ok: false, passed: false, missions: null, failures: [],
            rel: null, output: found.reason,
        };
    }
    const result = run({
        command: './toolchain/playtest-godot.sh',
        args: [found.dir],
        cwd: repoRoot,
        timeoutMs,
        env,
    });
    if (result.exitCode === 2) {
        return {
            ran: false, ok: false, passed: false, missions: null, failures: [],
            rel: found.rel,
            output: `The play-test could not start for ${found.rel}:\n${String(result.output).trim()}`,
        };
    }
    const parsed = parsePlaytest(result.output);
    /* The EXIT CODE decides, and the parse explains. A PASS line with a zero
     * exit is a pass; anything else is a failure, including a zero exit with
     * no PASS line, which would mean the script changed shape. */
    const ok = result.ok === true && parsed.passed;
    return {
        ran: true,
        ok,
        passed: ok,
        missions: parsed.missions,
        failures: parsed.failures,
        rel: found.rel,
        output: playtestReport({ ok, parsed, rel: found.rel, attempt, budget }),
    };
}
