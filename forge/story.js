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

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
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
const STEALTH_MECHANICS = Object.freeze([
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
]);

/*
 * What a cinematic story may put on screen. The SAME object is
 * templates-godot/cinematic-stealth/story/catalogue.json -- the engine reads
 * that file to build stages, dress people and play actions -- and
 * test/forge/story.test.js fails if the two drift. A story naming a stage the
 * engine cannot build, a look it cannot dress or an action it cannot play is
 * refused here, before a session is spent building it.
 */
export const CINEMATIC_CATALOGUE = Object.freeze({
    stages: Object.freeze({
        mission: "the mission's own level, before or after play",
        dock: "a loading dock at night, wet concrete and sodium lamps",
        apartment: "a small apartment at night: a kitchen table, a window on the rain",
        safehouse: "a bare safehouse: concrete, a table, one lamp",
        office: "a glass office high above the harbour at night",
        rooftop: "a rooftop in the rain above the city",
        cemetery: "a cemetery in grey rain",
        pier: "the end of a pier at first light",
        corridor: "a corridor under fluorescent light: hospital, police, morgue",
        crane: "the cab of a container crane, forty metres up, at night",
        oldtown: "a southern old town: a cobbled lane, lime-washed houses, festoon lights, café tables",
        market: "a night market in a town square: stalls under striped canvas, hanging bulbs",
        cafe: "a back-street café: tiled floor, a zinc bar, bottles, a ceiling fan",
        ship_deck: "a freighter's deck at sea: lashed containers, the lit bridge, black water below",
        ship_hold: "a ship's cargo hold: ribbed steel, crates, red emergency lamps",
        train: "a night train's carriage: facing seats, warm strip lights, snow outside",
        mountain: "a rail yard high in a snowy mountain pass: tracks, a signal box, floodlights, pines",
        villa: "an island villa's stone terrace above the sea: lanterns, palms, lit arches",
        visiting: "a prison visiting room: block walls, a bolted table, two chairs",
        ferry: "a ferry's open deck: a rail, benches, the wake and a city falling behind",
    }),
    looks: Object.freeze({
        operative: "black tactical gear, helmet and balaclava",
        man_dark_jacket: "a man in his forties, dark jacket, stubble",
        man_red_henley: "a younger man, red henley, jeans",
        man_tweed: "a grey-haired man in a tweed jacket",
        man_grey_vest: "a bald older man in a grey waistcoat",
        man_navy_tshirt: "a man in his twenties, navy t-shirt",
        crane_operator: "a dock worker: checked shirt, tool belt, hard hat",
        woman_leather_jacket: "a woman in her thirties, brown leather jacket",
        woman_dark_suit: "a woman in her fifties, dark suit",
        woman_pinstripe: "a woman in a pinstripe suit",
        security_beret: "private security: black uniform, red beret",
        guard_grey: "a security guard in a grey shirt and cap",
        guard_blue: "a port police officer in blue",
        guard_black: "a police officer in a black uniform",
        guard_woman: "a female security guard in black",
        woman_brown_blazer: "a woman in her thirties, brown blazer, dark trousers",
        man_broker_suit: "a well-kept man in his forties, dark suit and purple tie",
        ship_captain: "a ship's master in a black uniform with gold stripes",
        man_grey_shirt: "an older man in a grey shirt and khakis",
        dock_worker: "a dock worker in blue overalls",
        man_fishing_vest: "a weathered man in a fishing vest",
        deckhand: "a deckhand in blue overalls and a tool belt",
        man_hoodie: "a bearded man in a dark hoodie",
        mercenary: "an armed man in camouflage fatigues",
        bodyguard_suit: "a bodyguard in a black suit and tie",
        woman_pink_blouse: "a woman in a pink blouse and jeans",
        woman_hoodie: "a young woman in a dark hoodie and shorts",
        man_white_tee: "a man in a white t-shirt and jeans",
        man_striped_polo: "a young man in a striped polo and shorts",
        woman_brown_jacket: "a woman in a brown jacket and khaki trousers",
        man_blue_tee: "a man in a blue t-shirt and jeans",
    }),
    actions: Object.freeze(["idle", "talk", "talk_angry", "talk_sad", "talk_nervous", "listen", "listen_sad", "listen_angry", "deny", "shrug", "thoughtful", "phone", "look_around", "crouch", "sit", "sit_talk", "umbrella", "walk", "documents", "knock", "nervous", "grieve"]),
    shots: Object.freeze(["auto", "wide", "medium", "close", "over", "two"]),
    weather: Object.freeze(["rain", "storm", "clear", "dawn", "dusk", "snow"]),
    beats: Object.freeze({
        line: "{who, line, do, shot, radio?, hold?, mood?, if?}",
        caption: "{who: 'caption', line}",
        choice: "{who: 'choice', line?: question, options: [{text, set?: flag}]} -- the film waits for the player",
        if: "on a scene or a beat: a flag, '!flag', or a list of them -- plays only when all hold",
    }),
    moods: Object.freeze(["neutral", "sad", "angry", "afraid", "warm", "whisper", "shout"]),
    objectives: Object.freeze(["hack", "collect", "extract", "knockout", "tail", "talk", "chase", "drive"]),
    mission_rules: Object.freeze({
        combat: "alarms do not end it; health does",
        escape_seconds: "a clock",
        sinking: "degrees of list as the clock runs out",
        start_alert: "everyone hunting from the start",
        hub: "no hostiles: walk, talk, find",
    }),
});

