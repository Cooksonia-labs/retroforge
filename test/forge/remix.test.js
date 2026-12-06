/*
 * `forge remix <parent> "<change>"` and `forge list`.
 *
 * The sharpest thing tested here is what a remix must NOT inherit. A template
 * contains no description.md, game.json or forge-log.md; a forged game contains
 * all three, and copying them is the Prompt 16 stale-.dol trap wearing a new
 * costume -- an inherited description.md satisfies Prompt 17's description
 * check INSTANTLY, with the parent's prose, and ships a game described as
 * something it is not.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
    appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync,
    readFileSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { STATUS_FAILED, STATUS_OK, listGames, writeGameJson } from '../../forge/game-json.js';
import { renderList } from '../../forge/list.js';
import { createLog } from '../../forge/log.js';
import { PrepareError } from '../../forge/prepare.js';
import { ForgeError, forge, remix } from '../../forge/run.js';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const PARENT_PROMPT = 'pong but the paddles are sharks';
const PARENT_SLUG = 'pong-but-the-paddles-are-sharks';
const CHANGE = 'make the sharks electric and add a storm';
const CHILD_SLUG = 'make-the-sharks-electric-and-add-a-storm';

function fakeRepo() {
    const root = mkdtempSync(join(tmpdir(), 'retroforge-remix-'));
    test.after(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, 'templates'), { recursive: true });
    cpSync(join(REPO, 'templates'), join(root, 'templates'), {
        recursive: true,
        filter: (src) => !basename(src).startsWith('.'),
    });
    cpSync(join(REPO, 'CLAUDE.md'), join(root, 'CLAUDE.md'));
    return root;
}

function harness({ repoRoot, builds = [true], writesDescription = true, gitAfter = null }) {
    const calls = { claude: [], builds: [], verifies: [], icon: [], package: [] };
    let tick = 0;
    return {
        calls,
        deps: {
            readFile: (path) => readFileSync(path, 'utf8'),
            createLog,
            now: () => new Date(Date.UTC(2026, 9, 17, 12, 0, tick++)),
            gitStatusPaths: () => (gitAfter ? gitAfter() : []),
            runClaude: ({ cwd }) => {
                calls.claude.push({ cwd });
                appendFileSync(join(cwd, 'source', 'main.c'),
                    `\n/* fake edit ${calls.claude.length} */\n`);
                if (writesDescription) {
                    writeFileSync(join(cwd, 'description.md'),
                        `A paragraph written by run ${calls.claude.length} of the fake agent.\n`);
                }
                return {
                    argv: ['claude'], exitCode: 0, text: 'done', stderr: '',
                    costUsd: 0.1, turns: 3, sessionId: 'fake',
                    permissionDenials: [], isError: false, raw: '{}',
                };
            },
            runBuild: ({ gameDir }) => {
                const ok = builds[Math.min(calls.builds.length, builds.length - 1)];
                calls.builds.push({ gameDir, ok });
                return { ok, output: ok ? 'built' : 'error: nope', artifactPath: ok ? 'x' : null };
            },
            /* Prompt 42's second gate: `ok` waits on the verifier now, so a
             * pipeline harness that omits this throws. Always passes here --
             * remix's subject is lineage, not verification, and the gate
             * itself is exercised in test/forge/run.test.js. */
            runVerify: ({ gameDir, target }) => {
                calls.verifies.push({ gameDir, target });
                return { ok: true, tier: 'bytes', output: 'VERIFIED [bytes]' };
            },
            runIcon: ({ title }) => {
                calls.icon.push({ title });
                return { argv: [], ok: true, output: '' };
            },
            runPackage: ({ gameDir }) => {
                calls.package.push({ gameDir });
                return { argv: [], ok: true, output: '', zipPath: `${gameDir}-sd.zip` };
            },
            stdout: () => {},
        },
    };
}

/* A real forged parent, produced by actually running forge -- not hand-built,
 * so what remix copies is what forge genuinely leaves behind. */
function forgeParent(repoRoot) {
    const { deps } = harness({ repoRoot });
    const result = forge({ prompt: PARENT_PROMPT, repoRoot, options: {}, deps });
    assert.equal(result.ok, true, 'the parent should forge cleanly');
    return result;
}

test('a remix inherits the template and points at its parent', () => {
    const repoRoot = fakeRepo();
    forgeParent(repoRoot);

    const { deps } = harness({ repoRoot });
    const result = remix({ parentSlug: PARENT_SLUG, prompt: CHANGE, repoRoot, options: {}, deps });

    assert.equal(result.ok, true);
    assert.equal(result.slug, CHILD_SLUG);
    assert.equal(result.parent, PARENT_SLUG);

    const record = JSON.parse(
        readFileSync(join(repoRoot, 'games', CHILD_SLUG, 'game.json'), 'utf8'));
    assert.equal(record.parent, PARENT_SLUG);
    assert.equal(record.prompt, CHANGE, 'the record holds the CHANGE, not the parent prompt');
    assert.equal(record.template, 'top-down', 'inherited from the parent, not re-matched');
    assert.equal(record.status, STATUS_OK);
    assert.equal(record.title, 'MAKE SHARKS ELECTRIC', 'titled from the new prompt');
});

test('a remix belongs to the remixer and starts private, whatever the parent was', () => {
    /*
     * "A remix of someone's public game is the remixer's own and starts
     * private too." The parent here is alice's and PUBLIC, which is the case
     * that makes the bug possible: the tempting implementation inherits
     * ownership the way it inherits the template, and then every remix of a
     * popular game would belong to whoever wrote the original and be public on
     * their behalf.
     *
     * Ownership is read from `options`, not from `prepared`, precisely so it
     * cannot travel alongside `template` -- the one field that IS inherited.
     */
    const repoRoot = fakeRepo();
    const parentDeps = harness({ repoRoot }).deps;
    forge({
        prompt: PARENT_PROMPT,
        repoRoot,
        options: { owner: 'test:alice', visibility: 'public' },
        deps: parentDeps,
    });

    const { deps } = harness({ repoRoot });
    remix({
        parentSlug: PARENT_SLUG,
        prompt: CHANGE,
        repoRoot,
        options: { owner: 'test:bob', visibility: 'private' },
        deps,
    });

    const child = JSON.parse(
        readFileSync(join(repoRoot, 'games', CHILD_SLUG, 'game.json'), 'utf8'));
    assert.equal(child.owner, 'test:bob', 'the remixer owns it, not the original author');
    assert.equal(child.visibility, 'private');

    /* And the parent is untouched -- a remix must not quietly reclassify the
     * game it descends from, even though a reconcile rewrites its record. */
    const parent = JSON.parse(
        readFileSync(join(repoRoot, 'games', PARENT_SLUG, 'game.json'), 'utf8'));
    assert.equal(parent.owner, 'test:alice');
    assert.equal(parent.visibility, 'public');
    assert.equal(parent.remixCount, 1, 'the count still gets maintained across owners');
});

test('a remix inherits none of the parent\'s run artefacts', () => {
    /*
     * description.md is the dangerous one: Prompt 17 fails a run without one,
     * so an inherited copy would pass that check instantly with the PARENT's
     * prose. Asserted individually so a partial regression names itself.
     */
    const repoRoot = fakeRepo();
    forgeParent(repoRoot);

    const parentDir = join(repoRoot, 'games', PARENT_SLUG);
    for (const file of ['description.md', 'game.json', 'forge-log.md']) {
        assert.ok(existsSync(join(parentDir, file)), `premise: the parent has ${file}`);
    }
    const parentDescription = readFileSync(join(parentDir, 'description.md'), 'utf8');

    /* The remix's agent writes nothing, so anything present was inherited. */
    const { deps } = harness({ repoRoot, writesDescription: false });
    assert.throws(
        () => remix({ parentSlug: PARENT_SLUG, prompt: CHANGE, repoRoot, options: {}, deps }),
        (error) => {
            assert.ok(error instanceof ForgeError);
            assert.match(error.message, /description\.md is missing/,
                'the parent description must NOT have satisfied the check');
            return true;
        },
    );

    const childDir = join(repoRoot, 'games', CHILD_SLUG);
    assert.ok(!existsSync(join(childDir, 'description.md')));
    /* The child DOES get its own game.json and log -- written by its own run,
     * not copied -- so check the content rather than the presence. */
    const childRecord = JSON.parse(readFileSync(join(childDir, 'game.json'), 'utf8'));
    assert.equal(childRecord.slug, CHILD_SLUG, 'the child must not claim the parent slug');
    assert.equal(childRecord.status, STATUS_FAILED);
    const childLog = readFileSync(join(childDir, 'forge-log.md'), 'utf8');
    assert.equal((childLog.match(/# Forge log:/g) ?? []).length, 1,
        'two runs interleaved in one log');
    assert.match(childLog, new RegExp(`^# Forge log: ${CHILD_SLUG}$`, 'm'),
        "the child's log should be about the child");
    /*
     * NOT asserting the parent's description is absent from the log: the remix
     * instructions quote it deliberately, as context for what the game
     * currently is, and every instruction is logged verbatim. Its presence
     * there is the feature. What would be wrong is the parent's LOG being
     * copied, which the single heading above is what rules out.
     */
    assert.ok(parentDescription.length > 0, 'premise: the parent had a description to quote');
});

