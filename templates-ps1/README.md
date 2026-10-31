# PlayStation 1 templates

The catalog for the `ps1` target. `forge/prepare.js` reads it the same way it
reads `templates/README.md` — `templateRootFor(target)` picks which — and
`forge/catalog.js` finds the table below by its SHAPE: an empty first cell, one
bold template name per column.

**That shape-matching is why this is a separate tree rather than a fourth
column in `templates/README.md`.** A PS1 row added to that file would be parsed
into the Wii catalog and offered to a Wii forge, which would copy a CMake
project into a devkitPPC build. One README per target makes that impossible
rather than merely unlikely.

## How this target differs, before the table

The Wii and the GameCube share a tree because they share everything that
matters: one devkitPPC image, libogc, GRRLIB, the GX core and a `.dol`. A
`--target gc` game is the same source compiled with `gamecube_rules` instead of
`wii_rules`.

The PlayStation shares none of it — a MIPS R3000A instead of a PowerPC 750,
PSn00bSDK instead of libogc, CMake instead of make, and a `.bin`/`.cue` disc
image instead of an executable. So it gets its own tree, its own build box
(`toolchain/Dockerfile.ps1`) and its own console layer.

**What it does NOT get its own copy of is the game.** The stage curve, the five
enemy behaviours, the spawn placer, the collision maths and the scoring are
compiled from `templates/top-down/source` — the same files the Wii build uses,
unmodified — against this tree's own `config.h`. See the header of
`top-down/CMakeLists.txt` for how, and why `-I` order alone cannot do it.

## Where this output runs, said plainly

**An emulator, or a console with a modchip or an optical-drive emulator. A
stock PlayStation cannot boot a burned disc at all** — the drive checks for a
wobble groove pressed into genuine discs that a CD burner cannot reproduce.
That is a property of the hardware, not a limitation of this toolchain, and no
amount of work here changes it.

This is the first target in the repo whose honest answer to "will this run on
my console?" is "not unless you have modified it". `public/install.js` carries
the same sentence for the web front end, and
`test/public/install.test.js` holds it there.

**No licence data is embedded.** `top-down/iso.xml` has no `<license>` tag, and
the comment there explains why: the licence string a retail disc carries is
region-specific Sony code, which `CLAUDE.md` forbids outright. Its absence is
what some emulators and all modchips do not care about, and what a stock drive
would.

## The one

| | **top-down** |
|---|---|
| **Working title** | Scrap Runner |
| **Pitch** | Collect scrap in an arena while five kinds of homing enemy close in. |
| **Controls** | **D-pad** moves, **X** starts, **START** pauses, **SELECT** ends a run. No analogue stick — see `top-down/source/pad.c`. |
| **Climax** | A boss every third stage — and the pickup quota *is* its HP. |
| **Run length** | 12 stages, 20m04s of clocks |
| **Reskin: colours & title** | `source/config.h` |
| **Reskin: every pixel** | `source/hud.c` |
| **Reskin: the content** | `../../templates/top-down/source/stages.c` — the `STAGE_TYPES` schedule, shared with the Wii build |
| **Behaviours live in** | `../../templates/top-down/source/enemy.c`, shared with the Wii build |
| **Host tests** | `test/top-down/`, compiled a second time by the root Makefile's `tdps1_` group against this tree's `config.h` |

Only one template is ported so far. `pointer-shooter` needs an aiming device
this console's digital pad does not have, and `platformer` is a straight port
that nobody has done yet; neither is blocked by anything structural.

## top-down — the five that matter

`templates-ps1/top-down/source/config.h`

The same five constants the Wii template documents, with the ranges re-derived
at 320×240. Every spatial figure is exactly half the Wii's, which is not a
coincidence: 320×240 is half of 640×480 in both axes, and halving the two
insets as well makes the playfield *similar* rather than merely smaller, so the
ratios these ranges depend on are preserved.

| Constant | Default | Coherent | What breaks outside it |
|---|---|---|---|
| `ENEMY_SPEED_PER_STAGE` | `0.055f` | `0.025f`–`0.055f` | Half the Wii's `0.11f`, as every speed here is. At `0.0f` the curve stops escalating — `test_stages.c:114`. At `0.1f` the late stages leave no usable speed margin against `RUN_SPEED 1.7f` — `test_stages.c:150`. |
| `RUN_SPEED` | `1.7f` | `1.7f`–**unbounded** | Below `1.7f` the late stages' enemies outrun you — `test_stages.c:141`. Nothing bounds it above, exactly as on the Wii. |
| `SPAWN_CLEARANCE` | `48.0f` | `48.0f` only, as the arena stands | **The most load-bearing number in the file.** At the Wii's `96.0f` this arena cannot hold the enemies the curve asks for — measured, not predicted: the PS1 test group fails 5 of 4107 checks with *"the arena must hold every enemy the stage curve asks for"*. Raise it only alongside `ARENA_MARGIN`/`MAX_ENEMIES_CAP`. |
| `PICKUP_SPAWN_FRAMES` | `70` | `1`–`70` | A frame count, so unchanged from the Wii — both consoles run at 60 Hz. At `200`+ a stage cannot meet its quota within its clock and becomes unclearable — `test_stages.c:230`. |
| `ARENA_MARGIN` | `7.0f` | `7.0f` only, with `HUD_HEIGHT 24.0f` | Not one of the Wii's five, and it is here because it is the one this console made load-bearing. It and `HUD_HEIGHT` are what make the playfield 306×202 — exactly half the Wii's 612×404 — and `source/config_check.c` static-asserts both. Change either and `SPAWN_CLEARANCE`'s range above has to be re-derived rather than scaled. |

