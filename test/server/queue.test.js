/*
 * One forge at a time, and the refusals that keep it that way.
 *
 * The forge child is faked -- an EventEmitter the test decides the fate of --
 * so none of this needs Docker, a model, or twenty minutes. What is NOT faked
 * is the thing the queue actually reads to decide an outcome: game.json on
 * disk. That is the whole contract. forge writes the record from a `finally`
 * and the exit code is 1 for every ForgeError including ones that never
 * started a build, so a queue that believed the exit code would call a failed
 * game successful the first time an agent ran out of budget.
 *
 * The case worth stating plainly, because it is the one Prompt 21 names:
 * a child that exits leaving NO record did not finish. That is what killing
 * the server looks like from here, and it has to be reported as an
 * interrupted run rather than as a build failure -- nothing was wrong with
 * the game.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    JOB_DONE, JOB_FAILED, JOB_QUEUED, JOB_RUNNING, QueueError, createQueue, forgeArgv,
} from '../../server/queue.js';
import { KEY_PROVIDERS } from '../../server/byok.js';

function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'retroforge-queue-'));
    test.after(() => rmSync(dir, { recursive: true, force: true }));
    mkdirSync(join(dir, 'games'), { recursive: true });
    return dir;
}

/*
 * A stand-in for `node forge/cli.js`. It records the argv it was handed and
 * does nothing until the test says the run is over -- which is how the
 * single-flight assertions get to inspect the world mid-build.
 */
function fakeForge() {
    const spawned = [];

    /*
     * TAKES THE WHOLE CALL, not an enumerated list of fields.
     *
     * It used to destructure {repoRoot, prompt, template, parent} and rebuild
     * the record from those four, which quietly made the double NARROWER than
     * the thing it stands in for: when Prompt 26 added `owner` and
     * `visibility` to the real spawner, no test could see them, and deleting
     * the argv that carries them survived a 50-mutation run. A double that
     * drops a field cannot fail when production drops it too.
     */
    function spawnForge(call) {
        const { repoRoot, prompt, template, parent = null } = call;
        const child = new EventEmitter();
        child.stdout = null;
        child.stderr = null;
        child.kill = (signal) => {
            child.killedWith = signal;
            return true;
        };
        spawned.push({ ...call, repoRoot, prompt, template, parent, child });
        return child;
    }

    return {
        spawnForge,
        spawned,
        get count() {
            return spawned.length;
        },
        /** End the Nth run, optionally leaving the record forge would leave. */
        finish(index, { exitCode = 0, signal = null } = {}) {
            spawned[index].child.emit('exit', exitCode, signal);
        },
    };
}

function writeRecord(repoRoot, slug, status) {
    const dir = join(repoRoot, 'games', slug);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'game.json'), `${JSON.stringify({
        slug, title: slug.toUpperCase(), prompt: slug, template: 'top-down',
        parent: null, createdAt: '2026-10-18T00:00:00.000Z', status,
    }, null, 2)}\n`);
}

test('a prompt is accepted, slugified, and started immediately', () => {
    const repoRoot = scratch();
    const forge = fakeForge();
    const queue = createQueue({ repoRoot, spawnForge: forge.spawnForge });

    const accepted = queue.enqueue({ prompt: 'pong but the paddles are sharks' });

    assert.equal(accepted.slug, 'pong-but-the-paddles-are-sharks');
    assert.equal(accepted.position, 0, 'nothing was ahead of it, so it is running');
    assert.equal(forge.count, 1);
    assert.equal(forge.spawned[0].prompt, 'pong but the paddles are sharks');
    assert.equal(queue.job(accepted.slug).state, JOB_RUNNING);
});

test('only one forge runs at a time, and the queued ones report their place', () => {
    /* The single-flight assertion. Every assumption in forge -- the fixed
     * dist/<slug> paths, the git-status guard, one Docker build box -- is
     * written for one run at a time. */
    const repoRoot = scratch();
    const forge = fakeForge();
    const queue = createQueue({ repoRoot, spawnForge: forge.spawnForge });

    const first = queue.enqueue({ prompt: 'first game' });
    const second = queue.enqueue({ prompt: 'second game' });
    const third = queue.enqueue({ prompt: 'third game' });

    assert.equal(forge.count, 1, 'a second child was spawned while one was running');
    assert.deepEqual([first.position, second.position, third.position], [0, 1, 2]);
    assert.equal(queue.job(second.slug).state, JOB_QUEUED);

    writeRecord(repoRoot, first.slug, 'ok');
    forge.finish(0);

    assert.equal(forge.count, 2, 'the next job did not start when the first ended');
    assert.equal(queue.job(second.slug).state, JOB_RUNNING);
    assert.equal(queue.position(second.slug), 0);
    assert.equal(queue.position(third.slug), 1, 'the queue did not close up behind it');
});

test('the record decides the outcome, not the exit code', () => {
    /*
     * THE ONE THAT MATTERS. forge exits 1 for every ForgeError, including a
     * usage mistake that never started a build, and exits 0 having written
     * `failed` is possible too. game.json is written from a `finally` and is
     * the documented contract, so it is the authority.
     */
    const repoRoot = scratch();
    const forge = fakeForge();
    const queue = createQueue({ repoRoot, spawnForge: forge.spawnForge });

    const clean = queue.enqueue({ prompt: 'clean exit but failed record' });
    writeRecord(repoRoot, clean.slug, 'failed');
    forge.finish(0, { exitCode: 0 });
    assert.equal(queue.job(clean.slug).state, JOB_FAILED,
        'exit 0 was believed over a record that says failed');

    const dirty = queue.enqueue({ prompt: 'nonzero exit but good record' });
    writeRecord(repoRoot, dirty.slug, 'ok');
    forge.finish(1, { exitCode: 1 });
    assert.equal(queue.job(dirty.slug).state, JOB_DONE,
        'a nonzero exit was believed over a record that says ok');
});

