# wii-starter

A minimal, real Wii homebrew game skeleton: boots on actual hardware (or Dolphin),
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
