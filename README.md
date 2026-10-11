# Retro Forge

An IDE for classic consoles with an AI pair: prompt in, a playable game out —
and the generated source is always visible, editable and rebuildable. Never a
black box.

The product is console-neutral; Wii, GameCube, PS1, GBA and PSP all ship
eventually. The Wii is built first because its toolchain is the easiest, and
everything below is about that first target.

- **What this is and why** — [`PLATFORM_PLAN.md`](PLATFORM_PLAN.md)
- **How a Wii game actually works** — [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- **Rules every session follows** — [`CLAUDE.md`](CLAUDE.md)

---

## wii-starter

`wii-starter/` is a minimal, real Wii homebrew game skeleton: it boots on
actual hardware (or Dolphin), reads the Wiimote (D-pad + IR pointer), moves a
character, and exits cleanly to the Homebrew Channel. This is the seed every
Wii game grows from.

### 1. Install the toolchain (once)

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

Installing locally is optional. Once the containerised toolchain lands,
`toolchain/build.sh` becomes the supported path and nothing has to be
installed on your machine but Docker.

### 2. Build

```sh
cd wii-starter && make
```

Output: `wii-starter.dol` — this IS the game.

### 3. Run it

**Fastest (no console needed):** open `wii-starter.dol` in the
[Dolphin emulator](https://dolphin-emu.org). File → Open. Done.

**On a real Wii:**
1. Softmod the Wii (LetterBomb → Homebrew Channel) if you haven't.
2. On the SD card make `apps/wii-starter/` and copy in:
   - `wii-starter.dol` renamed to **`boot.dol`**
   - `meta.xml` (name/description shown in HBC)
   - `icon.png` (128×48 image — any PNG that size)
3. SD card into the Wii → Homebrew Channel → launch.

**Over WiFi while developing:** with the Homebrew Channel open,
`make run` uses `wiiload` to push the .dol to the console instantly —
this is the dev loop you'll live in.

### 4. Where to go next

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

---

*Retro Forge is a fan-made homebrew project built entirely with open-source
tools. It is not affiliated with or endorsed by Nintendo, Sony, Sega, or any
console manufacturer.*
