/*
 * art.js -- getting a sprite, whatever it takes.
 *
 * The seam between "the agent asked for a picture of a diver" and a
 * power-of-two PNG sitting in games/<slug>/data/. Synchronous, like the rest
 * of the pipeline: the async half of any HTTP provider runs in
 * forge/art-worker.js, spawned exactly the way agent-sdk.js spawns
 * sdk-worker.js.
 *
 * TWO ENGINES, AND THE DEFAULT IS THE ONE THAT ALWAYS WORKS.
 *
 *   procedural   scripts/gen-art.py. No network, no key, no cost, and the
 *                same bytes every time. This is what runs unless somebody
 *                has deliberately configured otherwise, and it is what CI
 *                and the smoke test use.
 *
 *   a provider   higgsfield, openai-compatible, replicate. Fetched, then put
 *                through scripts/art-retrofit.sh, because nothing any of them
 *                returns is a 32x32 sixteen-colour sprite.
 *
 * A PROVIDER FAILURE IS NEVER FATAL. No key, a 500, a rate limit, an nsfw
 * refusal, a timeout -- every one of them falls back to the procedural
 * generator and says so in forge-log.md. A game must not fail to build
 * because somebody's image API had a bad afternoon, and silently shipping no
 * art would be worse: the run would look like it got what it asked for.
 */

