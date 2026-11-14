/*
 * studio.js -- the read-only Studio endpoints, over the clone on disk.
 *
 * ITS OWN FILE BECAUSE app.js IS FULL. app.js is at 511 lines against this
 * repo's ~500 rule, and server/files.js's header already records it being "back
 * at the repo's 500-line limit after Prompt 26". Five more routes there would
 * make the one file nobody can read the one file every route lives in. app.js
 * gains a single registration line, beside registerGitHubRoutes.
 *
 * THESE ROUTES DO NOT DEPEND ON A GITHUB CONNECTION, AND THAT IS THE WHOLE
 * POINT. /api/github answers `available:false` unless five separate things are
 * configured -- an OAuth client id and secret, a session secret, a token store
 * and a key -- and on a machine with none of them the Studio page would
 * otherwise be a single sentence saying so. But the workspace reads LOCAL
 * DISK: a clone, its PLAN.md, its toolchain, the session ledger. None of that
 * needs a credential, and a session that already ran leaves all of it behind.
 *
 * So the gate here is `requireUser`, which in unconfigured single-operator
 * mode returns LOCAL_OWNER and never 401s -- and which index.js refuses to run
 * off loopback in that mode. Connecting a repository stays behind its own
 * gate, where it belongs. Two gates, one page.
 *
 * THE OWNER COMES FROM THE SESSION, NEVER FROM THE QUERY. It is the whole of
 * the authorisation: `cloneDirFor` builds `workspace/<owner>/<org>/<repo>` and
 * jails it, so a caller cannot reach another account's clone by naming it,
 * and does not need to be told that is why.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { PLAN_FILE } from '../forge/import.js';
import { resolveInside } from '../forge/jail.js';
import { ledgerPathFor, readMonth } from '../forge/ledger.js';
import { parsePlan, planWarnings } from '../forge/plan.js';
import { cloneDirFor } from '../forge/repo-task.js';
import { listProjectFiles } from '../forge/tools.js';
import { createStudioStreamHandler } from './studio-stream.js';
import { createStudioRunner, sessionLogPathFor } from './studio-runner.js';
import { detectToolchain } from '../forge/toolchain-detect.js';
import { API_CODES, fail } from './codes.js';

/*
 * How many month files back to read when answering "this project's sessions".
 * The ledger is one file per calendar month, so a project worked on across a
 * year has twelve. Twelve is read rather than all of them because the panel
 * shows recent history and an instance running for years should not re-read
 * every file to draw one strip -- and `truncated` says when that bit.
 */
export const SESSION_MONTHS = 12;

/* A listing cap on top of listProjectFiles' own 200, because the tree is a
 * panel rather than a file manager and a 200-row tree is already unreadable. */
export const MAX_TREE_ROWS = 200;

/* The same tail /api/games/:slug/log uses, so one renderer serves both. A
 * session log carries the agent's whole final message, so it is not small. */
export const LOG_TAIL = 400;

class StudioRequestError extends Error {}

/*
 * A session's identity, derived rather than invented: it is the (owner,
 * repository, plan) triple the project memory is already keyed by -- see
 * memoryPathFor in forge/memory.js. There is no session registry to allocate
 * an id from, and one clone per (owner, repo) plus prepareClone's hard reset
 * already makes two concurrent sessions on one project impossible.
 */
function keyFor(owner, repo, plan) {
    return [owner, repo, plan || PLAN_FILE].join('\u0000');
}

/*
 * A jail refusal, with the server's filesystem left out of it.
 *
 * resolveInside names both resolved paths in its message, which is exactly
 * right for an agent tool -- the agent is inside the sandbox and the absolute
 * path is the most useful thing it can be told. It is wrong HERE: these
 * responses go to a browser, and handing any signed-in user the instance's
 * directory layout is a disclosure the panel gets nothing from. Caught live,
 * by reading what a traversal attempt actually returned rather than only its
 * status code.
 *
 * The offending INPUT is still named, because a refusal nobody can act on is
 * a dead end -- it is the one part of the message the caller already knows.
 */
function refuseOutside(what, input) {
    return new StudioRequestError(
        `${what} "${input}" is outside this project`,
    );
}

/**
 * The clone directory for a request, or a refusal naming what was wrong.
 *
 * `cloneDirFor` throws for a name that is not `owner/repo`, for an owner id
 * with no usable characters, and for `.`/`..` components -- all of which are
 * client mistakes rather than server faults, so they become 400s carrying the
 * message rather than a 500 carrying nothing.
 */
