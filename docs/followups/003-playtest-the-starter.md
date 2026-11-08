# 003 — Play the starter and say how it feels

**Blocks:** every constant in `templates/stealth-3d/source/config.h`, and the
*"five that matter"* range table `templates/README.md` carries for the other
three templates but not for this one.

**Opened:** 2026-11-07, during Prompt 34.

## What is blocked

**Nothing in Lamplight has been played.** Every number in `config.h` is a
judgement, and the file says so. The three open questions in
`templates/stealth-3d/PLAN.md` are all of this kind — none can be answered by
reading, and each is a question about what a person notices:

- **Is `WATCHMAN_VIEW_COS` at 0.866 fair?** A 60-degree cone is roughly what
  somebody notices without turning their head. Whether it *reads* as fair at
  this camera distance is a different question.
- **Does the exposure asymmetry feel right?** 48 frames to be caught against
  110 to recover is a guess at "a glance is survivable, standing in the light
  is not". The ratio matters more than either number, and neither has been
  felt.
- **Does the GameCube need its own camera distance?** Its stick is a different
  shape from a nunchuk's, and `RF_GC_CURSOR_SPEED` is already a known
  hardware-only unknown in `templates/common/controls.c`.

## Why a session cannot do it

Same wall as [002](002-hardware-frame-capture.md): no emulator here starts the
emulated machine, so there is nothing to watch and nothing to hold a controller
against. Screen Recording is denied on this machine as well, so even a
screenshot of a window is unavailable — though that is not the blocker, since
Dolphin's own frame dumping needs no such permission and produces nothing
because the core never starts.

Beyond that, this is not a measurement problem. "Fair" and "feels right" are
judgements about *your* game, and a session guessing them and writing them down
as findings would be the worst outcome here — it would put taste into the
project memory as fact, where later sessions would build on it.

## What to do

Build and load it the same way as [002](002-hardware-frame-capture.md) — one
run covers both, since **B** dumps the frame capture while you play.

Then say, in whatever form suits you, roughly:

- does the cone feel fair, or does the watchman see through walls / notice too
  late;
- is the meter's rise punishing or forgiving, and is **recovering** too fast or
  too slow;
- does the camera ever show you something it should not, or lose the courier;
- is the patrol's window to cross behind it readable *before* it closes;
- does crouching feel worth the speed it costs.

A sentence each is plenty. Those become `constant` notes in the project memory,
which is where M3 wants them, and then
`python3 scripts/config-sweep.py stealth-3d` can bound the ranges around
numbers that were actually felt.

## What I deliberately did NOT do

**No range table in `templates/README.md`.** The other three templates carry a
*"five that matter"* table whose bounds were found by *running* them. A table
here would be guesses presented as measurements, which is worse than its
absence — the README says so in those words rather than leaving a gap a reader
would fill in charitably.

Likewise, `scripts/config-sweep.py` has no `SWEEPS` entry for this template
yet. Writing one before anything has been played would make the README's "found
by running it" claim false for the one template where it is least true.