/*
 * Per template: how long one unit plays, where the template lives, and the
 * order new ideas are introduced -- one per mission early on, so a long story
 * teaches its systems instead of dumping them in mission 1.
 */
/* What story mode makes when nobody says: the realistic, cutscene-driven one. */
export const DEFAULT_STORY_TEMPLATE = 'cinematic';

export const STORY_TEMPLATES = Object.freeze({
    stealth: Object.freeze({
        label: 'Third-person stealth',
        dir: 'templates-godot/stealth',
        minutesPerMission: 20,
        cutsceneMinutes: 0,
        maxUsd: 3,
        mechanics: STEALTH_MECHANICS,
    }),
    /* Realistic people and places, and the story told in cutscenes between
     * and around the missions. Two more ideas than plain stealth, so a long
     * story keeps introducing things past mission 10. */
    cinematic: Object.freeze({
        label: 'Cinematic third-person stealth',
        dir: 'templates-godot/cinematic-stealth',
        minutesPerMission: 20,
        cutsceneMinutes: 3,
        maxUsd: 8,
        mechanics: Object.freeze([
            ...STEALTH_MECHANICS,
            'tailing a target without losing him or being seen (a tail objective)',
            'an escape on a clock with the alarm already up (rules.escape_seconds)',
            'a place to walk and talk: no enemies, people to question, clues to read (kind "hub")',
            'a chase on foot: catch a runner before he reaches his car (kind "chase")',
            'a car chase: follow him to his car, then run it off a coast road at night (a drive objective)',
            'a fight when stealth fails: a sidearm, blows at close quarters, cover (kind "combat")',
            'a set-piece on a clock: the floor tilting and the water rising (rules.sinking)',
        ]),
        catalogue: CINEMATIC_CATALOGUE,
    }),
});

/* The longest line of dialogue a subtitle can hold on two lines. */
export const LINE_MAX = 280;
export const BEATS_MAX = 60;
export const SCENES_PER_SLOT_MAX = 4;

/*
 * Names that belong to other people's games. Not a complete list -- no list
 * could be -- but the obvious ones a request for "a Splinter Cell-style game"
 * would otherwise drag straight into the story. A match is refused, not
 * rewritten, so the agent is asked again rather than silently edited.
 * Only names that mean the franchise: "thief", "hitman", "Mario" or
 * "Garrett" are ordinary words and names, and refusing a story about a thief
 * or a hitman would be this program being wrong, not careful. ("hitman" was
 * on this list once; it refused every story with a contract killer in it.)
 */
export const FORBIDDEN_NAMES = Object.freeze([
    'splinter cell', 'sam fisher', 'third echelon', 'fourth echelon',
    'metal gear', 'solid snake', 'foxhound', 'agent 47',
    'dishonored', 'corvo attano', 'assassin\'s creed', 'ezio auditore',
    'tenchu', 'deus ex', 'adam jensen', 'mission impossible', 'ethan hunt',
    'james bond', '007', 'jason bourne', 'ubisoft', 'konami', 'nintendo',
    'playstation', 'xbox', 'zelda',
]);

/* A franchise name that is also the start of an ordinary phrase. */
const FORBIDDEN_UNLESS_FOLLOWED_BY = Object.freeze({ 'deus ex': 'machina' });

const ACT_NAMES = ['Act I — The setup', 'Act II — The turn', 'Act III — The reckoning'];
/* A long story -- sixteen chapters or more -- gets a journey between the turn
 * and the reckoning: the story leaves home and comes back. */
const LONG_ACT_NAMES = ['Act I — The setup', 'Act II — The turn', 'Act III — The journey', 'Act IV — The reckoning'];
export const LONG_STORY_MISSIONS = 16;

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
    const t = Object.hasOwn(STORY_TEMPLATES, template) ? STORY_TEMPLATES[template] : null;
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
 *
 * `hours` is PLAY time: missions fill it. A cinematic story's cutscenes come
 * on top, so "five hours" of cinematic story is five hours of play plus about
 * three minutes of story per mission -- which is what a player means by a
 * five-hour game, and is said in the summary rather than hidden in it.
 */
