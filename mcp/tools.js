/*
 * tools.js -- the six tools, as plain data and plain functions.
 *
 * NOTHING IN THIS FILE IMPORTS A DEPENDENCY, AND THAT IS THE DESIGN.
 *
 * The MCP SDK wants zod schemas and zod is a dependency; CI runs
 * `make test` with no node_modules at all. If the tools were declared the
 * way the SDK's examples declare them -- `inputSchema: { prompt: z.string()
 * }` -- then every test of every tool's behaviour would skip on exactly the
 * machine CI uses, and this package's suite would be green because it ran
 * nothing. That is the failure mode cli/forge.js's import rule exists to
 * prevent, one package over.
 *
 * So an input is described here as a plain object -- `{type: 'string',
 * describe: '...'}` -- and mcp/server.js turns those into zod at startup,
 * where it already has the SDK loaded. The translator is thirty lines and
 * is itself tested. What it buys: the descriptions, the annotations, the
 * scope requirements and every handler are ordinary JavaScript that runs
 * under bare `node --test`.
 *
 * DESCRIPTIONS ARE PROMPT ENGINEERING AND ARE WRITTEN AS SUCH. Each says
 * what the tool does, what it returns, and -- the part that is easy to skip
 * and prevents the most wrong calls -- what it does NOT do and which tool
 * to use instead. The facts embedded in them are the ones that change what
 * a model should do: that a forge takes twenty minutes and is rate-limited
 * per day, so retrying is wrong; that a 404 on this API can mean "not
 * yours"; that build artifacts are evicted after twenty builds.
 *
 * THE SERVER'S REFUSALS ARE PASSED THROUGH, NEVER REWRITTEN. See
 * mcp/api.js. server/queue.js writes better sentences about its own limits
 * than this file could, and two copies of advice can disagree.
 */

import { API_PREFIX } from './api.js';
import {
    BUILD_ID_PATTERN,
    SLUG_PATTERN,
    STUDIO_STARTERS,
    TARGETS,
    TARGET_DEFAULT,
    TEMPLATES,
    VISIBILITY,
    VISIBILITY_DEFAULT,
    isFullName,
} from './catalog.js';
import { decide, confirmationPrompt } from './confirm.js';
import { McpServerError, ok, refuse } from './errors.js';
import { packageFileName, resolveDest, writeStream } from './download.js';
import { drain } from './stream.js';

/*
 * A game's status is terminal when the forge is no longer going to change
 * it. server/games.js's seven values, split. `interrupted`, `no-record` and
 * `unreadable` are terminal AND bad: the run stopped and nothing will
 * resume it, so a poller that treated them as "still working" would loop
 * until the client gave up.
 */
export const GAME_RUNNING = ['queued', 'building'];
export const GAME_TERMINAL = ['ok', 'failed', 'interrupted', 'no-record', 'unreadable'];

/** server/queue.js's four job states. Terminal: done, failed. */
export const BUILD_TERMINAL = ['done', 'failed'];

/** The slug/build-id refusals, written once because three tools need them. */
function checkSlug(slug) {
    if (typeof slug !== 'string' || !SLUG_PATTERN.test(slug)) {
        throw new McpServerError(
            `"${slug}" is not a game name. They look like `
            + '"a-game-about-sharks" -- lowercase words joined by single '
            + 'hyphens. The slug is in the result of forge_game.',
        );
    }
    return slug;
}

/**
 * Refuses before the round trip when the token plainly cannot do this.
 *
 * The SERVER still enforces every scope -- server/auth.js's requireUser is
 * the authority and this cannot widen it. What this buys is a better
 * answer: `forge login --scope publish` named immediately, rather than a
 * 403 the model has to interpret. When the scope list is unknown (the
 * /api/me call failed, or has not been made) this does nothing and lets the
 * server answer, because refusing on an absent list would turn one
 * unreachable endpoint into six broken tools.
 */
async function checkScope(tool, ctx) {
    if (!tool.scope) {
        return;
    }
    const scopes = await ctx.scopes();
    if (scopes === null || scopes.includes(tool.scope)) {
        return;
    }
    throw new McpServerError(
        `this access token does not carry the "${tool.scope}" scope, so it `
        + `cannot ${tool.needs}. Run \`forge login --scope ${tool.scope}\` `
        + '(or list several, comma-separated) and point FORGE_TOKEN at the '
        + 'new token.',
        { code: 'scope_required' },
    );
}

