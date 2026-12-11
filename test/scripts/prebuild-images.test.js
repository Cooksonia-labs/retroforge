/*
 * prebuild-images.test.js -- scripts/prebuild-images.sh builds the images the
 * build scripts actually look for.
 *
 * The script exists so a new server builds every image once, before strangers
 * arrive. Its whole value is in the TAGS: build.sh skips an image only if one
 * with exactly its default tag exists, so a script that built
 * "retroforge/wii-toolchain:dev" (the old name, which docker-compose.yml still
 * carried until December 2026) would spend an hour building images nothing
 * reads, and the first forge would build them again. So every tag and
 * Dockerfile here is compared with the place that consumes it:
 *
 *   toolchain/build.sh       DEFAULT_IMAGE* and the dockerfile of each arm
 *   toolchain/build-godot.sh DEFAULT_IMAGE_GODOT
 *   scripts/verify.sh        the boot_image / boot_dockerfile defaults
 *
 * and in the other direction: every image those scripts can build is in the
 * list, so a tenth console cannot be added to build.sh and forgotten here.
 *
 * Pure text and one `bash --list` run: no Docker, so it runs on CI's
 * no-install push.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const read = (path) => readFileSync(join(REPO, path), 'utf8');

/** The script's own table, as it prints it: [{tag, dockerfile, flags}]. */
function listed() {
    const out = execFileSync('bash', [join(REPO, 'scripts/prebuild-images.sh'), '--list'], {
        encoding: 'utf8',
    });
    return out.trim().split('\n').map((line) => {
        const [tag, dockerfile, flags = ''] = line.trim().split(/\s+/);
        return { tag, dockerfile, flags };
    });
}

/** [{tag, dockerfile}] for every image build.sh can build, read from its arms. */
function buildShImages() {
    const text = read('toolchain/build.sh');
    const defaults = new Map(
        [...text.matchAll(/^readonly (DEFAULT_IMAGE\w*)="([^"]+)"/gm)].map((m) => [m[1], m[2]]),
    );
    const images = [];
    for (const m of text.matchAll(
        /IMAGE="\$\{RETROFORGE_IMAGE\w*:-\$(DEFAULT_IMAGE\w*)\}"\s*\n\s*dockerfile="([^"]+)"/g,
    )) {
        images.push({ tag: defaults.get(m[1]), dockerfile: m[2] });
    }
    return images;
}

/** [{tag, dockerfile}] for verify.sh's boot-check emulators. */
function verifyImages() {
    const text = read('scripts/verify.sh');
    return [...text.matchAll(
        /boot_image="\$\{RETROFORGE_IMAGE_\w+:-([^}]+)\}"\s*\n\s*boot_dockerfile="toolchain\/([^"]+)"/g,
    )].map((m) => ({ tag: m[1], dockerfile: m[2] }));
}

test('the list is not empty, so nothing below passes vacuously', () => {
    const rows = listed();
    assert.ok(rows.length >= 13, `expected the toolchains and the emulators, got ${rows.length}`);
    assert.ok(buildShImages().length >= 7, 'the build.sh pattern stopped matching');
    assert.ok(verifyImages().length >= 5, 'the verify.sh pattern stopped matching');
});

test('every image build.sh can build is pre-built, under the same tag and Dockerfile', () => {
    const rows = listed();
    for (const { tag, dockerfile } of buildShImages()) {
        const row = rows.find((r) => r.tag === tag);
        assert.ok(row, `build.sh builds ${tag}, and prebuild-images.sh does not`);
        assert.equal(row.dockerfile, dockerfile, `${tag}: build.sh uses ${dockerfile}`);
    }
});

test('the Godot image is pre-built under build-godot.sh\'s tag', () => {
    const tag = read('toolchain/build-godot.sh').match(/DEFAULT_IMAGE_GODOT="([^"]+)"/)[1];
    const row = listed().find((r) => r.tag === tag);
    assert.ok(row, `build-godot.sh uses ${tag}`);
    assert.equal(row.dockerfile, 'Dockerfile.godot');
});

test('every boot-check emulator verify.sh uses is in the --emulators list', () => {
    const rows = listed();
    for (const { tag, dockerfile } of verifyImages()) {
        const row = rows.find((r) => r.tag === tag);
        assert.ok(row, `verify.sh boots with ${tag}`);
        assert.equal(row.dockerfile, dockerfile);
    }
});

test('the PS1 image keeps build.sh\'s --platform, and nothing else gets one', () => {
    for (const row of listed()) {
        const expected = row.tag === 'retroforge/toolchain-ps1:dev' ? '--platform=linux/amd64' : '';
        assert.equal(row.flags, expected, row.tag);
    }
    assert.match(read('toolchain/build.sh'), /platform_args=\(--platform=linux\/amd64\)/);
});

test('no file still names the old Wii-only image tag', () => {
    for (const path of ['docker-compose.yml', 'docs/DEPLOY.md', 'scripts/prebuild-images.sh']) {
        assert.doesNotMatch(read(path), /wii-toolchain:/, path);
    }
});
