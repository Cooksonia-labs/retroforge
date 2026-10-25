/*
 * admin.js -- the spend page.
 *
 * NO innerHTML, like every other file here. test/public/no-html-sinks.test.js
 * scans this directory and generates a test per file, so a new one is covered
 * the moment it lands. Rows are built with createElement and filled with
 * textContent.
 *
 * It renders whatever /api/admin/spend returns and nothing else. The route is
 * gated server-side -- a non-admin gets a 404 from the page itself, so this
 * module never runs for them -- and that is deliberate: this file makes no
 * decision about who may see the numbers, because a front end that thought it
 * did would be one refactor away from being the only thing that checked.
 */

import { api, initChrome } from './app.js';

initChrome();

const $ = (id) => document.getElementById(id);

/** Cents to "$12.34". Money is integer cents everywhere; this is the one
 * place it becomes a string, and it never becomes a float on the way. */
const money = (cents) => `$${(cents / 100).toFixed(2)}`;

/** "2026-10" to "October 2026", without parsing it as a date. */
function monthName(month) {
    const [year, number] = String(month).split('-');
    const names = ['January', 'February', 'March', 'April', 'May', 'June',
        'July', 'August', 'September', 'October', 'November', 'December'];
    const name = names[Number(number) - 1];
    /* A month this cannot read is shown as it was stored rather than as
     * "undefined NaN" -- the records are hand-editable. */
    return name && year ? `${name} ${year}` : String(month);
}

const count = (n, one, many) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

function cell(row, text, { bold = false } = {}) {
    const td = document.createElement('td');
    td.textContent = text;
    if (bold) {
        td.style.fontWeight = '700';
    }
    row.appendChild(td);
    return td;
}

function render(spend) {
    $('a-month').textContent = `This month — ${monthName(spend.month)}`;

    /*
     * The headline says the state first, because "paused" is the thing
     * somebody opening this page at speed needs to know. The same comparison
     * the queue makes, from the same records, so the two cannot disagree.
     */
    if (spend.capCents === null) {
        $('a-headline').textContent = `${money(spend.spentCents)} spent. No cap is configured.`;
        $('a-bar').value = 0;
    } else {
        const pct = spend.capCents > 0
            ? Math.min(100, Math.round((spend.spentCents / spend.capCents) * 100))
            : 100;
        $('a-bar').value = pct;
        $('a-bar').setAttribute('aria-label',
            `${money(spend.spentCents)} of ${money(spend.capCents)} spent`);
        $('a-headline').textContent = spend.paused
            ? `Forging is PAUSED — ${money(spend.spentCents)} of ${money(spend.capCents)} spent.`
            : `${money(spend.spentCents)} of ${money(spend.capCents)} spent `
              + `— ${money(spend.remainingCents)} left.`;
        $('a-note').textContent = spend.paused
            ? 'It resumes at the start of next month, or when you raise '
              + 'monthlySpendCapUsdCents in server/limits.json.'
            : `${pct}% of this month's cap, across ${count(spend.current.runs, 'run', 'runs')}.`;
    }

    if (spend.current.unmeasured > 0) {
        const note = $('a-unmeasured');
        note.hidden = false;
        note.textContent = `${count(spend.current.unmeasured, 'run', 'runs')} this month `
            + 'recorded no cost, so they are not in the total above — and the cap cannot '
            + 'see them either.';
    }

    const rows = $('a-rows');
    if (spend.months.length === 0) {
        $('a-empty').hidden = false;
        return;
    }
    for (const month of spend.months) {
        const tr = document.createElement('tr');
        const isNow = month.month === spend.month;
        if (isNow) {
            tr.className = 'is-now';
        }
        cell(tr, monthName(month.month));
        cell(tr, money(month.cents));
        /* The unmeasured count rides in the games column, because a reader
         * comparing the money to the game count needs to know some of those
         * games are not in the money. */
        cell(tr, month.unmeasured > 0
            ? `${month.runs} (${month.unmeasured} uncosted)`
            : String(month.runs));
        cell(tr, month.tokens === null ? '—' : month.tokens.toLocaleString('en-US'));
        rows.appendChild(tr);
    }
}

api('/api/admin/spend')
    .then(render)
    .catch((error) => {
        /* The server's own sentence, like everywhere else in this front end. */
        $('a-headline').textContent = error.message;
    });