/* ------------------------------------------------------------- the tools */

const listTemplates = {
    name: 'list_templates',
    title: 'List templates and consoles',
    scope: null,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    description:
        'Lists the game templates Retro Forge can start from and the nine '
        + 'consoles it can build for. Returns each template with what the '
        + 'player actually does in it, and a flag for whether it exists on '
        + 'every console or only on the Wii and GameCube. Answers offline '
        + 'from a built-in catalog -- it makes no network call and needs no '
        + 'token, so it is the cheapest way to find out what `target` and '
        + '`template` values forge_game will accept. Does NOT list games you '
        + 'have already made.',
    input: {},
    async run() {
        return ok({
            templates: TEMPLATES.map((template) => ({
                name: template.name,
                plays: template.plays,
                consoles: template.wiiOnly ? ['wii', 'gc'] : TARGETS,
            })),
            targets: TARGETS,
            defaults: { target: TARGET_DEFAULT, visibility: VISIBILITY_DEFAULT },
            note:
                'Only "top-down" has a template tree on every console; the '
                + 'other two exist for the Wii and GameCube only. `template` '
                + 'is a hint -- the forge agent reads the prompt and may pick '
                + 'differently.',
            /*
             * Named rather than merely absent. `templates/stealth-3d` is a
             * real directory, so a model that heard of it will try to pass
             * it; saying what it is beats a refusal it cannot interpret.
             */
            not_forgeable: STUDIO_STARTERS.map((name) => ({
                name,
                why:
                    'a Studio starter, not a forge template -- a long project '
                    + 'rather than something to reskin in one run. It cannot be '
                    + 'passed to forge_game. Work on it with `forge studio '
                    + `<owner/repo> --plan templates/${name}/PLAN.md\`.`,
            })),
        });
    },
};

const forgeGame = {
    name: 'forge_game',
    title: 'Forge a game',
    scope: 'forge',
    needs: 'start a forge',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    description:
        'Starts a forge: an AI agent writes a complete game from your prompt '
        + 'and a real cross-compiler builds it for a classic console. Returns '
        + 'immediately with the game\'s slug and queue position -- it does NOT '
        + 'wait for the build. Poll get_build_log with that slug until its '
        + 'status is terminal, then download_package to fetch the artifact. '
        + 'Takes 5-25 minutes and is rate-limited per day, so a call that '
        + 'succeeded must not be repeated to "retry" -- check the log instead. '
        + 'The game is private until publish_to_gallery says otherwise. Use '
        + 'build_repo instead to compile code that already exists.',
    input: {
        prompt: {
            type: 'string',
            required: true,
            min: 1,
            describe:
                'What the game should be, in plain English. This is read by '
                + 'the agent that writes it, so describe the play: what the '
                + 'player controls, what they are trying to do, what is in '
                + 'the way. The game\'s name is derived from these words.',
        },
        targets: {
            type: 'enum_array',
            values: TARGETS,
            describe:
                'Which consoles to build for -- one or several. A game is for '
                + `the consoles its creator picks. Defaults to ${TARGET_DEFAULT}. `
                + 'Every console asked for must build and verify or the whole '
                + 'game is reported failed, so pick the ones that are wanted '
                + 'rather than all nine; list_templates says which combinations '
                + 'exist. One multi-console forge counts as ONE run against the '
                + 'daily cap.',
        },
        template: {
            type: 'enum',
            values: TEMPLATES.map((template) => template.name),
            describe:
                'Which starter to reskin. Optional and only a hint. Only '
                + '"top-down" exists outside the Wii and GameCube -- see '
                + 'list_templates.',
        },
        visibility: {
            type: 'enum',
            values: VISIBILITY,
            describe:
                `Who can see it. Defaults to ${VISIBILITY_DEFAULT}. Anything `
                + 'other than private puts it in front of other people, so '
                + 'prefer leaving it and using publish_to_gallery later, '
                + 'which asks first.',
        },
    },
    async run({ prompt, targets, template, visibility }, ctx) {
        const started = await ctx.client.post(`${API_PREFIX}/forge`, {
            prompt,
            ...(targets ? { targets } : {}),
            ...(template ? { template } : {}),
            ...(visibility ? { visibility } : {}),
        }, { what: 'starting a forge' });

        /*
         * READ BACK FROM THE RESPONSE, never echoed from the arguments. The
         * server resolves the default and is the authority on what it accepted
         * -- a tool that reported what it ASKED for would claim a console the
         * server had quietly dropped. `target` is the response's primary and
         * is the pre-46 key, so it covers an older server too.
         */
        const forging = started.targets ?? (started.target ? [started.target] : [TARGET_DEFAULT]);

        return ok({
            slug: started.slug,
            targets: forging,
            /* The primary, kept so a caller written against the one-console
             * shape keeps reading something true. */
            target: forging[0],
            visibility: started.visibility ?? VISIBILITY_DEFAULT,
            position: started.position ?? null,
            next: {
                poll: { tool: 'get_build_log', arguments: { slug: started.slug } },
            },
        }, `Forging "${started.slug}" for ${forging.join(', ')}. `
            + 'This takes 5-25 minutes. Poll get_build_log with that slug; do '
            + 'not call forge_game again for the same idea.');
    },
};

