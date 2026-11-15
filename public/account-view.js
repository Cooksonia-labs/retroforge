/*
 * account-view.js -- the words on the AI & usage page, and the meter's sums.
 *
 * Separate from account.js, which resolves elements at import time and so
 * cannot be imported by a test. jsdom is not allowed here, so anything worth
 * asserting has to live in a module that touches no DOM at all -- the split
 * device-view.js already describes, for its reason.
 *
 * THE PAGE PROMPT 37 NEVER BUILT. `git grep "me/key" -- public/` returned
 * nothing before this: the key store, the verification, the routes and the
 * metering all existed and no page ever offered them to anybody. So the point
 * of this file is not new plumbing, it is saying out loud, per mode, WHO PAYS
 * AND WHERE THE MODEL RUNS.
 *
 * `runsPerDay: null` MEANS UNENFORCED, NOT ZERO, and that is the one number on
 * this page that is easy to get catastrophically wrong. server/queue.js
 * returns null when an instance has no daily limit configured, so a meter
 * written as `${runsToday} of ${runsPerDay}` renders "0 of 0" -- which reads
 * as "you have no runs left" on exactly the instances that have no limit at
 * all. Every function here is written against that case first.
 */

/** The three ways to pay, in the order the page offers them. */
export const MODES = Object.freeze(['free', 'key', 'local']);

/*
 * WHO PAYS AND WHERE THE MODEL RUNS, per mode.
 *
 * Two sentences each, because they are two different questions and conflating
 * them is how somebody ends up surprised by a bill. "Your key, our server" is
 * not the same promise as "your subscription, your machine", and a user
 * choosing between them is choosing exactly that.
 */
const MODE_WORDS = Object.freeze({
    free: {
        title: 'The free tier',
        pays: 'We pay. The agent runs on this server, on its key.',
        runs: 'Capped per day, and the whole instance pauses if its monthly '
            + 'budget runs out. Nothing to set up.',
    },
    key: {
        title: 'Your own API key',
        pays: 'You pay your AI provider directly, at their per-token rates.',
        runs: 'The agent still runs on this server, on the key you store here. '
            + 'Not counted against the free tier and not against this '
            + 'instance\'s monthly cap \u2014 but builds stay rate-limited either '
            + 'way, because compute is compute.',
    },
    local: {
        title: 'Your subscription, through your terminal',
        pays: 'You pay nothing extra \u2014 it uses the Claude or ChatGPT plan you '
            + 'already have. We pay for the build.',
        runs: 'The agent runs ON YOUR MACHINE, through your own signed-in CLI. '
            + 'A consumer subscription cannot be used from a server, which is '
            + 'why this mode exists at all.',
    },
});

/** The copy for one mode. Unknown names are named rather than dropped. */
export function modeWords(mode) {
    return MODE_WORDS[mode] ?? {
        title: mode,
        pays: 'This page does not recognise that mode.',
        runs: '',
    };
}

/**
 * Which mode this account is actually using right now.
 *
 * READ OFF THE USAGE, not off what is stored. A broken key is not a key in
 * use: server/create.js falls back to the house tier for one, so a page
 * reporting "your own key" about it would contradict the run that is about to
 * happen. `local` is never the answer here -- a local run is something a
 * person does from a terminal, not a setting on an account.
 */
export function activeMode(usage) {
    return usage?.byok === true ? 'key' : 'free';
}

/**
 * The meter, as text and as a fraction.
 *
 * Returns `{ line, detail, fraction }`, where `fraction` is null whenever
 * there is no honest bar to draw -- which the caller must render as NO BAR
 * rather than as an empty one. An empty bar is a reading; the absence of a
 * limit is not.
 *
 * Five cases, and only the first is the ordinary one:
 *
 *   a daily limit, on the house key   "3 of 5 free runs used today"
 *   NO daily limit configured         "3 runs today. This instance sets no
 *                                      daily limit." -- never "3 of 0"
 *   on your own key                   "Your own key is paying" and NO count,
 *                                      because runsToday is null for a BYOK
 *                                      account and a 0 would read as "you
 *                                      have not forged today"
 *   the tier is spent                 says so, and says what to do about it
 *   the instance is paused            says that instead, because it outranks
 *                                      a personal allowance
 */
