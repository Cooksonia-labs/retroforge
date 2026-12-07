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
    const shape = storyShape({ hours: 5, template: 'stealth' });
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
    assert.equal(storyShape({ hours: 0.5, template: 'stealth' }).missions, 2);
    assert.equal(storyShape({ hours: 0.5, template: 'stealth' }).acts.length, 2);
    assert.equal(storyShape({ hours: 1, template: 'stealth' }).missions, 3);
    assert.equal(storyShape({ hours: 1, template: 'stealth' }).acts.length, 3);
    assert.equal(storyShape({ hours: 20, template: 'stealth' }).missions, 60);
});

test('each early mission introduces one new idea, in order, and it gets harder', () => {
    const shape = storyShape({ hours: 5, template: 'stealth' });
    assert.match(shape.schedule[0].introduces, /light and shadow/);
    assert.match(shape.schedule[2].introduces, /cameras/);
    assert.equal(shape.schedule[14].introduces, null, 'late missions combine rather than introduce');
    assert.equal(shape.schedule[0].maxAlarms, 3);
    assert.equal(shape.schedule.at(-1).maxAlarms, 1, 'the finale allows one alarm');
    assert.ok(shape.schedule.at(-1).guards > shape.schedule[0].guards);
});

test('a length or a template story mode cannot do is refused by name', () => {
    assert.throws(() => storyShape({ hours: 0.1, template: 'stealth' }), StoryError);
    assert.throws(() => storyShape({ hours: 50, template: 'stealth' }), /0.5 to 20 hours/);
    assert.throws(() => storyShape({ hours: 'five' }), /number of hours/);
    assert.throws(() => storyShape({ hours: 2, template: 'top-down' }), /not available for "top-down"/);
});

// ------------------------------------------------------------------ the brief
test('the brief names the length, the schedule and the originality rule', () => {
    const shape = storyShape({ hours: 2, template: 'stealth' });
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
    const shape = storyShape({ hours: 2, template: 'stealth' });
    assert.deepEqual(validateStory(fixture(shape), shape), []);
});

test('a story with the wrong number of missions, gaps or repeats is refused', () => {
    const shape = storyShape({ hours: 2, template: 'stealth' });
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
    const shape = storyShape({ hours: 1, template: 'stealth' });
    const borrowed = fixture(shape, { title: 'Splinter Cell: Low Tide' });
    assert.ok(validateStory(borrowed, shape).some((p) => /splinter cell/.test(p)));
    const thief = fixture(shape);
    thief.missions[0].synopsis = 'A thief named Mario works the docks.';
    assert.deepEqual(validateStory(thief, shape), [], '"thief" and "Mario" are ordinary words');
});

// ------------------------------------------------------------------ the documents
test('PLAN.md parses with forge/plan.js: one resumable milestone per mission', () => {
    const shape = storyShape({ hours: 5, template: 'stealth' });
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
    const shape = storyShape({ hours: 1, template: 'stealth' });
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
        const shape = storyShape({ hours: 1, template: 'stealth' });
        const story = calls === 1 ? fixture(shape, { title: 'Metal Gear Tide' }) : fixture(shape);
        writeFileSync(join(cwd, STORY_FILE), JSON.stringify(story));
        return { ok: true };
    };
    const result = await planStory({ premise: 'A port at night.', hours: 1, template: 'stealth', outDir: out, repoRoot: REPO_ROOT, runAgent });
    assert.equal(calls, 2, 'a refused story is asked for again');
    assert.match(briefs[1], /was refused:\n- uses "metal gear"/);
    assert.equal(result.shape.missions, 3);
    for (const f of ['STORY.md', 'PLAN.md', 'story.json', 'project.godot', 'scripts/game.gd', 'tests/selftest.gd', 'missions/campaign.json']) {
        assert.ok(existsSync(join(out, f)), `${f} is in the project`);
    }
    assert.ok(!existsSync(join(out, '.godot')) && !existsSync(join(out, 'build')), 'no build output is copied');
    assert.equal(parsePlan(readFileSync(join(out, 'PLAN.md'), 'utf8')).milestones.length, 3);
    await assert.rejects(planStory({ premise: 'again', hours: 1, template: 'stealth', outDir: out, repoRoot: REPO_ROOT, runAgent }),
        /will not overwrite a plan/);
});

test('planStory gives up, by name, when the agent never writes a usable story', async () => {
    const out = join(mkdtempSync(join(tmpdir(), 'quovel-story-')), 'nothing');
    test.after(() => rmSync(join(out, '..'), { recursive: true, force: true }));
    await assert.rejects(
        planStory({ premise: 'A port.', hours: 1, template: 'stealth', outDir: out, repoRoot: REPO_ROOT, runAgent: async () => ({ ok: true }) }),
        /did not write \.\/story\.json/,
    );
});

