# 016 — The hardware playtest that never happened

## What is blocked

**Zero games built by this repository have ever run on a console.** Not one, on
any of the nine. Quovel is closed with that still true, and it is the single
largest gap between what the project does and what it claims.

Prompt 43 made it a launch gate rather than an aspiration: the Wii's three
templates — `templates/pointer-shooter`, `templates/platformer` and
`templates/top-down` — must each run on a real Wii and be stamped before the
site opens to strangers. The machinery is all here and has never been fed.

## Why a session cannot do it

- **It needs the console.** A softmodded Wii, an SD card, a television.
- **It needs a person watching.** `forge/hardware-verify.js` asks six questions
  about what happened on the screen; nothing on this machine can answer them.
- **It refuses to be faked, by construction.** `node forge/cli.js verify
  --hardware <slug>` refuses a non-TTY and has no `--yes`, because no flag can
  mean "I watched the game run". That refusal is the feature.
- Dolphin is not a way round it. It reads a `.dol` and the emulated machine
  never starts — `scripts/preview.sh` exits 3 with the emulator's own log, and
  its header lists the six avenues already ruled out.

## Exactly what to do

1. Softmod the Wii — free and reversible. `docs/HARDWARE.md` has the path.
2. Forge or build each of the three templates, copy the SD package onto the
   card, and run it from the Homebrew Channel.
3. For each one: `node forge/cli.js verify --hardware <slug>`, and answer the
   six points honestly. A "no" is a more useful result than a skipped run.
4. If a point fails, the finding belongs in a branch, not back in this folder.

Each full pass writes `hardwareTested {device, date}` into the game's
`game.json` and the gallery renders a "Hardware verified" badge from those two
fields.

## What becomes unblocked afterwards

Prompt 43's launch gate, and the right to describe any console here as
hardware-verified. Until a record says so, `docs/HARDWARE.md` and the README
both say plainly that nothing has run, and a test keeps that opening honest.

The other eight consoles follow as hardware turns up; `docs/HARDWARE.md` has
the cheapest path for each. Followups 002, 003 and 004 are the narrower
hardware asks — a performance capture, how the starter feels, and an SD Gecko —
and none of them is this stamp.