test('a child that leaves no record is an interrupted run, not a build failure', () => {
    /*
     * What killing the server looks like from in here. The distinction is
     * the whole point: "your game failed to build" and "we stopped before
     * finishing" are different things to tell somebody, and only one of them
     * is about their game.
     */
    const repoRoot = scratch();
    const forge = fakeForge();
    const queue = createQueue({ repoRoot, spawnForge: forge.spawnForge });

    const job = queue.enqueue({ prompt: 'killed halfway' });
    /* No writeRecord: forge never reached its finally. */
    forge.finish(0, { exitCode: null, signal: 'SIGTERM' });

    const settled = queue.job(job.slug);
    assert.equal(settled.state, JOB_FAILED);
    assert.match(settled.error, /stopped \(SIGTERM\) before it recorded a result/);
    assert.ok(!/failed to build/i.test(settled.error));
});

test('the same prompt twice is refused while the first is still live', () => {
    /*
     * slugify is deterministic on purpose, so two identical prompts are one
     * directory. Letting both through means two processes writing the same
     * files, and log.start() truncating the other run's log mid-flight.
     */
    const repoRoot = scratch();
    const forge = fakeForge();
    const queue = createQueue({ repoRoot, spawnForge: forge.spawnForge });

    queue.enqueue({ prompt: 'a lighthouse keeper outruns the tide' });

    assert.throws(
        () => queue.enqueue({ prompt: 'a lighthouse keeper outruns the tide' }),
        (error) => error instanceof QueueError && error.status === 409
            && /being forged/.test(error.message),
    );
    assert.equal(forge.count, 1);

    /* And queued-but-not-started collides too. */
    queue.enqueue({ prompt: 'something else entirely' });
    assert.throws(
        () => queue.enqueue({ prompt: 'something else entirely' }),
        (error) => error.status === 409 && /queued/.test(error.message),
    );
});

test('a slug that already exists on disk is refused rather than forced', () => {
    /* --force deletes the existing game. An anonymous POST must not be able
     * to do that, so the refusal names the way out instead. */
    const repoRoot = scratch();
    const forge = fakeForge();
    const queue = createQueue({ repoRoot, spawnForge: forge.spawnForge });
    mkdirSync(join(repoRoot, 'games', 'already-forged-game'), { recursive: true });

    assert.throws(
        () => queue.enqueue({ prompt: 'already forged game' }),
        (error) => error.status === 409
            && /already exists/.test(error.message)
            && /api\/games\/already-forged-game/.test(error.message),
    );
    assert.equal(forge.count, 0, 'it spawned forge anyway');
});

test('a prompt with nothing nameable in it is a 400 with forge own words', () => {
    const repoRoot = scratch();
    const queue = createQueue({ repoRoot, spawnForge: fakeForge().spawnForge });

    for (const prompt of ['???', '   ', '', null, undefined, 42]) {
        assert.throws(
            () => queue.enqueue({ prompt }),
            (error) => error instanceof QueueError && error.status === 400,
            `${JSON.stringify(prompt)} should have been refused`,
        );
    }

    /* slugify's own explanation survives, rather than being replaced by a
     * generic one -- it is the better sentence. */
    assert.throws(
        () => queue.enqueue({ prompt: '???' }),
        /at least one letter or digit/,
    );
});

test('a template is passed through to forge, and a nonsense one is refused', () => {
    const repoRoot = scratch();
    const forge = fakeForge();
    const queue = createQueue({ repoRoot, spawnForge: forge.spawnForge });

    queue.enqueue({ prompt: 'a game with a chosen template', template: 'platformer' });
    assert.equal(forge.spawned[0].template, 'platformer');

    for (const template of ['../etc', 'Top-Down', 'top down', '--force', 7]) {
        assert.throws(
            () => queue.enqueue({ prompt: `try ${template}`, template }),
            (error) => error.status === 400,
            `${JSON.stringify(template)} should have been refused`,
        );
    }
});

test('a full queue is refused rather than silently buffered', () => {
    const repoRoot = scratch();
    const forge = fakeForge();
    const queue = createQueue({ repoRoot, spawnForge: forge.spawnForge, maxQueued: 2 });

    queue.enqueue({ prompt: 'running one' });
    queue.enqueue({ prompt: 'waiting one' });
    queue.enqueue({ prompt: 'waiting two' });

    assert.throws(
        () => queue.enqueue({ prompt: 'one too many' }),
        (error) => error.status === 503 && /queue is full/.test(error.message),
    );
});

test('a child that cannot be spawned at all fails the job instead of wedging the queue', () => {
    /*
     * If a spawn failure left `active` set, the queue would stop forever and
     * every later POST would sit at position 1 behind a job that is not
     * running.
     */
    const repoRoot = scratch();
    const forge = fakeForge();
    let failNext = true;
    const queue = createQueue({
        repoRoot,
        spawnForge: (options) => {
            if (failNext) {
                failNext = false;
                throw new Error('ENOENT: no node here');
            }
            return forge.spawnForge(options);
        },
    });

    const broken = queue.enqueue({ prompt: 'cannot start this one' });
    assert.equal(queue.job(broken.slug).state, JOB_FAILED);
    assert.match(queue.job(broken.slug).error, /forge could not be started/);

    const next = queue.enqueue({ prompt: 'this one is fine' });
    assert.equal(queue.job(next.slug).state, JOB_RUNNING, 'the queue wedged');
    assert.equal(next.position, 0);
});

