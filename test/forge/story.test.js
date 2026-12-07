/*
 * story.test.js -- story mode's arithmetic, its checks on model output, and
 * the one property that makes it worth having: the PLAN.md it writes is one
 * forge/plan.js parses, milestone for mission, so `forge studio` can build a
 * long story a mission at a time with nothing new.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    STORY_FILE, StoryError, missionFile, planStory, storyBible, storyInstructions,
    storyPlan, storyShape, validateStory,
} from '../../forge/story.js';
import { assertResumable, parsePlan } from '../../forge/plan.js';
import { parseStoryArgs } from '../../forge/story-cli.js';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

function fixture(shape, { title = 'Low Tide', rename = {} } = {}) {
    return {
        title,
        logline: 'A harbour pilot turned operative must expose the man selling the port, one night at a time.',
        protagonist: { name: 'Wren Adair', role: 'operative', want: 'the truth about the port' },
        handler: { name: 'Halden', role: 'handler' },
        antagonist: { name: 'Corin Vask', role: 'harbour master', motive: 'debt' },
        cast: [{ name: 'Pell', role: 'courier' }],
        acts: shape.acts.map((a) => ({ name: a.name, summary: `What happens in ${a.name}.` })),
        missions: shape.schedule.map((s) => ({
            n: s.n,
            title: rename[s.n] ?? `Night ${s.n}`,
            setting: `Pier ${s.n}, 02:00`,
            synopsis: `Mission ${s.n} of the story. Something is found.`,
            objective: 'Copy the ledger from the terminal and leave by the gate',
            twist: s.n === 2 ? 'Halden knew all along' : null,
        })),
    };
}

// ------------------------------------------------------------------ shape
test('a five-hour stealth story is fifteen twenty-minute missions in three acts', () => {
    const shape = storyShape({ hours: 5 });
    assert.equal(shape.missions, 15);
    assert.equal(shape.acts.length, 3);
    assert.equal(shape.acts[0].from, 1);
    assert.equal(shape.acts.at(-1).to, 15);
    for (let i = 1; i < shape.acts.length; i += 1) {
        assert.equal(shape.acts[i].from, shape.acts[i - 1].to + 1, 'acts are contiguous');
    }
    assert.equal(shape.schedule.length, 15);
    assert.match(shape.summary, /15 missions in 3 acts/);
});

test('short and long stories keep sensible shapes', () => {
    assert.equal(storyShape({ hours: 0.5 }).missions, 2);
    assert.equal(storyShape({ hours: 0.5 }).acts.length, 2);
    assert.equal(storyShape({ hours: 1 }).missions, 3);
    assert.equal(storyShape({ hours: 1 }).acts.length, 3);
    assert.equal(storyShape({ hours: 20 }).missions, 60);
});

test('each early mission introduces one new idea, in order, and it gets harder', () => {
    const shape = storyShape({ hours: 5 });
    assert.match(shape.schedule[0].introduces, /light and shadow/);
    assert.match(shape.schedule[2].introduces, /cameras/);
    assert.equal(shape.schedule[14].introduces, null, 'late missions combine rather than introduce');
    assert.equal(shape.schedule[0].maxAlarms, 3);
    assert.equal(shape.schedule.at(-1).maxAlarms, 1, 'the finale allows one alarm');
    assert.ok(shape.schedule.at(-1).guards > shape.schedule[0].guards);
});

test('a length or a template story mode cannot do is refused by name', () => {
    assert.throws(() => storyShape({ hours: 0.1 }), StoryError);
    assert.throws(() => storyShape({ hours: 50 }), /0.5 to 20 hours/);
    assert.throws(() => storyShape({ hours: 'five' }), /number of hours/);
    assert.throws(() => storyShape({ hours: 2, template: 'top-down' }), /not available for "top-down"/);
});

// ------------------------------------------------------------------ the brief
test('the brief names the length, the schedule and the originality rule', () => {
    const shape = storyShape({ hours: 2 });
    const brief = storyInstructions({ premise: 'A smuggling ring in a port city.', shape });
    assert.match(brief, /6 missions/);
    assert.match(brief, /introduces security cameras/);
    assert.match(brief, /ORIGINAL/);
    assert.match(brief, /Non-lethal/);
    assert.match(brief, /\.\/story\.json/);
    assert.throws(() => storyInstructions({ premise: '  ', shape }), /needs a premise/);
});

// ------------------------------------------------------------------ checking model output
test('a well-formed story passes', () => {
    const shape = storyShape({ hours: 2 });
    assert.deepEqual(validateStory(fixture(shape), shape), []);
});

test('a story with the wrong number of missions, gaps or repeats is refused', () => {
    const shape = storyShape({ hours: 2 });
    const short = fixture(shape);
    short.missions.pop();
    assert.ok(validateStory(short, shape).some((p) => /has 5 entries; the shape asks for 6/.test(p)));
    const repeat = fixture(shape, { rename: { 3: 'Night 2' } });
    assert.ok(validateStory(repeat, shape).some((p) => /two missions are called/.test(p)));
    const blank = fixture(shape);
    blank.missions[1].objective = '';
    assert.ok(validateStory(blank, shape).some((p) => /mission 2 has no objective/.test(p)));
    assert.deepEqual(validateStory('nope', shape), ['story.json is not a JSON object']);
});

test('a story that borrows a franchise is refused, an ordinary word is not', () => {
    const shape = storyShape({ hours: 1 });
    const borrowed = fixture(shape, { title: 'Splinter Cell: Low Tide' });
    assert.ok(validateStory(borrowed, shape).some((p) => /splinter cell/.test(p)));
    const thief = fixture(shape);
    thief.missions[0].synopsis = 'A thief named Mario works the docks.';
    assert.deepEqual(validateStory(thief, shape), [], '"thief" and "Mario" are ordinary words');
});

// ------------------------------------------------------------------ the documents
test('PLAN.md parses with forge/plan.js: one resumable milestone per mission', () => {
    const shape = storyShape({ hours: 5 });
    const story = fixture(shape);
    const plan = parsePlan(storyPlan(story, shape));
    assert.equal(plan.title, 'Low Tide');
    assert.equal(plan.milestones.length, 15);
    plan.milestones.forEach((m, i) => {
        assert.equal(m.id, `M${i + 1}`);
        assert.equal(m.title, `Night ${i + 1}`);
        assert.doesNotThrow(() => assertResumable(m));
        assert.match(m.acceptance, new RegExp(missionFile(i + 1, `Night ${i + 1}`).replace('.', '\\.')));
        assert.match(m.acceptance, /selftest\.gd/);
    });
    assert.match(plan.milestones[0].body, /Replace the sample missions/);
    assert.match(plan.milestones[1].body, /Append it to missions\/campaign\.json after m01-night-1\.json/);
});

test('STORY.md tells the whole story, act by act', () => {
    const shape = storyShape({ hours: 1 });
    const bible = storyBible(fixture(shape), shape);
    assert.match(bible, /^# Low Tide/);
    for (const act of shape.acts) assert.ok(bible.includes(`## ${act.name}`));
    for (let n = 1; n <= shape.missions; n += 1) assert.ok(bible.includes(`### ${n}. Night ${n}`));
    assert.match(bible, /\*\*Twist:\*\* Halden knew all along/);
});

test('mission files are numbered and slugged', () => {
    assert.equal(missionFile(3, 'The Glass Floor!'), 'm03-the-glass-floor.json');
    assert.equal(missionFile(12, '¿Qué?'), 'm12-que.json');
});

// ------------------------------------------------------------------ planStory
test('planStory copies the template, asks again when the story is refused, and writes the plan', async () => {
    const out = join(mkdtempSync(join(tmpdir(), 'quovel-story-')), 'low-tide');
    test.after(() => rmSync(join(out, '..'), { recursive: true, force: true }));
    const briefs = [];
    let calls = 0;
    const runAgent = async ({ cwd, instructions }) => {
        calls += 1;
        briefs.push(instructions);
        const shape = storyShape({ hours: 1 });
        const story = calls === 1 ? fixture(shape, { title: 'Metal Gear Tide' }) : fixture(shape);
        writeFileSync(join(cwd, STORY_FILE), JSON.stringify(story));
        return { ok: true };
    };
    const result = await planStory({ premise: 'A port at night.', hours: 1, outDir: out, repoRoot: REPO_ROOT, runAgent });
    assert.equal(calls, 2, 'a refused story is asked for again');
    assert.match(briefs[1], /was refused:\n- uses "metal gear"/);
    assert.equal(result.shape.missions, 3);
    for (const f of ['STORY.md', 'PLAN.md', 'story.json', 'project.godot', 'scripts/game.gd', 'tests/selftest.gd', 'missions/campaign.json']) {
        assert.ok(existsSync(join(out, f)), `${f} is in the project`);
    }
    assert.ok(!existsSync(join(out, '.godot')) && !existsSync(join(out, 'build')), 'no build output is copied');
    assert.equal(parsePlan(readFileSync(join(out, 'PLAN.md'), 'utf8')).milestones.length, 3);
    await assert.rejects(planStory({ premise: 'again', hours: 1, outDir: out, repoRoot: REPO_ROOT, runAgent }),
        /will not overwrite a plan/);
});

test('planStory gives up, by name, when the agent never writes a usable story', async () => {
    const out = join(mkdtempSync(join(tmpdir(), 'quovel-story-')), 'nothing');
    test.after(() => rmSync(join(out, '..'), { recursive: true, force: true }));
    await assert.rejects(
        planStory({ premise: 'A port.', hours: 1, outDir: out, repoRoot: REPO_ROOT, runAgent: async () => ({ ok: true }) }),
        /did not write \.\/story\.json/,
    );
});

test('story-cli parses shape and plan, and names what is missing', () => {
    assert.deepEqual(parseStoryArgs(['shape', '--hours', '5']), { command: 'shape', template: 'stealth', hours: 5 });
    const plan = parseStoryArgs(['plan', '--hours', '2', '--premise', 'A port.', '--out', 'games/x']);
    assert.equal(plan.premise, 'A port.');
    assert.equal(plan.out, 'games/x');
    assert.match(parseStoryArgs(['plan', '--hours', '2']).error, /needs --premise and --out/);
    assert.match(parseStoryArgs(['shape']).error, /--hours is required/);
    assert.match(parseStoryArgs(['shape', '--hours']).error, /--hours needs a value/);
    assert.match(parseStoryArgs(['shape', '--hours', '2', '--nope', 'x']).error, /unknown option --nope/);
    assert.match(parseStoryArgs(['write']).error, /expected "shape" or "plan"/);
});
