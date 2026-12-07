/*
 * godot-template.test.js -- the settings a Godot build depends on, pinned
 * where the host can see them, for EVERY template under templates-godot/.
 * None of these fail loudly when changed: a threaded or Forward+-only web
 * export builds fine and then shows a blank page in a browser, a dropped
 * self-test hook exports an unplayed game, a preset that stops excluding
 * tests/ ships the test inside every game, a Mac build without ETC2/ASTC
 * refuses to export only at release time, and a mission JSON with a ragged
 * map only fails inside Godot -- which CI's fast jobs never start.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = (p) => fileURLToPath(new URL(`../../${p}`, import.meta.url));
const read = (p) => readFileSync(root(p), 'utf8');

const TEMPLATES = readdirSync(root('templates-godot'))
    .filter((name) => existsSync(root(`templates-godot/${name}/project.godot`)))
    .map((name) => `templates-godot/${name}`);

test('there are Godot templates to check', () => {
    assert.ok(TEMPLATES.includes('templates-godot/top-down'));
    assert.ok(TEMPLATES.includes('templates-godot/stealth'));
});

for (const TEMPLATE of TEMPLATES) {
    /* A template is a browser game unless its project.godot says, in so many
     * words, that it is DESKTOP ONLY -- the cinematic one is, because 2K-
     * textured motion-captured people are too heavy for a page. Saying so is
     * the only way out of the web checks, so the web build cannot be dropped
     * by accident. */
    const desktopOnly = /DESKTOP ONLY/.test(read(`${TEMPLATE}/project.godot`));

    test(`${TEMPLATE}: is a browser game, or says it is desktop-only and has no Web preset`, () => {
        const preset = read(`${TEMPLATE}/export_presets.cfg`);
        assert.equal(/^platform="Web"$/m.test(preset), !desktopOnly);
        if (desktopOnly) assert.match(preset, /^platform="Linux"$/m, 'a desktop-only game still exports for desktops');
    });

    test(`${TEMPLATE}: the web preset keeps threads off and tests/ out of the build`, { skip: desktopOnly }, () => {
        const preset = read(`${TEMPLATE}/export_presets.cfg`);
        assert.match(preset, /^platform="Web"$/m);
        assert.match(preset, /^variant\/thread_support=false$/m);
        for (const exclude of preset.matchAll(/^exclude_filter="([^"]*)"$/gm)) {
            assert.ok(exclude[1].split(',').includes('tests/*'), 'every preset excludes tests/*');
        }
    });

    test(`${TEMPLATE}: the browser gets the Compatibility renderer`, { skip: desktopOnly }, () => {
        const project = read(`${TEMPLATE}/project.godot`);
        const web = /^renderer\/rendering_method\.web="gl_compatibility"$/m.test(project);
        const all = /^renderer\/rendering_method="gl_compatibility"$/m.test(project);
        assert.ok(web || all, 'either the whole project or its web override uses gl_compatibility');
        assert.match(project, /^run\/main_scene="res:\/\/main\.tscn"$/m);
    });

    test(`${TEMPLATE}: ships a self-test that collects engine errors and exits non-zero on failure`, () => {
        const selftest = read(`${TEMPLATE}/tests/selftest.gd`);
        assert.match(selftest, /^extends SceneTree$/m);
        assert.match(selftest, /OS\.add_logger\(/, 'engine and _draw errors are collected');
        assert.match(selftest, /quit\(0 if failures\.is_empty\(\) else 1\)/, 'a failure exits non-zero');
    });

    test(`${TEMPLATE}: announces it is running, for a browser boot gate`, () => {
        const scripts = [`${TEMPLATE}/main.gd`, `${TEMPLATE}/scripts/game.gd`].filter((p) => existsSync(root(p)));
        assert.ok(scripts.some((p) => /print\("quovel: ready"\)/.test(read(p))));
    });

    test(`${TEMPLATE}: desktop presets carry the settings that otherwise fail only at export`, () => {
        const preset = read(`${TEMPLATE}/export_presets.cfg`);
        const project = read(`${TEMPLATE}/project.godot`);
        if (/^platform="Windows Desktop"$/m.test(preset)) {
            assert.match(preset, /^application\/modify_resources=false$/m, 'no rcedit in the build box, so resources are not rewritten');
        }
        if (/^platform="macOS"$/m.test(preset)) {
            assert.match(project, /^textures\/vram_compression\/import_etc2_astc=true$/m, 'a universal Mac build needs ETC2/ASTC');
        }
        for (const path of preset.matchAll(/^export_path="([^"]*)"$/gm)) {
            assert.ok(path[1].startsWith('build/'), `exports go under build/ (gitignored): ${path[1]}`);
        }
    });

    /*
     * Every [preset.N] is followed by ITS OWN [preset.N.options]. Godot pairs
     * them by number, so an off-by-one -- what removing a Web preset.0 and
     * renumbering only the headers left in the cinematic template -- silently
     * hands each platform the NEXT platform's options: Windows got Linux's,
     * the Mac got Windows', and the Mac's own bundle id and signing went
     * nowhere. Nothing fails; the build is just wrong.
     */
    test(`${TEMPLATE}: each export preset's options carry its own number`, () => {
        const preset = read(`${TEMPLATE}/export_presets.cfg`);
        const headers = [...preset.matchAll(/^\[preset\.(\d+)(\.options)?\]$/gm)].map((m) => m[0]);
        for (let i = 0; i < headers.length; i += 2) {
            const n = headers[i].match(/\d+/)[0];
            assert.equal(headers[i], `[preset.${n}]`, `section ${i} is a preset`);
            assert.equal(headers[i + 1], `[preset.${n}.options]`, `[preset.${n}] is followed by its own options`);
        }
    });

    /* A "... Demo" preset is the same platform with the "demo" feature tag,
     * which is what makes the game honour campaign.json's "demo" block. */
    test(`${TEMPLATE}: a Demo preset is its platform's twin, tagged demo`, () => {
        const preset = read(`${TEMPLATE}/export_presets.cfg`);
        const sections = preset.split(/^(?=\[preset\.\d+\]$)/m).filter((x) => x.startsWith('[preset.'));
        const named = new Map(sections.map((x) => [x.match(/^name="([^"]*)"$/m)[1], x]));
        for (const [name, body] of named) {
            if (!name.endsWith(' Demo')) continue;
            const base = named.get(name.slice(0, -' Demo'.length));
            assert.ok(base, `${name} has a full-game twin`);
            assert.match(body, /^custom_features="demo"$/m, `${name} carries the demo tag`);
            assert.equal(body.match(/^platform="([^"]*)"$/m)[1], base.match(/^platform="([^"]*)"$/m)[1]);
            assert.doesNotMatch(base, /^custom_features="demo"$/m, `the full ${name.slice(0, -5)} build is not a demo`);
        }
    });
}

test('build-godot.sh plays the self-test before it exports, and clears old builds first', () => {
    const script = read('toolchain/build-godot.sh');
    const clear = script.indexOf('rm -rf build');
    const selftest = script.indexOf('--script res://tests/selftest.gd');
    const exporting = script.indexOf('--export-release Web');
    assert.ok(clear > 0 && clear < selftest, 'a stale build/ cannot pass for a fresh one');
    assert.ok(selftest > 0, 'build-godot.sh runs tests/selftest.gd');
    assert.ok(exporting > selftest, 'the self-test runs BEFORE the export');
    assert.match(script, /set -e/, 'a failing self-test stops the export');
    assert.match(script, /check-godot-desktop\.py/, '--desktop builds are checked');
});

test('build-godot.sh --demo exports the Demo presets, and refuses a game with no demo block', () => {
    const script = read('toolchain/build-godot.sh');
    assert.match(script, /--demo\) demo=1/);
    assert.match(script, /--demo is a desktop build/, '--demo without --desktop is refused');
    assert.match(script, /no \\"demo\\" block in missions\/campaign\.json/, 'a game with no demo block is refused');
    assert.match(script, /--export-release "Linux\$QUOVEL_SUFFIX"/, 'the Demo twin is the preset exported');
    assert.match(script, /selftest\.gd -- --demo/, 'the demo cut is self-tested before it is exported');
});