test('an error event and an exit event together settle the job once', () => {
    /*
     * A child can emit both. Settling twice would run the next job twice --
     * two forges on one machine, which is the thing this module exists to
     * prevent -- so the second event has to be a no-op.
     *
     * No record is written here, and that is not an oversight: a spawn
     * failure means forge never ran, so there is nothing for it to have
     * left. (A stale record cannot be there either; enqueue refuses a slug
     * whose directory already exists.)
     */
    const repoRoot = scratch();
    const forge = fakeForge();
    const queue = createQueue({ repoRoot, spawnForge: forge.spawnForge });

    const job = queue.enqueue({ prompt: 'both events fire' });
    const waiting = queue.enqueue({ prompt: 'the one behind it' });

    forge.spawned[0].child.emit('error', new Error('spawn problem'));
    forge.spawned[0].child.emit('exit', 1, null);

    /* The first event won and the second changed nothing. */
    assert.equal(queue.job(job.slug).state, JOB_FAILED);
    assert.match(queue.job(job.slug).error, /spawn problem/);

    assert.equal(forge.count, 2, 'the job behind it was started twice');
    assert.equal(queue.job(waiting.slug).state, JOB_RUNNING);
});

test('activeJobs lists the running one first and finished ones not at all', () => {
    const repoRoot = scratch();
    const forge = fakeForge();
    const queue = createQueue({ repoRoot, spawnForge: forge.spawnForge });

    const first = queue.enqueue({ prompt: 'first up' });
    queue.enqueue({ prompt: 'second up' });

    assert.deepEqual(queue.activeJobs().map((j) => [j.slug, j.state, j.position]), [
        ['first-up', JOB_RUNNING, 0],
        ['second-up', JOB_QUEUED, 1],
    ]);

    writeRecord(repoRoot, first.slug, 'ok');
    forge.finish(0);

    assert.deepEqual(queue.activeJobs().map((j) => j.slug), ['second-up']);
    assert.equal(queue.job('first-up').state, JOB_DONE, 'it is still answerable, just not active');
});

test('stop kills the running build and drops the queue', () => {
    const repoRoot = scratch();
    const forge = fakeForge();
    const queue = createQueue({ repoRoot, spawnForge: forge.spawnForge });

    queue.enqueue({ prompt: 'running when stopped' });
    queue.enqueue({ prompt: 'never gets a turn' });

    let exited = false;
    queue.stop({ grace: 50, onExit: () => { exited = true; } });

    assert.equal(forge.spawned[0].child.killedWith, 'SIGTERM');
    forge.spawned[0].child.emit('exit', null, 'SIGTERM');

    assert.equal(exited, true);
    assert.equal(forge.count, 1, 'a queued job was started during shutdown');
    assert.equal(queue.waitingCount, 0);
});

test('--target is emitted only when it is a real choice', () => {
    /*
     * Three rules, and each one would be invisible if it broke.
     *
     * A GameCube forge MUST carry the flag, or the child builds a Wii game
     * and the only sign is a record that says 'gc' next to a .dol that is not.
     */
    assert.deepEqual(
        forgeArgv({ prompt: 'shark pong', target: 'gc', env: {} }),
        ['forge/cli.js', 'shark pong', '--target', 'gc'],
    );

    /*
     * A WII forge must NOT, because build.sh already defaults to wii and the
     * argv is what the log shows: a flag that appears only when somebody chose
     * it carries information a constant one does not. null means nobody asked
     * and must behave the same way.
     */
    for (const target of ['wii', null, undefined]) {
        assert.deepEqual(
            forgeArgv({ prompt: 'shark pong', target, env: {} }),
            ['forge/cli.js', 'shark pong'],
            String(target),
        );
    }

    /*
     * A REMIX must not, even for a GameCube parent, because it inherits the
     * console from the parent's record in forge/prepare.js. Passing one here
     * would read as a choice that has no effect -- and if prepare.js ever
     * stopped inheriting, a flag here would hide it.
     */
    assert.deepEqual(
        forgeArgv({ prompt: 'twice as fast', parent: 'shark-pong', target: 'gc', env: {} }),
        ['forge/cli.js', 'remix', 'shark-pong', 'twice as fast'],
    );

    /* And it composes with the flags that are passed on every run. */
    assert.deepEqual(
        forgeArgv({
            prompt: 'shark pong', target: 'gc', template: 'top-down',
            owner: 'github:1', visibility: 'public', env: {},
        }),
        ['forge/cli.js', 'shark pong', '--template', 'top-down', '--target', 'gc',
            '--owner', 'github:1', '--visibility', 'public'],
    );
});

