# Building and running games by hand

This was the repository's front page until Prompt 56. It walks through `wii-starter/`:
a minimal, real Wii homebrew game skeleton that boots on actual hardware (or Dolphin),
reads the Wiimote (D-pad + IR pointer), moves a character, and exits cleanly to
the Homebrew Channel. This is the seed every Wii game grows from.

## 1. Install the toolchain (once)

devkitPro ships its own package manager (`dkp-pacman`).

**Windows:** run the devkitPro graphical installer from
https://devkitpro.org/wiki/Getting_Started and tick **Wii Development**.

**macOS / Linux:**
```sh
# install devkitPro pacman (see the Getting Started page for your OS), then:
sudo dkp-pacman -S wii-dev
```

This gives you `powerpc-eabi-gcc`, **libogc** (the Wii hardware library),
**wiiuse/WPAD** (Wiimote), and the `elf2dol` packer. Make sure these are set
(the installers normally do it for you):

```sh
export DEVKITPRO=/opt/devkitpro
export DEVKITPPC=$DEVKITPRO/devkitPPC
```

## 2. Build

```sh
make
```

Output: `wii-starter.dol` — this IS the game.

## 3. Run it

**Fastest (no console needed):** open `wii-starter.dol` in the
[Dolphin emulator](https://dolphin-emu.org). File → Open. Done.

## Building for the GameCube

Since Prompt 29 the three templates build for a GameCube too, from the same
sources and the same container:

```bash
./toolchain/build.sh --target gc templates/platformer
./scripts/package-sd.sh --target gc templates/platformer
```

The Wii is the default, so every command in this file without `--target` is a
Wii build and the paths below are unchanged. A GameCube build lands in
`dist/<game>/gc/boot.dol`.

**It is a genuinely different machine, in four places.** The rules file the
Makefile includes (`gamecube_rules`, selected by `RETROFORGE_TARGET`); the
controller, which is a wired pad with no infrared pointer — so
`templates/common/controls.h` is the one API over both and a template never
calls `WPAD_*` or `PAD_*` itself; libfat's device names, so a save goes to
`carda:` rather than `sd:`; and how the `.dol` is loaded. There is **no
Homebrew Channel on a GameCube**: the card goes into an SD Gecko in a memory
card slot (or an SD2SP2 in serial port 2) and Swiss launches the `.dol`. That
is why the GameCube package carries no `meta.xml` and no icon — both are
Homebrew Channel files.

**Nothing below this line has been run on a GameCube**, and nothing in this
repository has been run on a Wii either. See *A note on "discs"* and
`CLAUDE.md`.

## Building for the PlayStation 1

Since Prompt 30 there is a third target, and it is the first one that shares
**nothing** with the toolchain before it:

```bash
./toolchain/build.sh --target ps1 templates-ps1/top-down
python3 scripts/check-psx.py dist/top-down/ps1/top-down.cue
./scripts/package-sd.sh --target ps1 templates-ps1/top-down
```

A MIPS R3000A instead of a PowerPC 750, PSn00bSDK instead of libogc, CMake
instead of make, a second container image (`toolchain/Dockerfile.ps1`), its own
template tree (`templates-ps1/`), and a `.bin`/`.cue` **disc image** instead of
an executable. The package is `dist/<game>-ps1.zip`, not `-sd.zip`, because
there is no SD card anywhere in it.

**What it does share is the game.** The stage curve, the five enemy
behaviours, the spawn placer, the collision maths and the scoring are compiled
from `templates/top-down/source` — the same files the Wii build uses,
unmodified — against a 320×240 `config.h`. `make test` runs the whole top-down
suite twice, once per console's constants, so a change that only suits one
resolution fails rather than ships.

**Where the output runs, said plainly: an emulator, or a console with a
modchip or an optical-drive emulator. A stock PlayStation cannot boot a burned
disc at all** — the drive checks for a wobble groove pressed into genuine
discs that a CD burner cannot reproduce. That is the hardware, not this
toolchain, and no amount of re-burning changes it. No licence data is embedded
either: the string a retail disc carries is region-specific Sony code, which
this project does not ship.

**`psxgte` is deliberately not linked.** PSn00bSDK's maintainer states that the
GTE library still contains Sony code, and `CLAUDE.md`'s rule about vendor SDK
code is a legal boundary rather than a preference. This game is 2D — a clear,
a rect, an outline, a disc, a veil and an 8×8 glyph — so the geometry
coprocessor is irrelevant rather than merely avoidable, and the gate asserts
**0 GTE symbols and 0 COP2 opcodes** on the built ELF.

**Nothing here has been run on a PlayStation or in an emulator.**
`scripts/check-psx.py` parses the disc image — the cue names a bin that is
there, sector 16 holds an ISO 9660 descriptor, `SYSTEM.CNF` boots a file the
disc carries, and that file is a real PS-EXE with a sane load address. That
says it is a disc that boots *something*; whether the game plays is a
human's playtest. See `templates-ps1/README.md`.

> This section is the one place `README.md` and `wii-starter/README.md`
> deliberately differ. `wii-starter/` is the Wii hardware reference and stays
> Wii-only on purpose, so it does not carry this.

## Building for the Game Boy Advance

Since Prompt 31 there is a fourth target, and it is the first one that can be
**run** by a gate in this repository:

```bash
./toolchain/build.sh --target gba templates-gba/top-down
python3 scripts/check-gba.py dist/top-down/gba/top-down.gba
./scripts/check-gba-boot.sh dist/top-down/gba/top-down.gba
./scripts/package-sd.sh --target gba templates-gba/top-down
```

An ARM7TDMI, devkitARM and libtonc instead of PSn00bSDK, its own image
(`toolchain/Dockerfile.gba`), its own tree (`templates-gba/`), and a flat
`.gba` **ROM** — a cartridge image, with no filesystem and no loader inside
it. The package is `dist/<game>-gba.zip`.

**240×160 is the hard part, not the CPU.** It is the smallest screen of the
five — the arena scales to a third of the Wii's, and the HUD was re-laid out
because an 8-pixel glyph fits 30 characters on a line where the Wii fits 80.
The renderer is mode 4: an 8-bit paletted, page-flipped framebuffer, drawn
into by hand. libtonc's `m4_*` primitives are documented **"not clipped"**, so
`templates-gba/top-down/source/draw.c` clips every rect, span and disc itself
before a pixel is written; an off-screen enemy would otherwise corrupt
whatever follows the framebuffer. There is no hardware divide and no libm, so
distances use an integer `isqrt`.

**It boots, and that is a claim with a command behind it.** `mgba-perf` runs
the ROM for 600 frames under a null video driver
(`toolchain/Dockerfile.mgba`), which proves the cartridge header is accepted
and `main` does not fault — and proves nothing about what is on screen,
because that driver renders nowhere. See the note on gates below.

**A Game Boy Advance cannot be softmodded.** There is no equivalent of the
Homebrew Channel, no exploit path, nothing to install: loading a ROM needs a
**flashcart** (an EverDrive, an EZ-Flash) and the microSD card it takes. That
is the hardware. An emulator such as mGBA is the no-hardware path, and the
download button and the zip's `README.txt` both say so.

## Building for the PSP

Since Prompt 39 there is a fifth target, and on real hardware it is the
easiest of all five to install:

```bash
./toolchain/build.sh --target psp templates-psp/top-down
python3 scripts/check-pbp.py dist/top-down/psp/EBOOT.PBP
./scripts/check-psp-boot.sh dist/top-down/psp/EBOOT.PBP
./scripts/package-sd.sh --target psp templates-psp/top-down
```

A MIPS Allegrex, the open-source `pspdev`/PSPSDK toolchain (an Alpine image,
so its own `Dockerfile.psp` cannot assume `apt` or bash the way the other
boxes do), its own tree (`templates-psp/`), and an **`EBOOT.PBP`** — a
container holding a `PARAM.SFO` that gives the firmware the game's name and a
`DATA.PSP` that is the executable. `make` exits 0 just as happily having
written a bare ELF, so `scripts/check-pbp.py` parses the container rather
than trusting the exit code.

**480×272 makes this the gentlest of the three ports.** At scale 1 a line
holds 60 characters, so most of the Wii's HUD strings fit as written and
almost none of the GBA's re-layout was needed. Graphics go through `sceGu` —
one flat-coloured `GU_SPRITES` quad per rect, scanline spans for discs — and
unlike the GBA, the hardware scissor does the clipping, so `draw.c` here does
none. The framebuffer stride is 512 and not 480, which is a hardware
alignment requirement and not a typo.

**The PSP gets a real quit path**, which neither the PS1 nor the GBA target
has: an exit-callback thread plus `sceKernelExitGame()`, so HOME returns to
the firmware menu the way a PSP player expects. The game never polls that
button — the firmware owns it.

**Installing is genuinely drag-and-drop, with one condition.** The zip holds
`PSP/GAME/<slug>/EBOOT.PBP`, which is already the shape custom firmware
reads: unzip it onto the memory stick and the game appears in the menu. The
condition is the custom firmware — **a stock PSP will not list homebrew at
all** — and the UI says that rather than implying otherwise. PPSSPP is the
no-hardware path.

## What the emulator gates do and do not prove

Two of the five targets can be run here, and **neither gate sees the
picture.** `mgba-perf` renders to a null driver; PPSSPP's headless build at
the pinned release (v1.20.4) takes `--screenshot` as a *comparison reference*
and has no option to write a frame out — `--screenshot-save` exists only on
its master branch. So both checks assert **liveness**: the program started
and was still executing when the clock ran out.

That is worth having — it catches a container that cannot be loaded and a
`main` that faults on frame one, which the byte-level oracles cannot — and it
is not a claim that anything was drawn. A screenshot-and-pixel-variance
harness across all five emulators is Prompt 41's job. Until then, **how any
of these games look and feel is a human's playtest**, and nothing in this
repository has been run on a real Wii, GameCube, PlayStation, Game Boy
Advance or PSP.

## On real hardware

Dolphin is convenient; the console is the point. You need a Wii that has
been softmodded (LetterBomb → Homebrew Channel) — that part is a one-off and
well documented at [wiibrew.org](https://wiibrew.org).

### Find the Wii's IP

Open the **Homebrew Channel** and press **HOME** on its main screen. The IP
is shown there. The small network icon in the **bottom right** of the HBC
main screen should be lit — that means it is listening and ready to receive.

If that screen is not cooperating, the console settings have it too:
**Wii Settings → Internet → Connection Settings →** your connection **→
Change Settings → IP Address**.

### Push over the network (the dev loop)

With the Homebrew Channel sitting on its main screen:

```sh
./toolchain/build.sh wii-starter
./scripts/deploy-wii.sh wii-starter 192.168.1.50
```

Or set it once and forget it:

```sh
export WIILOAD=tcp:192.168.1.50
./scripts/deploy-wii.sh wii-starter
```

The game launches on the console a second or two later. Build, deploy, watch
— that is the loop to live in. Under the hood this is devkitPro's `wiiload`
talking to the Homebrew Channel on **TCP port 4299**; it runs inside the
toolchain container, so nothing extra is installed on your machine.

The script checks the console is actually reachable before transferring, so
a mistyped address fails in about five seconds with a checklist instead of
hanging.

**Both machines must be on the same network.** Phone hotspots and guest WiFi
usually isolate clients from each other and will block this — if the
preflight cannot reach the Wii but the IP is definitely right, that is
usually why. Use the SD card instead.

### Or copy to an SD card

No network, or deploying to someone else's console:

```sh
./toolchain/build.sh wii-starter
./scripts/make-icon.sh wii-starter "Wii Starter"
./scripts/package-sd.sh wii-starter
```

Unzip `dist/wii-starter-sd.zip` to the **root** of a FAT32 SD card. It
contains exactly the layout the Homebrew Channel expects:

```
apps/wii-starter/boot.dol
apps/wii-starter/meta.xml
apps/wii-starter/icon.png
```

Card into the Wii → Homebrew Channel → the app appears in the list → launch.

Doing it by hand instead: make `apps/<your-game>/` on the card, copy the
`.dol` in **renamed to `boot.dol`**, and add `meta.xml` (name and description
shown in HBC) and a 128×48 `icon.png` (without one you get a blank tile).

### On-console checklist

Running in Dolphin is not evidence it runs on hardware — timing, memory and
the Wiimote all behave differently. Before calling a build good, check all
five on the console itself:

1. **It boots.** You reach the game's own screen from the Homebrew Channel,
   with no black screen, no code dump, no hang on a blank framebuffer.
2. **Input feels right.** Every direction moves the way the label says, with
   no stuck direction and no lag between pressing and moving.
3. **The IR cursor is sane.** It tracks where you are actually pointing,
   reaches all four edges, and disappears cleanly when you aim off-screen
   rather than freezing at the last position.
4. **HOME exits.** You land back in the Homebrew Channel, not a hang or a
   crash dump. A game you cannot leave is a game nobody will install twice.
5. **No crash in two minutes.** Leave it running and keep using it. Rendering
   and audio bugs that an emulator forgives — cache handling, alignment,
   memory you never freed — tend to show up on hardware within that window.

A failure at step 1 after a clean Dolphin run usually means an SD card the
console will not read (it must be FAT32) or a `.dol` that was copied but not
renamed to `boot.dol`.

## Driving Quovel from somewhere else

This README is about building by hand, in a checkout. Two clients drive a Retro
Forge **server** instead, and neither needs Docker or a toolchain:

```bash
npm install -g .                     # from this checkout; not published yet
forge login
forge new "a game about a lighthouse keeper"
```

```bash
# the same API, as tools an AI coding agent calls
claude mcp add --scope user --transport stdio retro-forge -- npx -y retroforge-mcp
```

The first is the `forge` command — see **[docs/CLI.md](CLI.md)**. The second
is an MCP server, so Claude Code can forge a game, poll its build log and
download the package without leaving your editor — see
**[docs/MCP.md](MCP.md)**. Both authenticate with the same personal access
token and honour the same scopes.

## macOS: every link fails with "unknown architecture"

`make test-c` (and `make test`) runs host C tests with your Mac's own
compiler. If every link fails -- even `cc hello.c -o hello` in an empty
folder -- with:

```
ld: tapi error: malformed file
.../MacOSX27.2.sdk/usr/lib/libSystem.B.tbd:4:20: error: unknown architecture
```

then the Command Line Tools installed an SDK whose library stubs name a target
(`arm64e.x1`) that the linker shipped beside them does not understand. This is
the machine, not Quovel: compiles work, only the link dies, in any project.
Found by the December 2026 audit on Command Line Tools installed Dec 9 2026.

**Quick workaround** (one terminal). Point the compiler at an older SDK that is
already on disk:

```
ls /Library/Developer/CommandLineTools/SDKs/
export SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk
make test-c
```

Use whichever `MacOSX26.*.sdk` the `ls` shows. Xcode's
`/Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX26.sdk`
also links.

**Durable fix.** Reinstall the Command Line Tools so the SDK and linker match:

```
sudo rm -rf /Library/Developer/CommandLineTools
xcode-select --install
```

Until one of these is done, `test/forge/perf.test.js` skips its twelve
frame-capture and renderer tests locally and says why. In CI the same
condition fails the run instead of skipping, so a broken compiler can never
turn twelve tests into a quiet green.

## 4. Where to go next

- Real graphics: add **GRRLIB** (`dkp-pacman` has it, or build from GitHub) —
  gives you easy 2D sprites/3D on top of GX. Keep the same main loop.
- Sound: `asndlib` + `oggplayer` (in devkitPro repos).
- Nunchuk/Classic Controller: `WPAD_Expansion()`.
- Reference & docs: libogc headers, wiibrew.org, and the examples installed at
  `$DEVKITPRO/examples/wii/`.

## A note on "discs"

The Wii's native homebrew medium is the SD card — every softmodded Wii can run
this .dol with zero extra steps. Burned DVD-Rs only work on older, drive-modded
consoles (post-2009 Wiis can't read DVD-R at all), so treat disc releases as a
collector's edition for modded-console owners, not your main channel.

You can still press one:

```bash
./scripts/make-disc.sh wii-starter      # -> dist/wii-starter-disc.iso
```

**Modded consoles only; most Wiis cannot boot burned DVD-Rs; SD is the normal
way to play.** The image is a real Wii-format disc — encrypted partition,
fakesigned ticket — built around the open-source apploader HackMii published in
2008 so that redistributable homebrew ISOs could exist. The script downloads
that template (checksum-pinned) the first time you run it; no Nintendo file is
downloaded and no retail disc is dumped.

Two things to know before you burn one. It needs a drive-modded console *and*
either IOS 3.2-or-earlier or GeckoOS, because the ticket is fakesigned rather
than signed. And **booting has not been verified on hardware** — the image is
checked structurally and by extracting it back and comparing the recovered
`main.dol` byte-for-byte, which proves the disc is well-formed and contains
your game, not that a console will accept it. `docs/DISC-FINDINGS.md` has the
full picture, including what was tried and rejected.