test('a remix carries the parent\'s code', () => {
    const repoRoot = fakeRepo();
    forgeParent(repoRoot);
    /* A marker in the parent's source stands in for whatever the parent's own
     * agent changed: the remix must start from THAT, not from the template. */
    const parentMain = join(repoRoot, 'games', PARENT_SLUG, 'source', 'main.c');
    appendFileSync(parentMain, '\n/* PARENT MARKER */\n');

    const { deps } = harness({ repoRoot });
    remix({ parentSlug: PARENT_SLUG, prompt: CHANGE, repoRoot, options: {}, deps });

    const childMain = readFileSync(
        join(repoRoot, 'games', CHILD_SLUG, 'source', 'main.c'), 'utf8');
    assert.match(childMain, /PARENT MARKER/, 'the remix started from the template, not the parent');
});

test('a remix is renamed to itself, not left as the parent', () => {
    const repoRoot = fakeRepo();
    forgeParent(repoRoot);
    const { deps } = harness({ repoRoot });
    remix({ parentSlug: PARENT_SLUG, prompt: CHANGE, repoRoot, options: {}, deps });

    const childDir = join(repoRoot, 'games', CHILD_SLUG);
    assert.match(readFileSync(join(childDir, 'Makefile'), 'utf8'),
        new RegExp(`^TARGET\\s*:=\\s*${CHILD_SLUG}$`, 'm'));
    /* theme.h since Prompt 46 -- the title and the save name are the
     * console-independent half of what used to be one config.h. */
    assert.match(readFileSync(join(childDir, 'source', 'theme.h'), 'utf8'),
        /#define GAME_TITLE "MAKE SHARKS ELECTRIC"/);
    /* And its own save file, or it would load the parent's high score. */
    assert.match(readFileSync(join(childDir, 'source', 'theme.h'), 'utf8'),
        new RegExp(`#define SAVE_NAME "${CHILD_SLUG}"`));
});

test('the remix instructions are a change request, carrying the parent\'s description', () => {
    const repoRoot = fakeRepo();
    forgeParent(repoRoot);
    const parentDescription =
        readFileSync(join(repoRoot, 'games', PARENT_SLUG, 'description.md'), 'utf8').trim();

    const { deps, calls } = harness({ repoRoot });
    const seen = [];
    const realClaude = deps.runClaude;
    deps.runClaude = (args) => { seen.push(args.instructions); return realClaude(args); };
    remix({ parentSlug: PARENT_SLUG, prompt: CHANGE, repoRoot, options: {}, deps });

    assert.equal(calls.claude.length, 1);
    const text = seen[0];
    assert.match(text, /# Remix this game/);
    assert.match(text, /change request against the game that is here/);
    assert.ok(text.includes(CHANGE), 'the change is stated verbatim');
    assert.ok(text.includes(PARENT_PROMPT), "the parent's own prompt is context");
    assert.ok(text.includes(parentDescription), "the parent's description is context");
    assert.match(text, /If the request is small, the diff should be small/);
    /* It must NOT read like a fresh forge, or the agent rewrites the game. */
    assert.ok(!text.includes('# Forge this game'));
});

test('remix refuses a parent that does not exist', () => {
    const repoRoot = fakeRepo();
    const { deps } = harness({ repoRoot });
    assert.throws(
        () => remix({ parentSlug: 'no-such-game', prompt: CHANGE, repoRoot, options: {}, deps }),
        (error) => {
            assert.ok(error instanceof PrepareError);
            assert.ok(error instanceof ForgeError, 'PrepareError must be catchable as ForgeError');
            assert.match(error.message, /no game called "no-such-game"/);
            assert.match(error.message, /list/, 'it should say how to find out what there is');
            return true;
        },
    );
});

test('remix refuses a legacy parent, naming the fix', () => {
    /* Games forged before Prompt 18 have no game.json, so there is nothing
     * that says which template they descend from -- and guessing would put a
     * wrong answer in the child's permanent record. */
    const repoRoot = fakeRepo();
    forgeParent(repoRoot);
    rmSync(join(repoRoot, 'games', PARENT_SLUG, 'game.json'));

    const { deps } = harness({ repoRoot });
    assert.throws(
        () => remix({ parentSlug: PARENT_SLUG, prompt: CHANGE, repoRoot, options: {}, deps }),
        (error) => {
            assert.match(error.message, /has no game\.json/);
            assert.match(error.message, /--force/, 'the fix should be named');
            return true;
        },
    );
    assert.ok(!existsSync(join(repoRoot, 'games', CHILD_SLUG)),
        'it must refuse before copying anything');
});

test('remix refuses an unreadable parent record', () => {
    const repoRoot = fakeRepo();
    forgeParent(repoRoot);
    writeFileSync(join(repoRoot, 'games', PARENT_SLUG, 'game.json'), '{broken');
    const { deps } = harness({ repoRoot });
    assert.throws(
        () => remix({ parentSlug: PARENT_SLUG, prompt: CHANGE, repoRoot, options: {}, deps }),
        /unreadable/,
    );
});

test('remix refuses a prompt that would overwrite its own parent', () => {
    /* The child would replace the game its own `parent` field names. */
    const repoRoot = fakeRepo();
    forgeParent(repoRoot);
    const { deps } = harness({ repoRoot });
    assert.throws(
        () => remix({ parentSlug: PARENT_SLUG, prompt: PARENT_PROMPT, repoRoot, options: {}, deps }),
        /which is the parent itself/,
    );
});

/* ---------------------------------------------------------------- forge list */

test('list renders a row per game, newest first', () => {
    const repoRoot = fakeRepo();
    forgeParent(repoRoot);
    const { deps } = harness({ repoRoot });
    remix({ parentSlug: PARENT_SLUG, prompt: CHANGE, repoRoot, options: {}, deps });

    const table = renderList(listGames(repoRoot));
    const lines = table.split('\n');

    assert.match(lines[0],
        /SLUG\s+TITLE\s+TEMPLATE\s+TARGET\s+PARENT\s+STATUS\s+CREATED/);
    /* A remix inherits its parent's console, so both rows say the same
     * thing -- and both say it rather than showing a dash, because a
     * record with no target is a Wii game and not an unknown one. */
    assert.match(lines[2], /\bwii\b/);
    assert.match(lines[3], /\bwii\b/);
    /* The remix is newer, so it comes first. */
    assert.ok(lines[2].startsWith(CHILD_SLUG), `row 1 was: ${lines[2]}`);
    assert.ok(lines[3].startsWith(PARENT_SLUG), `row 2 was: ${lines[3]}`);
    /* And the child's row shows its lineage. */
    assert.match(lines[2], new RegExp(PARENT_SLUG));
    assert.match(table, /2 games/);
});

test('list makes a failed game visibly failed', () => {
    const repoRoot = fakeRepo();
    const { deps } = harness({ repoRoot, builds: [false] });
    assert.throws(() => forge({ prompt: PARENT_PROMPT, repoRoot, options: {}, deps }), ForgeError);

    const table = renderList(listGames(repoRoot));
    assert.match(table, /failed/);
    assert.match(table, /1 game, 1 failed/);
});

test('list survives a legacy game, a broken record and an empty tree', () => {
    /* The listing is how somebody finds out something is wrong, so it has to
     * survive something being wrong. */
    assert.match(renderList(listGames(fakeRepo())), /No games yet/);

    const repoRoot = fakeRepo();
    mkdirSync(join(repoRoot, 'games', 'legacy'), { recursive: true });
    mkdirSync(join(repoRoot, 'games', 'broken'), { recursive: true });
    writeFileSync(join(repoRoot, 'games', 'broken', 'game.json'), '{nope');
    writeGameJson({
        dir: join(repoRoot, 'games', 'legacy'),
        slug: 'fine', title: 'FINE', prompt: 'p', template: 'top-down',
        parent: null, createdAt: new Date(Date.UTC(2026, 0, 1)), status: STATUS_OK,
    });

    const table = renderList(listGames(repoRoot));
    assert.match(table, /unreadable/);
    assert.match(table, /3 games|2 games/);
    /* A game with no record is neither ok nor failed; calling it either would
     * be a guess about a run nobody observed. */
    assert.ok(!/\bok\b.*broken|broken.*\bok\b/.test(table));
});

test('list columns stay aligned regardless of slug length', () => {
    const repoRoot = fakeRepo();
    const games = join(repoRoot, 'games');
    for (const slug of ['a', 'a-very-much-longer-slug-than-the-others']) {
        mkdirSync(join(games, slug), { recursive: true });
        writeGameJson({
            dir: join(games, slug),
            slug, title: 'T', prompt: 'p', template: 'top-down',
            parent: null, createdAt: new Date(Date.UTC(2026, 0, 1)), status: STATUS_OK,
        });
    }
    const lines = renderList(listGames(repoRoot)).split('\n');
    const statusColumn = (line) => line.indexOf('ok');
    assert.equal(statusColumn(lines[2]), statusColumn(lines[3]),
        'the status column should line up across rows');
});

/* ---- the remix count the run maintains ---- */

test('a remix bumps its parent\'s stored remixCount', () => {
    /*
     * The whole point of Prompt 23's "maintained on parents": after a remix,
     * the number is in the PARENT's game.json, not derived at read time by
     * whoever happens to ask.
     */
    const repoRoot = fakeRepo();
    forgeParent(repoRoot);

    const parentPath = join(repoRoot, 'games', PARENT_SLUG, 'game.json');
    assert.equal(JSON.parse(readFileSync(parentPath, 'utf8')).remixCount, 0,
        'a freshly forged game has no remixes');

    const { deps } = harness({ repoRoot });
    remix({ parentSlug: PARENT_SLUG, prompt: CHANGE, repoRoot, options: {}, deps });

    assert.equal(JSON.parse(readFileSync(parentPath, 'utf8')).remixCount, 1);
    assert.equal(
        JSON.parse(readFileSync(join(repoRoot, 'games', CHILD_SLUG, 'game.json'), 'utf8')).remixCount,
        0,
        'the child itself has been remixed by nobody',
    );
});

test('a FAILED remix still counts -- the directory and the record both exist', () => {
    /* status is not what makes something a remix; `parent` is. A failed child
     * is still a thing somebody made from the parent, it still shows in the
     * gallery, and it is still remixable in turn. */
    const repoRoot = fakeRepo();
    forgeParent(repoRoot);

    const { deps } = harness({ repoRoot, builds: [false, false, false, false] });
    assert.throws(() => remix({
        parentSlug: PARENT_SLUG, prompt: CHANGE, repoRoot, options: {}, deps,
    }), ForgeError);

    const parent = JSON.parse(
        readFileSync(join(repoRoot, 'games', PARENT_SLUG, 'game.json'), 'utf8'),
    );
    const child = JSON.parse(
        readFileSync(join(repoRoot, 'games', CHILD_SLUG, 'game.json'), 'utf8'),
    );
    assert.equal(child.status, STATUS_FAILED);
    assert.equal(child.parent, PARENT_SLUG);
    assert.equal(parent.remixCount, 1);
});

test('a reconcile that blows up does not mask the run\'s real failure', () => {
    /*
     * The reconcile is called from the same `finally` as the record write,
     * where a throw REPLACES the error already propagating. If this ever
     * regresses, a compiler error turns into "boom" and the person reading the
     * output chases the wrong thing entirely.
     */
    const repoRoot = fakeRepo();
    forgeParent(repoRoot);

    const said = [];
    const { deps } = harness({ repoRoot, builds: [false, false, false, false] });
    deps.stdout = (line) => said.push(line);
    deps.reconcileRemixCounts = () => { throw new Error('boom'); };

    assert.throws(
        () => remix({ parentSlug: PARENT_SLUG, prompt: CHANGE, repoRoot, options: {}, deps }),
        (error) => {
            assert.ok(error instanceof ForgeError);
            assert.doesNotMatch(error.message, /boom/);
            return true;
        },
    );
    assert.ok(
        said.some((line) => /could not reconcile remix counts: boom/.test(line)),
        JSON.stringify(said),
    );
});

test('a dry run bumps nothing, because it forged nothing', () => {
    const repoRoot = fakeRepo();
    forgeParent(repoRoot);

    const { deps } = harness({ repoRoot });
    let reconciled = false;
    deps.reconcileRemixCounts = () => { reconciled = true; return { written: [], skipped: [] }; };
    remix({ parentSlug: PARENT_SLUG, prompt: CHANGE, repoRoot, options: { dryRun: true }, deps });

    assert.equal(reconciled, false);
    assert.equal(
        JSON.parse(readFileSync(join(repoRoot, 'games', PARENT_SLUG, 'game.json'), 'utf8')).remixCount,
        0,
    );
});
