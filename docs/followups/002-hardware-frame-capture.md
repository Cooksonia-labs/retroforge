# 002 — Run `stealth-3d` on a console and bring back the CSV

**Blocks:** Prompt 34's acceptance bar — *"60fps on real hardware, measured,
not assumed"* — and `templates/stealth-3d/PLAN.md`'s M3, whose first clause is
a hardware finding in the project memory.

**Opened:** 2026-11-07, during Prompt 34.

## What is blocked

Exactly one thing: **has it ever held 60fps.** Nobody knows. No frame of this
game has been seen on any display.

## Why a session cannot do it

Nothing in this repository can run a Wii or GameCube binary.
`scripts/preview.sh` exits **3** and prints the emulator's own log: Dolphin
2609a reads the DOL, complains about section alignment, and the emulated
machine never starts — no `CORE`, `VIDEO` or `OSREPORT` line is ever written
even with every log category at verbosity 4. Six avenues are ruled out in
`CLAUDE.md` and the header of `preview.sh` lists them.

So the measuring was moved onto the console instead of waiting for an emulator.

## What to do

```bash
./toolchain/build.sh templates/stealth-3d --target wii
./scripts/package-sd.sh templates/stealth-3d        # -> dist/stealth-3d-sd.zip
```

Unzip onto the SD card, launch **Lamplight** from the Homebrew Channel, play
for a minute or two — the longer the better, a short capture says little — then
press **B**. That writes

```
sd:/retroforge/stealth-3d-frames.csv
```

Bring the card back and run:

```bash
node forge/cli.js perf <card>/retroforge/stealth-3d-frames.csv Cooksonia-labs/retroforge
```

**Exit 0 means it held; exit 1 means it did not, and both are successes.** A
measurement that says no is a measurement. Either way it is filed as a
`hardware` finding in the project memory, where every later studio pull request
quotes it.

## What it measures, and why that is the honest number

`templates/common/perf.c` counts vertical retraces through a chained
post-retrace callback. At 60 Hz a retrace delta of exactly **one on every
frame** *is* 60fps sustained; a delta of two is one frame missed.
`perf_held_sixty()` means every frame, not almost every — a threshold there
would be that file deciding how much stutter is acceptable on your television.

The HUD shows the running tally as you play, so you can see it before you dump
it.

Already verified here, so the only unknown is the hardware: the C writer and
the JS reader agree on the format (`test/forge/perf.test.js` compiles the real
`perf.c` and parses its actual bytes), a capture of zero frames is refused
rather than filed as a failure, and a hand-edited summary is refused because
the counts are recomputed.

## If it does NOT hold 60fps

`test/stealth-3d/test_budget.c` prints the worst frame's workload — currently
**360 triangles in 17 draw calls** — and says in its own header that it is a
*proxy*: it can show the work did not change behind your back, and only a
console can show the display kept up. The capture's `worst_cpu_us` and the
bucket histogram say where the time went, which is the thing to look at first.

## A GameCube capture needs an SD Gecko

Its save root is `carda:`, not `sd:`. See
[004](004-gamecube-sd-gecko.md). The Wii path is the cheaper first
measurement.
