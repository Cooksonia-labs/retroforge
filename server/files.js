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
    DOWNLOAD_SUFFIX,
    distDir,
    isValidSlug,
    previewDir,
    previewFileName,
    readGameDetail,
    slugFromDownloadName,
    zipName,
} from './games.js';

/**
 * @param {{
 *   app: object, repoRoot: string, queue: object, viewer: Function,
 *   mayReach: Function, fail: Function,
 * }} input
 */
export function registerFileRoutes({ app, repoRoot, queue, viewer, mayReach, fail }) {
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
            fail(res, 404, 'no such screenshot');
            return;
        }
        /* Checked BEFORE sendFile, because this route never consulted a
         * record at all -- its only authority was whether the PNG happened to
         * exist on disk. A screenshot is a picture of the game. */
        if (!mayReach(slug, req)) {
            fail(res, 404, 'no such screenshot');
            return;
        }
        res.sendFile(name, { root: previewDir(repoRoot, slug), dotfiles: 'deny' }, (cause) => {
            if (cause && !res.headersSent) {
                fail(res, 404, 'no such screenshot', { slug });
            }
        });
    });

    /*
     * GET /downloads/<slug>-sd.zip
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
     */
    app.get('/downloads/:file', (req, res) => {
        const slug = slugFromDownloadName(req.params.file);
        if (!slug) {
            fail(res, 404, `not a package name: expected <game>${DOWNLOAD_SUFFIX}`);
            return;
        }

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
         */
        if (!mayReach(slug, req)) {
            fail(res, 404, 'no such game', { slug });
            return;
        }

        const name = zipName(slug);
        res.sendFile(name, { root: distDir(repoRoot), dotfiles: 'deny' }, (cause) => {
            if (!cause || res.headersSent) {
                return;
            }
            /*
             * A game can exist and have no package: a failed run still
             * leaves a .dol behind, and finish.js fails at the description
             * check which is after the build. So this says which it is.
             */
            const detail = readGameDetail({
                repoRoot, slug, job: queue.job(slug), viewer: viewer(req),
            });
            fail(res, 404, detail
                ? `"${slug}" has no SD package -- its status is "${detail.status}"`
                : 'no such game', { slug });
        });
    });
}
