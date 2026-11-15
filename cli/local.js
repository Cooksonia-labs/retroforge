/*
 * local.js -- `forge new "<prompt>" --local`: your AI, our compiler.
 *
 * Prompt 44's third way to pay. The agent runs HERE, on the subscription the
 * user already has, and only the build runs on the server. Five steps, and
 * four of them are existing code:
 *
 *   1. ask the server for the scaffold      POST /api/v1/forge/local
 *   2. write it into a scratch tree         here
 *   3. drive the user's own agent CLI       cli/local-agent.js
 *   4. upload the result and watch it       cli/build.js:buildHere, unchanged
 *   5. pull the artefacts                   the same, unchanged
 *
 * NO SECOND BUILD PATH, which cli/new.js's header makes a rule and gives the
 * reason for: "a second way in is a second place to forget a limit." Step 4 is
 * `buildHere` with a `project`, so every cap, the queue, the stream reader and
 * the exit codes are the ones `forge build` already has.
 *
 * AND NO SECOND PROMPT. Step 1 exists because this directory cannot read
 * forge/instructions.js -- it imports Node builtins and its own siblings only,
 * so the published package runs on a machine with nothing but Node. A prompt
 * written here would be a second prompt, drifting from the server's, and the
 * drift would read as "the local mode writes worse games" with nothing to
 * point at.
 *
 * WHAT THIS CANNOT DO, said here rather than discovered: a local run produces
 * a BUILD and a package, not a game on the website. There is no `game.json`,
 * no gallery entry and no slug to `forge open`, because no forge ran on the
 * server -- which is the whole point of the mode. The prompt for it asks for
 * exactly this: "uploads the generated source to /api/v1 for the build,
 * streams the log, pulls the package."
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { API } from './args.js';
import { CliError } from './errors.js';
import { buildHere } from './build.js';
import {
    AUTH_API_KEY,
    describeAuth,
    detectLocalAgent,
    localScratchDir,
    runLocalAgent,
} from './local-agent.js';

/**
 * One file of the scaffold, written where the payload says.
 *
 * The path is REBUILT from its own segments rather than joined, and the check
 * is not ceremony: these paths come off the network, and `writeFileSync` on
 * `../../.ssh/authorized_keys` would do exactly what it says. The server is
 * not an attacker and this is still the repo's rule -- validate at the
 * boundary -- and it is the same rule, from the other side, that
 * server/manifest.js applies to what this client uploads.
 */
export function writeScaffoldFile(root, file) {
    if (!file || typeof file.path !== 'string' || typeof file.base64 !== 'string') {
        throw new CliError('the server sent a scaffold file with no path or no content.');
    }
    /*
     * ABSOLUTE IS REFUSED, NOT RELATIVISED, which the first version got wrong
     * -- it split on `/` and dropped the empty leading segment, so
     * `/etc/passwd` became `<scratch>/etc/passwd`. Contained, and still wrong:
     * a server sending an absolute path is a confused server, and quietly
     * reinterpreting it hides that. server/manifest.js:safePath refuses the
     * same two shapes coming the other way.
     */
    if (file.path.startsWith('/') || /^[A-Za-z]:/.test(file.path)) {
        throw new CliError(`the server sent a path this will not write: ${file.path}`);
    }
    const segments = file.path.split('/').filter((part) => part !== '');
    if (segments.length === 0 || segments.length > 12) {
        throw new CliError(`the server sent a path this will not write: ${file.path}`);
    }
    for (const segment of segments) {
        if (segment === '.' || segment === '..' || segment.includes('\\')
            || segment.length > 100 || !/^[A-Za-z0-9._+-]+$/.test(segment)) {
            throw new CliError(`the server sent a path this will not write: ${file.path}`);
        }
    }
    const at = join(root, ...segments);
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(at, Buffer.from(file.base64, 'base64'), {
        /* Only the executable bit, and only for the owner -- the same thing
         * server/manifest.js:modeOf keeps of an upload, for its reason: a
         * mode off the wire must not be able to decide a file is
         * world-writable. */
        mode: file.mode && (file.mode & 0o100) ? 0o700 : 0o600,
    });
    return at;
}