export function storyShape({ hours, template = DEFAULT_STORY_TEMPLATE } = {}) {
    const h = clampHours(hours);
    const t = templateFor(template);
    const missions = Math.min(STORY_MAX_MISSIONS, Math.max(1, Math.round((h * 60) / t.minutesPerMission)));

    let counts;
    if (missions === 1) counts = [1];
    else if (missions === 2) counts = [1, 1];
    else if (missions >= LONG_STORY_MISSIONS) {
        const first = Math.round(missions * 0.3);
        const second = Math.round(missions * 0.28);
        const third = Math.round(missions * 0.24);
        counts = [first, second, third, missions - first - second - third];
    } else {
        const first = Math.max(1, Math.round(missions * 0.25));
        const last = Math.max(1, Math.round(missions * 0.2));
        counts = [first, missions - first - last, last];
        if (counts[1] < 1) counts = [first, 1, missions - first - 1];
    }
    const actNames = counts.length === 1 ? ['One night'] : counts.length === 2 ? [ACT_NAMES[0], ACT_NAMES[2]]
        : counts.length === 4 ? LONG_ACT_NAMES : ACT_NAMES;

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

    const storyMinutes = missions * t.cutsceneMinutes + (t.cutsceneMinutes > 0 ? 2 * t.cutsceneMinutes : 0);
    const totalMinutes = missions * t.minutesPerMission + storyMinutes;
    const cinematic = Boolean(t.catalogue);
    return {
        template,
        label: t.label,
        hours: h,
        minutesPerMission: t.minutesPerMission,
        cutsceneMinutes: t.cutsceneMinutes,
        storyMinutes,
        totalMinutes,
        cinematic,
        missions,
        acts,
        schedule,
        sessions: missions,
        summary: `${missions} mission${missions === 1 ? '' : 's'} in ${acts.length} act${acts.length === 1 ? '' : 's'}, `
            + `about ${t.minutesPerMission} minutes each`
            + (cinematic ? `, plus about ${storyMinutes} minutes of cutscenes (${formatMinutes(totalMinutes)} in all)` : '')
            + ', built one mission per session',
    };
}