function cloneFor({ repoRoot, owner, repo }) {
    if (typeof repo !== 'string' || repo.trim() === '') {
        throw new StudioRequestError('name a repository as ?repo=owner/name');
    }
    try {
        return cloneDirFor({
            workspaceRoot: join(repoRoot, 'workspace'),
            owner,
            fullName: repo.trim(),
        });
    } catch (cause) {
        /*
         * cloneDirFor's own refusals are about the NAME ("...is not a
         * repository name of the form owner/repo") and are safe to forward.
         * Its last step is a resolveInside, though, which names absolute
         * paths -- reachable via a symlink planted under workspace/ -- so
         * anything mentioning the root is replaced rather than forwarded.
         */
        const message = String(cause.message ?? '');
        throw message.includes(repoRoot)
            ? refuseOutside('the repository', String(repo).trim())
            : new StudioRequestError(message);
    }
}

/**
 * Every clone this owner has, newest first.
 *
 * THE ONLY WAY TO FIND A PROJECT WITHOUT A TOKEN. /api/github/repos lists what
 * a GitHub token can push to, which needs the connection this deliberately
 * does not. A clone on disk is the other half of the same question -- what has
 * actually been worked on here -- and it is the half that still answers when
 * nothing is configured.
 */
export function listStudioProjects({ repoRoot, owner }) {
    const root = join(repoRoot, 'workspace');
    let ownerDir;
    try {
        ownerDir = cloneDirFor({ workspaceRoot: root, owner, fullName: 'x/y' })
            .replace(/\/x\/y$/, '');
    } catch {
        return [];
    }
    if (!existsSync(ownerDir)) {
        return [];
    }

    const found = [];
    for (const org of readdirSync(ownerDir, { withFileTypes: true })) {
        if (!org.isDirectory()) {
            continue;
        }
        const orgDir = join(ownerDir, org.name);
        for (const name of readdirSync(orgDir, { withFileTypes: true })) {
            /*
             * Directories only. The siblings of a clone -- `<repo>.memory.md`
             * and `<repo>.task-log.md` -- live in this same folder by design,
             * and listing them as projects would offer somebody a repository
             * called "night-courier.memory.md".
             */
            if (!name.isDirectory()) {
                continue;
            }
            const dir = join(orgDir, name.name);
            found.push({
                repo: `${org.name}/${name.name}`,
                /* A clone is a git checkout; a bare directory that happens to
                 * be here is not, and saying so beats pretending. */
                cloned: existsSync(join(dir, '.git')),
                updatedAt: safeMtime(dir),
            });
        }
    }

    return found.sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')));
}

function safeMtime(path) {
    try {
        return statSync(path).mtime.toISOString();
    } catch {
        return null;
    }
}

/**
 * The ledger rows for one repository, newest first.
 *
 * Filtered on `owner` as well as `repo`. The ledger is one file per month for
 * the whole instance, so two operators' sessions share it, and a panel keyed
 * only on the repository name would show one account's costs and pull requests
 * to another.
 */
export function studioSessions({ repoRoot, owner, repo, now = () => new Date() }) {
    const dir = dirname(ledgerPathFor({ repoRoot, when: now().toISOString() }));
    if (!existsSync(dir)) {
        return { sessions: [], unreadable: 0, months: 0, truncated: false };
    }

    const months = readdirSync(dir)
        .filter((name) => name.endsWith('.jsonl'))
        .sort()
        .reverse();

    const sessions = [];
    let unreadable = 0;
    for (const month of months.slice(0, SESSION_MONTHS)) {
        /* readMonth takes a date, not a filename, and skips-and-counts a line
         * that will not parse -- which is the right behaviour for a file an
         * appending process can be killed in the middle of. */
        const when = `${month.replace(/\.jsonl$/, '')}-01T00:00:00.000Z`;
        const read = readMonth({ repoRoot, when });
        unreadable += read.unreadable;
        for (const row of read.sessions) {
            if (row?.repo === repo && row?.owner === owner) {
                sessions.push(row);
            }
        }
    }

    sessions.sort((a, b) => String(b?.at ?? '').localeCompare(String(a?.at ?? '')));
    return {
        sessions,
        unreadable,
        months: Math.min(months.length, SESSION_MONTHS),
        truncated: months.length > SESSION_MONTHS,
    };
}

