/*
 * story.js -- story mode: "a five-hour stealth story about X", planned as a
 * campaign and built one mission at a time.
 *
 * THE SPLIT. Everything here that can be arithmetic IS arithmetic, so it is
 * the same every time and can be tested:
 *
 *   storyShape()        hours -> how many missions, in how many acts, which
 *                       new idea each mission introduces, how hard each is
 *   storyInstructions() the brief the agent writes story.json from
 *   validateStory()     what comes back is model output: it is checked, and
 *                       a story that names somebody else's franchise is
 *                       refused (CLAUDE.md: original content only)
 *   storyBible()        story.json -> STORY.md, for people
 *   storyPlan()         story.json -> PLAN.md, one milestone per mission, in
 *                       the exact shape forge/plan.js parses -- so
 *                       `forge studio <repo> --milestone M3` builds mission 3
 *                       and opens a pull request, with nothing new to learn
 *   planStory()         the one step that needs the model: copy the
 *                       template, run one agent session that writes
 *                       story.json, check it, write STORY.md and PLAN.md
 *
 * WHY MISSIONS ARE THE UNIT. A stealth mission is ~20 minutes on a first
 * playthrough and is a single JSON file (templates-godot/stealth/README.md),
 * which is exactly the size of one studio session: small enough to finish,
 * big enough to be a real piece of a story. Its acceptance is the template's
 * own self-test, which refuses a mission that cannot be finished.
 */

import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { ForgeError } from './errors.js';

export class StoryError extends ForgeError {}

export const STORY_MIN_HOURS = 0.5;
export const STORY_MAX_HOURS = 20;
export const STORY_LENGTH_PRESETS = Object.freeze([0.5, 1, 2, 5, 10]);
export const STORY_MAX_MISSIONS = 60;
export const PREMISE_MAX = 2000;
export const STORY_FILE = 'story.json';
export const BIBLE_FILE = 'STORY.md';
export const PLAN_FILE = 'PLAN.md';

/*
 * Per template: how long one unit plays, where the template lives, and the
 * order new ideas are introduced -- one per mission early on, so a long story
 * teaches its systems instead of dumping them in mission 1.
 */
export const STORY_TEMPLATES = Object.freeze({
    stealth: Object.freeze({
        label: 'Third-person stealth',
        dir: 'templates-godot/stealth',
        minutesPerMission: 20,
        mechanics: Object.freeze([
            'light and shadow: lamps, dark routes, the light meter',
            'patrols that cross and a guard post with its back to an entrance',
            'security cameras',
            'locked doors and lockpicking',
            'a named target to take down quietly (a knockout objective)',
            'bodies: carrying them out of the light',
            'shooting out lamps to make a route',
            'total darkness: night vision and its battery',
            'noise makers to pull guards off a door',
            'guards with flashlights outdoors',
        ]),
    }),
});

/*
 * Names that belong to other people's games. Not a complete list -- no list
 * could be -- but the obvious ones a request for "a Splinter Cell-style game"
 * would otherwise drag straight into the story. A match is refused, not
 * rewritten, so the agent is asked again rather than silently edited.
 * Only names that mean the franchise: "thief", "Mario" or "Garrett" are
 * ordinary words and names, and refusing a story about a thief would be this
 * program being wrong, not careful.
 */
export const FORBIDDEN_NAMES = Object.freeze([
    'splinter cell', 'sam fisher', 'third echelon', 'fourth echelon',
    'metal gear', 'solid snake', 'foxhound', 'hitman', 'agent 47',
    'dishonored', 'corvo attano', 'assassin\'s creed', 'ezio auditore',
    'tenchu', 'deus ex', 'adam jensen', 'mission impossible', 'ethan hunt',
    'james bond', '007', 'jason bourne', 'ubisoft', 'konami', 'nintendo',
    'playstation', 'xbox', 'zelda',
]);

const ACT_NAMES = ['Act I — The setup', 'Act II — The turn', 'Act III — The reckoning'];

function clampHours(hours) {
    const h = Number(hours);
    if (!Number.isFinite(h)) {
        throw new StoryError(`a story length must be a number of hours, not ${JSON.stringify(hours)}`);
    }
    if (h < STORY_MIN_HOURS || h > STORY_MAX_HOURS) {
        throw new StoryError(`a story can be ${STORY_MIN_HOURS} to ${STORY_MAX_HOURS} hours long, not ${h}`);
    }
    return h;
}

function templateFor(template) {
    const t = STORY_TEMPLATES[template];
    if (!t) {
        throw new StoryError(
            `story mode is not available for "${template}". It works with: `
            + `${Object.keys(STORY_TEMPLATES).join(', ')}`,
        );
    }
    return t;
}