function formatMinutes(minutes) {
    const h = Math.floor(minutes / 60);
    const m = Math.round(minutes - h * 60);
    if (h === 0) return `${m} min`;
    return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** The part of the brief that describes cutscenes, for a cinematic template. */
function cutsceneBrief(catalogue) {
    const list = (o) => Object.keys(o).join(', ');
    return [
        '',
        'This is a CINEMATIC story: it is told in cutscenes, so it needs real scenes, real',
        'dialogue and an emotional spine, not only missions. Add these keys as well:',
        '',
        '  "arc"       {"bond", "wound", "turn", "cost"} -- one sentence each:',
        '              bond: the relationship the story is really about;',
        '              wound: what is lost, and in which mission;',
        '              turn: the midpoint reversal; cost: what winning costs.',
        '  "prologue"  [scene, ...] before mission 1; "epilogue" [scene, ...] after the last.',
        '  each mission also gets "cutscenes": {"intro": [scene, ...], "outro": [scene, ...]}',
        `              (1 to ${SCENES_PER_SLOT_MAX} scenes each; about three minutes of story per mission).`,
        '',
        '  A scene is {"stage", "time", "weather", "cast", "beats"} and optionally "outfit":',
        `    stage    one of: ${list(catalogue.stages)}`,
        '    time     the on-screen strap, e.g. "Calder harbour · 01:40"',
        `    weather  one of: ${catalogue.weather.join(', ')}`,
        '    "if"     (optional) a flag, or "!flag": the scene plays only on that path',
        '    cast     the names of everyone on screen (from the people above)',
        '    beats    in order, each {"who", "line", "do", "shot"} and optionally "radio", "hold":',
        '             who: a name from cast, or "caption" for on-screen text;',
        '             radio: true when the line is heard over a radio or phone (who need not be on screen);',
        '             hold: seconds to stay on a silent beat (up to 20);',
        `             line: what they say, one line, at most ${LINE_MAX} characters (null for a silent beat);`,
        `             do: one of ${catalogue.actions.join(', ')};`,
        `             shot: one of ${catalogue.shots.join(', ')} (auto lets the engine direct it).`,
        '',
        '  Every person gets a "look" -- who they look like on screen -- from:',
        ...Object.entries(catalogue.looks).map(([k, v]) => `    ${k}: ${v}`),
        '  The protagonist has two: "look" for missions and "civilian" for everything else.',
        '  Indoors (apartment, safehouse, corridor) and at the cemetery he is in "civilian"',
        '  unless the scene says "outfit": "mission"; anywhere else the reverse.',
        '',
        '  Every person also gets a "voice": one sentence a casting director could cast from --',
        '  age, accent, pitch, manner (\"a man in his forties, a low tired northern voice\").',
        '  Every line is VOICED from it, so write lines people can say out loud.',
        '  A line may carry "mood" (one of ' + catalogue.moods.join(', ') + ') when the action alone',
        '  does not say how it is spoken.',
        '',
        '  CHOICES. A beat {"who": "choice", "line": "<what the player is looking at>",',
        '  "options": [{"text": "<what Tomas says>", "set": "<flag>"}, {...}]} stops the film and',
        '  asks. Two options, each setting its own flag (lower_case_with_underscores). Any later',
        '  scene or beat may carry "if": "<flag>" or "if": "!<flag>" to play only on that path.',
        '  Use one flag per condition. Three or four choices in a long story; one decides the ending.',
        '',
        '  Each mission may say what KIND of chapter it is: "stealth" (the default), "hub" (walk',
        '  and talk, no enemies), "chase", "combat" or "set-piece". A hub mission adds',
        '  "talks": {"<id>": [scene, ...]} -- one conversation per person to find, on stage',
        '  "mission"; a conversation may hold a choice.',
        '',
        'Write it like a film, not a summary: people talk past each other, the important',
        'thing is often not said, and a quiet scene earns the loud one. Show the bond before',
        'you break it. Nobody is killed on screen; loss can happen off it.',
    ];
}

/** The brief for the one agent session that writes story.json. */
export function storyInstructions({ premise, shape }) {
    const p = String(premise ?? '').trim();
    if (p === '') throw new StoryError('a story needs a premise -- a sentence or two about what it is');
    if (p.length > PREMISE_MAX) throw new StoryError(`a premise is at most ${PREMISE_MAX} characters`);
    const t = templateFor(shape.template);
    const rows = shape.schedule.map((s) => `  ${s.n}. act ${s.act}`
        + `${s.introduces ? `, introduces ${s.introduces}` : ', combines what came before'}`
        + `, at most ${s.maxAlarms} alarm${s.maxAlarms === 1 ? '' : 's'}`).join('\n');
    return [
        `Plan a ${shape.label.toLowerCase()} story of about ${shape.hours} hours of play from this premise:`,
        '',
        `    ${oneLine(p)}`,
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
        ...(t.catalogue ? cutsceneBrief(t.catalogue) : []),
        '',
        'Rules that matter:',
        '- Every name, place, organisation and title is ORIGINAL. Do not use or echo the',
        '  characters, names, organisations or titles of any existing game, film or book --',
        '  a request "like" another work means its feel, never its names.',
        '- Non-lethal: the operative knocks people out; nobody is killed on screen.',
        '- Each mission\'s objective must be something the template can do: copy data from a',
        '  terminal, take an item, take down a named person, '
        + (t.catalogue ? 'tail a named person, escape on a clock, ' : '') + 'and leave by an exit.',
        '- Every title, name and line is ONE line of plain text: no line breaks, no markdown.',
        '- Escalate. The last mission resolves the antagonist\'s story.',
        '- Write nothing except the JSON file. Call done() with one sentence about the story.',
    ].join('\n');
}

function words(value) {
    return typeof value === 'string' ? value.trim() : '';
}

/*
 * Model text goes into STORY.md and PLAN.md, and PLAN.md is what `forge
 * studio` trusts to find its milestones: a title with a line break and a
 * "### M9 —" after it would ADD a milestone nobody planned. So every string
 * from story.json is folded onto one line before it is written anywhere, and
 * a title or name that needed folding is refused outright.
 */
export function oneLine(value) {
    return String(value ?? '').replace(/[\r\n\u2028\u2029]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

/** One line, ending in exactly one full stop (model text often has its own). */
function sentence(value) {
    const s = oneLine(value);
    return /[.!?…]$/.test(s) ? s : `${s}.`;
}

function multiLine(value) {
    return typeof value === 'string' && /[\r\n\u2028\u2029]/.test(value);
}

function person(p) {
    return p && typeof p === 'object' && !Array.isArray(p) ? p : null;
}

/** Everyone a scene may name: the three leads and the cast. */
function peopleOf(story) {
    const names = new Map();
    for (const key of ['protagonist', 'handler', 'antagonist']) {
        const p = person(story[key]);
        if (p && words(p.name)) names.set(words(p.name), p);
    }
    for (const c of Array.isArray(story.cast) ? story.cast : []) {
        if (person(c) && words(c.name)) names.set(words(c.name), c);
    }
    return names;
}

function validateScene(scene, where, people, catalogue, problems) {
    if (!scene || typeof scene !== 'object' || Array.isArray(scene)) {
        problems.push(`${where} is not a scene object`);
        return;
    }
    if (!Object.hasOwn(catalogue.stages, scene.stage)) {
        problems.push(`${where} is set on stage "${scene.stage}", which the engine cannot build`);
    }
    if (scene.weather !== undefined && !catalogue.weather.includes(scene.weather)) {
        problems.push(`${where} has weather "${scene.weather}"`);
    }
    if (scene.outfit !== undefined && !['mission', 'civilian'].includes(scene.outfit)) {
        problems.push(`${where} has outfit "${scene.outfit}"; it is "mission" or "civilian"`);
    }
    const cast = Array.isArray(scene.cast) ? scene.cast.map(words) : [];
    for (const name of cast) {
        if (!people.has(name)) problems.push(`${where} puts "${name}" on screen, who is not one of the people`);
    }
    if (!Array.isArray(scene.beats) || scene.beats.length === 0 || scene.beats.length > BEATS_MAX) {
        problems.push(`${where} needs 1 to ${BEATS_MAX} beats`);
        return;
    }
    checkCondition(scene.if, where, problems);
    scene.beats.forEach((b, i) => {
        const at = `${where} beat ${i + 1}`;
        if (!b || typeof b !== 'object') { problems.push(`${at} is not an object`); return; }
        const who = words(b.who);
        checkCondition(b.if, at, problems);
        if (b.mood !== undefined && !catalogue.moods.includes(b.mood)) problems.push(`${at} has mood "${b.mood}"`);
        if (who === 'choice') {
            validateChoice(b, at, problems);
            return;
        }
        if (b.radio === true) {
            /* A voice on the radio or the phone: heard, not seen, so it need
             * not be in the scene -- but it must still be one of the people. */
            if (!people.has(who)) problems.push(`${at}: "${b.who}" is on the radio but is not one of the people`);
        } else if (who !== 'caption' && !cast.includes(who)) {
            problems.push(`${at}: "${b.who}" speaks but is not in the scene's cast`);
        }
        if (b.hold !== undefined && !(Number.isFinite(b.hold) && b.hold > 0 && b.hold <= 20)) {
            problems.push(`${at} holds for ${b.hold}; a hold is 0 to 20 seconds`);
        }
        if (b.line !== null && b.line !== undefined) {
            if (typeof b.line !== 'string' || words(b.line) === '') problems.push(`${at} has an empty line`);
            else if (multiLine(b.line)) problems.push(`${at} has a line break in its line`);
            else if (b.line.length > LINE_MAX) problems.push(`${at} is ${b.line.length} characters; a line is at most ${LINE_MAX}`);
        } else if (who === 'caption') {
            problems.push(`${at} is a caption with no text`);
        }
        if (b.do !== undefined && !catalogue.actions.includes(b.do)) problems.push(`${at} does "${b.do}", which is not an action`);
        if (b.shot !== undefined && !catalogue.shots.includes(b.shot)) problems.push(`${at} asks for shot "${b.shot}"`);
    });
}

const FLAG = /^[a-z][a-z0-9_]{0,31}$/;

/* Conditions are collected while checking and matched to the flags choices
 * set once the whole story has been read (validateCinematic). */
let conditionsSeen = null;

function checkCondition(cond, where, problems) {
    if (cond === undefined) return;
    const all = Array.isArray(cond) ? cond : [cond];
    for (const c of all) {
        const flag = typeof c === 'string' ? c.replace(/^!/, '') : '';
        if (!FLAG.test(flag)) problems.push(`${where} has the condition "${c}"; a condition is a flag or "!flag"`);
        else if (conditionsSeen) conditionsSeen.push([flag, where]);
    }
}

let flagsSet = null;

function validateChoice(b, at, problems) {
    const options = Array.isArray(b.options) ? b.options : [];
    if (options.length < 2 || options.length > 4) problems.push(`${at} is a choice with ${options.length} options; a choice has 2 to 4`);
    if (b.line !== undefined && b.line !== null && (typeof b.line !== 'string' || multiLine(b.line))) problems.push(`${at}: a choice's question is one line`);
    options.forEach((o, j) => {
        const text = o?.text;
        if (typeof text !== 'string' || words(text) === '' || multiLine(text) || text.length > 160) {
            problems.push(`${at} option ${j + 1} needs a one-line "text" of at most 160 characters`);
        }
        if (o?.set !== undefined) {
            if (typeof o.set !== 'string' || !FLAG.test(o.set)) problems.push(`${at} option ${j + 1} sets "${o.set}", which is not a flag name`);
            else if (flagsSet) flagsSet.add(o.set);
        }
    });
}

function validateScenes(list, where, people, catalogue, problems) {
    if (!Array.isArray(list) || list.length === 0 || list.length > SCENES_PER_SLOT_MAX) {
        problems.push(`${where} must be a list of 1 to ${SCENES_PER_SLOT_MAX} scenes`);
        return;
    }
    list.forEach((scene, i) => validateScene(scene, `${where} scene ${i + 1}`, people, catalogue, problems));
}

/** Checks story.json. Returns a list of problems, empty when it is usable. */
export function validateStory(story, shape) {
    const problems = [];
    if (!story || typeof story !== 'object' || Array.isArray(story)) {
        return ['story.json is not a JSON object'];
    }
    const t = templateFor(shape.template ?? DEFAULT_STORY_TEMPLATE);
    for (const key of ['title', 'logline']) {
        if (words(story[key]) === '') problems.push(`"${key}" is missing or empty`);
        else if (multiLine(story[key])) problems.push(`"${key}" has a line break in it`);
    }
    for (const key of ['protagonist', 'handler', 'antagonist']) {
        const p = person(story[key]);
        if (!p || words(p.name) === '') problems.push(`"${key}" needs a name`);
        else if (multiLine(p.name)) problems.push(`"${key}" has a line break in its name`);
    }
    if (story.cast !== undefined) {
        if (!Array.isArray(story.cast)) problems.push('"cast" must be a list');
        else {
            story.cast.forEach((c, i) => {
                if (!person(c) || words(c.name) === '') problems.push(`cast member ${i + 1} needs a name`);
                else if (multiLine(c.name)) problems.push(`cast member ${i + 1} has a line break in their name`);
            });
        }
    }
    if (!Array.isArray(story.acts) || story.acts.length !== shape.acts.length) {
        problems.push(`"acts" must have ${shape.acts.length} entr${shape.acts.length === 1 ? 'y' : 'ies'}`);
    } else {
        story.acts.forEach((a, i) => {
            if (words(a?.summary) === '') problems.push(`act ${i + 1} has no summary`);
        });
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
            if (multiLine(m?.title)) problems.push(`mission ${i + 1}'s title has a line break in it`);
            if (m?.twist !== undefined && m?.twist !== null && typeof m.twist !== 'string') {
                problems.push(`mission ${i + 1}'s twist must be a sentence or null`);
            }
            const title = words(m?.title).toLowerCase();
            if (title && titles.has(title)) problems.push(`two missions are called "${m.title}"`);
            titles.add(title);
        });
    }
    if (t.catalogue) validateCinematic(story, shape, t.catalogue, problems);
    const text = JSON.stringify(story).toLowerCase();
    for (const name of FORBIDDEN_NAMES) {
        const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const unless = FORBIDDEN_UNLESS_FOLLOWED_BY[name];
        const tail = unless ? `(?!\\s+${unless})` : '';
        const pattern = new RegExp(`(^|[^a-z0-9])${escaped}${tail}([^a-z0-9]|$)`);
        if (pattern.test(text)) problems.push(`uses "${name}", which belongs to somebody else's work`);
    }
    return problems;
}

function validateCinematic(story, shape, catalogue, problems) {
    const arc = person(story.arc);
    for (const key of ['bond', 'wound', 'turn', 'cost']) {
        if (!arc || words(arc[key]) === '') problems.push(`"arc" needs a "${key}"`);
    }
    const people = peopleOf(story);
    for (const [name, p] of people) {
        if (!Object.hasOwn(catalogue.looks, p.look)) problems.push(`${name} needs a "look" from the catalogue`);
    }
    const hero = person(story.protagonist);
    if (hero && !Object.hasOwn(catalogue.looks, hero.civilian)) {
        problems.push('the protagonist needs a "civilian" look from the catalogue');
    }
    for (const [name, p] of people) {
        if (p.voice !== undefined && (typeof p.voice !== 'string' || multiLine(p.voice) || p.voice.length > 300)) {
            problems.push(`${name}'s "voice" is one line of at most 300 characters`);
        }
    }
    conditionsSeen = [];
    flagsSet = new Set();
    try {
        validateScenes(story.prologue, 'the prologue', people, catalogue, problems);
        validateScenes(story.epilogue, 'the epilogue', people, catalogue, problems);
        (Array.isArray(story.missions) ? story.missions : []).forEach((m, i) => {
            if (m?.kind !== undefined && !MISSION_KINDS.includes(m.kind)) {
                problems.push(`mission ${i + 1} is of kind "${m.kind}"; it is one of ${MISSION_KINDS.join(', ')}`);
            }
            const c = person(m?.cutscenes);
            if (!c) { problems.push(`mission ${i + 1} has no "cutscenes"`); return; }
            validateScenes(c.intro, `mission ${i + 1} intro`, people, catalogue, problems);
            validateScenes(c.outro, `mission ${i + 1} outro`, people, catalogue, problems);
            if (m.talks !== undefined) {
                const talks = person(m.talks);
                if (!talks) problems.push(`mission ${i + 1}'s "talks" is an object of conversations`);
                else {
                    for (const [id, scenes] of Object.entries(talks)) {
                        if (!FLAG.test(id)) problems.push(`mission ${i + 1} has a conversation called "${id}"`);
                        validateScenes(scenes, `mission ${i + 1} conversation "${id}"`, people, catalogue, problems);
                    }
                }
            }
        });
        for (const [flag, where] of conditionsSeen) {
            if (!flagsSet.has(flag)) problems.push(`${where} depends on "${flag}", which no choice ever sets`);
        }
    } finally {
        conditionsSeen = null;
        flagsSet = null;
    }
    void shape;
}

export const MISSION_KINDS = Object.freeze(['stealth', 'hub', 'chase', 'combat', 'set-piece']);

export function missionSlug(title) {
    return String(title).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'mission';
}

/** missions/m03-the-glass-floor.json */
export function missionFile(n, title) {
    return `m${String(n).padStart(2, '0')}-${missionSlug(title)}.json`;
}

function countLines(scenes) {
    let n = 0;
    for (const scene of Array.isArray(scenes) ? scenes : []) {
        for (const b of scene.beats ?? []) if (typeof b.line === 'string') n += 1;
    }
    return n;
}

function sceneSummary(scenes) {
    return (Array.isArray(scenes) ? scenes : []).map((s) => `${oneLine(s.time) || s.stage} (${s.stage}, ${(s.beats ?? []).length} beats)`).join('; ');
}

/** STORY.md: the story bible, for people. */
export function storyBible(story, shape) {
    const lines = [
        `# ${oneLine(story.title)}`,
        '',
        `*${oneLine(story.logline)}*`,
        '',
        `A ${shape.label.toLowerCase()} story of about ${shape.hours} hours of play: ${shape.summary}.`,
        '',
    ];
    if (story.arc) {
        lines.push('## The heart of it', '',
            `- **Bond:** ${oneLine(story.arc.bond)}`,
            `- **Wound:** ${oneLine(story.arc.wound)}`,
            `- **Turn:** ${oneLine(story.arc.turn)}`,
            `- **Cost:** ${oneLine(story.arc.cost)}`, '');
    }
    const who = (p, fallback) => `${words(p.role) ? oneLine(p.role) : fallback}`;
    lines.push('## People', '',
        `- **${oneLine(story.protagonist.name)}** — ${who(story.protagonist, 'the operative')}${story.protagonist.want ? `. Wants: ${oneLine(story.protagonist.want)}` : ''}`,
        `- **${oneLine(story.handler.name)}** — ${who(story.handler, 'the handler')} (the voice on the radio)`,
        `- **${oneLine(story.antagonist.name)}** — ${who(story.antagonist, 'the antagonist')}${story.antagonist.motive ? `. Motive: ${oneLine(story.antagonist.motive)}` : ''}`,
        ...(Array.isArray(story.cast) ? story.cast : []).map((c) => `- **${oneLine(c.name)}** — ${oneLine(c.role) || 'cast'}`),
        '');
    if (story.prologue) lines.push('## Prologue', '', sceneSummary(story.prologue), '');
    shape.acts.forEach((act, i) => {
        lines.push(`## ${act.name}`, '', oneLine(story.acts?.[i]?.summary), '');
        for (let n = act.from; n <= act.to; n += 1) {
            const m = story.missions[n - 1];
            const s = shape.schedule[n - 1];
            lines.push(`### ${n}. ${oneLine(m.title)}`, '', `*${oneLine(m.setting)}*`, '', oneLine(m.synopsis), '',
                `- **Objective:** ${oneLine(m.objective)}`,
                `- **New in this mission:** ${s.introduces ?? 'everything so far, combined'}`);
            if (typeof m.twist === 'string' && words(m.twist)) lines.push(`- **Twist:** ${oneLine(m.twist)}`);
            if (m.cutscenes) {
                lines.push(`- **Before:** ${sceneSummary(m.cutscenes.intro)}`, `- **After:** ${sceneSummary(m.cutscenes.outro)}`);
            }
            lines.push('');
        }
    });
    if (story.epilogue) lines.push('## Epilogue', '', sceneSummary(story.epilogue), '');
    return `${lines.join('\n').trimEnd()}\n`;
}

/** PLAN.md: one milestone per mission, in the shape forge/plan.js reads. */
export function storyPlan(story, shape) {
    const t = templateFor(shape.template);
    const lines = [
        `# ${oneLine(story.title)}`,
        '',
        '## Goal',
        '',
        `${oneLine(story.logline)} A ${shape.label.toLowerCase()} campaign of about ${shape.hours} hours of play — `
        + `${shape.summary}. The story is in ${BIBLE_FILE}; the mission format is in README.md.`,
        '',
        '## Milestones',
        '',
    ];
    story.missions.forEach((m, i) => {
        const n = i + 1;
        const s = shape.schedule[i];
        const file = missionFile(n, m.title);
        const twist = typeof m.twist === 'string' && words(m.twist) ? oneLine(m.twist).replace(/[.!?…]+$/, '') : '';
        lines.push(
            `### M${n} — ${oneLine(m.title)}`,
            '',
            `${sentence(m.setting)} ${sentence(m.synopsis)}`,
            '',
            `- Objective: ${sentence(m.objective)}`,
            `- Introduce: ${s.introduces ?? 'nothing new -- combine everything so far'}.`,
            `- About ${s.guards} guards, ${s.cameras} camera${s.cameras === 1 ? '' : 's'}, `
            + `\`rules.max_alarms\` ${s.maxAlarms}, ~${s.minutes} minutes to play.`,
            `- Briefing and radio lines in the voices of ${oneLine(story.handler.name)} and ${oneLine(story.protagonist.name)}`
            + (twist ? `; land the twist: ${twist}` : '') + '.',
            ...(m.cutscenes
                ? [`- Cutscenes: copy mission ${n}'s "cutscenes" from ${STORY_FILE} into the mission file unchanged `
                    + `(${countLines(m.cutscenes.intro) + countLines(m.cutscenes.outro)} lines of dialogue).`]
                : []),
            n === 1
                ? '- Replace the sample missions: missions/campaign.json lists only this story\'s missions, starting with this one.'
                : `- Append it to missions/campaign.json after ${missionFile(n - 1, story.missions[i - 1].title)}.`,
            '',
            `**Acceptance:** missions/${file} exists and is listed in missions/campaign.json, `
            + 'and `godot --headless --path . --script res://tests/selftest.gd` passes -- which '
            + 'proves every objective and guard route can be reached and the mission runs. '
            + '(In a studio session, `run_playtest` runs exactly this.)',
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

/** The agent budget for planning a story with this template, in US dollars. */
export function storyBudget(template = 'stealth') {
    return templateFor(template).maxUsd;
}

/**
 * Copy the template into `outDir`, run one agent session that writes
 * story.json, check it, and write STORY.md and PLAN.md beside it.
 *
 * `runAgent({ cwd, instructions })` is injected so tests can stand in for the
 * model; the CLI passes one built on runClaudeViaSdk.
 */
export async function planStory({ premise, hours, template = DEFAULT_STORY_TEMPLATE, outDir, repoRoot, runAgent, attempts = 2, say = () => {} }) {
    const shape = storyShape({ hours, template });
    const instructions = storyInstructions({ premise, shape });
    if (!outDir) throw new StoryError('planStory needs an output directory');
    if (existsSync(join(outDir, PLAN_FILE))) {
        throw new StoryError(`${outDir} already has a ${PLAN_FILE}; story mode will not overwrite a plan`);
    }
    /* The template is COPIED in, file over file: into a folder that already
     * holds a project that would silently replace its missions and scripts. */
    if (existsSync(outDir) && readdirSync(outDir).length > 0) {
        throw new StoryError(`${outDir} is not empty; story mode plans into a new folder so nothing of yours is overwritten`);
    }
    if (typeof runAgent !== 'function') throw new StoryError('planStory needs a runAgent function');

    const source = join(repoRoot, templateFor(template).dir);
    mkdirSync(outDir, { recursive: true });
    cpSync(source, outDir, {
        recursive: true,
        filter: (src) => !/[\\/](\.godot|build|assets[\\/]rocketbox)([\\/]|$)/.test(src.slice(source.length)),
    });
    say(`story: ${shape.summary}`);

    let problems = [];
    let story = null;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
        const brief = attempt === 1
            ? instructions
            : `${instructions}\n\nYour last ${STORY_FILE} was refused:\n${problems.map((p) => `- ${p}`).join('\n')}\nWrite it again with those fixed.`;
        const path = join(outDir, STORY_FILE);
        /* A refused file left in place would be re-read if the retry wrote
         * nothing, and refused again for the old reasons; clear it so the
         * retry is judged on what it actually wrote. */
        if (attempt > 1 && existsSync(path)) writeFileSync(path, '');
        const reply = await runAgent({ cwd: outDir, instructions: brief });
        if (reply && reply.ok === false) {
            throw new StoryError('the story agent did not finish');
        }
        if (!existsSync(path) || readFileSync(path, 'utf8').trim() === '') {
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
        throw new StoryError(`the story could not be planned: ${problems.slice(0, 12).join('; ')}`
            + (problems.length > 12 ? ` (and ${problems.length - 12} more)` : ''));
    }

    writeFileSync(join(outDir, BIBLE_FILE), storyBible(story, shape));
    writeFileSync(join(outDir, PLAN_FILE), storyPlan(story, shape));
    say(`story: wrote ${BIBLE_FILE} and ${PLAN_FILE} (${shape.missions} milestones)`);
    return { story, shape, files: [STORY_FILE, BIBLE_FILE, PLAN_FILE] };
}