test('a target is passed through to forge, and a nonsense one is refused', () => {
    /*
     * Refused HERE and not left to forge, for the reason the visibility check
     * beside it gives: writeGameJson does validate the field, but run.js calls
     * that write from a `finally` and downgrades its refusal to a warning, so
     * a bad console twenty minutes in becomes a run with no record at all --
     * reported as `interrupted`, which is a terrible answer to "that is not a
     * console".
     */
    const repoRoot = scratch();
    const forge = fakeForge();
    const queue = createQueue({ repoRoot, spawnForge: forge.spawnForge });

    queue.enqueue({ prompt: 'a game for the little purple box', target: 'gc' });
    assert.equal(forge.spawned[0].target, 'gc');

    /*
     * Legal since Prompt 30, and asserted positively because 'ps1' used to be
     * in the refusal list below -- see the note in test/forge/cli-args.test.js
     * about that one string living in three files.
     *
     * A SECOND QUEUE, not a second enqueue on the first one. The queue runs
     * one job at a time, so enqueueing again while the gc job is in flight
     * only queues it -- spawned[1] does not exist yet, and reaching for it
     * reads as "ps1 was refused" when in fact it was accepted and is waiting.
     */
    const ps1Forge = fakeForge();
    const ps1Queue = createQueue({ repoRoot: scratch(), spawnForge: ps1Forge.spawnForge });

    ps1Queue.enqueue({ prompt: 'a game for the grey box', target: 'ps1' });
    assert.equal(ps1Forge.spawned[0].target, 'ps1');

    /*
     * And the newest console, on its own queue for the same reason: a job
     * enqueued behind one already in flight is only QUEUED, and reading
     * spawned[1] would report "refused" for something that was accepted.
     *
     * Worth asserting positively rather than trusting the loop below: this
     * path is how the web front end reaches a console at all, and a target
     * the queue drops on the floor produces a Wii build from a Mega Drive
     * request -- a wrong game rather than an error.
     */
    const genesisForge = fakeForge();
    const genesisQueue = createQueue({
        repoRoot: scratch(),
        spawnForge: genesisForge.spawnForge,
    });

    genesisQueue.enqueue({ prompt: 'a game for the black box', target: 'genesis' });
    assert.equal(genesisForge.spawned[0].target, 'genesis');

    /*
     * And the Nintendo 64, on its own queue for the third time and for exactly
     * the same reason. Spelled out rather than folded into a loop over
     * TARGETS: a loop would pass with a `spawnForge` that ignored `target`
     * entirely, because every iteration would read its own spawned[0].
     */
    const n64Forge = fakeForge();
    const n64Queue = createQueue({
        repoRoot: scratch(),
        spawnForge: n64Forge.spawnForge,
    });

    n64Queue.enqueue({ prompt: 'a game for the cartridge box', target: 'n64' });
    assert.equal(n64Forge.spawned[0].target, 'n64');

    /* And the handheld with two screens, on its own queue for the fourth
     * time. Same reason as the three above. */
    const ndsForge = fakeForge();
    const ndsQueue = createQueue({
        repoRoot: scratch(),
        spawnForge: ndsForge.spawnForge,
    });

    ndsQueue.enqueue({ prompt: 'a game for the two-screen box', target: 'nds' });
    assert.equal(ndsForge.spawned[0].target, 'nds');

    /* And the one that burns to a disc, on its own queue for the fifth time.
     * Same reason as the four above. */
    const dcForge = fakeForge();
    const dcQueue = createQueue({
        repoRoot: scratch(),
        spawnForge: dcForge.spawnForge,
    });

    dcQueue.enqueue({ prompt: 'a game for the swirl box', target: 'dreamcast' });
    assert.equal(dcForge.spawned[0].target, 'dreamcast');

    /*
     * A closed set, so case and near-misses are all refusals -- on BOTH keys.
     *
     * Prompt 46 made `targets` the real field and moved the deciding into
     * normaliseTargets, which the route, the CLI and the MCP server share. So
     * the message is no longer this file's to pin; what is pinned is that a
     * 400 names every console that WOULD have worked, and that the old key is
     * refused exactly as strictly as the new one -- a surface that validates
     * `targets` and waves `target` through is how a stale client gets to
     * enqueue nonsense.
     */
    for (const bad of ['gamecube', 'GC', 'Wii', 'wii ', 'PS1', 'psx', '', 7, {}]) {
        for (const key of ['target', 'targets']) {
            assert.throws(
                () => queue.enqueue({
                    prompt: `a game ${key} ${JSON.stringify(bad)}`,
                    [key]: bad,
                }),
                (error) => error.status === 400
                    && /wii, gc, ps1, gba, psp, genesis, n64, nds, dreamcast/
                        .test(error.message),
                `${key}=${JSON.stringify(bad)}`,
            );
        }
    }

    /* A LIST is refused if ANY member is, which is the case a per-element
     * check would get wrong by accepting the good ones and dropping the rest
     * -- a game built for fewer consoles than were asked for. */
    assert.throws(
        () => queue.enqueue({ prompt: 'a mixed list', targets: ['wii', 'gamecube'] }),
        (error) => error.status === 400 && /gamecube/.test(error.message),
    );
    /* And an EMPTY list is not "no preference" -- it is a game for no
     * consoles, which cannot be built. */
    assert.throws(
        () => queue.enqueue({ prompt: 'a game for nothing', targets: [] }),
        (error) => error.status === 400,
    );

    /* A good list reaches the forge child as ONE --target flag, because that
     * is the CLI's spelling and a repeated flag would hit its last-wins
     * parsing and silently drop every console but the final one. */
    const multiForge = fakeForge();
    const multiQueue = createQueue({
        repoRoot: scratch(),
        spawnForge: multiForge.spawnForge,
    });
    multiQueue.enqueue({ prompt: 'a game for three boxes', targets: ['wii', 'gba', 'psp'] });
    assert.deepEqual(multiForge.spawned[0].targets, ['wii', 'gba', 'psp']);
    assert.equal(multiForge.spawned[0].target, 'wii', 'the primary is targets[0]');

    /* And absent is not a refusal -- it is the default. */
    assert.doesNotThrow(() => queue.enqueue({ prompt: 'another game' }));
});

/* ------------------------------------------------------------ remix */