test('the top-down self-test plays every ending', () => {
    const selftest = read('templates-godot/top-down/tests/selftest.gd');
    for (const ending of ['State.WON', 'State.GAME_OVER', 'State.PAUSED']) {
        assert.ok(selftest.includes(ending), `the self-test reaches ${ending}`);
    }
    assert.match(selftest, /_load_high_score\(\)/, 'the saved high score is read back');
});

// ------------------------------------------------------------------ stealth
const STEALTH = 'templates-godot/stealth';
const SOLID = new Set([...'#=c|T ']);

test('stealth: every art folder carries its licence, and CREDITS names it', () => {
    const credits = read(`${STEALTH}/assets/CREDITS.md`);
    for (const folder of readdirSync(root(`${STEALTH}/assets`))) {
        if (!statSync(root(`${STEALTH}/assets/${folder}`)).isDirectory()) continue;
        const files = readdirSync(root(`${STEALTH}/assets/${folder}`));
        assert.ok(files.some((f) => /^licen[cs]e/i.test(f)), `${folder} has a licence file`);
        assert.ok(credits.includes(`\`${folder}/\``), `CREDITS.md names ${folder}`);
    }
    assert.match(credits, /CC0/);
});

test('stealth: the campaign lists missions that exist, with unique ids', () => {
    const campaign = JSON.parse(read(`${STEALTH}/missions/campaign.json`));
    assert.ok(campaign.title && campaign.missions.length >= 1);
    const ids = new Set();
    for (const file of campaign.missions) {
        assert.ok(existsSync(root(`${STEALTH}/missions/${file}`)), `${file} exists`);
        const m = JSON.parse(read(`${STEALTH}/missions/${file}`));
        assert.ok(!ids.has(m.id), `mission id ${m.id} is unique`);
        ids.add(m.id);
    }
});