const getBuildLog = {
    name: 'get_build_log',
    title: 'Read a build log',
    scope: null,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
    description:
        'Reads the log and current status of a forge (by `slug`) or of a '
        + 'repository build (by `build_id`). Pass exactly one. Returns '
        + '`{status, done, lines}` where `done` says whether anything further '
        + 'will change -- poll until it is true. Each call re-reads the tail '
        + 'of the whole log rather than only what is new, so successive calls '
        + 'overlap. Reading is free and un-rate-limited, but a forge takes '
        + '5-25 minutes, so poll in minutes rather than seconds. A "no such '
        + 'game" refusal can mean the game belongs to somebody else as well '
        + 'as that it does not exist -- the API does not distinguish, '
        + 'deliberately.',
    input: {
        slug: {
            type: 'string',
            describe: 'A game from forge_game, e.g. "a-game-about-sharks".',
        },
        build_id: {
            type: 'string',
            describe: 'A build from build_repo, e.g. "build_0123456789abcdef".',
        },
        tail: {
            type: 'integer',
            min: 1,
            max: 500,
            describe: 'How many trailing log lines to return. Defaults to 80.',
        },
    },
    async run({ slug = null, build_id: buildId = null, tail = 80 }, ctx) {
        if (slug && buildId) {
            throw new McpServerError(
                'pass either slug or build_id, not both -- they name different '
                + 'things. A forge has a slug; a repository build has an id '
                + 'beginning "build_".',
            );
        }
        if (!slug && !buildId) {
            throw new McpServerError(
                'pass a slug (from forge_game) or a build_id (from build_repo).',
            );
        }

        return buildId
            ? readBuildLog(buildId, ctx)
            : readGameLog(checkSlug(slug), tail, ctx);
    },
};

