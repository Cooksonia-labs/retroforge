/*
 * admin.js -- what this instance has spent, for whoever runs it.
 *
 * REGISTERED BEFORE express.static, AND THAT IS THE WHOLE REASON THIS IS A
 * ROUTE RATHER THAN JUST A PAGE. app.js mounts the front end with
 * `{ extensions: ['html'] }`, and its own comment records the consequence:
 * "/about resolves through `extensions` without a route of its own". So
 * dropping a public/admin.html into place would publish an UNAUTHENTICATED
 * /admin immediately, with no route written and nothing to review. Prompt 26
 * met the same trap with /game.html and solved it the same way.
 *
 * The page itself holds no data -- it fetches -- so the leak would be the
 * shape of the thing rather than the numbers. That is still a leak: it tells
 * a stranger this instance has an admin page and invites them to look for the
 * endpoint behind it.
 *
 * WHY THE TOTALS ARE DERIVED HERE RATHER THAN READ FROM A COUNTER. Same
 * reason queue.js derives its quotas and lineage.js derives remixCount: the
 * records already hold the fact, and a second copy drifts. The cap and this
 * page must agree to the cent or the page is worse than useless -- somebody
 * would read "under the cap" on a paused instance -- so both read the same
 * records through the same arithmetic.
 */

import { listGames } from '../forge/game-json.js';
import { isHouseRun } from '../forge/game-json.js';

/** "2026-10" from an ISO string, the same prefix compare queue.js uses. */
const monthOf = (iso8601) => (typeof iso8601 === 'string' ? iso8601.slice(0, 7) : '');

/**
 * Spend per month, newest first, in cents.
 *
 * Dollars are summed per month and rounded once, not per record: game.json
 * holds fractional dollars as the API reports them, and rounding two hundred
 * records before adding them would drift by up to a dollar.
 *
 * @param {Array<object>} games rows from listGames()
 * @returns {Array<{month: string, cents: number, runs: number, tokens: number|null,
 *                  unmeasured: number}>}
 */
export function spendByMonth(games) {
    const months = new Map();
    for (const game of games) {
        const record = game.record;
        if (!record) {
            continue;
        }
        const month = monthOf(record.createdAt);
        if (month === '') {
            continue;
        }
        const row = months.get(month)
            ?? {
                month, dollars: 0, runs: 0, tokens: null, unmeasured: 0,
                byokDollars: 0, byokRuns: 0,
            };
        row.runs += 1;
        /*
         * PROMPT 37 SPLITS THE TOTAL, because only one half is the
         * operator's bill. A run on a user's own Anthropic key costs this
         * instance nothing and must not count toward
         * monthlySpendCapUsdCents -- server/queue.js:spentThisMonthCents
         * filters the same way, through the same isHouseRun, because
         * this file's own header says the page and the pause must not be
         * able to disagree about the cap.
         *
         * It is still SHOWN. An operator wants to know how much forging
         * their instance is doing, and a column that silently vanished
         * when somebody added a key would make the place look quiet.
         */
        if (!isHouseRun(record)) {
            row.byokRuns += 1;
            if (typeof record.costUsd === 'number' && Number.isFinite(record.costUsd)) {
                row.byokDollars += record.costUsd;
            }
            if (typeof record.tokens === 'number' && Number.isFinite(record.tokens)) {
                row.tokens = (row.tokens ?? 0) + record.tokens;
            }
            months.set(month, row);
            continue;
        }
        if (typeof record.costUsd === 'number' && Number.isFinite(record.costUsd)) {
            row.dollars += record.costUsd;
        } else {
            /*
             * Counted and SHOWN rather than ignored. These are runs that
             * predate Prompt 28, or whose reply could not be parsed -- the
             * cap cannot see them either, so a page that silently dropped
             * them would make the total look more complete than it is. The
             * number beside it is the honest caveat.
             */
            row.unmeasured += 1;
        }
        if (typeof record.tokens === 'number' && Number.isFinite(record.tokens)) {
            row.tokens = (row.tokens ?? 0) + record.tokens;
        }
        months.set(month, row);
    }

    return [...months.values()]
        .map(({ dollars, byokDollars, ...rest }) => ({
            ...rest,
            cents: Math.round(dollars * 100),
            byokCents: Math.round(byokDollars * 100),
        }))
        .sort((a, b) => b.month.localeCompare(a.month));
}

/**
 * Registers the admin page and its endpoint.
 *
 * @param {{
 *   app: object, repoRoot: string, auth: object, limits: object,
 *   now?: Function, sendPage: Function,
 * }} input
 */
export function registerAdminRoutes({
    app, repoRoot, auth, limits, now = () => new Date(), sendPage,
}) {
    /*
     * BOTH SPELLINGS. express.static's `extensions: ['html']` would serve
     * /admin from public/admin.html, and /admin.html directly -- so gating
     * only the pretty one leaves the other wide open. Prompt 26's
     * /game.html route is registered for the explicit name for the same
     * reason.
     */
    for (const path of ['/admin', '/admin.html']) {
        app.get(path, (req, res) => {
            if (!auth.requireAdmin(req, res)) {
                return;
            }
            sendPage(res);
        });
    }

    /*
     * GET /api/admin/spend -- the numbers behind the page.
     *
     * Months, the cap, and what is left. `limits` is passed in rather than
     * re-read so that this page and the queue's pause cannot disagree about
     * the cap: one load, one number.
     */
    app.get('/api/admin/spend', (req, res) => {
        if (!auth.requireAdmin(req, res)) {
            return;
        }

        const months = spendByMonth(listGames(repoRoot));
        const thisMonth = monthOf(now().toISOString());
        const current = months.find((row) => row.month === thisMonth)
            ?? { month: thisMonth, cents: 0, runs: 0, tokens: null, unmeasured: 0 };
        const capCents = limits?.monthlySpendCapUsdCents ?? null;

        res.json({
            month: thisMonth,
            capCents,
            spentCents: current.cents,
            /*
             * The same comparison queue.js makes, so the page cannot say
             * "under the cap" on an instance that is refusing to forge. Null
             * cap means unenforced, which is only reachable in a test.
             */
            paused: Number.isFinite(capCents) ? current.cents >= capCents : false,
            remainingCents: Number.isFinite(capCents)
                ? Math.max(0, capCents - current.cents)
                : null,
            current,
            months,
        });
    });
}
