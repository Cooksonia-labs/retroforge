# 004 — An SD Gecko, for the GameCube paths

**Blocks:** anything that reads or writes `carda:` on a GameCube — the high
score table, and the `stealth-3d` frame capture.

**Opened:** 2026-11-07, during Prompt 34. The underlying gap is older; this is
the first time a deliverable depended on it.

## What is blocked

The GameCube target builds, packages and passes every check this repository
has, on every template including `stealth-3d`. What has never been exercised is
its **file I/O**, because the GameCube has no SD slot: `templates/common/`
mounts `carda:` for it where the Wii gets `sd:`, and `carda:` needs an SD Gecko
in a memory card slot plus Swiss to launch from it.

Concretely, on a GameCube today:

- `hiscore.c` cannot persist a score;
- `perf_write_csv()` has nowhere to write, so the frame capture in
  [002](002-hardware-frame-capture.md) cannot come off the machine.

Everything *up to* the write is shared code the host suite covers.

## Why a session cannot do it

It is a piece of hardware. No amount of reading changes that.

## What to do

Only if you want GameCube measurements specifically. An SD Gecko plus Swiss,
then the same procedure as [002](002-hardware-frame-capture.md) with:

```bash
./toolchain/build.sh templates/stealth-3d --target gc
./scripts/package-sd.sh templates/stealth-3d
```

The zip's shape differs by console and that is deliberate: `<game>/boot.dol`
for Swiss, with no `meta.xml` and no icon, because the GameCube has no Homebrew
Channel.

## Priority

**Low, and the Wii is the cheaper first measurement for everything.** The two
targets share one devkitPPC toolchain, one libogc and one `.dol` format, and
the only divergence that matters for the frame rate is the GameCube's slower
clock — which would make it the *harder* case, so a Wii capture that fails
tells you to stop before you buy anything, and a Wii capture that holds leaves
only the interesting question.

Worth noting rather than guessing: the two binaries genuinely differ (asserted
in `scripts/smoke.sh`), so a Wii result is evidence about the Wii and not a
substitute for a GameCube one.