/**
 * How a story of `hours` is shaped: mission count, acts, and per mission the
 * act, the new idea it introduces, its difficulty and its play time.
 */
export function storyShape({ hours, template = 'stealth' } = {}) {
    const h = clampHours(hours);
    const t = templateFor(template);
    const missions = Math.min(STORY_MAX_MISSIONS, Math.max(1, Math.round((h * 60) / t.minutesPerMission)));

    let counts;
    if (missions === 1) counts = [1];
    else if (missions === 2) counts = [1, 1];
    else {
        const first = Math.max(1, Math.round(missions * 0.25));
        const last = Math.max(1, Math.round(missions * 0.2));
        counts = [first, missions - first - last, last];
        if (counts[1] < 1) counts = [first, 1, missions - first - 1];
    }
    const actNames = counts.length === 1 ? ['One night'] : counts.length === 2 ? [ACT_NAMES[0], ACT_NAMES[2]] : ACT_NAMES;

    const acts = [];
    let from = 1;
    counts.forEach((count, i) => {
        acts.push({ n: i + 1, name: actNames[i], from, to: from + count - 1 });
        from += count;
    });

    const schedule = [];
    for (let n = 1; n <= missions; n += 1) {
        const act = acts.find((a) => n >= a.from && n <= a.to);
        const progress = missions === 1 ? 1 : (n - 1) / (missions - 1);
        const finale = n === missions;
        schedule.push({
            n,
            act: act.n,
            introduces: n <= t.mechanics.length ? t.mechanics[n - 1] : null,
            maxAlarms: finale && missions > 1 ? 1 : progress < 0.34 ? 3 : progress < 0.75 ? 2 : 1,
            guards: Math.round(4 + progress * 6),
            cameras: Math.round(progress * 4),
            minutes: t.minutesPerMission,
        });
    }

    return {
        template,
        label: t.label,
        hours: h,
        minutesPerMission: t.minutesPerMission,
        missions,
        acts,
        schedule,
        sessions: missions,
        summary: `${missions} mission${missions === 1 ? '' : 's'} in ${acts.length} act${acts.length === 1 ? '' : 's'}, `
            + `about ${t.minutesPerMission} minutes each, built one mission per session`,
    };
}

/** The brief for the one agent session that writes story.json. */
export function storyInstructions({ premise, shape }) {
    const p = String(premise ?? '').trim();
    if (p === '') throw new StoryError('a story needs a premise -- a sentence or two about what it is');
    if (p.length > PREMISE_MAX) throw new StoryError(`a premise is at most ${PREMISE_MAX} characters`);
    const rows = shape.schedule.map((s) => `  ${s.n}. act ${s.act}`
        + `${s.introduces ? `, introduces ${s.introduces}` : ', combines what came before'}`
        + `, at most ${s.maxAlarms} alarm${s.maxAlarms === 1 ? '' : 's'}`).join('\n');
    return [
        `Plan a ${shape.label.toLowerCase()} story of about ${shape.hours} hours from this premise:`,
        '',
        `    ${p.replace(/\n+/g, ' ')}`,
        '',
        `It is ${shape.missions} missions long, in ${shape.acts.length} act(s):`,
        ...shape.acts.map((a) => `  ${a.name}: missions ${a.from}–${a.to}`),
        '',
        'Each mission introduces one new idea, in this order (this is the game teaching itself):',
        rows,
        '',
        `Write exactly one file, ./${STORY_FILE}, a JSON object with these keys:`,
        '',
        '  "title"        the story\'s title (original -- see the last rule)',
        '  "logline"      one sentence: who wants what, and what stands in the way',
        '  "protagonist"  {"name", "role", "want"}',
        '  "handler"      {"name", "role"} -- the voice on the radio',
        '  "antagonist"   {"name", "role", "motive"}',
        '  "cast"         [{"name", "role"}] -- three to eight more people',
        '  "acts"         [{"name", "summary"}] -- one per act, in order',
        `  "missions"     exactly ${shape.missions} objects, in order, each:`,
        '                 {"n", "title", "setting", "synopsis", "objective", "twist"}',
        '                 setting: a place and a time of night; synopsis: two or three',
        '                 sentences; objective: what the player must do, concretely;',
        '                 twist: what changes the story after it (null for none).',
        '',
        'Rules that matter:',
        '- Every name, place, organisation and title is ORIGINAL. Do not use or echo the',
        '  characters, names, organisations or titles of any existing game, film or book --',
        '  a request "like" another work means its feel, never its names.',
        '- Non-lethal: the operative knocks people out; nobody is killed on screen.',
        '- Each mission\'s objective must be something the template can do: copy data from a',
        '  terminal, take an item, take down a named person, and leave by an exit.',
        '- Escalate. The last mission resolves the antagonist\'s story.',
        '- Write nothing except the JSON file. Call done() with one sentence about the story.',
    ].join('\n');
}

