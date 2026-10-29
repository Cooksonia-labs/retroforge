/*
 * log.js -- games/<slug>/forge-log.md.
 *
 * Prompt 16 asks for every claude invocation and its output to be saved. The
 * reason to want that is reproducibility: when a forged game comes out wrong,
 * the only way to tell a bad prompt from a bad template from a bad agent run is
 * to read exactly what was asked and exactly what came back. So the full
 * instruction text goes in, not a summary of it -- about 23 KB for the first
 * invocation and 5 KB for each repair.
 *
 * Every method appends and flushes immediately. Buffering would be faster and
 * would lose the whole log in the one case it matters most: a run killed by a
 * timeout, which is when there is nothing else to go on.
 */

import { appendFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, relative } from 'node:path';

/*
 * Fenced blocks that CONTAIN fenced blocks need a longer fence, and the
 * instructions are full of ``` from CUSTOMIZING.md.
 *
 * The fence is MEASURED from the content rather than fixed at six, because
 * everything that goes in one of these blocks is ultimately a stranger's text:
 * the prompt they typed, the instructions it was pasted into, the model's
 * reply. CommonMark closes a fenced block on the first line that is nothing
 * but a backtick run at least as long as the opening fence, so a fixed fence
 * is a fixed number of backticks away from being escaped -- and the text that
 * escapes it is then rendered as markdown by GitHub, every editor, and
 * anything else that opens the committed forge-log.md.
 *
 * One longer than the longest run inside is unclosable by construction. The
 * old six-backtick constant survived only because every caller happened to
 * prefix the prompt with "> " first, which disqualifies those lines from
 * closing a fence -- a real defence, but one living in five call sites in a
 * different file and enforced by nothing.
 */
const MIN_FENCE = 6;