export function meter(usage) {
    const runsToday = Number.isInteger(usage?.runsToday) ? usage.runsToday : null;
    const runsPerDay = Number.isInteger(usage?.runsPerDay) ? usage.runsPerDay : null;
    const byok = usage?.byok === true;

    if (byok) {
        const provider = typeof usage?.byokProvider === 'string' ? usage.byokProvider : null;
        return {
            line: provider
                ? `Your own ${providerLabel(provider)} key is paying for forges.`
                : 'Your own key is paying for forges.',
            detail: 'The free tier\'s daily allowance does not apply, and neither '
                + 'does this instance\'s monthly cap.',
            fraction: null,
        };
    }

    if (usage?.freeTierPaused === true) {
        return {
            line: 'The free tier is paused on this instance.',
            detail: 'Its monthly budget is spent. Add your own key, or run the '
                + 'agent on your own machine \u2014 both keep working while this '
                + 'is paused.',
            fraction: null,
        };
    }

    if (runsPerDay === null) {
        /*
         * THE "0 of 0" CASE. No limit configured, so there is nothing to be
         * a fraction OF -- and a bar here would be drawn at 0% or 100% and
         * mean neither.
         */
        return {
            line: runsToday === null
                ? 'Forges today are on the free tier.'
                : `${runsToday} forge${runsToday === 1 ? '' : 's'} today, on the free tier.`,
            detail: 'This instance sets no daily limit.',
            fraction: null,
        };
    }

    const used = runsToday ?? 0;
    const left = Math.max(0, runsPerDay - used);
    if (usage?.freeTierExhausted === true || left === 0) {
        return {
            line: `${used} of ${runsPerDay} free forges used today \u2014 that is all of them.`,
            detail: 'It resets at midnight UTC. Your own key or your own machine '
                + 'is not limited this way.',
            /* Clamped: a count above the limit is possible if the limit was
             * lowered, and a bar past its end is a rendering bug on screen. */
            fraction: 1,
        };
    }
    return {
        line: `${used} of ${runsPerDay} free forges used today.`,
        detail: `${left} left. It resets at midnight UTC.`,
        fraction: used / runsPerDay,
    };
}

/** A vendor's name as a person writes it. */
export function providerLabel(provider) {
    return { anthropic: 'Anthropic', openai: 'OpenAI' }[provider]
        /* Named, never dropped: a server that grows a third vendor must not
         * have it vanish from the page that exists to list them. */
        ?? provider;
}

/**
 * The label over one provider's input box.
 *
 * "YOUR", NEVER "A", and that is a fix for a defect only the rendered page
 * showed: `Paste a ${label} API key` reads "Paste a Anthropic API key" and
 * "Paste a OpenAI API key" -- both vendors this server supports begin with a
 * vowel sound, so the straightforward article is wrong for every one of them.
 *
 * Choosing the article per vendor would work and would be wrong again the
 * first time somebody adds a provider beginning with a consonant and forgets.
 * Dropping it is correct for every name there will ever be, and it reads
 * better besides: it is the user's key.
 */
export function keyFieldLabel(provider) {
    return `Paste your ${providerLabel(provider)} API key`;
}

/** Where a vendor's keys are made, for the link under each form. */
export function providerConsole(provider) {
    return {
        anthropic: 'https://console.anthropic.com/settings/keys',
        openai: 'https://platform.openai.com/api-keys',
    }[provider] ?? null;
}

/**
 * What one provider's key row says.
 *
 * `broken` is its own state and never collapsed into "no key". A record that
 * will not decrypt means the user HAS a key and runs are silently going out
 * on the house tier -- telling them to add one would send them to re-paste a
 * credential that is already there, and would not mention the real problem.
 */
export function keyRow(provider, described) {
    const label = providerLabel(provider);
    if (described?.broken === true) {
        return {
            provider,
            label,
            state: 'broken',
            /* The card's heading already says which vendor this is, so the
             * line does not repeat it -- "Anthropic" above "Anthropic: a key
             * ending AB12" reads as a stutter on screen. */
            line: 'This key is on file and cannot be read.',
            detail: 'Forges are going out on the free tier until it is replaced. '
                + 'Remove it and add it again.',
            action: 'Replace',
        };
    }
    if (described?.byok === true) {
        const hint = typeof described.keyHint === 'string' ? described.keyHint : null;
        const added = typeof described.addedAt === 'string' ? described.addedAt : null;
        return {
            provider,
            label,
            state: 'stored',
            line: hint ? `A key ending ${hint}.` : 'A key is stored.',
            detail: added ? `Added ${added.slice(0, 10)}.` : '',
            action: 'Replace',
        };
    }
    return {
        provider,
        label,
        state: 'absent',
        line: 'No key stored.',
        detail: '',
        action: 'Save',
    };
}

/**
 * Every provider's row, in a fixed order.
 *
 * Driven off the SERVER'S list rather than a copy here, so a vendor this page
 * has never heard of still gets a form -- and `providerLabel` names it rather
 * than hiding it. A page that silently omitted a provider the server supports
 * would read as "not supported".
 */
export function keyRows(described) {
    const providers = described && typeof described === 'object'
        ? Object.keys(described)
        : [];
    return providers.sort().map((provider) => keyRow(provider, described[provider]));
}

/**
 * The commands that set up a local run, for copying.
 *
 * Both CLIs, because either works, and in the order `forge new --local`
 * detects them. The install line and the sign-in line are separate steps on
 * purpose: `npm i -g` succeeding is the easy half, and somebody who stops
 * there gets "found an agent CLI, but cannot use it".
 */
export function localSetup() {
    return [
        {
            label: 'Claude Code, on a Claude subscription',
            steps: [
                'npm i -g @anthropic-ai/claude-code',
                'claude login',
            ],
        },
        {
            label: 'the Codex CLI, on a ChatGPT subscription',
            steps: [
                'npm i -g @openai/codex',
                'codex login',
            ],
        },
        {
            label: 'then, in any directory',
            steps: [
                'npm i -g @retroforge/cli',
                'forge login',
                'forge new "a lone diver exploring a sunken city" --local',
            ],
        },
    ];
}
