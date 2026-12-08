/*
 * check-godot-safety.test.js -- a Godot game that can reach outside itself is
 * refused before it is exported (Prompt 55). Each refusal is shown on a tiny
 * project; the shipped templates and Slack Water are shown to pass.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SCRIPT = 'scripts/check-godot-safety.py';

function run(dir) {
    const r = spawnSync('python3', [SCRIPT, dir], { encoding: 'utf8' });
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

function project(files) {
    const dir = mkdtempSync(join(tmpdir(), 'quovel-safety-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(join(dir, 'project.godot'), 'config_version=5\n');
    for (const [name, text] of Object.entries(files)) {
        mkdirSync(join(dir, name, '..'), { recursive: true });
        writeFileSync(join(dir, name), text);
    }
    return dir;
}

const REFUSED = {
    'an HTTP request': 'var h := HTTPRequest.new()\n',
    'a raw socket': 'var s = StreamPeerTCP.new()\n',
    'a WebSocket': 'var ws := WebSocketPeer.new()\n',
    'running a program': 'OS.execute("sh", ["-c", "id"])\n',
    'opening a URL': 'OS.shell_open("https://example.com")\n',
    'the browser bridge': 'JavaScriptBridge.eval("document.cookie")\n',
    'evaluating an expression': 'var e := Expression.new()\n',
    'a class by name': 'var x = ClassDB.instantiate("HTTP" + "Request")\n',
    'a singleton by name': 'var j = Engine.get_singleton("JavaScriptBridge")\n',
    'a script from a string': 'var g := GDScript.new()\ng.source_code = "extends Node"\n',
    'a file outside the game': 'var f = FileAccess.open("/etc/passwd", FileAccess.READ)\n',
};

for (const [what, code] of Object.entries(REFUSED)) {
    test(`refused: ${what}`, () => {
        const dir = project({ 'scripts/game.gd': `extends Node\n\nfunc _ready() -> void:\n\t${code}` });
        const { code: exit, out } = run(dir);
        assert.equal(exit, 1, out);
        assert.match(out, /scripts\/game\.gd:\d+:/, 'the refusal names the file and line');
    });
}

test('refused: native code and C#', () => {
    for (const name of ['bin/lib.gdextension', 'bin/libgame.so', 'Main.cs']) {
        const dir = project({ [name]: 'x' });
        assert.equal(run(dir).code, 1, name);
    }
});

test('refused: a script embedded in a scene', () => {
    const dir = project({ 'main.tscn': '[sub_resource type="GDScript" id="1"]\nscript/source = "extends Node\nfunc _ready():\n\tOS.execute(\\"id\\", [])\n"\n' });
    assert.equal(run(dir).code, 1);
});

test('a comment that names an API is not a use of it, and a game file path is fine', () => {
    const dir = project({
        'scripts/game.gd': [
            'extends Node',
            '# No HTTPRequest here, and no OS.execute either.',
            'func _ready() -> void:',
            '\tvar f = FileAccess.open("res://story.json", FileAccess.READ)',
            '\tvar s = FileAccess.open("user://save.cfg", FileAccess.WRITE)',
            '\tvar label = "#HTTPRequest is only a word in this string"',
            '',
        ].join('\n'),
    });
    const { code, out } = run(dir);
    assert.equal(code, 1, 'a quoted API name in a string is still refused: strings can be evaluated');
    assert.match(out, /:6:/);
    const clean = project({ 'scripts/game.gd': 'extends Node\n# HTTPRequest in a comment\nfunc _ready():\n\tpass\n' });
    assert.equal(run(clean).code, 0);
});

test('every shipped Godot template, and Slack Water, pass', () => {
    for (const dir of ['templates-godot/top-down', 'templates-godot/stealth', 'templates-godot/cinematic-stealth', 'games/slack-water']) {
        const { code, out } = run(dir);
        assert.equal(code, 0, `${dir}: ${out}`);
    }
});

test('build-godot.sh runs the check before the build box starts', () => {
    const script = readFileSync('toolchain/build-godot.sh', 'utf8');
    const check = script.indexOf('check-godot-safety.py');
    const docker = script.indexOf('docker run');
    assert.ok(check > 0 && check < docker, 'the scan comes before any export');
});
