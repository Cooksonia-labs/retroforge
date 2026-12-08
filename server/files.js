/*
 * files.js -- the two routes that hand over raw bytes.
 *
 * Split out of app.js, which was back at the repo's 500-line limit after
 * Prompt 26, on the seam the comments already named: both of these "validate,
 * REBUILD the name, and confine sendFile with a root", and neither answers
 * with JSON on the happy path. Everything else in app.js returns an object.
 *
 * They also share the thing Prompt 26 had to add. Neither route built a game
 * detail, so neither got visibility enforcement for free the way the JSON
 * routes did -- readGameDetail returning null IS the refusal there. These two
 * had to ask, and /downloads in particular had never consulted a game record
 * at all.
 */

import {
    DISC_SUFFIX,
    DOWNLOAD_SUFFIX,
    GBA_SUFFIX,
    PS1_SUFFIX,
    PSP_SUFFIX,
    GENESIS_SUFFIX,
    N64_SUFFIX,
    NDS_SUFFIX,
    DREAMCAST_SUFFIX,
    DREAMCAST_ISO_SUFFIX,
    BROWSER_PLAY_FILE,
    DESKTOP_PLATFORMS,
    browserPlayDir,
    desktopZip,
    distDir,
    downloadTarget,
    isValidSlug,
    previewDir,
    previewFileName,
    readGameDetail,
} from './games.js';
import { playCsp } from './security.js';
import { API_CODES } from './codes.js';
import { apiBase } from './v1.js';

/**
 * @param {{
 *   app: object, repoRoot: string, queue: object, viewer: Function,
 *   mayReach: Function, fail: Function,
 * }} input
 */
