#!/usr/bin/env node
/*
 * story-cli.js -- story mode from the command line.
 *
 *     node forge/story-cli.js shape --hours 5
 *     node forge/story-cli.js plan  --hours 5 --premise "..." --out games/low-tide
 *
 * `shape` is arithmetic and free: how many missions, in which acts, what each
 * introduces. `plan` copies the stealth template into --out and runs ONE
 * agent session (the same runClaudeViaSdk + repo-worker that `ask` uses, with
 * no build and a small budget) that writes story.json; forge/story.js checks
 * it and writes STORY.md and PLAN.md. Then the project is an ordinary one:
 * push it to GitHub and build it a mission per session with
 *
 *     node forge/cli.js studio <owner>/<repo> --milestone M1
 *
 * A separate entry point rather than a `forge/cli.js` subcommand for now:
 * that parser is strict and well tested, and folding `story` into it is its
 * own change (see the Claude Code brief).
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { DEFAULT_STORY_TEMPLATE, STORY_LENGTH_PRESETS, STORY_TEMPLATES, planStory, storyBudget, storyShape } from './story.js';

/* Kept for anything that imported it: the plain-stealth budget. The real
 * budget is per template (storyBudget), because a cinematic story -- every
 * scene and line of dialogue -- is several times the size of a mission list. */
export const STORY_MAX_USD = storyBudget('stealth');
const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const REPO_WORKER_PATH = fileURLToPath(new URL('./repo-worker.js', import.meta.url));

export const USAGE = `usage:
  node forge/story-cli.js shape --hours <h> [--template ${Object.keys(STORY_TEMPLATES).join('|')}]
  node forge/story-cli.js plan  --hours <h> --premise "<text>" --out <dir> [--template ...]

  --hours     how long the story plays: ${STORY_LENGTH_PRESETS.join(', ')} or anything 0.5-20
  --premise   a sentence or two: who, where, what is at stake
  --out       a new, empty directory for the project
  --template  ${DEFAULT_STORY_TEMPLATE} (the default: realistic people, cutscenes) or stealth (stylised, no cutscenes)
`;

export function parseStoryArgs(argv) {
    const [command, ...rest] = argv;
    if (!['shape', 'plan'].includes(command)) return { error: 'expected "shape" or "plan"' };
    const options = { command, template: DEFAULT_STORY_TEMPLATE };
    for (let i = 0; i < rest.length; i += 1) {
        const flag = rest[i];
        const value = rest[i + 1];
        if (!['--hours', '--premise', '--out', '--template'].includes(flag)) return { error: `unknown option ${flag}` };
        if (value === undefined || value.startsWith('--')) return { error: `${flag} needs a value` };
        if (flag === '--template' && !Object.hasOwn(STORY_TEMPLATES, value)) {
            return { error: `--template must be one of ${Object.keys(STORY_TEMPLATES).join(', ')}` };
        }
        options[flag.slice(2)] = flag === '--hours' ? Number(value) : value;
        i += 1;
    }
    if (options.hours === undefined) return { error: '--hours is required' };
    if (command === 'plan' && (!options.premise || !options.out)) return { error: 'plan needs --premise and --out' };
    return options;
}

function printShape(shape) {
    process.stdout.write(`${shape.label}, about ${shape.hours} h of play: ${shape.summary}\n`);
    for (const act of shape.acts) {
        process.stdout.write(`\n${act.name} (${act.from === act.to ? `mission ${act.from}` : `missions ${act.from}-${act.to}`})\n`);
        for (const s of shape.schedule.filter((x) => x.act === act.n)) {
            process.stdout.write(`  ${String(s.n).padStart(2)}. ${s.introduces ?? 'combines what came before'}`
                + ` -- ${s.guards} guards, ${s.cameras} camera${s.cameras === 1 ? '' : 's'}, `
                + `${s.maxAlarms} alarm${s.maxAlarms === 1 ? '' : 's'} allowed\n`);
        }
    }
}

async function main() {
    const options = parseStoryArgs(process.argv.slice(2));
    if (options.error) {
        process.stderr.write(`story: ${options.error}\n\n${USAGE}`);
        process.exitCode = 2;
        return;
    }
    if (options.command === 'shape') {
        printShape(storyShape(options));
        return;
    }
    const { runClaudeViaSdk } = await import('./agent-sdk.js');
    const outDir = resolve(options.out);
    const result = await planStory({
        premise: options.premise,
        hours: options.hours,
        template: options.template,
        outDir,
        repoRoot: REPO_ROOT,
        say: (line) => process.stdout.write(`${line}\n`),
        runAgent: ({ cwd, instructions }) => runClaudeViaSdk({
            cwd,
            instructions,
            repoRoot: REPO_ROOT,
            readRoots: [],
            buildBudget: 0,
            maxUsd: storyBudget(options.template),
            workerPath: REPO_WORKER_PATH,
        }),
    });
    process.stdout.write(`\n"${result.story.title}" -- ${result.story.logline}\n`
        + `${outDir}: STORY.md, PLAN.md and the template. Push it to GitHub, then build\n`
        + 'mission 1 with: node forge/cli.js studio <owner>/<repo> --milestone M1\n');
}

const invokedDirectly = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (invokedDirectly) {
    main().catch((cause) => {
        process.stderr.write(`story: ${cause?.message ?? cause}\n`);
        process.exitCode = 1;
    });
}