test('a remix spawns the remix subcommand, and no --template', () => {
    /*
     * The argv is the easy thing to get silently wrong: a remix spawned as a
     * fresh forge still builds a game, just not a variant of anything, and
     * nothing downstream would notice. --template is omitted on purpose --
     * remix inherits the parent's and cli.js documents the flag as ignored,
     * so passing it would be a choice with no effect.
     */
    assert.deepEqual(
        forgeArgv({ prompt: 'twice as fast', parent: 'shark-pong', env: {} }),
        ['forge/cli.js', 'remix', 'shark-pong', 'twice as fast'],
    );
    assert.deepEqual(
        forgeArgv({ prompt: 'twice as fast', parent: 'shark-pong', template: 'platformer', env: {} }),
        ['forge/cli.js', 'remix', 'shark-pong', 'twice as fast'],
    );

    /* A fresh forge is unchanged. */
    assert.deepEqual(
        forgeArgv({ prompt: 'shark pong', env: {} }),
        ['forge/cli.js', 'shark pong'],
    );
    assert.deepEqual(
        forgeArgv({ prompt: 'shark pong', template: 'top-down', env: {} }),
        ['forge/cli.js', 'shark pong', '--template', 'top-down'],
    );

    /* The operator's headless switch applies to both. */
    assert.deepEqual(
        forgeArgv({ prompt: 'x', parent: 'p', env: { FORGE_HEADLESS: '1' } }),
        ['forge/cli.js', 'remix', 'p', 'x', '--headless'],
    );
});

test('the parent reaches the spawner and the public job', () => {
    const repoRoot = scratch();
    const forge = fakeForge();
    const queue = createQueue({ repoRoot, spawnForge: forge.spawnForge });

    const job = queue.enqueue({ prompt: 'twice as fast', parent: 'shark-pong' });

    assert.equal(forge.spawned[0].parent, 'shark-pong');
    /* games.js builds a gallery row from this for a job with no directory
     * yet; without the parent an in-flight remix reads as a fresh forge. */
    assert.equal(queue.job(job.slug).parent, 'shark-pong');
    assert.equal(queue.activeJobs()[0].parent, 'shark-pong');
});

test('a remix that renames itself back to its parent is refused', () => {
    /*
     * forge refuses this too (prepare.js), but from inside the child twenty
     * minutes later, where it becomes a run that left no record.
     */
    const repoRoot = scratch();
    const forge = fakeForge();
    const queue = createQueue({ repoRoot, spawnForge: forge.spawnForge });

    assert.throws(
        () => queue.enqueue({ prompt: 'shark pong', parent: 'shark-pong' }),
        (error) => error instanceof QueueError
            && error.status === 400
            && /names the same game again/.test(error.message),
    );
    assert.equal(forge.count, 0, 'it spawned anyway');
});

test('a fresh forge still reports no parent', () => {
    /* The negative control: `parent` defaulting to something truthy would
     * make every ordinary forge look like a remix of itself. */
    const repoRoot = scratch();
    const forge = fakeForge();
    const queue = createQueue({ repoRoot, spawnForge: forge.spawnForge });

    const job = queue.enqueue({ prompt: 'a brand new game' });
    assert.equal(queue.job(job.slug).parent, null);
    assert.equal(forge.spawned[0].parent, null);
});

/* ------------------------------------- Prompt 26: ownership through the queue */

/*
 * The four tests below exist because a 50-mutation run found them missing.
 * Every one of these breakages SURVIVED a green suite, which is the only
 * reason anybody would know to write them.
 */

test('owner and visibility reach the child as flags, on every kind of run', () => {
    /*
     * MUTATION SURVIVOR: deleting both `args.push` calls changed nothing any
     * test could see. argv is the ONLY channel from this server to the child
     * -- the environment is inherited untouched -- so if these two do not
     * appear here, the record forge writes twenty minutes later says the game
     * belongs to nobody and is readable by everybody. Nothing downstream
     * notices, because an unowned public game is a perfectly valid game.
     */
    assert.deepEqual(
        forgeArgv({ prompt: 'shark pong', owner: 'github:583231', visibility: 'private', env: {} }),
        ['forge/cli.js', 'shark pong', '--owner', 'github:583231', '--visibility', 'private'],
    );

    /*
     * And on a REMIX, which is where it matters most: --template is skipped
     * for a remix because the parent's is inherited, and ownership is the
     * exact opposite case -- it is the only thing stopping the child from
     * reading as the parent's.
     */
    assert.deepEqual(
        forgeArgv({
            prompt: 'twice as fast', parent: 'shark-pong',
            owner: 'test:bob', visibility: 'unlisted', env: {},
        }),
        ['forge/cli.js', 'remix', 'shark-pong', 'twice as fast',
            '--owner', 'test:bob', '--visibility', 'unlisted'],
    );

    /* Absent means absent: a CLI-shaped run passes no flags at all. */
    assert.deepEqual(
        forgeArgv({ prompt: 'shark pong', env: {} }),
        ['forge/cli.js', 'shark pong'],
    );
});

test('the queue refuses a visibility it does not recognise', () => {
    /*
     * MUTATION SURVIVOR: removing this check survived because create.js
     * validates first, so no HTTP path can reach it. That makes this a
     * defence-in-depth check with no test -- and the layer that is supposed
     * to be the backstop is exactly the one worth pinning, because the whole
     * point of it is to still be there when the layer above changes.
     */
    const repoRoot = scratch();
    const forge = fakeForge();
    const queue = createQueue({ repoRoot, spawnForge: forge.spawnForge });

    for (const bad of ['friends', 'PUBLIC', 'Private', '']) {
        assert.throws(
            () => queue.enqueue({ prompt: `a game ${bad}`, owner: 'test:alice', visibility: bad }),
            (error) => error.status === 400 && /visibility must be one of/.test(error.message),
            JSON.stringify(bad),
        );
    }

    /* Every level that IS valid goes through, so this is not passing by
     * refusing everything. */
    for (const level of ['private', 'unlisted', 'public']) {
        const { slug } = queue.enqueue({
            prompt: `a game that is ${level}`, owner: 'test:alice', visibility: level,
        });
        assert.equal(queue.job(slug).visibility, level);
    }
});