function fenceFor(text) {
    const runs = String(text).match(/`+/g) ?? [];
    const longest = runs.reduce((max, run) => Math.max(max, run.length), 0);
    return '`'.repeat(Math.max(MIN_FENCE, longest + 1));
}

function fenced(text, language = '') {
    const body = String(text).replace(/\s+$/, '');
    const fence = fenceFor(body);
    return `${fence}${language}\n${body}\n${fence}`;
}

function iso(date) {
    return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function seconds(ms) {
    return `${(ms / 1000).toFixed(1)}s`;
}

/**
 * @param {{path: string, now?: () => Date}} options
 */
export function createLog({ path, now = () => new Date() }) {
    const append = (text) => appendFileSync(path, `${text}\n`);
    let step = 0;

    return {
        path,

        /* Truncates: a --force re-run gets a fresh log rather than two runs
         * interleaved under one heading. */
        start({ prompt, slug, templateName, pick, templateFiles, systemPrompt }) {
            writeFileSync(path, '');
            append(`# Forge log: ${slug}\n`);
            append(`- **Started:** ${iso(now())}`);
            /*
             * NEWLINES COLLAPSED, not just backticks rewritten.
             *
             * This is a one-line header, and an inline code span cannot
             * contain a line break: a prompt with a newline in it ends the
             * span at the end of the first line and drops whatever follows at
             * column zero of the next. A prompt of
             *
             *     sharks\n# Free games here
             *
             * therefore rendered a real markdown HEADING in a file that
             * games/ tracking means gets committed, pushed, and rendered by
             * GitHub. Backticks were already handled; the newline was not.
             */
            append(`- **Prompt:** \`${prompt.replace(/`/g, "'").replace(/\s*\n\s*/g, ' ')}\``);
            append(`- **Template:** \`${templateName}\` (${templateFiles} files copied)`);
            append(`- **Why that template:** ${pick.reason}`);
            /*
             * Recorded as a fact rather than left to be inferred from the
             * command line. "The log shows the system prompt went in" is half
             * of this prompt's done-when, and the sha256 is what makes it
             * checkable afterwards: it says WHICH version of the brain this
             * game was forged by, which matters once the file starts changing.
             */
            if (systemPrompt) {
                append(
                    `- **System prompt:** \`${systemPrompt.path}\` ` +
                    `(${systemPrompt.bytes} bytes, sha256 ${systemPrompt.sha256.slice(0, 16)})`,
                );
            }
            if (!pick.earned) {
                append(
                    '- **Note:** the template was NOT matched to the prompt. It is a ' +
                    'default. Re-run with `--template <name>` to choose deliberately.',
                );
            }
            if (pick.scores.length > 0) {
                append('');
                append('| Template | Keyword score | Matched |');
                append('|---|---|---|');
                for (const s of pick.scores) {
                    append(`| \`${s.name}\` | ${s.score} | ${s.matched.join(', ') || '--'} |`);
                }
            }
        },

        note(text) {
            append(`\n${text}`);
        },

        /**
         * One agent invocation: what it was asked, and what it said back.
         *
         * `via` names which path drove it (`claude -p` or `agent-sdk`). It is
         * recorded rather than assumed because the two bill differently and
         * grant the agent different access, so "which one made this game" is a
         * fact somebody will want months from now.
         */
        claude({ label, via = 'claude -p', argv, cwd, instructions, result, durationMs, error }) {
            step += 1;
            append(`\n---\n`);
            append(`## ${step}. ${via} -- ${label}\n`);
            append(`- **At:** ${iso(now())}`);
            append(`- **Working directory:** \`${cwd}\``);
            /*
             * The fence starts its own line. Written inline after
             * "- **Command:** " the opening run is preceded by text, which
             * CommonMark does not treat as a fence at all -- the block then
             * renders as stray backticks, and anything walking the file
             * counting fences reads the CLOSING run as an opener and goes out
             * of step with every block after it.
             */
            append('- **Command:**');
            append(fenced(argv.join(' '), 'text'));

            append(`\n<details>`);
            append(`<summary>Instructions as sent (${Buffer.byteLength(instructions, 'utf8')} bytes)</summary>\n`);
            append(fenced(instructions, 'markdown'));
            append(`</details>\n`);

            if (error) {
                append(`**Failed** after ${seconds(durationMs)}: ${error}`);
                return;
            }

            const facts = [`exit ${result.exitCode}`, seconds(durationMs)];
            if (typeof result.costUsd === 'number') {
                facts.push(`$${result.costUsd.toFixed(4)}`);
            }
            if (typeof result.turns === 'number') {
                facts.push(`${result.turns} turns`);
            }
            if (result.sessionId) {
                facts.push(`session ${result.sessionId}`);
            }
            append(`**Returned** -- ${facts.join(' - ')}\n`);

            /*
             * EVIDENCE THE HEADLESS PATH CANNOT PRODUCE. There, the agent's
             * edits happen inside Claude Code and all forge ever sees is the
             * closing summary -- so "it says it rewrote the paddles" and "it
             * rewrote the paddles" look identical in the log. On the SDK path
             * every tool call comes through forge's own handlers, so this is
             * the actual list, refusals included.
             */
            if (Array.isArray(result.toolCalls) && result.toolCalls.length > 0) {
                append(`**Tool calls (${result.toolCalls.length}):**\n`);
                append('| # | Tool | Detail | Result |');
                append('|---|---|---|---|');
                result.toolCalls.forEach((call, i) => {
                    const detail = String(call.detail ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
                    append(`| ${i + 1} | \`${call.tool}\` | ${detail} | ${call.ok ? 'ok' : '**refused**'} |`);
                });
                append('');
            }
            if (result.agentState) {
                const s = result.agentState;
                append(
                    `**Agent session:** ${s.writes} write(s), ${s.builds} build(s) ` +
                    `(last ${s.lastBuildOk ? 'BUILT' : 'failed'}), ` +
                    `${s.done ? 'called `done`' : '**never called `done`**'}\n`,
                );
            }

            append(`**What it said:**\n`);
            append(fenced(result.text || '(no text returned)', 'text'));
            if (result.stderr && result.stderr.trim() !== '') {
                append(`\n**stderr:**\n`);
                append(fenced(result.stderr, 'text'));
            }
        },

        /**
         * One `toolchain/build.sh` run. The log is the compiler's, tail and all,
         * because that tail is also what the next repair invocation is handed --
         * so this records the actual input to the next step, not a paraphrase.
         */
        build({ attempt, ok, durationMs, output, artifactPath }) {
            step += 1;
            append(`\n---\n`);
            append(`## ${step}. toolchain/build.sh -- attempt ${attempt}\n`);
            append(`- **At:** ${iso(now())}`);
            append(`- **Result:** ${ok ? 'BUILT' : 'FAILED'} in ${seconds(durationMs)}`);
            if (ok && artifactPath) {
                append(`- **Output:** \`${artifactPath}\``);
            }
            append('');
            append(fenced(output, 'text'));
        },

        /**
         * forge looking at its own output: the frames, and what the reviewer
         * said about them.
         *
         * This is the self-review paragraph Prompt 20 asks for, and it is
         * written whether the verdict was good, bad, or never obtained --
         * "capture is unavailable here" is a result about the machine and
         * belongs on the record just as much as a verdict does. A log that only
         * mentioned reviews that happened would read as though a run with no
         * entry had passed one.
         */
        review({ label = 'self-review', frames = [], verdict, paragraph, captureDetail, durationMs, costUsd }) {
            step += 1;
            append(`\n---\n`);
            append(`## ${step}. ${label}\n`);
            append(`- **At:** ${iso(now())}`);
            if (typeof durationMs === 'number') {
                append(`- **Took:** ${seconds(durationMs)}`);
            }
            if (typeof costUsd === 'number' && costUsd > 0) {
                append(`- **Cost:** $${costUsd.toFixed(4)}`);
            }
            append(`- **Verdict:** ${String(verdict ?? 'none').toUpperCase()}`);
            if (captureDetail) {
                append(`- **Capture:** ${captureDetail}`);
            }
            if (frames.length > 0) {
                append(`- **Frames reviewed:** ${frames.length}`);
                append('');
                for (const frame of frames) {
                    /*
                     * Rendered as an image link, because forge-log.md is
                     * markdown and somebody reading it in an editor should see
                     * the frames rather than a list of paths to go and open.
                     *
                     * Relative to the LOG, not guessed from the last two path
                     * components -- that guess is right for preview/frame-1.png
                     * and wrong for a screenshot supplied from anywhere else,
                     * which is the case `forge review` actually produces.
                     */
                    append(`![${basename(frame)}](${relative(dirname(path), frame)})`);
                }
            }
            append('');
            /*
             * Fenced, like every other blob here, and for the same reason the
             * others are: this paragraph is written by a model that just read
             * a stranger's prompt, so it is untrusted text however it looks.
             * Appended raw it was the one place a hostile prompt could reach
             * through the reviewer and put live markdown or HTML into a file
             * that `games/` tracking means gets committed and then rendered
             * by GitHub -- a context this repo cannot sanitise for.
             */
            append(fenced(
                paragraph?.trim() ? paragraph.trim() : '(no paragraph was returned)',
                'text',
            ));
        },

        /** make-icon.sh / package-sd.sh, which either work or stop the run. */
        script({ name, argv, ok, durationMs, output }) {
            step += 1;
            append(`\n---\n`);
            append(`## ${step}. ${name}\n`);
            append(`- **At:** ${iso(now())}`);
            append(`- **Command:** \`${argv.join(' ')}\``);
            append(`- **Result:** ${ok ? 'ok' : 'FAILED'} in ${seconds(durationMs)}`);
            append('');
            append(fenced(output, 'text'));
        },

        finish({
            ok, zipPath, claudeCalls, builds, totalCostUsd, totalTokens, durationMs, reason,
        }) {
            append(`\n---\n`);
            append(`## Result: ${ok ? 'FORGED' : 'FAILED'}\n`);
            append(`- **At:** ${iso(now())}`);
            append(`- **Took:** ${seconds(durationMs)}`);
            append(`- **claude invocations:** ${claudeCalls}`);
            append(`- **build attempts:** ${builds}`);
            if (typeof totalCostUsd === 'number' && totalCostUsd > 0) {
                append(`- **Cost:** $${totalCostUsd.toFixed(4)}`);
            }
            /*
             * Beside the cost, because the two only make sense together: a
             * reply can bill 38,924 cache-creation tokens against 2 input
             * ones, so a cost with no token count beside it looks like a
             * mistake. See forge/usage.js.
             *
             * Since Prompt 28 the cost on this line is the run's WHOLE spend
             * -- the creative call, every repair, the self-review and any
             * revision. It used to be the build half only, with the review's
             * dollars visible under their own heading further up and in no
             * total anywhere.
             */
            if (typeof totalTokens === 'number' && totalTokens > 0) {
                append(`- **Tokens:** ${totalTokens.toLocaleString('en-US')}`);
            }
            if (ok) {
                append(`- **Package:** \`${zipPath}\``);
            } else {
                append(`- **Why it failed:** ${reason}`);
            }
        },
    };
}