function words(value) {
    return typeof value === 'string' ? value.trim() : '';
}

/** Checks story.json. Returns a list of problems, empty when it is usable. */
export function validateStory(story, shape) {
    const problems = [];
    if (!story || typeof story !== 'object' || Array.isArray(story)) {
        return ['story.json is not a JSON object'];
    }
    for (const key of ['title', 'logline']) {
        if (words(story[key]) === '') problems.push(`"${key}" is missing or empty`);
    }
    for (const key of ['protagonist', 'handler', 'antagonist']) {
        if (!story[key] || words(story[key].name) === '') problems.push(`"${key}" needs a name`);
    }
    if (!Array.isArray(story.acts) || story.acts.length !== shape.acts.length) {
        problems.push(`"acts" must have ${shape.acts.length} entr${shape.acts.length === 1 ? 'y' : 'ies'}`);
    }
    if (!Array.isArray(story.missions)) {
        problems.push('"missions" must be a list');
    } else {
        if (story.missions.length !== shape.missions) {
            problems.push(`"missions" has ${story.missions.length} entries; the shape asks for ${shape.missions}`);
        }
        const titles = new Set();
        story.missions.forEach((m, i) => {
            if (Number(m?.n) !== i + 1) problems.push(`mission ${i + 1} is numbered ${m?.n}`);
            for (const key of ['title', 'setting', 'synopsis', 'objective']) {
                if (words(m?.[key]) === '') problems.push(`mission ${i + 1} has no ${key}`);
            }
            const t = words(m?.title).toLowerCase();
            if (t && titles.has(t)) problems.push(`two missions are called "${m.title}"`);
            titles.add(t);
        });
    }
    const text = JSON.stringify(story).toLowerCase();
    for (const name of FORBIDDEN_NAMES) {
        const pattern = new RegExp(`(^|[^a-z0-9])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`);
        if (pattern.test(text)) problems.push(`uses "${name}", which belongs to somebody else's work`);
    }
    return problems;
}

export function missionSlug(title) {
    return String(title).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'mission';
}

/** missions/m03-the-glass-floor.json */
export function missionFile(n, title) {
    return `m${String(n).padStart(2, '0')}-${missionSlug(title)}.json`;
}

/** STORY.md: the story bible, for people. */
export function storyBible(story, shape) {
    const lines = [
        `# ${story.title}`,
        '',
        `*${story.logline}*`,
        '',
        `A ${shape.label.toLowerCase()} story of about ${shape.hours} hours: ${shape.summary}.`,
        '',
        '## People',
        '',
        `- **${story.protagonist.name}** — ${words(story.protagonist.role) || 'the operative'}${story.protagonist.want ? `. Wants: ${story.protagonist.want}` : ''}`,
        `- **${story.handler.name}** — ${words(story.handler.role) || 'the handler'} (the voice on the radio)`,
        `- **${story.antagonist.name}** — ${words(story.antagonist.role) || 'the antagonist'}${story.antagonist.motive ? `. Motive: ${story.antagonist.motive}` : ''}`,
        ...(Array.isArray(story.cast) ? story.cast : []).map((c) => `- **${c.name}** — ${c.role}`),
        '',
    ];
    shape.acts.forEach((act, i) => {
        lines.push(`## ${act.name}`, '', words(story.acts?.[i]?.summary), '');
        for (let n = act.from; n <= act.to; n += 1) {
            const m = story.missions[n - 1];
            const s = shape.schedule[n - 1];
            lines.push(`### ${n}. ${m.title}`, '', `*${m.setting}*`, '', m.synopsis, '',
                `- **Objective:** ${m.objective}`,
                `- **New in this mission:** ${s.introduces ?? 'everything so far, combined'}`);
            if (m.twist) lines.push(`- **Twist:** ${m.twist}`);
            lines.push('');
        }
    });
    return `${lines.join('\n').trimEnd()}\n`;
}