test('a collision with another user\'s LIVE build does not say which state it is in', () => {
    /*
     * MUTATION SURVIVOR, and a genuine hole: the existing test for this used
     * a game already on DISK, so the live-job branch -- a different code path
     * a few lines up -- was never exercised. "Being forged" versus "queued"
     * is a fact about somebody else's run, and the slug is derived
     * deterministically from the prompt, so spelling it out turns a guessed
     * prompt into a state oracle over other people's games.
     */
    const repoRoot = scratch();
    const forge = fakeForge();
    const queue = createQueue({ repoRoot, spawnForge: forge.spawnForge });

    queue.enqueue({ prompt: 'a lone diver', owner: 'test:alice', visibility: 'private' });

    assert.throws(
        () => queue.enqueue({ prompt: 'a lone diver', owner: 'test:bob', visibility: 'private' }),
        (error) => error.status === 409
            && /is taken/.test(error.message)
            && !/being forged|queued/.test(error.message),
        'Bob must not learn the state of Alice\'s run',
    );

    /* Alice gets the useful version, because for her it is her own build. */
    assert.throws(
        () => queue.enqueue({ prompt: 'a lone diver', owner: 'test:alice' }),
        (error) => /being forged|queued/.test(error.message),
        'the owner is told what their own run is doing',
    );
});

test('owner and visibility reach the spawner and the public job', () => {
    /*
     * The other half of the argv test: that the JOB carries them too. During
     * a build there is no record, so the job is the only thing that knows who
     * owns the game -- games.js reads it to decide who may see the row.
     */
    const repoRoot = scratch();
    const forge = fakeForge();
    const queue = createQueue({ repoRoot, spawnForge: forge.spawnForge });

    const { slug } = queue.enqueue({
        prompt: 'a lone diver', owner: 'test:alice', visibility: 'unlisted',
    });

    assert.equal(forge.spawned[0].owner, 'test:alice');
    assert.equal(forge.spawned[0].visibility, 'unlisted');

    const job = queue.job(slug);
    assert.equal(job.owner, 'test:alice');
    assert.equal(job.visibility, 'unlisted');
    assert.deepEqual(queue.activeJobs().map((j) => j.owner), ['test:alice']);
});

/* ------------------------------------------- Prompt 37: whose key is spent */

const SENTINEL = 'sk-ant-api03-SENTINEL-NEVER-LOG-ME';

/** A key store with one key, for one owner. */
const fakeByok = (owner, key = SENTINEL) => ({
    load: (who) => (who === owner ? key : null),
    describe: (who) => ({ byok: who === owner, broken: false }),
});

test('a BYOK job spawns with the stored key; a house job spawns with none', () => {
    /*
     * The seam the whole BYOK path narrows to. Asserted on the SPAWN CALL
     * rather than on an environment, because `defaultSpawnForge` is replaced
     * here -- what this proves is that the queue decided correctly and
     * handed the decision on. forge-env.test.js proves the other half: what
     * that key does to the child's environment.
     *
     * Both cases in one test, because the pair is the assertion. A test that
     * only checked the BYOK case would pass against a queue that attached
     * the key to everything, which is the failure that bills the user for
     * the operator's runs.
     */
    const repoRoot = scratch();
    const forge = fakeForge();
    const queue = createQueue({
        repoRoot, spawnForge: forge.spawnForge, byok: fakeByok('test:alice'),
    });

    queue.enqueue({ prompt: 'alice on her own key', owner: 'test:alice', keySource: 'byok' });
    assert.equal(forge.spawned[0].apiKey, SENTINEL);

    forge.finish(0);
    writeRecord(repoRoot, 'alice-on-her-own-key', 'ok');

    queue.enqueue({ prompt: 'bob on the house', owner: 'test:bob' });
    assert.equal(forge.spawned[1].apiKey, null, 'a house run carries no key');
});

test("a job marked byok whose owner has no key spawns with none", () => {
    /*
     * The two readings must agree. create.js decides `keySource` from the
     * same store this reads, so they only differ if the key went away in
     * between -- and in that case the run goes out on the house key, which
     * is what the record will under-report. Better than spawning with
     * `undefined` and letting the agent fall back to whatever it finds.
     */
    const repoRoot = scratch();
    const forge = fakeForge();
    const queue = createQueue({
        repoRoot, spawnForge: forge.spawnForge, byok: fakeByok('test:someone-else'),
    });

    queue.enqueue({ prompt: 'a lone diver', owner: 'test:alice', keySource: 'byok' });
    assert.equal(forge.spawned[0].apiKey, null);
});

/* ------------------------------- Prompt 44: and WHICH of a user's two keys */

/** A store holding one key per provider, for one owner. */
const twoKeyByok = (owner, keys) => ({
    load: (who, { provider } = {}) => (who === owner ? (keys[provider] ?? null) : null),
    describe: () => ({ byok: true, broken: false }),
    describeAll: () => Object.fromEntries(
        Object.keys(keys).map((name) => [name, { byok: true, broken: false }]),
    ),
});

test('THE KEY AND ITS VENDOR TRAVEL TOGETHER', () => {
    /*
     * A key with no provider beside it is a credential with nowhere to go, and
     * server/metering.js:forgeEnv now throws rather than guess -- so this
     * asserts the pair, not just the key. A queue that passed the key alone
     * would not spawn at all, which is loud; a queue that passed the WRONG
     * provider would offer an OpenAI key to api.anthropic.com, which is not.
     */
    const repoRoot = scratch();
    const forge = fakeForge();
    const queue = createQueue({
        repoRoot,
        spawnForge: forge.spawnForge,
        byok: twoKeyByok('test:alice', { openai: 'sk-proj-alices-openai-key' }),
    });

    queue.enqueue({ prompt: 'alice on openai', owner: 'test:alice', keySource: 'byok' });
    assert.equal(forge.spawned[0].apiKey, 'sk-proj-alices-openai-key');
    assert.equal(forge.spawned[0].provider, 'openai');
});