test('story-cli parses shape and plan, and names what is missing', () => {
    assert.deepEqual(parseStoryArgs(['shape', '--hours', '5']), { command: 'shape', template: 'cinematic', hours: 5 });
    assert.equal(parseStoryArgs(['shape', '--hours', '5', '--template', 'stealth']).template, 'stealth');
    assert.match(parseStoryArgs(['shape', '--hours', '5', '--template', 'toString']).error, /--template must be one of/);
    const plan = parseStoryArgs(['plan', '--hours', '2', '--premise', 'A port.', '--out', 'games/x']);
    assert.equal(plan.premise, 'A port.');
    assert.equal(plan.out, 'games/x');
    assert.match(parseStoryArgs(['plan', '--hours', '2']).error, /needs --premise and --out/);
    assert.match(parseStoryArgs(['shape']).error, /--hours is required/);
    assert.match(parseStoryArgs(['shape', '--hours']).error, /--hours needs a value/);
    assert.match(parseStoryArgs(['shape', '--hours', '2', '--nope', 'x']).error, /unknown option --nope/);
    assert.match(parseStoryArgs(['write']).error, /expected "shape" or "plan"/);
});

// ------------------------------------------------------------------ cinematic stories
import { mkdirSync } from 'node:fs';
import {
    CINEMATIC_CATALOGUE, DEFAULT_STORY_TEMPLATE, oneLine, storyBudget,
} from '../../forge/story.js';

const SLACK_WATER = join(REPO_ROOT, 'games/slack-water/story.json');
const CATALOGUE_FILE = join(REPO_ROOT, 'templates-godot/cinematic-stealth/story/catalogue.json');

function cinematicFixture() {
    const shape = storyShape({ hours: 1, template: 'cinematic' });
    const scene = (cast, beats) => [{ stage: 'apartment', time: 'Calder · 23:00', weather: 'rain', cast, beats }];
    const story = fixture(shape);
    story.protagonist.look = 'operative';
    story.protagonist.civilian = 'man_dark_jacket';
    story.handler.look = 'woman_dark_suit';
    story.antagonist.look = 'man_grey_vest';
    story.cast[0].look = 'man_tweed';
    story.arc = { bond: 'a marriage', wound: 'a loss in mission 2', turn: 'the handler lied', cost: 'his brother' };
    const both = ['Wren Adair', 'Halden'];
    story.prologue = scene(both, [{ who: 'Wren Adair', line: 'Ten past four.', do: 'talk', shot: 'close' }]);
    story.epilogue = scene(['Wren Adair'], [{ who: 'Halden', line: 'Call me back.', do: 'idle', radio: true }]);
    story.missions.forEach((m) => {
        m.cutscenes = {
            intro: scene(both, [{ who: 'caption', line: 'Pier 4 · 02:00', do: 'idle', shot: 'wide', hold: 3 }]),
            outro: scene(both, [{ who: 'Halden', line: 'Go home.', do: 'talk_sad' }, { who: 'Wren Adair', line: null, do: 'grieve', hold: 2 }]),
        };
    });
    return { shape, story };
}

test('story mode defaults to the cinematic template, and its shape counts the cutscenes', () => {
    assert.equal(DEFAULT_STORY_TEMPLATE, 'cinematic');
    const shape = storyShape({ hours: 5 });
    assert.equal(shape.template, 'cinematic');
    assert.equal(shape.missions, 15);
    assert.ok(shape.cinematic);
    assert.equal(shape.totalMinutes, 15 * 20 + shape.storyMinutes);
    assert.match(shape.summary, /plus about 51 minutes of cutscenes \(5 h 51 min in all\)/);
    assert.match(shape.schedule[10].introduces, /tail/, 'mission 11 introduces tailing');
    assert.match(shape.schedule[11].introduces, /escape/, 'mission 12 introduces the escape clock');
    assert.ok(storyBudget('cinematic') > storyBudget('stealth'), 'a cinematic story gets a bigger planning budget');
});

test('the catalogue story mode checks against is exactly the one the engine reads', () => {
    const engine = JSON.parse(readFileSync(CATALOGUE_FILE, 'utf8'));
    assert.deepEqual(engine, JSON.parse(JSON.stringify(CINEMATIC_CATALOGUE)));
});

test('a cinematic story with scenes, looks and an arc passes', () => {
    const { shape, story } = cinematicFixture();
    assert.deepEqual(validateStory(story, shape), []);
});