async function readGameLog(slug, tail, ctx) {
    /*
     * THE DETAIL CALL IS THE ONE THAT DECIDES WHETHER THE GAME EXISTS, and
     * it must come first for a reason that only shows up under load.
     *
     * The two endpoints disagree about a game that has been accepted but
     * not yet scaffolded. server/games.js's readGameDetail synthesises a
     * record from the live JOB when there is no directory -- "a queued job
     * has no directory yet, but it is still a real thing somebody can ask
     * about" -- so `/api/games/:slug` answers 200 with status `queued`.
     * The log route consults only the filesystem, so for those same few
     * seconds `/api/games/:slug/log` answers 404 "no such game".
     *
     * A client that treated that 404 as authoritative would refuse the
     * FIRST poll after every forge_game, telling a model the game it had
     * just made does not exist. Found by the end-to-end test, and only
     * when the whole suite ran at once: with a stub forge that scaffolds
     * in ten milliseconds, a lightly loaded machine never opens the window.
     */
    const game = await ctx.client.get(
        `${API_PREFIX}/games/${encodeURIComponent(slug)}`,
        { what: `reading ${slug}` },
    );

    let log = { lines: [], total: 0, truncated: false, hasLog: false };
    try {
        log = await ctx.client.get(
            `${API_PREFIX}/games/${encodeURIComponent(slug)}/log?tail=${tail}`,
            { what: `reading ${slug}'s log` },
        );
    } catch (cause) {
        /*
         * Only that one case is swallowed. A game whose detail call just
         * succeeded exists and is reachable by this caller, so a 404 from
         * the log can only mean "no directory yet" -- which the log route
         * itself reports as `hasLog: false` the moment there is one. Any
         * other failure is real and is raised.
         */
        if (cause.status !== 404) {
            throw cause;
        }
    }

    const status = game.status ?? 'unknown';
    return ok({
        kind: 'forge',
        slug,
        status,
        done: GAME_TERMINAL.includes(status),
        title: game.title ?? null,
        target: game.target ?? null,
        visibility: game.visibility ?? null,
        /* Present only once the package exists, which is the signal
         * download_package needs and the reason it is surfaced here. */
        download: game.download ?? null,
        total_lines: log.total ?? 0,
        truncated: Boolean(log.truncated),
        lines: log.lines ?? [],
    }, logSummary({ what: slug, status, done: GAME_TERMINAL.includes(status) }));
}

async function readBuildLog(buildId, ctx) {
    if (!BUILD_ID_PATTERN.test(buildId)) {
        throw new McpServerError(
            `"${buildId}" is not a build id. They look like `
            + '"build_0123456789abcdef" and come from build_repo.',
        );
    }

    const build = await ctx.client.get(
        `${API_PREFIX}/build/${encodeURIComponent(buildId)}`,
        { what: `reading ${buildId}` },
    );

    /*
     * The lines come from the SSE stream because there is no plain-GET
     * build log -- see mcp/stream.js. A failure to read them is NOT a
     * failure of this tool: the state above is the more important half of
     * the answer, and returning it with an explanation beats refusing
     * outright because a fiftieth stream was open.
     */
    let lines = [];
    let truncated = false;
    let streamNote = null;
    try {
        const response = await ctx.client.raw(
            `${API_PREFIX}/build/${encodeURIComponent(buildId)}/stream`,
            { accept: 'text/event-stream', what: `streaming ${buildId}'s log` },
        );
        const drained = await drain(response.body, ctx.drainOptions);
        lines = drained.lines;
        truncated = drained.truncated;
    } catch (cause) {
        streamNote = `the log could not be read (${cause.message}); the state above is current.`;
    }

    const state = build.state ?? 'unknown';
    return ok({
        kind: 'build',
        build_id: build.id ?? buildId,
        status: state,
        done: BUILD_TERMINAL.includes(state),
        target: build.target ?? null,
        position: build.position ?? null,
        error: build.error ?? null,
        /* [{path, bytes}], empty until the build is done or failed. They are
         * evicted after twenty further builds, so they are not durable. */
        artifacts: build.artifacts ?? [],
        truncated,
        lines,
        ...(streamNote ? { note: streamNote } : {}),
    }, logSummary({ what: buildId, status: state, done: BUILD_TERMINAL.includes(state) }));
}

function logSummary({ what, status, done }) {
    return done
        ? `${what} is ${status} -- nothing further will change.`
        : `${what} is ${status}. Poll again in a minute or two.`;
}