import {
    existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { HTTP_PROVIDER_NAMES } from './art-providers.js';

export class ArtError extends Error {}

export const PROCEDURAL = 'procedural';
export const PROVIDER_NAMES = [PROCEDURAL, ...HTTP_PROVIDER_NAMES];

export const WORKER_PATH = fileURLToPath(new URL('./art-worker.js', import.meta.url));

/* Sizes a sprite may be. Power-of-two is enforced three times over -- here,
 * in gen-art.py, and in art.c -- because the failure it prevents is silent. */
export const ALLOWED_SIZES = [8, 16, 32, 64];
export const DEFAULT_SIZE = 32;
export const KINDS = ['creature', 'ship', 'hazard', 'prop', 'tile'];

/* A sprite name has to survive becoming a filename AND a C identifier:
 * data/<name>.png becomes `<name>_png` via bin2s. */
const NAME_PATTERN = /^[a-z][a-z0-9_]{0,23}$/;

export function isValidArtName(name) {
    return typeof name === 'string' && NAME_PATTERN.test(name);
}

/**
 * @param {{
 *   repoRoot: string, env?: object, runScript: Function,
 *   say?: Function, spawnWorker?: Function,
 * }} input
 */
export function createArtProvider({
    repoRoot,
    env = process.env,
    runScript,
    say = () => {},
    spawnWorker = null,
}) {
    const configured = (env.FORGE_ART_PROVIDER || PROCEDURAL).trim();

    if (!PROVIDER_NAMES.includes(configured)) {
        throw new ArtError(
            `FORGE_ART_PROVIDER is ${JSON.stringify(configured)}; `
            + `it must be one of: ${PROVIDER_NAMES.join(', ')}`,
        );
    }

    function procedural({ outPath, name, kind, width, height, description }) {
        const result = runScript({
            command: 'python3',
            args: [
                join(repoRoot, 'scripts', 'gen-art.py'), outPath,
                '--name', name,
                '--kind', kind,
                '--width', String(width),
                '--height', String(height),
                '--description', description ?? '',
            ],
            cwd: repoRoot,
        });
        if (!result.ok) {
            throw new ArtError(`gen-art.py failed:\n${result.output}`);
        }
        return outPath;
    }

    /* Fetch through the worker, then force the result into the constraints.
     * Throws ArtError on any failure; the caller turns that into a fallback. */
    function viaProvider({ outPath, name, kind, width, height, description }) {
        const scratch = mkdtempSync(join(tmpdir(), 'retroforge-art-'));
        try {
            const requestPath = join(scratch, 'request.json');
            const replyPath = join(scratch, 'reply.json');
            const rawPath = join(scratch, 'raw.image');

            const spawn = spawnWorker ?? defaultSpawnWorker;
            const result = spawn({
                repoRoot,
                env,
                requestPath,
                replyPath,
                request: {
                    provider: configured, name, kind, width, height,
                    description: description ?? '',
                    rawPath,
                },
            });

            if (!result.ok && !existsSync(replyPath)) {
                throw new ArtError(
                    `the ${configured} request could not be run: ${result.output}`,
                );
            }

            const reply = JSON.parse(readFileSync(replyPath, 'utf8'));
            if (reply.failed) {
                throw new ArtError(reply.failed);
            }

            const retrofit = runScript({
                command: './scripts/art-retrofit.sh',
                args: [rawPath, outPath, String(width), String(height)],
                cwd: repoRoot,
            });
            if (!retrofit.ok) {
                throw new ArtError(
                    `the image came back but could not be made into a texture:\n${retrofit.output}`,
                );
            }
            return outPath;
        } finally {
            rmSync(scratch, { recursive: true, force: true });
        }
    }

    /* The request goes over a file rather than argv: a prompt can be long,
     * and sdk-worker.js already established the convention. */
    function defaultSpawnWorker({ requestPath, replyPath, request }) {
        writeFileSync(requestPath, JSON.stringify(request));
        return runScript({
            command: process.execPath,
            args: [WORKER_PATH, requestPath, replyPath],
            cwd: repoRoot,
            env,
        });
    }

    return {
        name: configured,

        /**
         * Produce games/<slug>/data/<name>.png and return what happened.
         *
         * Never throws for a provider problem -- that is the whole point.
         * It throws only when the procedural fallback ALSO fails, which
         * means something is wrong with the checkout rather than with a
         * third party.
         *
         * @returns {{path: string, symbol: string, header: string,
         *            provider: string, fellBack: boolean, reason: string|null}}
         */
        generate({ gameDir, name, kind = 'creature', width = DEFAULT_SIZE,
            height = DEFAULT_SIZE, description = '' }) {
            if (!isValidArtName(name)) {
                throw new ArtError(
                    `${JSON.stringify(name)} is not a usable sprite name. `
                    + 'It becomes both a filename and a C identifier, so it must be '
                    + 'lower-case letters, digits and underscores, starting with a letter.',
                );
            }
            for (const [label, value] of [['width', width], ['height', height]]) {
                if (!ALLOWED_SIZES.includes(value)) {
                    throw new ArtError(
                        `${label} must be one of ${ALLOWED_SIZES.join(', ')}, not ${value}`,
                    );
                }
            }
            if (!KINDS.includes(kind)) {
                throw new ArtError(`kind must be one of ${KINDS.join(', ')}, not ${kind}`);
            }

            const dataDir = join(gameDir, 'data');
            mkdirSync(dataDir, { recursive: true });
            const outPath = join(dataDir, `${name}.png`);
            const shape = { outPath, name, kind, width, height, description };

            let fellBack = false;
            let reason = null;

            if (configured !== PROCEDURAL) {
                try {
                    viaProvider(shape);
                } catch (cause) {
                    /*
                     * Reported, then dropped. The run continues with a
                     * procedural sprite -- but the log says which sprite is
                     * not the one that was asked for, because a silent
                     * substitution is how somebody ends up puzzled about why
                     * their art looks nothing like their prompt.
                     */
                    fellBack = true;
                    reason = cause.message;
                    say(`forge: ${configured} did not produce art (${cause.message})`);
                    say('forge: falling back to the procedural generator');
                }
            }

            if (configured === PROCEDURAL || fellBack) {
                procedural(shape);
            }

            return {
                path: outPath,
                /* What bin2s will call it, which is what the agent needs. */
                symbol: `${name}_png`,
                header: `${name}_png.h`,
                provider: fellBack ? PROCEDURAL : configured,
                fellBack,
                reason,
            };
        },
    };
}
