/*
 * studio-matrix.js -- the build matrix, over data that actually exists.
 *
 * WHAT THIS PANEL IS NOT. The brief asks for "target x last build x status",
 * and the obvious reading -- nine consoles crossed with the connected
 * repository's build history -- HAS NO DATA SOURCE AND CANNOT BE GIVEN ONE
 * HERE. Four separate reasons, each measured rather than assumed:
 *
 *   1. A studio session builds for exactly ONE target. studio-worker.js's
 *      run_build calls detectToolchain and builds whatever it answers, and
 *      detectToolchain refuses outright on an ambiguous project. Nine rows
 *      per repository is fiction.
 *   2. The build attempts are not recorded with a target anyway. tools.js
 *      records `attempt N: BUILT|FAILED`; the console appears only in the
 *      string handed to the agent.
 *   3. toolchain/build.sh's `build/.retroforge-target` stamp is destroyed
 *      every session -- prepareClone runs `git clean -fdx`, and `build/` is
 *      ignored, so `-x` removes it. It never survives to be read.
 *   4. game.json holds one target and one status, overwritten on re-run.
 *      There is no history of a slug's previous builds anywhere.
 *
 * So rather than paint nine cells green or nine cells "n/a" -- the same
 * dishonesty wearing opposite hats -- this renders the two true things:
 *
 *   matrixRows()   what THIS INSTANCE has forged, per console. Really is
 *                  target x last build x status, really is measured, and
 *                  answers a question worth asking: which of the nine cross
 *                  compilers has ever produced a binary here. Its subject is
 *                  the instance, not the connected repository, and the
 *                  heading has to say so or it misleads by omission.
 *   projectBuild() the connected repository's own build identity, as one
 *                  strip: which console it builds as, and how we know.
 *
 * THE REFUSAL IS THE PRIMARY STATE, NOT AN EDGE CASE. detectToolchain
 * refuses on Retro Forge's own repository -- its root makefile is a host test
 * harness, exactly as CLAUDE.md predicts -- so on the machine this was
 * written on, a refusal with its reason is what the strip usually shows. It
 * is designed first below for that reason.
 */

import { ago, stateKind, stateWords } from './app.js';
import { installNote } from './install.js';

/* app.css class names rather than colours, so both themes are correct for
 * free. `.state` alone is amber, `.state.ok` green, `.state.failed` coral,
 * and `.badge.mute` is the grey "nothing has happened here". */
function chipFor(status) {
    const kind = stateKind(status);
    if (kind === 'ok') {
        return 'state ok';
    }
    if (kind === 'failed') {
        return 'state failed';
    }
    /* building / queued / interrupted / no-record / unreadable: something is
     * or was happening, which is the amber case. */
    return 'state';
}

/**
 * One row per console, newest build first within each.
 *
 * @param {object[]} games `/api/games`'s rows -- `{slug, title, target,
 *                          status, createdAt, download}`. `target` is never
 *                          null (games.js resolves a missing one to the Wii,
 *                          since a record without one predates the choice).
 * @param {string[]} targets the console order, from install.js's TARGETS.
 * @returns {object[]} one row per target, in TARGETS order
 */
export function matrixRows(games, { targets }) {
    const rows = Array.isArray(games) ? games : [];

    return targets.map((target) => {
        const mine = rows.filter((game) => game?.target === target);

        /*
         * Newest by createdAt, and a row with no date sorts LAST rather than
         * first. A missing createdAt means a game older than the record
         * format; treating null as newest would let the oldest thing on disk
         * claim to be the last build of that console.
         */
        const newest = mine
            .slice()
            .sort((a, b) => String(b?.createdAt ?? '').localeCompare(String(a?.createdAt ?? '')))
            .find(Boolean) ?? null;

        const label = installNote(target).pickerLabel;

        if (newest === null) {
            return {
                target,
                label,
                built: false,
                count: 0,
                status: null,
                /* Not "failed", and not blank. This console has simply never
                 * been asked for on this instance. */
                words: 'Never built here',
                chip: 'badge mute',
                when: '',
                createdAt: null,
                slug: null,
                title: null,
            };
        }

        return {
            target,
            label,
            built: true,
            count: mine.length,
            status: newest.status ?? null,
            words: stateWords(newest.status),
            chip: chipFor(newest.status),
            when: ago(newest.createdAt),
            createdAt: newest.createdAt ?? null,
            slug: newest.slug ?? null,
            title: newest.title ?? null,
        };
    });
}

/**
 * The connected repository's build identity, from detectToolchain's answer.
 *
 * REFUSAL FIRST. `{ok:false}` carries `reason` and `looked`, and both are
 * shown: "this does not build" without saying what was looked for sends
 * somebody hunting for a Makefile that is already there.
 *
 * @param {object|null} detected detectToolchain's answer, or null when there
 *                               is no clone to inspect yet
 * @returns {{known: boolean, target: string|null, label: string|null,
 *            marker: string|null, file: string|null, declared: boolean,
 *            reason: string|null, looked: string[], ambiguous: boolean}}
 */
export function projectBuild(detected) {
    if (!detected) {
        return {
            known: false,
            target: null,
            label: null,
            marker: null,
            file: null,
            declared: false,
            reason: 'No clone yet — run a session and this fills in.',
            looked: [],
            ambiguous: false,
        };
    }

    if (detected.ok !== true) {
        const looked = Array.isArray(detected.looked) ? detected.looked : [];
        return {
            known: false,
            target: null,
            label: null,
            marker: null,
            file: null,
            declared: false,
            reason: detected.reason ?? 'This project\'s toolchain could not be determined.',
            looked,
            /*
             * Two consoles and no declaration is a REFUSAL rather than a
             * guess, and it reads differently from "no markers at all": one
             * is a project that needs `RETROFORGE_TARGET`, the other is a
             * project that builds with something this does not know. The
             * `looked` list holds target names in the ambiguous case and
             * marker strings otherwise, which is what distinguishes them.
             */
            ambiguous: looked.some((entry) => TARGET_NAME.test(entry)),
        };
    }

    return {
        known: true,
        target: detected.target,
        label: installNote(detected.target).pickerLabel,
        marker: detected.marker ?? null,
        file: detected.file ?? null,
        /* A declared RETROFORGE_TARGET is read BEFORE the markers, so saying
         * which of the two answered is the difference between "the project
         * says so" and "we inferred it from a rules file". */
        declared: detected.declared === true,
        reason: null,
        looked: [],
        ambiguous: false,
    };
}

/* An entry in `looked` that is a bare console name rather than a marker
 * sentence. Anchored, so `include $(DEVKITARM)/gba_rules` does not match on
 * the `gba` inside it. */
const TARGET_NAME = /^[a-z0-9]+$/;