export function registerFileRoutes({ app, repoRoot, queue, viewer, mayReach, fail, play = null }) {
    /*
     * GET /api/games/:slug/preview/:file -- a captured screenshot.
     *
     * 404s for every game today, and that is the truth rather than a bug:
     * Dolphin never starts the emulated machine on this machine, so
     * scripts/preview.sh captures nothing and the preview/ directories are
     * empty. It is here so a frame appears the day one can be taken.
     *
     * Same discipline as /downloads: validate, REBUILD the name, and confine
     * sendFile with a root. No byte the client sent reaches a path join.
     */
    app.get('/api/games/:slug/preview/:file', (req, res) => {
        const { slug } = req.params;
        const name = previewFileName(req.params.file);
        if (!isValidSlug(slug) || !name) {
            fail(res, 404, 'no such screenshot', { code: API_CODES.NOT_FOUND });
            return;
        }
        /* Checked BEFORE sendFile, because this route never consulted a
         * record at all -- its only authority was whether the PNG happened to
         * exist on disk. A screenshot is a picture of the game. */
        if (!mayReach(slug, req)) {
            fail(res, 404, 'no such screenshot', { code: API_CODES.NOT_FOUND });
            return;
        }
        res.sendFile(name, { root: previewDir(repoRoot, slug), dotfiles: 'deny' }, (cause) => {
            if (cause && !res.headersSent) {
                fail(res, 404, 'no such screenshot', { slug, code: API_CODES.NOT_FOUND });
            }
        });
    });

    /*
     * GET /downloads/<slug>-sd.zip   (the SD package, the normal way to play)
     * GET /downloads/<slug>-disc.iso (the collector disc, modded consoles only)
     *
     * The route is :file rather than the prompt's literal ":slug-sd.zip",
     * which is not a parameter Express 5 would read the way it looks --
     * path-to-regexp@8 would take the name as `slug` and leave "-sd.zip" as
     * a literal, which happens to work and is far too subtle to rely on.
     *
     * None of the client's bytes reach the filesystem. The name is matched
     * against exactly what slugify can produce, the slug is extracted, and
     * the filename is REBUILT from it -- so "../" cannot survive the round
     * trip even in principle, and sendFile is additionally confined by root.
     * Both artifacts go through the one resolver so that discipline exists
     * once rather than in two copies that can drift apart.
     */
    /*
     * GET /play/<slug>/<file> -- the Godot web build of a game, so it can be
     * played in the browser with nothing installed.
     *
     * The same discipline as /downloads and the preview route: the slug is
     * validated, the file name must be a plain name (no slashes, no leading
     * dot), visibility is checked BEFORE any byte is read, and sendFile is
     * confined by a root. Godot's single-threaded web export needs no
     * cross-origin isolation headers, which is why the template exports with
     * thread support off.
     */
    /*
     * WHERE A GAME MAY RUN, Prompt 55. A web build is code somebody else
     * wrote -- a Godot game can call HTTPRequest or JavaScriptBridge -- and
     * served from this origin it would run with the visitor's session: it
     * could read their key, mint a token, push to their repositories. So:
     *
     *   - with a play origin configured, games are served ONLY there, from a
     *     site that holds no Quovel cookie, under playCsp (connect-src 'self':
     *     the game can fetch its own files and nothing else). A request for
     *     /play on the main site is sent there. A private game needs a
     *     short-lived signed ticket in its path, which only the game page of
     *     somebody allowed to see it is handed.
     *   - with no sign-in configured there are no sessions to steal -- one
     *     operator on loopback -- so the old same-origin route stays, still
     *     under playCsp.
     *   - signed-in and no play origin: browser play is OFF, and the game page
     *     says so, because there is no safe place to run it.
     */
    const policy = play ?? { mode: 'same-origin', csp: playCsp() };
    const sendPlay = (res, slug, file) => {
        res.setHeader('Content-Security-Policy', policy.csp);
        res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
        res.removeHeader('X-Frame-Options');
        res.sendFile(file, { root: browserPlayDir(repoRoot, slug), dotfiles: 'deny' }, (cause) => {
            if (cause && !res.headersSent) {
                fail(res, 404, 'nothing to play here', { slug, code: API_CODES.NOT_FOUND });
            }
        });
    };
    const nothing = (res) => fail(res, 404, 'nothing to play here', { code: API_CODES.NOT_FOUND });

    app.get('/play/:slug/:file', (req, res) => {
        const { slug, file } = req.params;
        if (!isValidSlug(slug) || !BROWSER_PLAY_FILE.test(file)) {
            nothing(res);
            return;
        }
        if (policy.mode === 'off') {
            fail(res, 404, 'browser play is switched off on this server until it has a separate play origin '
                + '(QUOVEL_PLAY_ORIGIN) -- see docs/SECURITY.md', { code: API_CODES.NOT_FOUND });
            return;
        }
        if (policy.mode === 'separate' && !req.quovelPlayHost) {
            res.redirect(302, `${policy.origin}/play/${slug}/${file}`);
            return;
        }
        if (!mayReach(slug, req)) {
            nothing(res);
            return;
        }
        sendPlay(res, slug, file);
    });

    /* A private game's build, behind a ticket the game page minted for
     * somebody allowed to see it. The play origin only. */
    app.get('/play/:slug/:ticket/:file', (req, res) => {
        const { slug, ticket, file } = req.params;
        if (policy.mode !== 'separate' || !req.quovelPlayHost
            || !isValidSlug(slug) || !BROWSER_PLAY_FILE.test(file) || !policy.tickets.check(slug, ticket)) {
            nothing(res);
            return;
        }
        sendPlay(res, slug, file);
    });

    /*
     * GET /desktop/<slug>/<platform> -- the Windows, Mac or Linux download of
     * a Godot game (dist/<slug>-<platform>.zip). The same reach rule as
     * /play and /downloads: a private game's build is not a stranger's.
     */
    app.get('/desktop/:slug/:platform', (req, res) => {
        const { slug, platform } = req.params;
        const known = DESKTOP_PLATFORMS.some((p) => p.platform === platform);
        if (!isValidSlug(slug) || !known || !mayReach(slug, req)) {
            fail(res, 404, 'no such download', { code: API_CODES.NOT_FOUND });
            return;
        }
        res.download(desktopZip(repoRoot, slug, platform), `${slug}-${platform}.zip`, (cause) => {
            if (cause && !res.headersSent) {
                fail(res, 404, 'no such download', { slug, code: API_CODES.NOT_FOUND });
            }
        });
    });

    app.get('/downloads/:file', (req, res) => {
        const target = downloadTarget(req.params.file);
        if (!target) {
            /* Every suffix downloadTarget() accepts, named from the same
             * constants it matches on -- so a sixth package type cannot be
             * accepted by the route and left out of the message. */
            fail(res, 404,
                'not a package name: expected <game> followed by '
                + `${DOWNLOAD_SUFFIX}, ${DISC_SUFFIX}, ${PS1_SUFFIX}, `
                + `${GBA_SUFFIX}, ${PSP_SUFFIX}, ${GENESIS_SUFFIX}, `
                + `${N64_SUFFIX}, ${NDS_SUFFIX}, ${DREAMCAST_SUFFIX} `
                + `or ${DREAMCAST_ISO_SUFFIX}`,
                { code: API_CODES.NOT_FOUND });
            return;
        }

        const { slug, name, kind } = target;

        /*
         * THE RECORD IS READ FIRST HERE, AND THAT IS A CHANGE WORTH
         * EXPLAINING, because this route's authority has always been dist/
         * and never games/.
         *
         * The two are genuinely decoupled: dist/ holds platformer-sd.zip,
         * top-down-sd.zip, pointer-shooter-sd.zip and wii-starter-sd.zip,
         * none of which has a games/ directory at all -- they are the
         * toolchain's reference builds. So a filter written over the game
         * LISTING would have left this byte path wide open, serving the
         * playable package of any private game to anybody who could guess the
         * name. The check moved to the front.
         *
         * A slug with no record still serves, which reads like a hole and is
         * not one: those four reference zips are exactly that case, nobody
         * owns them, and refusing them would break `make` for no gain. The
         * rule is the same one visibility.js states for every surface -- a
         * record that does not exist cannot claim ownership.
         *
         * AND IT COVERS THE DISC. Prompt 25 added a second artifact through
         * this one route while Prompt 26 was on a branch, so the merge decided
         * whether a private game's .iso was downloadable by anyone who could
         * guess the name. It is gated here rather than beside sendFile because
         * the check is on the SLUG, which both artifacts share -- one question
         * asked once, instead of a second copy to forget.
         */
        if (!mayReach(slug, req)) {
            fail(res, 404, 'no such game', { slug, code: API_CODES.NOT_FOUND });
            return;
        }

        res.sendFile(name, { root: distDir(repoRoot), dotfiles: 'deny' }, (cause) => {
            if (!cause || res.headersSent) {
                return;
            }
            /*
             * A game can exist and have no package: a failed run still
             * leaves a .dol behind, and finish.js fails at the description
             * check which is after the build. So this says which it is.
             *
             * A missing disc is the ordinary case rather than a fault -- most
             * games never get pressed -- so the message names the script that
             * would make one instead of implying something broke.
             */
            const detail = readGameDetail({
                repoRoot, slug, job: queue.job(slug), viewer: viewer(req), base: apiBase(req),
            });
            if (!detail) {
                fail(res, 404, 'no such game', { slug, code: API_CODES.NOT_FOUND });
                return;
            }
            fail(res, 404, kind === 'disc image'
                ? `"${slug}" has no disc image -- run: ./scripts/make-disc.sh games/${slug}`
                : `"${slug}" has no ${kind} -- its status is "${detail.status}"`,
            { slug, code: API_CODES.NOT_FOUND });
        });
    });
}