const buildRepo = {
    name: 'build_repo',
    title: 'Build a GitHub repository',
    scope: 'build',
    needs: 'start a build',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    description:
        'Compiles a GitHub repository you have connected to Retro Forge, in '
        + 'the server\'s toolchain container. Takes "owner/name" and builds '
        + 'its DEFAULT BRANCH -- the API accepts no branch, tag or '
        + 'subdirectory, so there is no way to build anything else. Returns a '
        + 'build id immediately; poll get_build_log with it. Omit `target` to '
        + 'let the server detect the console from the project\'s own makefile, '
        + 'which is usually right. The repository must already be connected '
        + 'via the website -- this cannot connect one. Use forge_game instead '
        + 'to have a game written from a prompt.',
    input: {
        repo: {
            type: 'string',
            required: true,
            describe: 'A connected repository as "owner/name".',
        },
        target: {
            type: 'enum',
            values: TARGETS,
            describe:
                'Which console to build for. Omit to detect it from the '
                + 'project, which is preferable when the project knows.',
        },
    },
    async run({ repo, target }, ctx) {
        if (!isFullName(repo)) {
            throw new McpServerError(
                `"${repo}" is not a repository. It looks like "owner/name" -- `
                + 'and it has to be one connected on the Retro Forge website.',
            );
        }

        const started = await ctx.client.post(`${API_PREFIX}/build/repo`, {
            repo,
            ...(target ? { target } : {}),
        }, { what: `starting a build of ${repo}` });

        return ok({
            build_id: started.id,
            repo: started.repo ?? repo,
            target: started.target ?? null,
            position: started.position ?? null,
            branch: 'default',
            next: {
                poll: { tool: 'get_build_log', arguments: { build_id: started.id } },
            },
        }, `Building ${started.repo ?? repo}`
            + `${started.target ? ` for ${started.target}` : ' (console detected from the project)'}`
            + `. Poll get_build_log with build_id "${started.id}".`);
    },
};

const downloadPackage = {
    name: 'download_package',
    title: 'Download a game package',
    scope: null,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    description:
        'Downloads a forged game\'s package to a file on this machine. The '
        + 'package is a zip whose shape depends on the console -- an SD-card '
        + 'layout for the Wii, a disc image for the PlayStation, a ROM for the '
        + 'cartridge consoles. Writes to the working directory by default; '
        + '`dest` may be a file path or an existing directory, and must stay '
        + 'inside it. Will NOT overwrite an existing file unless `overwrite` '
        + 'is true, so a repeated call is safe. Only works once the forge has '
        + 'finished and produced a package -- check get_build_log first. Does '
        + 'not fetch build_repo artifacts.',
    input: {
        slug: {
            type: 'string',
            required: true,
            describe: 'The game to download, from forge_game.',
        },
        dest: {
            type: 'string',
            describe:
                'Where to write it: a file path, or a directory to write into. '
                + 'Relative to the working directory, and must stay within it. '
                + 'Defaults to the package\'s own name in the working directory.',
        },
        overwrite: {
            type: 'boolean',
            describe: 'Replace the file if it is already there. Defaults to false.',
        },
    },
    async run({ slug, dest = null, overwrite = false }, ctx) {
        checkSlug(slug);

        const game = await ctx.client.get(
            `${API_PREFIX}/games/${encodeURIComponent(slug)}`,
            { what: `reading ${slug}` },
        );

        if (!game.download) {
            const status = game.status ?? 'unknown';
            throw new McpServerError(
                `"${slug}" has no package to download; its status is `
                + `"${status}". ${GAME_TERMINAL.includes(status)
                    ? 'The forge finished without producing one -- read the log with get_build_log.'
                    : 'It is still being made. Poll get_build_log until done is true.'}`,
            );
        }

        /*
         * The URL comes from the record and the NAME is rebuilt from it.
         * Constructing the URL here instead would mean a tenth copy of the
         * nine per-console filename suffixes, and trusting the name would
         * mean a `download` field deciding where this writes.
         */
        const filename = packageFileName(game.download, slug);
        if (filename === null) {
            throw new McpServerError(
                `the server offered a package at "${game.download}", which is `
                + 'not a name this will write. Nothing was downloaded.',
            );
        }

        const target = resolveDest({
            dest,
            filename,
            cwd: ctx.cwd,
            roots: await ctx.roots(),
        });

        const response = await ctx.client.raw(game.download, {
            accept: 'application/octet-stream',
            what: `downloading ${filename}`,
        });
        const written = await writeStream({ response, target, overwrite });

        return ok({
            slug,
            path: written.path,
            bytes: written.bytes,
            target: game.target ?? null,
        }, `Wrote ${written.bytes} bytes to ${written.path}.`);
    },
};