for (const file of existsSync(root(`${STEALTH}/missions`)) ? readdirSync(root(`${STEALTH}/missions`)) : []) {
    if (!file.endsWith('.json') || file === 'campaign.json') continue;
    test(`stealth: ${file} has a well-formed map and objectives`, () => {
        const m = JSON.parse(read(`${STEALTH}/missions/${file}`));
        for (const key of ['id', 'title', 'briefing', 'map', 'objectives']) {
            assert.ok(key in m, `has "${key}"`);
        }
        const width = m.map[0].length;
        m.map.forEach((row, i) => assert.equal(row.length, width, `row ${i} is ${width} wide`));
        const text = m.map.join('');
        assert.equal((text.match(/[Pp]/g) ?? []).length, 1, 'exactly one player start');
        assert.equal(m.objectives.filter((o) => o.type === 'extract').length, 1, 'exactly one extraction');
        const inside = ([c, r]) => r >= 0 && r < m.map.length && c >= 0 && c < width;
        const walkable = ([c, r]) => inside([c, r]) && !SOLID.has(m.map[r][c]);
        for (const o of m.objectives) {
            assert.ok(['hack', 'collect', 'extract', 'knockout'].includes(o.type), `objective ${o.id} has a known type`);
            if (o.cell) assert.ok(walkable(o.cell), `objective ${o.id} stands on a walkable cell`);
            if (o.type === 'knockout') {
                assert.ok((m.guards ?? []).some((g) => g.name === o.target), `knockout target ${o.target} is a guard`);
            }
        }
        for (const g of m.guards ?? []) {
            for (const p of g.route) assert.ok(walkable(p), `guard ${g.name} route point ${p} is walkable`);
        }
        for (const kind of ['lights', 'cameras', 'pickups']) {
            for (const e of m[kind] ?? []) assert.ok(inside(e.cell), `${kind} at ${e.cell} is inside the map`);
        }
    });
}