test('a house run carries no provider either, not a stale one', () => {
    /* The pair has to be absent TOGETHER. A null key beside `provider:
     * "anthropic"` would be harmless today and is exactly the kind of
     * half-set state that outlives the reason it was harmless. */
    const repoRoot = scratch();
    const forge = fakeForge();
    const queue = createQueue({ repoRoot, spawnForge: forge.spawnForge });

    queue.enqueue({ prompt: 'on the house', owner: 'test:alice' });
    assert.equal(forge.spawned[0].apiKey, null);
    assert.equal(forge.spawned[0].provider, null);
});

test('with TWO keys, the choice is KEY_PROVIDERS order -- not record order', () => {
    /*
     * Deterministic on purpose. The alternative is whichever slot the JSON
     * happens to list first, which is an artefact of the order the user
     * SAVED them -- so a user with two keys would see their bill move between
     * two vendors for reasons nothing in the product explains.
     *
     * Asserted against the real KEY_PROVIDERS rather than the literal
     * 'anthropic', so this states the rule rather than today's answer.
     */
    const repoRoot = scratch();
    const forge = fakeForge();
    const queue = createQueue({
        repoRoot,
        spawnForge: forge.spawnForge,
        byok: twoKeyByok('test:alice', {
            /* Written openai-first, so insertion order disagrees with the
             * rule. A `for (const p of Object.keys(record.keys))` would pick
             * openai here and pass. */
            openai: 'sk-proj-the-openai-one',
            anthropic: 'sk-ant-the-anthropic-one',
        }),
    });

    queue.enqueue({ prompt: 'two keys', owner: 'test:alice', keySource: 'byok' });
    assert.equal(forge.spawned[0].provider, KEY_PROVIDERS[0]);
    assert.equal(forge.spawned[0].apiKey, 'sk-ant-the-anthropic-one');
});

test('ONE BROKEN SLOT DOES NOT HIDE A WORKING KEY BESIDE IT', () => {
    /*
     * The loop has to keep going. A user whose Anthropic key no longer
     * decrypts -- a rotated RETROFORGE_TOKEN_KEY, most likely -- and who also
     * has a good OpenAI key must run on the OpenAI key. A `catch` that
     * returned instead of continuing would put them on the HOUSE key: billed
     * to the operator, counted against the free tier, with a perfectly good
     * credential on disk.
     */
    const repoRoot = scratch();
    const forge = fakeForge();
    const queue = createQueue({
        repoRoot,
        spawnForge: forge.spawnForge,
        byok: {
            load: (who, { provider } = {}) => {
                if (provider === 'anthropic') {
                    throw new Error('failed to decrypt');
                }
                return 'sk-proj-the-good-one';
            },
            describe: () => ({ byok: true, broken: false }),
            describeAll: () => ({
                anthropic: { byok: false, broken: true },
                openai: { byok: true, broken: false },
            }),
        },
    });

    queue.enqueue({ prompt: 'one good key', owner: 'test:alice', keySource: 'byok' });
    assert.equal(forge.spawned[0].apiKey, 'sk-proj-the-good-one');
    assert.equal(forge.spawned[0].provider, 'openai');
});

test('a key that will not decrypt is treated as no key, not as a crash', () => {
    /* byok.load throws for a tampered or un-decryptable record. A forge
     * request is not the place to surface that -- GET /api/me/key is, and it
     * says `broken`. Here it must simply not be a key. */
    const repoRoot = scratch();
    const forge = fakeForge();
    const queue = createQueue({
        repoRoot,
        spawnForge: forge.spawnForge,
        byok: {
            load: () => { throw new Error('failed to decrypt'); },
            describe: () => ({ byok: true, broken: true }),
        },
    });

    queue.enqueue({ prompt: 'a lone diver', owner: 'test:alice', keySource: 'byok' });
    assert.equal(forge.spawned[0].apiKey, null);
});

test('with no key store at all, every run is a house run', () => {
    /* An instance with no RETROFORGE_TOKEN_KEY. `keySource: 'byok'` cannot
     * reach the queue from a request -- create.js resolves it -- but a
     * directly-constructed queue must still not ask a store that is null. */
    const repoRoot = scratch();
    const forge = fakeForge();
    const queue = createQueue({ repoRoot, spawnForge: forge.spawnForge });

    queue.enqueue({ prompt: 'a lone diver', owner: 'test:alice', keySource: 'byok' });
    assert.equal(forge.spawned[0].apiKey, null);
});

test('the key reaches NO argv, which is where ps and the log would find it', () => {
    /*
     * forgeArgv's own comment says env is "an operator's decision, not a
     * caller's", which is why --owner travels in argv. The key is the one
     * per-request value that has to go the other way: argv lands in `ps`,
     * and in the command line forge/exec.js:271 logs, where
     * redactInstructions covers only the instructions.
     *
     * Asserted over the whole argv as a string rather than field by field,
     * so a flag added later cannot carry it in by accident.
     */
    const repoRoot = scratch();
    const forge = fakeForge();
    const queue = createQueue({
        repoRoot, spawnForge: forge.spawnForge, byok: fakeByok('test:alice'),
    });

    queue.enqueue({ prompt: 'a lone diver', owner: 'test:alice', keySource: 'byok' });

    const call = forge.spawned[0];
    const argv = forgeArgv({
        prompt: call.prompt, template: call.template, parent: call.parent,
        target: call.target, owner: call.owner, visibility: call.visibility,
    });
    assert.equal(argv.join(' ').includes(SENTINEL), false, 'the key is in argv');
    assert.equal(argv.join(' ').includes('sk-ant'), false);
});