const publishToGallery = {
    name: 'publish_to_gallery',
    title: 'Publish a game',
    scope: 'publish',
    needs: 'change what other people can see',
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    description:
        'Changes who can see a forged game. This is the only tool here whose '
        + 'effect other people see, so making a game more visible REQUIRES '
        + 'CONFIRMATION: called without `confirm: true` it changes nothing and '
        + 'returns what it would do, for you to put to the person first. Only '
        + 'call it again with `confirm: true` after they have said yes. '
        + 'Making a game more private needs no confirmation, since that is the '
        + 'remedy rather than the risk. Returns the resulting visibility. Does '
        + 'not delete anything and does not affect builds.',
    input: {
        slug: {
            type: 'string',
            required: true,
            describe: 'The game to change, from forge_game.',
        },
        visibility: {
            type: 'enum',
            values: VISIBILITY,
            describe:
                'public lists it in the gallery; unlisted is reachable by link '
                + 'only; private is yours alone. Defaults to public.',
        },
        confirm: {
            type: 'boolean',
            describe:
                'Set true ONLY after the person has agreed to this exact '
                + 'change. Without it nothing is written.',
        },
    },
    async run({ slug, visibility = 'public', confirm = false }, ctx) {
        checkSlug(slug);

        /*
         * The current level is READ FIRST, before anything can be written,
         * because every question worth asking needs it: whether this is a
         * change at all, whether it widens, and what the person is being
         * asked to agree to.
         */
        const game = await ctx.client.get(
            `${API_PREFIX}/games/${encodeURIComponent(slug)}`,
            { what: `reading ${slug}` },
        );
        const current = game.visibility ?? 'unknown';

        const verdict = decide({ slug, current, wanted: visibility, confirmed: confirm === true });

        if (verdict.verdict === 'unchanged') {
            return ok({ slug, visibility: current, changed: false },
                `"${slug}" is already ${current}. Nothing was changed.`);
        }

        if (verdict.verdict === 'confirm') {
            /*
             * Elicitation when the client has it, prose when it does not.
             * The SDK THROWS if the capability was not advertised, so this
             * is never attempted blind -- ctx.elicit is null unless the
             * client said it could.
             */
            if (ctx.elicit) {
                const answer = await ctx.elicit(verdict.detail);
                if (answer === true) {
                    return patchVisibility({ slug, visibility, current, ctx });
                }
                return ok({ ...verdict.detail, status: 'declined', changed: false },
                    `Not published. "${slug}" is still ${current}.`);
            }
            return ok(verdict.detail, confirmationPrompt({ slug, current, wanted: visibility }));
        }

        return patchVisibility({ slug, visibility, current, ctx });
    },
};

async function patchVisibility({ slug, visibility, current, ctx }) {
    const written = await ctx.client.patch(
        `${API_PREFIX}/games/${encodeURIComponent(slug)}/visibility`,
        { visibility },
        { what: `changing ${slug}'s visibility` },
    );
    return ok({
        slug,
        visibility: written.visibility ?? visibility,
        was: current,
        changed: true,
    }, `"${slug}" is now ${written.visibility ?? visibility}.`);
}

/* --------------------------------------------------------------- the set */

export const TOOLS = [
    listTemplates,
    forgeGame,
    getBuildLog,
    buildRepo,
    downloadPackage,
    publishToGallery,
];

/** By name, for the places that need one. */
export const toolNamed = (name) => TOOLS.find((tool) => tool.name === name) ?? null;

/**
 * Runs one tool and turns anything it throws into a refusal.
 *
 * THE ONLY PLACE A THROW BECOMES A RESULT. A tool handler that threw
 * through the SDK would surface as a protocol error, which tells the model
 * the server is broken rather than that the request was -- and a model that
 * believes the server is broken stops using every other tool too. An
 * `isError` result keeps the sentence, and the sentences here all name
 * something to do next.
 *
 * An error this did NOT raise deliberately keeps its stack and is re-thrown:
 * a TypeError in this file is a bug here, and dressing it up as a refusal
 * would make a defect look like the server saying no.
 */
export async function runTool(tool, args, ctx) {
    try {
        await checkScope(tool, ctx);
        return await tool.run(args ?? {}, ctx);
    } catch (cause) {
        if (cause instanceof McpServerError) {
            return refuse(
                cause.message,
                cause.code ? { code: cause.code } : null,
            );
        }
        throw cause;
    }
}