test('a cinematic story is refused, by name, for anything the engine cannot stage', () => {
    const cases = [
        [(s) => { s.prologue[0].stage = 'moon base'; }, /stage "moon base"/],
        [(s) => { s.cast[0].look = 'a cowboy'; }, /Pell needs a "look"/],
        [(s) => { s.prologue[0].beats[0].do = 'backflip'; }, /does "backflip"/],
        [(s) => { s.prologue[0].beats[0].who = 'Pell'; }, /"Pell" speaks but is not in the scene's cast/],
        [(s) => { s.epilogue[0].beats[0].who = 'Nobody'; }, /on the radio but is not one of the people/],
        [(s) => { delete s.arc; }, /"arc" needs a "bond"/],
        [(s) => { s.prologue[0].beats[0].line = 'x'.repeat(300); }, /a line is at most 280/],
        [(s) => { s.prologue[0].beats[0].line = 'one\ntwo'; }, /line break in its line/],
        [(s) => { delete s.missions[0].cutscenes; }, /mission 1 has no "cutscenes"/],
        [(s) => { s.missions[1].cutscenes.intro = []; }, /mission 2 intro must be a list of 1 to 4 scenes/],
        [(s) => { s.prologue[0].outfit = 'tuxedo'; }, /outfit "tuxedo"/],
        [(s) => { delete s.protagonist.civilian; }, /"civilian" look/],
    ];
    for (const [breakIt, expect] of cases) {
        const { shape, story } = cinematicFixture();
        breakIt(story);
        const problems = validateStory(story, shape);
        assert.ok(problems.some((p) => expect.test(p)), `${expect} in ${JSON.stringify(problems)}`);
    }
});

test('Slack Water -- the seven-hour, twenty-one-chapter story in games/ -- passes story mode as it is', { skip: !existsSync(SLACK_WATER) }, () => {
    const story = JSON.parse(readFileSync(SLACK_WATER, 'utf8'));
    const shape = storyShape({ hours: 7, template: 'cinematic' });
    assert.deepEqual(validateStory(story, shape), []);
    assert.equal(story.missions.length, 21);
    assert.equal(shape.acts.length, 4, 'a long story gets four acts');
    const plan = parsePlan(storyPlan(story, shape));
    assert.equal(plan.milestones.length, 21);
    const choices = JSON.stringify(story).match(/"who":\s*"choice"/g) ?? [];
    assert.ok(choices.length >= 4, `four choices or more (${choices.length})`);
    for (const p of [story.protagonist, story.handler, story.antagonist, ...story.cast]) {
        assert.ok(typeof p.voice === 'string' && p.voice.length > 20, `${p.name} has a voice to cast from`);
    }
});

test('a long story gets a fourth act: it leaves home and comes back', () => {
    assert.equal(storyShape({ hours: 5, template: 'cinematic' }).acts.length, 3);
    const long = storyShape({ hours: 7, template: 'cinematic' });
    assert.equal(long.acts.length, 4);
    assert.match(long.acts[2].name, /journey/);
    assert.equal(long.acts[3].to, long.missions);
});

test('choices, conditions, voices and kinds of chapter are checked', () => {
    const { shape, story } = cinematicFixture();
    story.protagonist.voice = 'A man in his forties, a low tired voice';
    story.prologue[0].beats.push({ who: 'choice', line: 'She waits.', options: [{ text: 'Stay.', set: 'stayed' }, { text: 'Go.', set: 'left' }] });
    story.epilogue[0].if = 'stayed';
    story.epilogue[0].beats[0].mood = 'sad';
    story.missions[0].kind = 'hub';
    story.missions[0].talks = { fen: [{ stage: 'mission', time: 'Market · 06:00', weather: 'rain', cast: ['Wren Adair'], beats: [{ who: 'Wren Adair', line: 'Thursday.', do: 'talk' }] }] };
    assert.deepEqual(validateStory(story, shape), []);
    const cases = [
        [(s) => { s.epilogue[0].if = 'married'; }, /depends on "married", which no choice ever sets/],
        [(s) => { s.epilogue[0].if = 'Not A Flag'; }, /a condition is a flag/],
        [(s) => { s.prologue[0].beats.at(-1).options.pop(); }, /a choice has 2 to 4/],
        [(s) => { s.prologue[0].beats.at(-1).options[0].text = 'one\ntwo'; }, /option 1 needs a one-line "text"/],
        [(s) => { s.prologue[0].beats.at(-1).options[0].set = 'Bad Flag'; }, /not a flag name/],
        [(s) => { s.epilogue[0].beats[0].mood = 'jazzy'; }, /mood "jazzy"/],
        [(s) => { s.missions[0].kind = 'racing'; }, /kind "racing"/],
        [(s) => { s.missions[0].talks.fen[0].stage = 'moon base'; }, /conversation "fen" scene 1 is set on stage "moon base"/],
        [(s) => { s.protagonist.voice = 'a\nb'; }, /"voice" is one line/],
    ];
    for (const [breakIt, expect] of cases) {
        const fresh = cinematicFixture();
        fresh.story.protagonist.voice = story.protagonist.voice;
        fresh.story.prologue[0].beats.push(JSON.parse(JSON.stringify(story.prologue[0].beats.at(-1))));
        fresh.story.epilogue[0].if = 'stayed';
        fresh.story.epilogue[0].beats[0].mood = 'sad';
        fresh.story.missions[0].kind = 'hub';
        fresh.story.missions[0].talks = JSON.parse(JSON.stringify(story.missions[0].talks));
        breakIt(fresh.story);
        const problems = validateStory(fresh.story, fresh.shape);
        assert.ok(problems.some((p) => expect.test(p)), `${expect} in ${JSON.stringify(problems)}`);
    }
});

// ------------------------------------------------------------------ flaws found and fixed
test('a title with a line break cannot smuggle a milestone into PLAN.md', () => {
    const shape = storyShape({ hours: 1, template: 'stealth' });
    const story = fixture(shape);
    story.missions[0].title = 'Night 1\n\n### M9 — A milestone nobody planned';
    assert.ok(validateStory(story, shape).some((p) => /title has a line break/.test(p)), 'refused when checked');
    const plan = parsePlan(storyPlan(story, shape));
    assert.equal(plan.milestones.length, 3, 'and folded onto one line even if it reached the writer');
    assert.equal(oneLine('a\r\nb c'), 'a b c');
});

test('PLAN.md does not end a sentence twice when the model already did', () => {
    const shape = storyShape({ hours: 1, template: 'stealth' });
    const story = fixture(shape);
    story.missions[0].objective = 'Copy the ledger and leave.';
    story.missions[1].twist = 'Halden knew.';
    const text = storyPlan(story, shape);
    assert.ok(!/\.\.(\s|$)/m.test(text), 'no ".." anywhere');
    assert.match(text, /Objective: Copy the ledger and leave\.\n/);
});

test('"hitman" and "deus ex machina" are ordinary words; the franchise names are not', () => {
    const shape = storyShape({ hours: 1, template: 'stealth' });
    const ok = fixture(shape);
    ok.missions[0].synopsis = 'A hitman waits. The rescue is a deus ex machina, and he knows it.';
    assert.deepEqual(validateStory(ok, shape), []);
    const borrowed = fixture(shape);
    borrowed.missions[0].synopsis = 'Like Deus Ex, but at sea.';
    assert.ok(validateStory(borrowed, shape).some((p) => /"deus ex"/.test(p)));
});

test('the cast, acts and twists of a story are checked before they reach STORY.md', () => {
    const shape = storyShape({ hours: 1, template: 'stealth' });
    const story = fixture(shape);
    story.cast.push({ role: 'nameless' });
    story.acts[0].summary = '';
    story.missions[0].twist = { surprise: true };
    const problems = validateStory(story, shape);
    assert.ok(problems.some((p) => /cast member 2 needs a name/.test(p)));
    assert.ok(problems.some((p) => /act 1 has no summary/.test(p)));
    assert.ok(problems.some((p) => /twist must be a sentence or null/.test(p)));
});

test('planStory will not copy a template over a folder that already holds something', async () => {
    const out = join(mkdtempSync(join(tmpdir(), 'quovel-story-')), 'busy');
    test.after(() => rmSync(join(out, '..'), { recursive: true, force: true }));
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'my-game.txt'), 'mine');
    await assert.rejects(
        planStory({ premise: 'A port.', hours: 1, template: 'stealth', outDir: out, repoRoot: REPO_ROOT, runAgent: async () => ({ ok: true }) }),
        /is not empty/,
    );
    assert.equal(readFileSync(join(out, 'my-game.txt'), 'utf8'), 'mine');
});

test('a retry is judged on what it wrote, not on the refused file left behind', async () => {
    const out = join(mkdtempSync(join(tmpdir(), 'quovel-story-')), 'retry');
    test.after(() => rmSync(join(out, '..'), { recursive: true, force: true }));
    let calls = 0;
    const runAgent = async ({ cwd }) => {
        calls += 1;
        if (calls === 1) writeFileSync(join(cwd, STORY_FILE), JSON.stringify({ title: 'half' }));
        return { ok: true };
    };
    await assert.rejects(
        planStory({ premise: 'A port.', hours: 1, template: 'stealth', outDir: out, repoRoot: REPO_ROOT, runAgent }),
        /did not write \.\/story\.json/,
    );
    assert.equal(calls, 2);
});