/** PLAN.md: one milestone per mission, in the shape forge/plan.js reads. */
export function storyPlan(story, shape) {
    const t = templateFor(shape.template);
    const lines = [
        `# ${story.title}`,
        '',
        '## Goal',
        '',
        `${story.logline} A ${shape.label.toLowerCase()} campaign of about ${shape.hours} hours — `
        + `${shape.summary}. The story is in ${BIBLE_FILE}; the mission format is in README.md.`,
        '',
        '## Milestones',
        '',
    ];
    story.missions.forEach((m, i) => {
        const n = i + 1;
        const s = shape.schedule[i];
        const file = missionFile(n, m.title);
        lines.push(
            `### M${n} — ${m.title}`,
            '',
            `${m.setting}. ${m.synopsis}`,
            '',
            `- Objective: ${m.objective}.`,
            `- Introduce: ${s.introduces ?? 'nothing new -- combine everything so far'}.`,
            `- About ${s.guards} guards, ${s.cameras} camera${s.cameras === 1 ? '' : 's'}, `
            + `\`rules.max_alarms\` ${s.maxAlarms}, ~${s.minutes} minutes to play.`,
            `- Briefing and radio lines in the voices of ${story.handler.name} and ${story.protagonist.name}`
            + (m.twist ? `; land the twist: ${m.twist}` : '') + '.',
            n === 1
                ? '- Replace the sample missions: missions/campaign.json lists only this story\'s missions, starting with this one.'
                : `- Append it to missions/campaign.json after ${missionFile(n - 1, story.missions[i - 1].title)}.`,
            '',
            `**Acceptance:** missions/${file} exists and is listed in missions/campaign.json, `
            + 'and `godot --headless --path . --script res://tests/selftest.gd` passes -- which '
            + 'proves every objective and guard route can be reached and the mission runs.',
            '',
        );
    });
    lines.push(
        '## Constraints',
        '',
        `- Built on Quovel's ${shape.template} template (${t.dir}); missions are JSON, the engine changes only when a rule does.`,
        '- Godot 4.7, GDScript only; the web build uses the Compatibility renderer and has threads off.',
        '- Original content only: no names, characters or titles from any existing work.',
        '- Non-lethal: takedowns knock people out.',
        '',
        '## Open questions',
        '',
    );
    return `${lines.join('\n').trimEnd()}\n`;
}

/**
 * Copy the template into `outDir`, run one agent session that writes
 * story.json, check it, and write STORY.md and PLAN.md beside it.
 *
 * `runAgent({ cwd, instructions })` is injected so tests can stand in for the
 * model; the CLI passes one built on runClaudeViaSdk.
 */
export async function planStory({ premise, hours, template = 'stealth', outDir, repoRoot, runAgent, attempts = 2, say = () => {} }) {
    const shape = storyShape({ hours, template });
    const instructions = storyInstructions({ premise, shape });
    if (!outDir) throw new StoryError('planStory needs an output directory');
    if (existsSync(join(outDir, PLAN_FILE))) {
        throw new StoryError(`${outDir} already has a ${PLAN_FILE}; story mode will not overwrite a plan`);
    }
    if (typeof runAgent !== 'function') throw new StoryError('planStory needs a runAgent function');

    const source = join(repoRoot, templateFor(template).dir);
    mkdirSync(outDir, { recursive: true });
    cpSync(source, outDir, {
        recursive: true,
        filter: (src) => !/[\\/](\.godot|build)([\\/]|$)/.test(src.slice(source.length)),
    });
    say(`story: ${shape.summary}`);

    let problems = [];
    let story = null;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
        const brief = attempt === 1
            ? instructions
            : `${instructions}\n\nYour last ${STORY_FILE} was refused:\n${problems.map((p) => `- ${p}`).join('\n')}\nWrite it again with those fixed.`;
        const reply = await runAgent({ cwd: outDir, instructions: brief });
        if (reply && reply.ok === false) {
            throw new StoryError('the story agent did not finish');
        }
        const path = join(outDir, STORY_FILE);
        if (!existsSync(path)) {
            problems = [`the agent did not write ./${STORY_FILE}`];
            continue;
        }
        try {
            story = JSON.parse(readFileSync(path, 'utf8'));
        } catch (cause) {
            problems = [`${STORY_FILE} is not valid JSON (${cause.message})`];
            continue;
        }
        problems = validateStory(story, shape);
        if (problems.length === 0) break;
        say(`story: attempt ${attempt} refused -- ${problems[0]}`);
    }
    if (problems.length > 0) {
        throw new StoryError(`the story could not be planned: ${problems.join('; ')}`);
    }

    writeFileSync(join(outDir, BIBLE_FILE), storyBible(story, shape));
    writeFileSync(join(outDir, PLAN_FILE), storyPlan(story, shape));
    say(`story: wrote ${BIBLE_FILE} and ${PLAN_FILE} (${shape.missions} milestones)`);
    return { story, shape, files: [STORY_FILE, BIBLE_FILE, PLAN_FILE] };
}
