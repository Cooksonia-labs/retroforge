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

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { PLAN_FILE } from '../forge/import.js';
import { commitAll } from '../forge/git.js';
import { parsePlan, planWarnings } from '../forge/plan.js';
import { resolveInside } from '../forge/jail.js';
import {
    MAX_FILE_BYTES, StudioBranchError, StudioRequestError, cloneFor, refuseOutside,
    studioFile,
} from './studio-clone.js';
import {
    SESSION_MONTHS, listStudioProjects, safeMtime, studioSessions,
} from './studio-projects.js';
import { listProjectFiles } from '../forge/tools.js';
import { createStudioStreamHandler } from './studio-stream.js';
import { createStudioRunner, sessionLogPathFor } from './studio-runner.js';
import { detectToolchain } from '../forge/toolchain-detect.js';
import { API_CODES, fail } from './codes.js';

/*
 * Re-exported, not redeclared. It moved to studio-projects.js with the code
 * that reads the ledger; this keeps `import { SESSION_MONTHS } from
 * './studio.js'` working for the tests and callers that already say it.
 */
export { SESSION_MONTHS };

/* A listing cap on top of listProjectFiles' own 200, because the tree is a
 * panel rather than a file manager and a 200-row tree is already unreadable. */
export const MAX_TREE_ROWS = 200;

/* The same tail /api/games/:slug/log uses, so one renderer serves both. A
 * session log carries the agent's whole final message, so it is not small. */
export const LOG_TAIL = 400;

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
            if (cause instanceof StudioBranchError) {
                /* 409: the request was fine and the repository's state
                 * forbids it. See the class's own comment. */
                fail(res, 409, cause.message, { code: API_CODES.BRANCH_REFUSED });
                return;
            }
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

    /*
     * ONE FILE'S CONTENT, AND THE WRITE THAT GOES WITH IT (Prompt 47).
     *
     * /api/studio/files has listed the clone since Prompt 35 and could not
     * open anything -- which is the difference between a file browser and an
     * editor, and the whole of what item 2 asks for.
     *
     * The path is resolved by forge/jail.js's `resolveInside`, exactly as the
     * listing and the plan routes do. That is the enforcement and there is no
     * second copy of it here: it canonicalises through symlinks, so a link
     * planted inside the clone pointing at /etc cannot be followed, and the
     * refusal is rewritten by `refuseOutside` so the message never names an
     * absolute server path.
     */
    app.get('/api/studio/file', handler(({ who, req }) => {
        const { dir, file, wanted } = studioFile({ repoRoot, who, req });
        if (!existsSync(dir)) {
            throw new StudioRequestError('this project has not been cloned yet');
        }
        if (!existsSync(file) || !statSync(file).isFile()) {
            throw new StudioRequestError(`there is no ${wanted} in this project`);
        }
        const size = statSync(file).size;
        if (size > MAX_FILE_BYTES) {
            throw new StudioRequestError(
                `${wanted} is ${size} bytes, over the ${MAX_FILE_BYTES}-byte editor limit`,
            );
        }
        const content = readFileSync(file, 'utf8');
        return {
            path: wanted,
            content,
            bytes: size,
            lines: content === '' ? 0 : content.split('\n').length,
        };
    }));

    /*
     * SAVE COMMITS. IT DOES NOT MERELY WRITE, and that is the one design
     * decision in this route worth stating.
     *
     * `prepareClone` hard-resets a reused clone -- `reset --hard`, `clean
     * -fdx` -- so an edit written to disk and left uncommitted is GONE the
     * next time any session starts, with no warning and nothing to recover.
     * A "draft" state on the server would therefore be a promise this cannot
     * keep. Writing and committing in one step is what makes Save mean saved.
     *
     * The commit goes through forge/git.js's `commitAll` and inherits every
     * refusal it already has rather than restating any: HEAD must be a
     * branch, it must start with `agent/`, it must not be the default branch,
     * and an undeterminable default branch is a refusal rather than a guess
     * at `main`. CLAUDE.md puts that rule there; this route is a caller.
     */
    app.put('/api/studio/file', handler(({ who, req }) => {
        const { dir, file, wanted } = studioFile({ repoRoot, who, req, from: req.body });
        if (!existsSync(dir)) {
            throw new StudioRequestError('this project has not been cloned yet');
        }
        const content = req.body?.content;
        if (typeof content !== 'string') {
            throw new StudioRequestError('send the new text as a "content" string');
        }
        if (Buffer.byteLength(content, 'utf8') > MAX_FILE_BYTES) {
            throw new StudioRequestError(
                `that is over the ${MAX_FILE_BYTES}-byte editor limit`,
            );
        }
        if (!existsSync(file) || !statSync(file).isFile()) {
            /*
             * EXISTING FILES ONLY. Creating one is a different feature with
             * different questions (where may it go, what makes a name legal)
             * and this prompt does not ask for it -- so it refuses plainly
             * rather than inventing an answer.
             */
            throw new StudioRequestError(
                `there is no ${wanted} in this project, and Save does not create files`,
            );
        }

        writeFileSync(file, content, 'utf8');

        const message = typeof req.body?.message === 'string' && req.body.message.trim() !== ''
            ? req.body.message.trim()
            : `Edit ${wanted} in Studio`;

        let result;
        try {
            /*
             * ONLY THE FILE THAT WAS EDITED. Build compiles the clone in
             * place, so `build/*.o`, the .elf and the .dol are sitting
             * untracked beside it -- `git add --all` would commit all of
             * them into the user's branch and their pull request.
             */
            result = commitAll(dir, message, { paths: [wanted] });
        } catch (cause) {
            /*
             * The file is already written at this point and is deliberately
             * left that way: the edit is on disk where the next Build reads
             * it, and un-writing it would throw away the user's typing to
             * make an error message tidier. The answer says committed: false
             * so the panel can say what actually happened.
             */
            throw new StudioBranchError(String(cause.message ?? cause));
        }

        return {
            path: wanted,
            written: true,
            committed: result.committed,
            branch: result.branch,
            base: result.base,
            /* `false` is a real outcome, not a failure: saving a file whose
             * text did not change leaves nothing to commit. */
            commit: result.commit ?? null,
        };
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