/**
 * Registers the Studio read endpoints.
 *
 * @param {{app: object, repoRoot: string, auth: object, now?: Function}} input
 */
export function registerStudioRoutes({
    app, repoRoot, auth, now = () => new Date(),
    /* Injectable so a test can drive a session without spawning one. */
    runner = null,
}) {
    const sessions = runner ?? createStudioRunner({ repoRoot, now });

    /* Every handler is the same three steps -- who, which clone, then the
     * answer -- so the repetition lives here once rather than in five bodies. */
    const handler = (answer) => (req, res) => {
        const who = auth.requireUser(req, res);
        if (!who) {
            return;
        }
        try {
            res.json(answer({ who, req }));
        } catch (cause) {
            if (cause instanceof StudioRequestError) {
                /*
                 * THROUGH fail(), WITH A CODE, because these routes are
                 * public: server/v1.js mirrors everything under /api/ that
                 * is not denied, so `/api/studio/*` is `/api/v1/studio/*`
                 * and Prompt 37's promise -- every refusal is branchable
                 * without reading English -- covers them. A bare
                 * `res.status(400).json({error})` was the one shape left in
                 * the server that did not carry one.
                 */
                fail(res, 400, cause.message, { code: API_CODES.BAD_REQUEST });
                return;
            }
            throw cause;
        }
    };

    /* The project picker's source. No ?repo= -- this is what answers it. */
    app.get('/api/studio/projects', handler(({ who }) => ({
        projects: listStudioProjects({ repoRoot, owner: who }),
    })));

    app.get('/api/studio/project', handler(({ who, req }) => {
        const dir = cloneFor({ repoRoot, owner: who, repo: req.query.repo });
        const cloned = existsSync(dir);
        const history = studioSessions({
            repoRoot, owner: who, repo: String(req.query.repo).trim(), now,
        });

        return {
            repo: String(req.query.repo).trim(),
            cloned,
            /*
             * null rather than a refusal object when there is no clone. The
             * two are different facts -- "nothing to inspect yet" against
             * "inspected, and its toolchain is unrecognised" -- and the panel
             * says different things about them.
             */
            detected: cloned ? detectToolchain(dir) : null,
            lastSession: history.sessions[0] ?? null,
            sessionCount: history.sessions.length,
        };
    }));

    app.get('/api/studio/plan', handler(({ who, req }) => {
        const dir = cloneFor({ repoRoot, owner: who, repo: req.query.repo });
        const wanted = typeof req.query.plan === 'string' && req.query.plan.trim() !== ''
            ? req.query.plan.trim()
            : PLAN_FILE;

        /*
         * JAILED, even though it is a read. A clone can contain a symlink
         * pointing out of itself, which `path.resolve` alone would follow --
         * resolveInside canonicalises through symlinks for exactly that case.
         * Without it `?plan=../../../../etc/passwd` is a file read.
         */
        let file;
        try {
            file = resolveInside(dir, wanted, { what: 'the plan path' });
        } catch {
            throw refuseOutside('the plan path', wanted);
        }

        if (!existsSync(file)) {
            /* Not an error: a repository gets a PLAN.md when somebody writes
             * one, and "there isn't one yet" is the honest answer. */
            return { plan: null, warnings: [], path: wanted, exists: false };
        }

        try {
            const parsed = parsePlan(readFileSync(file, 'utf8'));
            return {
                plan: parsed, warnings: planWarnings(parsed), path: wanted, exists: true,
            };
        } catch (cause) {
            /*
             * parsePlan REFUSES a malformed plan by name -- a duplicate id, an
             * empty milestone, a missing acceptance line. That message is the
             * most useful thing on the page when it happens, so it is passed
             * through rather than flattened into "could not read plan".
             */
            return {
                plan: null, warnings: [], path: wanted, exists: true, error: cause.message,
            };
        }
    }));

    app.get('/api/studio/files', handler(({ who, req }) => {
        const dir = cloneFor({ repoRoot, owner: who, repo: req.query.repo });
        if (!existsSync(dir)) {
            return { entries: [], truncated: false, cloned: false };
        }

        const wanted = typeof req.query.path === 'string' && req.query.path.trim() !== ''
            ? req.query.path.trim()
            : '.';
        let from;
        try {
            from = resolveInside(dir, wanted, { what: 'the listing path' });
        } catch {
            throw refuseOutside('the listing path', wanted);
        }
        if (!existsSync(from)) {
            throw new StudioRequestError(`there is no ${wanted} in this project`);
        }

        /* The SAME walk the agent's list_files uses, so the tree shows what
         * the agent can see rather than a second opinion about it. */
        const listed = listProjectFiles({ root: dir, from });
        const entries = listed.files.slice(0, MAX_TREE_ROWS).map((path) => ({ path }));

        return {
            entries,
            cloned: true,
            truncated: listed.truncated || listed.files.length > MAX_TREE_ROWS,
        };
    }));

    /*
     * The session log, which is a SIBLING of the clone rather than a file in
     * it -- `<clone>.task-log.md`, per CLAUDE.md's workspace rule, because
     * `commitAll` runs `git add --all` and anything inside the checkout would
     * land in a stranger's pull request.
     *
     * TRUNCATED EACH RUN, SO THIS IS "THE LAST SESSION" AND SAYS SO.
     * repo-task.js writes it with writeFileSync once the session ends, not
     * append-as-it-goes, so there is nothing to tail while a session is
     * running and a panel claiming to be live would be empty for ninety
     * minutes and then full. Streaming is a separate mechanism; this is the
     * record, and `live:false` is how the page knows not to pretend.
     */
    app.get('/api/studio/log', handler(({ who, req }) => {
        const dir = cloneFor({ repoRoot, owner: who, repo: req.query.repo });
        const file = `${dir}.task-log.md`;
        if (!existsSync(file)) {
            return { lines: [], exists: false, live: false, modifiedAt: null };
        }
        const text = readFileSync(file, 'utf8');
        const lines = text.split('\n');
        return {
            /* Last LOG_TAIL lines, newest-last, the same shape
             * /api/games/:slug/log uses so public/logview.js renders both. */
            lines: lines.slice(-LOG_TAIL),
            total: lines.length,
            truncated: lines.length > LOG_TAIL,
            exists: true,
            live: false,
            modifiedAt: safeMtime(file),
        };
    }));

    /*
     * START A SESSION. The one route here that spends money -- $14 and up to
     * ninety minutes -- so it refuses by NAME rather than queueing when
     * something is already running: silently holding a click for an hour and
     * a half is worse than saying what is in the way.
     */
    app.post('/api/studio/session', (req, res) => {
        const who = auth.requireUser(req, res);
        if (!who) {
            return;
        }

        let dir;
        try {
            dir = cloneFor({ repoRoot, owner: who, repo: req.body?.repo });
        } catch (cause) {
            fail(res, 400, cause.message, { code: API_CODES.BAD_REQUEST });
            return;
        }

        const outcome = sessions.start({
            key: keyFor(who, String(req.body.repo).trim(), req.body?.plan ?? null),
            repo: String(req.body.repo).trim(),
            plan: req.body?.plan ?? null,
            milestone: req.body?.milestone ?? null,
            owner: who,
            logPath: sessionLogPathFor(dir),
        });

        if (!outcome.ok) {
            /*
             * 409, not 500: nothing is broken, something else has the slot.
             * `already_forging` rather than a new code -- a single slot
             * already in use is the same fact the queue reports under that
             * name, and server/codes.js is explicit that adding a code is
             * cheap but a second code for one fact is two things a client
             * has to branch on.
             */
            fail(res, 409, outcome.reason, {
                running: outcome.running, code: API_CODES.ALREADY_FORGING,
            });
            return;
        }
        res.status(202).json({
            started: true,
            milestone: outcome.session.milestone,
            startedAt: outcome.session.startedAt,
        });
    });

    app.get('/api/studio/stream', createStudioStreamHandler({
        runner: sessions,
        viewer: (req) => auth.viewer(req),
        resolve: (req, who) => {
            const repo = req.query.repo;
            const dir = cloneFor({ repoRoot, owner: who, repo });
            return {
                key: keyFor(who, String(repo).trim(), req.query.plan ?? null),
                logPath: sessionLogPathFor(dir),
            };
        },
    }));

    app.get('/api/studio/sessions', handler(({ who, req }) => {
        /* Validates the name even though the ledger read does not need a
         * clone: a caller asking about `../../x` should be told it is not a
         * repository name, not handed an empty list that reads as "no
         * sessions yet". */
        cloneFor({ repoRoot, owner: who, repo: req.query.repo });
        return studioSessions({
            repoRoot, owner: who, repo: String(req.query.repo).trim(), now,
        });
    }));
}