`STICK_DEADZONE` is the Wii's fifth and is deliberately not in this table: this
template reads no stick, so the constant exists only because `input.c` is one
translation unit and its stick half still compiles. See the note beside it in
`config.h`.

## What is not implemented, and what it would take

Two things the Wii build has and this one does not. Both are **stated in the
game's own UI** rather than quietly absent, because a high score that claims to
save and does not is worse than one that admits it cannot.

### Sound

`templates/common/sound.c` is libogc's asndlib from top to bottom, so there is
nothing to share. The PS1 side is blocked on **sample data, not on the API**:

- The API is read and understood — `SpuInit`, `SpuSetTransferMode`,
  `SpuSetTransferStartAddr`, `SpuWrite`, `SpuIsTransferCompleted`, then
  `SPU_CH_VOL_L/R`, `SPU_CH_FREQ`, `SPU_CH_ADDR`, `SPU_CH_ADSR1/2` and
  `SpuSetKey(1, 1 << ch)`. The upload pattern is in the SDK's own
  `examples/sound/vagsample`, including that SPU RAM below `0x1010` is
  reserved because `SpuInit` puts a dummy sample at `0x1000`, and that a
  transfer size must be rounded up to 64 bytes.
- **The SPU plays ADPCM only — there is no raw-PCM mode** — and the ADPCM
  block layout is not in any header, example or document in the installed SDK.
  Writing an encoder would mean reconstructing a binary format from memory,
  which is the thing `CLAUDE.md` forbids by name, and the failure mode is
  noise rather than silence.
- **The noise generator would need no sample data at all**, which would be the
  cheap way in for percussive effects — but `psxspu.h` wraps no noise-enable
  register, so that too would mean writing a hardware address from memory.

**To do it:** get the ADPCM block format from a source that can be cited — an
emulator's SPU decoder is the authoritative spec — then either generate the
samples with a Python generator beside `scripts/gen-sfx.py`, or build one
looping single-cycle waveform at startup and vary pitch and ADSR per effect,
which is enough for all four of this game's sounds.

### Saving the high score

`hiscore.c`'s format and checksum half is already compiled and tested here; it
is only the device half that is missing. This one is blocked on **a hazard, not
just a gap**:

- The low-level API is available and read: `InitCARD`, `StartCARD`,
  `_bu_init`, `_card_info`, `_card_status`, `_card_wait`, and
  `_card_read`/`_card_write(chan, sector, buf)` over 128-byte sectors.
- The *high-level* route is `open("bu00:NAME", mode)` through the BIOS
  filesystem, and **the mode flags are not defined anywhere in PSn00bSDK** —
  no `O_*` constants, no memory-card example, no documentation. Creating a
  save file also encodes a block count in the mode's upper bits.
- `_card_write` needs no flags and would "work" — and that is the trap.
  **A memory card's sector 0 is its directory, and it governs where every
  other game's save lives.** Writing a raw sector without maintaining that
  directory risks destroying a real player's unrelated saves. That is not a
  thing to ship untested on a machine with no emulator and no hardware.

**To do it:** read the block count and directory format out of
`pcsx-redux/nugget`'s `openbios/card/backupunit.c`, which implements the BIOS
side (its `size >> 13` confirms the 8192-byte block), and verify against a
throwaway card image in an emulator before it goes near anybody's hardware.

## What is not verified

- **Whether it boots.** `scripts/check-psx.py` parses the disc image — the cue
  names a `.bin` that is there, the ISO 9660 descriptor is at sector 16,
  `SYSTEM.CNF` boots a file that exists, and that file carries the PS-EXE magic
  with a sane load address. That is necessary and not sufficient; it says
  nothing about whether the game runs.

  **And the blocker is DuckStation's, not this disc's — measured, so that
  nobody goes hunting for a bug in the image.** `scripts/build-openbios.sh`
  builds OpenBIOS, an open-source BIOS with no Sony code, and DuckStation
  finds and hashes it and then refuses to go any further: it matches BIOS
  images against a table of known retail hashes, and under `-batch -nogui`
  there is no dialog to answer its "continue without selecting a BIOS image?"
  prompt. The differential that pins it:

  | run | result |
  |---|---|
  | `-batch -nogui -bios` (**no disc at all**) | hashes the BIOS, then nothing until the timeout |
  | `-batch -nogui -- top-down.cue` | identical — hashes the BIOS, then nothing |

  The stall is in the same place with and without a disc, so the `.cue` is
  never reached. See the header of `scripts/build-openbios.sh` for the routes
  that would settle it.
- **Anything about how it feels or looks.** The playtest is a human's, with a
  BIOS their emulator accepts.
- **The frame budget.** The R3000A has no FPU and PSn00bSDK compiles
  `-msoft-float`, so every `float` multiply in the shared behaviours is a
  libgcc call. A static estimate put the hardest stage at roughly 5% of a
  frame, which leaves a 20× margin — but it is an estimate, and the pause
  screen's `FRAMES` readout is the only thing on screen that could contradict
  it.