test('the job a client can read never carries the key either', () => {
    /* queue.job() is what GET /api/games/:slug and the gallery read, and
     * activeJobs() is public. A key on the job object would be one
     * JSON.stringify away from a response body. */
    const repoRoot = scratch();
    const forge = fakeForge();
    const queue = createQueue({
        repoRoot, spawnForge: forge.spawnForge, byok: fakeByok('test:alice'),
    });

    const { slug } = queue.enqueue({
        prompt: 'a lone diver', owner: 'test:alice', keySource: 'byok',
    });

    assert.equal(JSON.stringify(queue.job(slug)).includes(SENTINEL), false);
    assert.equal(JSON.stringify(queue.activeJobs()).includes(SENTINEL), false);
    /*
     * And `keySource` is not on the public view either -- publicJob is an
     * allowlist and nobody added it. That is the right answer twice over:
     * which key somebody is paying with is their business, and the counter
     * that needs it reads the RAW job through liveFor, not this projection.
     * Asserted rather than assumed, because "the field I need is missing
     * from the public view" and "the counter is broken" look identical from
     * outside and the next test is the one that can tell them apart.
     */
    assert.equal(queue.job(slug).keySource, undefined);
});

test('the free-tier counter sees a BYOK job that the public view hides', () => {
    /*
     * The pair to the test above, and the reason that one is not just an
     * assertion about tidiness. liveFor reads the raw job list, so the
     * marking reaches the quota logic even though publicJob omits it --
     * which is what stops a BYOK run in flight from spending a free-tier
     * slot for the twenty minutes before it writes a record.
     *
     * Alice's allowance is one. Her in-flight BYOK run must not consume it.
     */
    const repoRoot = scratch();
    const forge = fakeForge();
    const queue = createQueue({
        repoRoot,
        spawnForge: forge.spawnForge,
        byok: fakeByok('test:alice'),
        runsPerDay: 1,
    });

    queue.enqueue({ prompt: 'on my own key', owner: 'test:alice', keySource: 'byok' });
    /* The house run that follows is her FIRST free one, not her second. */
    assert.doesNotThrow(() => queue.enqueue({ prompt: 'on the house', owner: 'test:alice' }));

    /* And the control: a second HOUSE run is refused, so the allowance is
     * genuinely one and this did not pass by the limit being unenforced. */
    assert.throws(
        () => queue.enqueue({ prompt: 'one house run too many', owner: 'test:alice' }),
        /free tier's limit of 1/,
    );
});

test('a BYOK run says so in ARGV, and a house run says nothing', () => {
    /*
     * THE OTHER HALF OF THE SEAM, and the half test/server/done-when.test.js
     * found missing: the child is handed the KEY in its environment and the
     * WORD in its argv, and it needs both. An API key in the environment
     * looks identical whoever it belongs to, so without the word every record
     * would say `house` -- and the free-tier counter and the monthly cap both
     * read that field.
     *
     * Asserted on forgeArgv rather than through a spawn, which is why that
     * function is exported separately.
     */
    const byok = forgeArgv({
        prompt: 'a lone diver', owner: 'test:alice', keySource: 'byok', env: {},
    });
    assert.ok(byok.includes('--key-source'));
    assert.equal(byok[byok.indexOf('--key-source') + 1], 'byok');

    /* A house run passes nothing: the child's default is the house, so the
     * flag would be noise on the overwhelming majority of runs. */
    const house = forgeArgv({ prompt: 'a lone diver', owner: 'test:alice', env: {} });
    assert.equal(house.includes('--key-source'), false);
});

test('the KEY never appears in argv, only the word', () => {
    /* argv is world-readable through `ps`, and forge/exec.js logs the command
     * line it ran. The key goes in the environment; see forgeEnv. */
    const argv = forgeArgv({
        prompt: 'a lone diver', owner: 'test:alice', keySource: 'byok', env: {},
    });
    assert.equal(argv.join(' ').includes('sk-ant'), false);
});

test('a programming error in the spawn path is NOT reported as a machine problem', () => {
    /*
     * The guard for the hour this cost. Extracting server/metering.js left
     * `keyFor` referring to an identifier the imports no longer had, and
     * `node --check` cannot see a missing import -- it is only an error when
     * the line runs. The line ran inside the spawn's try, the catch turned it
     * into "forge could not be started: KEY_BYOK is not defined", and the job
     * settled as failed. Every test that asserted on `spawned[0]` then failed
     * with "cannot read properties of undefined", which points at the test
     * rather than at the bug.
     *
     * Both halves, because the point is the DISTINCTION: a real spawn failure
     * must keep reading like one, or this is just noise on every message.
     */
    const repoRoot = scratch();
    const ourBug = createQueue({
        repoRoot,
        spawnForge: () => { throw new ReferenceError('KEY_BYOK is not defined'); },
    });
    const { slug } = ourBug.enqueue({ prompt: 'a lone diver', owner: 'test:alice' });
    const failed = ourBug.job(slug);
    assert.equal(failed.state, JOB_FAILED);
    assert.match(failed.error, /bug in the server/);
    assert.match(failed.error, /ReferenceError/);

    const theMachine = createQueue({
        repoRoot: scratch(),
        spawnForge: () => { throw new Error('spawn ENOENT'); },
    });
    const other = theMachine.enqueue({ prompt: 'a lone diver', owner: 'test:alice' });
    const honest = theMachine.job(other.slug);
    assert.equal(honest.state, JOB_FAILED);
    assert.match(honest.error, /forge could not be started: spawn ENOENT/);
    assert.equal(/bug in the server/.test(honest.error), false,
        'a real spawn failure must not be blamed on this repo');
});