/**
 * The prompt the agent is given.
 *
 * The server's `instructions`, plus its `systemPrompt` folded in only when the
 * agent CLI has nowhere else to put it. Claude Code takes a system prompt as a
 * file, so it gets one; Codex has no equivalent flag in its published
 * interface, so the standing instructions have to ride in the prompt itself or
 * not arrive at all -- and "not at all" is a run with no conduct rules, which
 * is the one outcome worth avoiding.
 */
export function promptFor(scaffold, { wantsSystemPromptFile }) {
    if (wantsSystemPromptFile) {
        return scaffold.instructions;
    }
    return `${scaffold.systemPrompt}\n\n---\n\n${scaffold.instructions}`;
}

/**
 * A path as the person reading the terminal thinks of it.
 *
 * Claude Code reports ABSOLUTE paths, and the scratch tree is a mkdtemp under
 * the system temp directory -- so an unmodified `Read` line in a real run came
 * out as 150 characters of `/private/var/folders/3z/cwdv3dm14yqg1z0yt0dqw98m…`
 * before reaching the filename, forty times over. Measured on the first real
 * run, where it buried everything the agent was actually saying.
 *
 * Trimmed to the game directory, which is the root the agent was told about
 * and the only part of that path that means anything. A path OUTSIDE it is
 * left alone rather than mangled: that is a file the agent reached for beyond
 * its own tree, and the full path is exactly what a reader wants to see.
 */
export function shorten(path, dir) {
    if (typeof path !== 'string' || !dir) {
        return path;
    }
    const prefix = dir.endsWith('/') ? dir : `${dir}/`;
    return path.startsWith(prefix) ? path.slice(prefix.length) : path;
}

/**
 * A line a person can read, from one of the agent's stream events.
 *
 * Returns null for everything it does not recognise, so a new event type is
 * silence rather than a wall of JSON. The shapes are Claude Code's
 * stream-json and Codex's `--json`; neither is a documented contract, which is
 * exactly why an unknown event prints nothing instead of being guessed at.
 */
export function eventLine(event, { dir = null } = {}) {
    if (!event || typeof event !== 'object') {
        return null;
    }
    /* cli/local-agent.js wraps a line that is not JSON in this shape, so the
     * CLI's own warnings reach the terminal. */
    if (event.type === 'text' && typeof event.text === 'string') {
        return event.text;
    }
    /* Claude Code: an assistant turn carries content blocks. */
    const blocks = event.message?.content ?? event.content;
    if (Array.isArray(blocks)) {
        const tools = blocks
            .filter((block) => block?.type === 'tool_use' && block.name)
            .map((block) => {
                const path = block.input?.file_path ?? block.input?.path ?? null;
                return path ? `${block.name} ${shorten(path, dir)}` : block.name;
            });
        if (tools.length > 0) {
            return `  ${tools.join(', ')}`;
        }
        const said = blocks
            .filter((block) => block?.type === 'text' && typeof block.text === 'string')
            .map((block) => block.text.trim())
            .filter((text) => text !== '')
            .join(' ');
        if (said !== '') {
            /* One line. An agent's paragraph in a terminal that is also
             * streaming a build log is noise. */
            return `  ${said.split('\n')[0].slice(0, 160)}`;
        }
    }
    if (event.type === 'result') {
        const cost = typeof event.total_cost_usd === 'number'
            ? ` ($${event.total_cost_usd.toFixed(2)} on your account)`
            : '';
        return `  the agent finished${cost}`;
    }
    /* Codex's event stream names its items; print the name and nothing else,
     * because the shapes underneath are not pinned down here. */
    if (typeof event.type === 'string' && /^(item|turn|task)/.test(event.type)) {
        return null;
    }
    return null;
}

/** `forge new "<prompt>" --local`. */
export async function newGameLocal({
    client,
    prompt,
    target = null,
    tool = null,
    out = (line) => process.stdout.write(`${line}\n`),
    outDir = 'dist',
    download = true,
    json = false,
    cwd = process.cwd(),
    detect = detectLocalAgent,
    runAgent = runLocalAgent,
    scratchFor = localScratchDir,
    build = buildHere,
}) {
    if (typeof prompt !== 'string' || prompt.trim() === '') {
        throw new CliError('forge new needs a prompt: forge new "a game about ..." --local');
    }

    /*
     * THE AGENT IS FOUND BEFORE THE SERVER IS ASKED FOR ANYTHING. A scaffold
     * fetched and then discarded because no CLI is installed is a wasted
     * request and a confusing order of errors -- the user would be told about
     * their missing agent after watching a download.
     */
    const probe = detect({ tool });
    if (!json) {
        out(describeAuth(probe));
        if (probe.kind === AUTH_API_KEY) {
            out('  (--local is meant for a subscription. This works and it bills '
                + 'per token.)');
        }
        out('');
    }

    const scaffold = await client.post(`${API}/forge/local`, {
        prompt,
        ...(target ? { target } : {}),
    }, { what: 'asking for a local scaffold' });

    if (!Array.isArray(scaffold.files) || scaffold.files.length === 0
        || typeof scaffold.project !== 'string' || scaffold.project === '') {
        throw new CliError(
            'the server sent a scaffold with no files or no project directory. '
            + 'Nothing has been written.',
        );
    }

    /*
     * TWO DIRECTORIES, AND THE BOUNDARY IS THE UPLOAD.
     *
     *     <scratch>/upload/<project>/   the game
     *     <scratch>/upload/common/      the engine it compiles against
     *     <scratch>/forge-system-prompt.md
     *
     * The first version put the scaffold at the scratch root and the system
     * prompt beside the GAME -- outside the game directory, which satisfied
     * the letter of "never inside it" and not the point: the upload is rooted
     * at the tree HOLDING the game, so the prompt travelled anyway. A real run
     * uploaded 45 files where the scaffold had 44.
     *
     * Harmless to the build, which compiles `<project>` and ignores the rest,
     * and still wrong: 21 KB of forge's own system prompt sent back to the
     * server that had just sent it, in an upload the user is told is their
     * source. The fix is a directory, so the rule is structural rather than
     * remembered.
     */
    const root = scratchFor(scaffold.slug);
    const uploadRoot = join(root, 'upload');
    mkdirSync(uploadRoot, { recursive: true });
    for (const file of scaffold.files) {
        writeScaffoldFile(uploadRoot, file);
    }

    const projectDir = join(uploadRoot, scaffold.project);
    const systemPromptPath = probe.agent.name === 'claude'
        ? writeScaffoldFile(root, {
            path: 'forge-system-prompt.md',
            base64: Buffer.from(scaffold.systemPrompt ?? '', 'utf8').toString('base64'),
        })
        : null;

    if (!json) {
        out(`forging ${scaffold.slug} for ${scaffold.target} with `
            + `${probe.agent.label}, in ${projectDir}`);
        out(`  template ${scaffold.template}, ${scaffold.files.length} files written`);
        out('  the agent is writing the game. This takes a few minutes.');
        out('');
    }

    await runAgent({
        probe,
        instructions: promptFor(scaffold, {
            wantsSystemPromptFile: systemPromptPath !== null,
        }),
        dir: projectDir,
        systemPromptPath,
        onEvent: (event) => {
            if (json) {
                return;
            }
            const line = eventLine(event, { dir: projectDir });
            if (line !== null) {
                out(line);
            }
        },
    });

    if (!json) {
        out('');
        out('the agent is done. Uploading the source to be compiled.');
        out('');
    }

    /*
     * THE UPLOAD ROOT IS THE TREE HOLDING THE GAME, NOT THE GAME. Every template's
     * Makefile finds the shared engine as a SIBLING of the game, so the tree
     * that compiles has two directories in it and `project` names the inner
     * one. server/manifest.js explains why that cannot be flattened.
     */
    return build({
        client,
        dir: uploadRoot,
        project: scaffold.project,
        target: scaffold.target,
        out,
        outDir,
        download,
        json,
        cwd,
    });
}
