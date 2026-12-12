# CLAUDE.md — Quovel

**Mission:** an IDE for classic consoles with an AI pair — prompt in, a
playable game out, and the generated source is ALWAYS visible, editable and
rebuildable by the user; never a black box.

The product is **console-neutral**. Wii, GameCube, PS1, GBA, PSP, the Mega
Drive, the Nintendo 64, the Nintendo DS and the Dreamcast all ship eventually; the Wii target is built FIRST
because its toolchain is the easiest, not because the product is about the
Wii. **Name nothing "Wii
Forge."** No name, directory, class, package, env var, UI string or commit
message treats the Wii as the product.

**Nine consoles ship as of Prompt 40**: Wii, GameCube, PlayStation 1, Game
Boy Advance, PSP, the Sega Mega Drive, the Nintendo 64, the Nintendo DS and
the Sega Dreamcast. `toolchain/build.sh --target
wii|gc|ps1|gba|psp|genesis|n64|nds|dreamcast`, selected per game and recorded
as `target` in its `game.json`. The Wii is the default, so every path that existed before is
unchanged. That rule above is why the build image is `retroforge/toolchain`
and not `retroforge/wii-toolchain` any more.

**Wii and GameCube share everything; GBA and DS share an IMAGE; the rest
share the GAME and nothing else.** Wii and GameCube are one devkitPPC image,
one libogc, one `.dol`. The Game Boy Advance and the Nintendo DS are one
devkitARM image and two completely different libraries, template trees and
container formats. Each remaining target has its own image, its own SDK, its
own template tree and its own container format — and compiles the same 1,500-odd lines of console-free game
logic out of `templates/top-down/source` against its own `config.h`.

| target | SDK | image | tree | artifact | emulator gate |
|---|---|---|---|---|---|
| `wii` | devkitPPC + libogc | `retroforge/toolchain` | `templates/` | `boot.dol` | none — Dolphin cannot be driven here |
| `gc` | the same | the same | the same | `boot.dol` | none |
| `ps1` | PSn00bSDK (CMake) | `retroforge/toolchain-ps1` | `templates-ps1/` | `.bin`/`.cue` | DuckStation, not yet wired |
| `gba` | devkitARM + libtonc | `retroforge/toolchain-gba` | `templates-gba/` | `.gba` | **mGBA — liveness, and a PICTURE under Xvfb** |
| `psp` | pspdev/PSPSDK | `retroforge/toolchain-psp` | `templates-psp/` | `EBOOT.PBP` | **PPSSPP, headless — liveness** |
| `genesis` | SGDK | `retroforge/toolchain-genesis` | `templates-genesis/` | `.gen` | **BlastEm, headless — liveness AND VDP activity** |
| `n64` | libdragon | `retroforge/toolchain-n64` | `templates-n64/` | `.z64` | **mupen64plus — LOAD only; no emulator here can boot it** |
| `nds` | devkitARM + libnds | `retroforge/toolchain-gba` (yes, the GBA's) | `templates-nds/` | `.nds` | **DeSmuME — RUNS it, cannot render it** |
| `dreamcast` | KallistiOS | `retroforge/toolchain-dreamcast` | `templates-dreamcast/` | `.elf` + `1ST_READ.BIN` | none — not attempted; see the note |

**Everything about HOW the repo builds and gates those consoles -- the staging
mechanics, which images are multi-arch, what each emulator can and cannot
prove, and the byte oracles -- is below the first rule, under "Toolchain,
images and gates". It is deliberately NOT up here: `forge/instructions.js`
forwards everything above that rule into EVERY forge agent's prompt, and an
agent writing a Wii game can act on none of it and is charged for all of it.
`test/forge/instructions.test.js` enforces a 6 KB ceiling on this lead for
exactly that reason.**

Read this file before touching anything. It is the memory every session
starts from.

---

## Toolchain, images and gates — the measured findings

*Below the rule on purpose: none of this reaches a forge agent's prompt.*

Nine rules that are not guesses:

- **`-I` order cannot select a template's `config.h`.** C resolves a quoted
  include against the including file's own directory first, and the shared
  sources sit beside the *Wii* `config.h`. Every non-Wii build therefore
  STAGES the shared sources into a directory holding no `config.h`, and each
  tree's `source/config_check.c` static-asserts that it worked. Measured all
  three ways round — the Wii config wins every time, silently.
  - **The Mega Drive INVERTS the staging and had to.** SGDK has a `config.h`
    of its own, and `inc/ext/console.h` includes it by that name from a
    SUBdirectory — so the own-directory rule misses and the `-I` list decides.
    With `source` on that list, SGDK got OURS, and the error was
    `conflicting types for 's8'` in a header neither file names. So that tree
    puts `source` on NO include path and stages its own `config.h` beside the
    shared sources instead, guarded by a byte-identical comparison. Any future
    SDK that ships a `config.h` will need the same inversion.
  - **THE DREAMCAST BREAKS THE PROOF RATHER THAN THE MECHANISM, and that is
    the subtler failure of the two.** Every tree's `config_check.c` detects a
    broken staging by asserting values that DIFFER from the Wii's. A Dreamcast
    screen is 640x480 and SO IS A WII'S -- so every number in that tree's
    `config.h` is the Wii's unchanged, and those assertions pass whichever
    header was found. The guard does not weaken; it stops existing, while
    still reporting success.

    `templates-dreamcast/top-down/source/config.h` therefore defines
    `RF_CONFIG_IS_DREAMCAST`, which no other config.h does, and its
    `config_check.c` `#error`s without it. **A marker is the stronger
    mechanism and would have been right everywhere**; the other trees keep
    their value assertions because those also catch a careless retune, which a
    marker cannot. Any future console that shares a resolution with an
    existing one needs the marker too.
- **ONE gate now sees the PICTURE, and it is the GBA's. The other eight still
  do not.** This line read "no gate here sees the PICTURE, on any console"
  from Prompt 31 until Prompt 41, and the correction is narrow on purpose.
  Four of the nine can be RUN -- mGBA boots a `.gba` for 600 frames, PPSSPP
  boots an `EBOOT.PBP` under a timeout, BlastEm boots a `.gen` for 600 frames,
  DeSmuME executes a `.nds` for ten seconds -- and for three of those four
  that is still liveness, not output.
  - **What the GBA gets, measured.** `retroforge/mgba` carries the SDL
    frontend alongside `mgba-perf`, and `scripts/capture-frames.sh` runs it
    under Xvfb and takes its window with `xwd`. `templates-gba/top-down`
    captures as a 240x160 frame with 5 distinct colours and 10.85% coverage,
    byte-identical across two captures five seconds apart, 93.06% of whose
    pixels change when an A press is injected.
    `scripts/check-screenshot.py` is the arithmetic and
    `./scripts/verify.sh --picture <dir> gba` is how to ask.
  - **`--picture` IS OPT-IN and the default is unchanged**, because
    `check-golden.sh` puts eleven pinned games through `verify.sh` and
    `forge/run.js` reaches it on every forge. `make verify` is the one caller
    that asks; `picture` is simply rank 4 above `boot` in `tier_rank`, so
    `RETROFORGE_REQUIRE_TIER=auto` demands it exactly when one was requested.
  - **`xdotool key --window` DOES NOT WORK AND LOOKS LIKE IT DOES** -- it
    sends XSendEvent and SDL ignores synthetic events, so twenty presses
    changed nothing and the honest reading was "this game ignores input".
    Plain `xdotool key` is XTEST and needs `windowfocus --sync`, there being
    no window manager. And the SETTLE must be generous: the xclock control
    came back with ONE colour at two seconds and 199 at four, so a capture
    taken too early is indistinguishable from a game that draws nothing.
  - **BlastEm CANNOT be driven windowed, so the Mega Drive did not follow.**
    Measured twice with xvfb, x11-apps, xdotool, netpbm, fontconfig,
    fonts-dejavu-core and a software Mesa all installed: it installs no GL
    shader data (`Failed to open shader file default.v.glsl`) and, once a font
    is available, crashes in its own bundled UI font rasteriser
    (`nuklear_ui/nuklear.h:10506: nk_tt__rasterize_sorted_edges: Assertion
    'z->ey >= scan_y_top' failed`). Patching an emulator is refused on the
    N64's ground: a judge modified until the thing it judges passes has
    stopped being a judge.
  - The Dreamcast has NO emulator wired up at all, and that is budget rather
    than a blocker: Flycast is a large SDL/OpenGL build and lxdream, which
    does have `-H` and `-t`, was last released in 2011. Neither has been
    attempted, so nothing is claimed about either. PPSSPP's
    `--screenshot-save` exists only on its master branch; the pinned
    release's `--screenshot` sets a comparison reference and cannot write a
    frame out -- and the inverted assertion its header proposed cannot work
    either, for the reason `check-psp-boot.sh` now records.
  - **The Mega Drive's gate gets one step closer, and it is not a
    screenshot.** BlastEm's `-e` writes a log of HARDWARE EVENTS from its VDP,
    PSG and YM models, so the gate can tell a game that kept driving the video
    hardware from one that booted and stopped: 99,647 bytes over 600 frames
    against 4,836 for a ROM that only branches to itself. That closes the hole
    `check-gba-boot.sh` names in mgba-perf, where a zero exit passes a file the
    core could not run. It still cannot say what was on screen — headless
    BlastEm rasterises into a malloc'd buffer with no way out.
    - **AND IT IS NOT A BLANKNESS CHECK. Measured in Prompt 42, because that
      prompt needed one and reached for this.** A real forged game with every
      draw entry point in its Mega Drive layer made a no-op — `draw_clear`,
      `draw_rect`, `draw_frame`, `draw_disc`, `draw_veil`, `draw_glyph_cell`,
      with `draw_init` and `draw_flush` intact so the VDP is still configured
      and the frame still presented — is a **genuinely blank screen** and still
      logs **84,328 bytes over 600 frames (140/frame) against the 24,000-byte
      floor**. It passes with 3.5x headroom. Neutering `draw_rect` alone moves
      107,001 to 106,142, which is 0.8%.

      What the log mostly holds is SGDK's own per-frame bookkeeping plus the
      sprite-table and scroll writes `draw_flush` performs whether or not
      anything was put in the buffer. So the 20x gap this floor sits in is
      between **running and stopped**, not between **drawing and not
      drawing** — which is what it was built for and all it should ever be
      read as. **No gate here can detect a black screen on any of the nine
      consoles, and this one is not the exception.**
  - **Not `-l`, which looked like the better oracle.** BlastEm documents it as
    "Log 68K code addresses", and the recompiler that writes those is x86-only,
    so on this arm64 machine the interpreter runs and the log is empty. An
    oracle that is empty locally and full in CI is worse than none.
  - **THE NINTENDO 64 CANNOT BE RUN AT ALL, and the cause is understood all
    the way down — which makes it the most useful of these three dead ends.**
    `scripts/check-n64-boot.sh` is a LOAD gate and says so in its own output.
    - **ares is ruled out on LICENSING, not capability**, and it is the
      emulator libdragon's community actually uses.
      `mia/resource/resource.bml` names `Firmware/Nintendo 64/pif.ntsc.rom`
      and `cic.6102.rom` as embedded binaries and `mia/system/nintendo-64.cpp`
      appends them to every N64 pak. Building it would carry Nintendo's boot
      ROM into this repo's images through a side door. cen64 was ruled out on
      the same ground and is more honest about it — it asks the user for the
      file rather than shipping it.
    - **mupen64plus HLE-boots with no BIOS, and cannot run a libdragon ROM.**
      Its `rdram.c` emulates RDRAM holding garbage during the boot ROM's
      calibration and finds that window by pattern-matching Nintendo's IPL3,
      under a comment that calls itself a HACK: a BROADCAST delay-register
      write turns corruption on, a BROADCAST mode-register write turns it off.
      libdragon's `boot/rdram.c` broadcasts MODE early in `rdram_init` and
      DELAY later during calibration, then only writes MODE per-chip — so
      corruption goes on and never comes off. All three CPU cores die:
      the dynarec exits 1 with `Compile at bogus memory address: 80800000`,
      both interpreters spin forever executing garbage. 2.5.9 has the
      identical hack, so an older pin does not help.
    - **Patching the emulator is deliberately not done.** A judge modified
      until the thing it judges passes has stopped being a judge.
    - What the gate still proves is stronger than an exit code, because every
      assertion comes from the file on disk: the MD5 the emulator reports must
      equal the one the script computes, the internal name must equal the 20
      bytes at 0x20, the reported size must equal the file's length, and it
      must reach `Starting R4300 emulator`.
  - **THE NINTENDO DS RUNS AND STILL CANNOT BE SEEN, and the control for that
    is upstream's own binary -- which makes it better evidence than the N64's
    finding.** Debian ships DeSmuME 0.9.11, from 2015; current libnds is built
    on calico, a 2023 rewrite of its ARM7 and interrupt machinery. Three
    captures under Xvfb with `xwd`:
    - this template's `.nds` -- 256x384, **one** distinct colour
    - **devkitPro's OWN `ansi_console` example**, built in our own build box
      -- 256x384, **one** distinct colour
    - `xclock`, as a capture control -- 512x768, **218** distinct colours

    So the capture works and devkitPro's own text demo prints nothing either.
    melonDS would work and Debian does not package it (`apt-cache policy
    melonds` returns nothing), and building it means Qt6 inside an emulator
    box -- a larger dependency than every other judge here combined. The
    LICENSING side is clean, unlike the N64's: DeSmuME emulates the DS BIOS
    rather than requiring a dump, so `--bios-arm9` is an optional flag and
    nothing had to be ruled out.

    The gate therefore asserts a RUN: the cartridge is accepted, the internal
    name and game code it echoes are read from our file, it is mounted in
    slot 1, and it is still executing when the ten-second window ends --
    which, since DeSmuME has no exit-after-N flag, is the only outcome that
    means it did not fault.
- **Only two of the nine images are multi-arch.** devkitPPC and devkitARM
  publish `arm64`, so the Wii/GC and GBA boxes run natively here. PSn00bSDK,
  pspdev and the SGDK image are `amd64`-only and run under QEMU. Check with
  `docker manifest inspect` before assuming; a silently emulated build is slow
  enough to look broken.
  - **Two more boxes dodge the question entirely by not being images of
    somebody else's.** GBDK-2020 and libdragon publish plain release
    artefacts -- tarballs and `.deb` packages -- with an arm64 build of each,
    so `Dockerfile.gb` and `Dockerfile.n64` start `FROM debian:bookworm-slim`
    and pick the right asset by `uname -m`. Both therefore run natively here
    AND on amd64 CI with no QEMU and no multi-arch manifest to check. That is
    the cheapest arrangement of the three and worth preferring when upstream
    offers it.
  - **AND THE CHEAPEST OF ALL IS ADDING NO IMAGE, which the Nintendo DS did.**
    The rule above is one image per TOOLCHAIN, and devkitARM serves the GBA
    AND the DS -- `libnds`, `ds_rules`, `ndstool` and calico's prebuilt ARM7
    core are all already inside `retroforge/toolchain-gba`, measured rather
    than assumed. So `--target nds` reuses it and there is no
    `Dockerfile.nds` to look for.

    **The cost is that the image's NAME is now wrong**, which is exactly what
    the name-by-toolchain rule exists to prevent: it is named for one of the
    two consoles it builds, and `RETROFORGE_IMAGE_GBA` inherits the problem.
    Renaming both to `-devkitarm` is the right repair and was deliberately
    not bundled into the prompt that added a console. Before touching that
    image, read the note in `toolchain/build.sh`'s `gba|nds)` arm.
  - **AND THE MOST EXPENSIVE IS BUILDING THE COMPILER, which the Dreamcast
    needed.** KallistiOS publishes no toolchain at all -- every release has
    ZERO assets, its repository has no CI container, and the one community
    image was last pushed in 2021 -- so `Dockerfile.dreamcast` builds TWO
    cross compilers from source with upstream's own `dc-chain`: sh-elf GCC
    13.2.0 for the main CPU and arm-eabi GCC **8.5.0** for the sound chip,
    pinned there because support for the AICA's ARM7DI core was removed after
    8.5.0. About an hour cold. The Dockerfile splits the toolchain and the
    library into separate layers so a KallistiOS bump does not rebuild both
    compilers.
    - **And it taught the ARG lesson.** `ARG KOS_COMMIT` with no default is
      not placed in a RUN's environment, and Docker does no substitution
      inside a RUN -- the shell does. So under `set -u` the step died with an
      unbound variable AFTER printing the commit it had just resolved.
      `ARG KOS_COMMIT=` fixes it; the `=` is the whole fix.
    - **`gnu_mirror` is pinned for the same class of reason.** dc-chain
      defaults to `ftpmirror.gnu.org`, a redirector, and it handed the build a
      mirror that was down -- `curl: (7) Failed to connect to
      mirror2.evolution-host.com`. An hour-long compiler build must not begin
      with a dice roll.
    - **AND THE LAYER CACHE HID A BUILD THAT COULD NOT SUCCEED, which is the
      most expensive of the three.** `coreutils` was installed AFTER the
      compiler layer, deliberately, so that adding it would not invalidate an
      hour of cached builds. That was right for the reason it was written for
      -- `fmt`, which only the KallistiOS layer needs -- and wrong for one
      nobody had reached: arm-eabi GCC 8.5.0 runs
      `contrib/download_prerequisites`, which hard-codes
      `chksum='sha512sum --check'`, and **busybox applets take no GNU long
      options**. So the ARM half of the toolchain had never actually built;
      the GitHub cache had been serving it. Invalidating that cache from a
      layer upstream of it is what finally ran the code, and it said
      `error: Cannot verify integrity of possibly corrupted file
      gmp-6.1.0.tar.bz2` forty-three minutes in, about a file whose 2,383,840
      bytes were perfect. **A cached layer is not evidence that a layer
      builds**, and an error naming a file can be about an argument. Both
      consumers are now served before the compilers and both are PROBED
      there, because each costs most of an hour to observe.
  - **A digest-pinned FROM and a `--platform` on `docker run` do not mix.** On
    Docker 29 the daemon stops finding the local image and tries to pull it
    (`pull access denied`). The platform pin belongs in the Dockerfile's FROM,
    and `build.sh`'s arm for such a target must leave `platform_args` empty —
    `Dockerfile.psp`'s comment predicted this and the genesis box is the one
    that hit it.
- **Say where the output runs, every time it is mentioned.** A stock
  PlayStation cannot boot a burned disc; a Game Boy Advance cannot be
  softmodded at all and needs a flashcart; a stock PSP will not list homebrew;
  a Mega Drive needs a flashcart too — **and then simply runs**, at full speed
  on the real machine with nothing installed, which is the first entry in this
  list whose honest answer is good news and is said as plainly as the bad. A
  Nintendo 64 is the same on both counts: a flashcart, and then it simply
  runs. **A Nintendo DS is the EASY one and the copy says so rather than
  treating it as a caveat** -- a flashcard costs less than the console, takes
  a microSD somebody already owns, needs no softmod and voids nothing, which
  is true of no other cartridge target here. **AND THE DREAMCAST HAS NO "BUT"
  AT ALL: a stock, unmodified console boots a burned CD-R** -- no modchip, no
  softmod, no firmware, nothing installed. It is the only entry in this list
  whose hardware story is simply good news, and the copy leads with it.
  - **What is NOT promised is a bootable disc image.** That zip is a disc KIT
    -- the scrambled binary, the `.elf`, and instructions -- because making a
    disc boot needs an `IP.BIN` carrying Sega's licence text, which this repo
    does not generate. The same line as the PlayStation's licence sector.
    `install.js`'s button says "Download disc kit" for that reason, and
    `smoke.sh` greps the packaged README for both the good news AND the limit,
    because a cheerful copy edit would keep the first and drop the second. That is in `public/install.js` (the one copy the whole front end
  reads), the console picker, `about.html`, and the `README.txt` inside each
  zip.
  - **AND THE RULE NOW REACHES EMULATORS, because of the N64.** Every other
    console runs in roughly any emulator, so naming one is an example. On this
    one mupen64plus — the most widely packaged N64 emulator there is — cannot
    run a ROM built here, for the reason two rules up. So its copy names
    **ares** as a requirement and warns about mupen64plus by name, in
    `install.js`, in the zip's `README.txt`, in `forge/cli.js --help` and in
    `templates-n64/README.md`. A user who reached for the obvious emulator
    would otherwise see a black screen and conclude the game was broken.
    `test/public/install.test.js` asserts both halves, with a reverse guard
    that no other console inherits the warning -- and the DS is the CONTROL
    for it, because it is also multi-emulator and has nothing to warn about.
    - **That reverse guard was passing by ACCIDENT and is worth the line.**
      It matched `/flashcart/`, and a DS loader is called a flashCARD -- so
      the DS's note satisfied a guard that exists to find exactly what it was
      saying, on a spelling difference. Now `/flashcar[dt]/`. A near miss
      that passes is worse than one that fails.
- **The picker is data-driven, and the REST OF A CONSOLE IS NOT.**
  `public/index.html` holds one no-script `<option>`; `forge.js` fills the rest
  from `TARGETS`, and `test/public/picker.test.js` fails if the list is written
  back into the markup. That part is one entry in `install.js`.
  - **This rule used to claim a sixth console was "one entry in `install.js`
    and `game-json.js`", and Prompt 40 measured it: thirteen JS files, plus
    `build.sh`, `package-sd.sh`, the root `Makefile`, `smoke.sh` and
    `ci.yml`.** Two of the JS sites fail SILENTLY rather than loudly, which is
    why the sentence mattered: `forge/exec.js`'s artifact regex returns a null
    path for a missing extension, and `forge/scaffold.js`'s project
    discriminator classifies an unknown Makefile as devkitPPC and then rejects
    the game for having no `meta.xml`. The Nintendo 64 and the Nintendo DS
    both went in from that table rather than from the old sentence, and in
    both cases it was the fast half of the console -- the expensive half was
    the emulator, which is not in the list at all. Start from the registration
    table in
    Prompt 40's merge commit rather than from this rule.
- **The strongest byte oracle here is the Dreamcast's, and it is a
  cross-check rather than a checksum.** That build flattens an ELF with
  `objcopy` and then runs it through KallistiOS's `scramble`, and the result
  has no header, no magic and no checksum -- nothing to parse. Three failures
  all produce a file of plausible size: scramble skipped, objcopy skipped, or
  a stale binary beside a rebuilt ELF. `scripts/check-dreamcast.py`
  DESCRAMBLES the binary in Python -- the algorithm transcribed from
  `scramble.c` and verified against that C across eight sizes including
  partial slices -- and compares it to the ELF's loadable image, then names
  which of the three happened. The N64's entrypoint-agreement check is the
  same idea with less to work with.
- **`psxgte` and `smd` are never linked.** PSn00bSDK's maintainer states the
  GTE library still contains Sony code, and `CLAUDE.md`'s ban is a legal
  boundary. The gate asserts 0 GTE symbols *and* 0 COP2 opcodes on the built
  ELF — the second because `inline_c.h` emits COP2 inline and leaves no symbol.

**No PS1 game here has been run, and the blocker is the EMULATOR's BIOS
allowlist rather than anything in the disc image.** `scripts/build-openbios.sh`
builds OpenBIOS — open source, no Sony code, 512 KB, reproducible in the
existing PS1 image — and DuckStation hashes it and then refuses to proceed,
because it matches BIOS images against known retail hashes and `-batch -nogui`
has no dialog to answer. Proven not to be our artifact's fault: with `-bios`
and **no disc at all** it stalls in exactly the same place. So don't debug the
`.cue` on the strength of a DuckStation that won't start, and **don't re-launch
a GUI emulator to check** — see `memory/feedback_never_repeatedly_launch_a_gui_emulator.md`.

**THE GAME BOY IS BLOCKED ON ARITHMETIC, AND ITS TWO IMAGES ARE BUILT AND
SHIPPED ANYWAY.** `toolchain/Dockerfile.gb` is GBDK-2020 4.5.0, native on
arm64 and amd64, and `toolchain/Dockerfile.sameboy` is **the first gate in
this repo that can see the PICTURE** — SameBoy's `tester` writes the final
frame to a BMP, and only when it is not blank. Keep both; whatever unblocks
the template will want them.

What is missing is floating point. GBDK ships no `math.h` anywhere and none of
its ten target libraries holds SDCC's soft-float helpers — `find /opt/gbdk
-iname '*float*'` and `strings lib/sm83/sm83.lib | grep __fs` both return
nothing — so a four-line program that multiplies two floats fails at link with
`Undefined Global '___fssub'` and `lcc` exiting 1. The shared game logic is
float throughout, so a Game Boy port needs a FIXED-POINT build of
`templates/top-down/source`, which is a seven-console change because the
inherited suite asserts against float values. A soft-float library for the
sm83 would link and still be the wrong answer: 4.19 MHz, no multiply
instruction, sixteen entities a frame. `PLATFORM_PLAN.md` has the measurements
and the sequencing. **Do not put a fixed-point shared layer behind one
console's branch.**

**SameBoy's own guard is a MODEL differential, not two cartridges, and the
reason is worth knowing before copying the pattern.** SameBoy's boot ROM is a
faithful open-source replacement, so it runs the real logo check and a
hand-assembled cartridge with a zeroed logo never executes — two probes
produced BYTE-IDENTICAL frames because neither ever started. The 48 bytes that
would fix that are Nintendo's bitmap. So the same ROM is run as a DMG and as a
CGB and the two frames must DIFFER.


## Folder map

| Path | What lives there |
|---|---|
| `toolchain/` | The Docker build box and the scripts that drive it (`Dockerfile`, `build.sh`, `NOTES.md`). The only thing that compiles console code. |
| `templates/` | Game templates for the **devkitPPC** consoles (Wii, GameCube) — the shared engine and the genre templates. Also holds the console-free game logic the other seven trees compile. |
| `templates-ps1/`, `templates-gba/`, `templates-psp/`, `templates-genesis/`, `templates-n64/`, `templates-nds/`, `templates-dreamcast/` | One tree per non-devkitPPC console. Siblings, not columns in `templates/README.md`: `forge/catalog.js` identifies the template table by its SHAPE, so a PS1 row in that file would offer a PS1 game to a Wii forge. |
| `templates-godot/` | Godot 4 projects in GDScript that export to the web and to Windows, Mac and Linux -- not consoles: `top-down`, `stealth`, and `cinematic-stealth`, story mode's default. Built by `toolchain/build-godot.sh`, never by `build.sh`. |
| `forge/` | The forge CLI and the agent pipeline. Node.js. |
| `server/` | The API and build queue. Node.js. |
| `cli/` | The installable `forge` command (Prompt 36) -- the client a stranger `npm i -g`s. **It imports Node builtins and its own siblings ONLY**, which a test enforces by scanning the source: the directory is published on its own, CI runs `make test` with no `npm install`, and the whole promise is a machine with nothing but Node on it. Not to be confused with `forge/cli.js`, which runs the pipeline locally and needs the checkout, Docker and a Claude login; only `cli/forge.js` gets a `bin`. See `docs/CLI.md`, and `docs/INSTALL.md` for the three installers Prompt 45 added. |
| `public/` | The web front end. Plain HTML/CSS/JS, no build step. The pure/view split is the convention here -- `install-card.js` holds the logic and `install-card-view.js` the nodes -- which is what lets `node --test` cover it with no browser. |
| `mcp/` | The MCP server (Prompt 38) -- the same HTTP API as `cli/`, exposed as six tools an AI coding agent calls instead of a person typing. **Its own npm package**, `retroforge-mcp`, with its own `package.json`: the root's design is that `npm i -g` ships a `forge` whose modules pull in nothing, and an MCP server must import the SDK. It is therefore the one directory here with a dependency -- and **every third-party import is LAZY and lives in `mcp/server.js` alone**, which a source scan enforces, because CI runs `make test` with no `npm install` and a static import would stop the package loading rather than merely skipping a test. The cost is a THIRD copy of the target/visibility/scope lists, pinned by a test that imports all three sides. See `docs/MCP.md`. |
| `games/` | Game projects, generated or authored. |
| `scripts/` | Repo-level bash scripts, and the Python asset generators. |
| `docs/followups/` | **Everything blocked on Linden**, one doc per item, indexed by its own README. A session that cannot finish something because it needs a credential, a playtest, hardware or a decision about intent writes it here and says so in its report. See the rule below. |
| `dist/` | Build output. Gitignored, never committed. |
| `workspace/` | Clones of users' own GitHub repositories, one subtree per account (Prompt 32). Gitignored. The agent's write root for a repository task; **never** a place forge keeps its own files, because `git add --all` would commit them into somebody else's pull request. Forge's own per-project files are SIBLINGS of a clone, not inside it -- `<repo>.task-log.md` and, since Prompt 34, `<repo>.memory.md`. |
| `state/` | Encrypted GitHub connection records (Prompt 32), mode 0600, the session spend ledger (Prompt 34) in `state/sessions/<yyyy-mm>.jsonl`, personal access tokens (Prompt 36) in `state/tokens/`, and users' own Anthropic API keys (Prompt 37) in `state/keys/`. Gitignored, and still never committed: ciphertext plus a leaked `RETROFORGE_TOKEN_KEY` is a token. The Prompt 36 records are the exception that needs no key -- they hold `sha256(token)` and never the token, so a stolen `state/` is worth nothing. The Prompt 37 keys are the opposite extreme and the reason that distinction matters: they MUST be recoverable to be used, so they are encrypted under the same key as the GitHub tokens, with the owner bound in as AAD. |

Directories appear when the prompt that needs them arrives. The map is fixed
in advance so nothing lands somewhere improvised.

**Two rows corrected in Prompt 21**, because the map had drifted from the
repo and a map nobody can trust is worse than no map. `forge/` was written
down as "the web front end"; Prompt 16 made it the CLI and agent pipeline
and it has been that ever since. The front end is `public/`, which is where
Prompt 21 serves it from and where Prompt 22 builds it.

## Conventions

- **Every game builds via `toolchain/build.sh`.** Not a bare `make`, not a
  host compiler, not an IDE — one entry point, so a build is identical on a
  laptop and in CI.
- **`dist/` and `build/` are gitignored.** Nothing generated is ever
  committed: no `.dol`, no `.elf`, no `.map`, no object files.
- **One feature per commit.**

## Language rules

| Area | Language | Build |
|---|---|---|
| Console game code | **C (C99)** | GNU Make |
| Desktop and web games (`templates-godot/`, and games made from them) | **GDScript** (Godot 4.7) | `toolchain/build-godot.sh` |
| Build & packaging scripts | **bash** | — |
| Asset generators | **Python 3** | — |
| `forge/`, `server/`, `cli/`, `mcp/` | **Node.js 20+, plain JavaScript, ES modules** | none |
| Front end | plain **HTML/CSS/JS** | none |
| API spec | **YAML** | — |

**Never introduce another language, framework or build step without asking.**

### TypeScript is STRICTLY BANNED

- No `.ts`, `.tsx` or `.mts` files.
- No `tsconfig.json`.
- No `typescript`, `ts-node` or `tsx` package in any `package.json`.
- No transpile or build step of any kind.

JSDoc comments for editor hints are fine — that is the supported way to get
type checking in an editor here. Third-party packages that happen to be
written in TypeScript are used through their published JavaScript; the ban is
on **code in this repo**, not on dependencies.

## Hard rules

- **The SD package is the default output on every console that loads from a
  card, which is not all of them any more.** An SD card is the medium a
  softmodded Wii already reads, and the medium a GameCube reads through an SD
  Gecko — so the zip is the main path for both. What differs is the shape
  inside it and the loader: `apps/<game>/` for the Homebrew Channel on a Wii,
  `<game>/boot.dol` for Swiss on a GameCube, which has no Homebrew Channel and
  therefore gets no `meta.xml` and no icon. For those two, disc images are a
  collector's edition for drive-modded consoles, never the main path.
  - **The PlayStation inverts that and the naming has to follow.** It has no
    card slot and no loader: the disc image IS the deliverable, so the package
    is `dist/<slug>-ps1.zip` holding `<slug>.bin` + `<slug>.cue`, the download
    button says "Download disc image", and nothing in that path says "SD". A
    filename that contradicts the button in front of it is the same class of
    error as a wrong install sentence — see `public/install.js`.
- **Original content only.** No Nintendo (or Sony, Sega, anyone's) characters,
  names, assets or SDK files, ever. Open-source toolchains only. This is a
  legal boundary, not a style preference — it holds in generated games, in
  prompts, in test fixtures and in documentation. **It also governs what goes
  INTO an image generator**, not just what comes out: the prompt
  `forge/art-providers.js` sends asks for original work in those words, and
  the default art engine synthesises everything locally so there is no
  third-party model in the loop at all. See `docs/ART.md`.
- **Never let a session end with a broken build.**
- **Never code against a libogc/GRRLIB/SDK API from memory.** Read the
  installed headers (`$DEVKITPRO/libogc/include`, the container's copy) or the
  official docs first. An invented function signature that happens to compile
  is worse than one that does not.
- **Never assume a C type's width: the host is not the target.** `long` is 32
  bits on `powerpc-eabi` and 64 bits on the dev machine, so arithmetic that
  leans on a "wider" type is broken *only on the console* — where `make test`
  cannot reach it and `-Wall -Wextra -Werror` says nothing, because the code is
  legal at every width. Prefer forms that are correct at any width (compare
  against the headroom rather than adding into a bigger type); when a width
  genuinely matters, prove it through the cross compiler rather than recalling
  it — `typedef char a[(sizeof(long) == 4) ? 1 : -1];` needs no emulator. This
  cost a real bug in Prompt 12: a score clamp overflowed negative and the
  player's score went backwards.

---

## Working in somebody else's repository (Prompts 32-33)

**BELOW the first `---` on purpose.** `forge/instructions.js` sends every forge
agent the lead paragraphs above that rule plus the *Language rules* and *Hard
rules* sections -- and nothing else, because, as its own comment puts it,
"padding the prompt with rules that cannot apply makes the ones that do easier
to miss". An agent writing a Wii game has no use for a PSn00bSDK marker table
or a token-encryption rule, and it is charged for every byte of it. Both of
these blocks started life in the lead; a test now asserts they are not there.

**Since Prompt 32 the agent can also work in somebody ELSE'S repository**, and
that is the only place in this project where a credential is stored and a
third party's code is written to. Four rules, none of them guesses:

- **The agent has no git tool, and that is the enforcement.** It cannot commit
  to the default branch because it cannot commit at all: `forge/repo-worker.js`
  gives it read/write/list over one checkout, and `forge/git.js` does every git
  operation from the parent after the session ends. Behind that, `commitAll`
  requires HEAD to be a branch, to start with `agent/`, **and** not to be the
  default branch -- and refuses outright when it cannot determine the default
  branch, rather than guessing `main`.
- **`done()` must not write into a clone.** The game contract writes
  `description.md` into the agent's write root; on a repository task that root
  is a stranger's checkout and `git add --all` would commit it. `DESCRIBE_CHANGE`
  in `forge/tools.js` turns that off. Found on a live run, and only because the
  stub's description was too short to pass the word count.
- **The token never reaches argv or `.git/config`.** `GIT_ASKPASS` with the
  token in the environment, `credential.helper` forced empty (macOS would
  otherwise copy it into the login keychain), and a credential-free remote URL.
  Verified on a real clone: the token appears in 0 files under `.git/`.
- **Disconnect revokes `/applications/{id}/token`, never `/grant`.** The same
  OAuth app performs sign-in, so `/grant` would revoke the whole authorization
  and silently sign the user out of the product.

**Since Prompt 33 an imported project is BUILT, not just edited.**
`forge/toolchain-detect.js` reads the repository and produces the one argument
`build.sh` cannot guess. Four things about it that cost time to establish:

| Target | Marker, as it really appears | Read from |
|---|---|---|
| `wii` | `include $(DEVKITPPC)/wii_rules` | `wii-starter/Makefile:11` |
| `gc` | `include $(DEVKITPPC)/gamecube_rules` | `templates/top-down/Makefile:45` |
| `gba` | `include $(DEVKITARM)/gba_rules` | `templates-gba/top-down/Makefile:18` |
| `psp` | `include $(PSPSDK)/lib/build.mak` | `templates-psp/top-down/Makefile:181` |
| `ps1` | `psn00bsdk_add_executable(` in CMakeLists | `templates-ps1/.../CMakeLists.txt:250` |

- **Comments are stripped before the scan.** The PS1 CMakeLists names
  `psn00bsdk_add_executable` in a COMMENT on line 224 as well as calling it on
  250, so a raw-text match would route any project whose comments merely
  *mention* a toolchain — "ported from PSn00bSDK", "we used to use gba_rules" —
  to that toolchain.
- **A declared `RETROFORGE_TARGET ?= x` is read BEFORE the markers.** Our own
  templates include `wii_rules` *and* `gamecube_rules` and pick with `ifeq`, so
  on markers alone they are two targets at once.
- **Two consoles and no declaration is REFUSED, not guessed.** The only
  projects carrying two rules files are ones that also declare a default, so a
  guess would never serve a real repository and would quietly mis-build an
  unusual one. Unknown/ambiguous exits **2**; a failed compile exits 1.
- **`wii-starter` is imported BY PATH and cannot be cloned standalone.** Its
  Makefile says `SOURCES := source ../templates/common` and its `main.c`
  includes `game_state.h`, `sound.h` and `text.h` from there. `build.sh`'s
  in-repo mount is what resolves them; a standalone clone does not compile.

## Long projects: `forge studio` (Prompt 34)

**BELOW the first `---`, like the two blocks above it, and the reason is the
same.** `forge/instructions.js` sends every forge agent only the lead and the
*Language rules* / *Hard rules* sections, and
`test/forge/instructions.test.js` fails if the lead passes 6,000 bytes. An
agent reskinning a template has no use for the mechanics of a resumable
session and is charged for every byte of them.

`node forge/cli.js studio <owner/repo> --milestone M3` resumes one `PLAN.md`
milestone with the project's own memory and ends in a pull request. Read
**`docs/STUDIO.md`** before touching any of it. Five things from it that cost
real time to establish:

- **The project memory is a SIBLING of the clone, never inside it**, at
  `workspace/<user>/<org>/<repo>.memory.md`. Three separate reasons:
  `prepareClone` hard-resets a reused clone (`reset --hard`, `clean -fdx`), so
  an uncommitted file there does not survive to the next session; `commitAll`
  runs `git add --all`, which is the `description.md` bug one file over; and
  committing it deliberately fails too, because session 2 branches from
  `origin/<default>` and would read a memory missing session 1's unmerged pull
  request. One memory per *(repository, plan)*.
- **The agent does not write the memory, the parent does**, from `record_note`
  calls — the same arrangement as git, and `record_note` exists on the studio
  tool set *only*. Absent rather than present-and-refusing, which is the
  opposite of `request_art`: an agent that can SEE the tool has been promised
  its notes reach the next session.
- **`done()` requires an acceptance VERDICT here**, and it is the one tool
  argument whose absence is a refusal rather than a default. `forge` writes it
  into `PLAN.md` and the next session believes that file, so defaulting true
  marks unfinished work done and defaulting false throws away a finished
  milestone whenever a model omits the field. `in progress` is the honest
  middle; never *nothing*, since absent means untouched.
- **The milestone separator in the plan contract is an em dash (U+2014)**,
  which nobody types — so `forge/plan.js` requires the **id** and accepts any
  separator or none. And nothing enforces the plan's shape: it lives in a
  prompt and is asserted nowhere against real output, so every `PLAN.md` the
  parser meets is model output.
- **A studio session gets `forge/studio-prompt.md`, and the wiring is what is
  gated.** It had none at first and silently took `runClaudeViaSdk`'s default --
  21,772 bytes of *game-writing* instruction, including a `request_art`
  contract and an order to write `description.md`, which `DESCRIBE_MILESTONE`
  refuses because that root is a stranger's checkout. (`request_art` *is* on
  the studio set — `STUDIO_TOOL_NAMES` derives from `TOOL_NAMES` — and is left
  unwired so it refuses. That makes sending its contract worse rather than
  better: a contract reads as a promise.) A wrong-but-plausible system prompt
  fails nothing, so
  `test/forge/studio-prompt.test.js` asserts `studio.js` passes THAT constant
  and names the game prompt nowhere -- and refuses the lazy fix of pointing it
  at `system-prompt.md`.
- **A studio agent has NO SHELL, so for most projects it cannot run the tests
  at all.** Its tools are `read_file`, `write_file`, `list_files`, `run_build`,
  `record_note`, `done` — and `run_build` detects a toolchain, so it *refuses*
  on a repository whose root makefile is a host test harness, which is exactly
  what this one is. `forge` does not run the tests either: it commits what the
  agent leaves and opens the pull request. So until CI runs, the agent's report
  is the only thing between an untested change and a reviewer who assumes
  otherwise, and the prompt's job is to make it say what it did **not** verify,
  by name. The first draft told it to run `make test` and not to read a
  pipeline's exit code — advice it has no tool to follow, which is the same
  error the game prompt was replaced for. Found by session 1 of the real run
  reporting it.
- **A studio pull request is never hardware-verified when it opens**, because
  nothing here can run a Wii or GameCube binary. Every body therefore carries
  a `### Hardware` section saying so in those words — a body that omitted the
  subject would be indistinguishable from one that passed.

The session spend ledger (`state/sessions/<yyyy-mm>.jsonl`) is **deliberately
not wired into `monthlySpendCapUsdCents`**: that cap pauses the whole
instance, and one operator's long project should not pause forging for
strangers. A test asserts `server/queue.js` and `server/admin.js` do not
import it.

## The IDE: source, the editor and pinned CDN assets (Prompt 47)

**BELOW the first `---`, like the three blocks above it, and for the same
reason.** `forge/instructions.js` sends every forge agent only the lead and the
*Language rules* / *Hard rules* sections, and
`test/forge/instructions.test.js` fails if the lead passes 6,000 bytes. A CDN
pin is bytes no agent can act on.

Read **`docs/IDE.md`** before touching the Source tab, Studio's editor, the
Problems panel or `forge open`. Five things from it that cost real time:

- **The exported source tree is FLATTENED into `source/`, and the sibling
  `common/` layout is the trap.** It resolves in a checkout and dies on
  upload, because `forge build` hands the uploaded directory to
  `import <dir>` AS the game directory — so nothing above it exists. The
  templates' shared-layer guard was widened to allow it (`COMMON` empty AND no
  `source/game_state.h`), because the old one tested a proxy instead of the
  rule.
- **Build must use `import <dir>`, never `/api/build/repo`.** That route runs
  `prepareClone` — `reset --hard`, `clean -fdx`, detach onto
  `origin/<default>` — so it would destroy the user's uncommitted edit and
  compile the wrong branch while reporting success.
- **`commitAll` stages by name, not `--all`**, because the agent's `run_build`
  and the user's Build both compile a clone IN PLACE and leave object files in
  it. The rule is about UNTRACKED files rather than names: a project that
  legitimately versions a `build/` directory must keep having its changes
  committed.
- **CDN assets are pinned by version AND SHA-512, with `crossorigin`.**
  highlight.js **11.12.0** (core + `c`, `makefile`, `xml`, `markdown`) and
  CodeMirror **6.65.7** (core + `mode/clike`), both from cdnjs. An
  `integrity` without `crossorigin` is SILENTLY NOT ENFORCED, which is why
  `scripts/check-cdn-pins.sh` checks for both — nothing else in the repo can
  see these, since `no-html-sinks` strips string literals and never opens an
  `.html` file. Monaco was ruled out on a measurement: 289 files behind an AMD
  loader whose runtime children cannot be pinned.
- **Compiler paths carry a container prefix and there are TWO.** `/work/` for
  a game inside the repository, `/game/` for one outside it — and the second
  is what an extracted download actually produces. Both come off before a
  problem is matched back onto the listing.

## The Godot web track (Prompt 48)

**BELOW the first `---`, like the blocks above it, and for their reason.**

`templates-godot/` holds Godot 4 projects (GDScript, MIT engine) that export to
the web and play on a game's own page at `/play/<slug>/`. It is a SEPARATE
track from the nine consoles: no shared C, its own build box
(`toolchain/Dockerfile.godot`, Godot 4.7.2 pinned by SHA-512), its own scripts
(`toolchain/build-godot.sh`, `scripts/check-godot.py`,
`scripts/package-godot.sh`) and its own CI job (`godot`). Three rules:

- **Compatibility renderer and thread support OFF.** Forward+/Mobile do not run
  in a browser, and a threaded export needs cross-origin isolation headers the
  server does not send. `check-godot.py` refuses a threaded export.
- **No C#.** Godot 4 cannot export C# to the web.
- **Why not Unreal:** its source and tools may only be shared with other Unreal
  licensees, which a public repo and a product that hands builds to strangers
  cannot honour, and it targets none of the consoles here.

- **Every game is PLAYED before it is exported.** `tests/selftest.gd` drives
  the template headless through every wave, the boss, both endings and the
  save, and fails on any engine error -- `_draw` errors included, which Godot
  otherwise logs and survives. `build-godot.sh` runs it first; the preset's
  `exclude_filter` keeps `tests/` out of the build. It was proven to fail on
  four deliberate breaks before it was trusted to pass.

**What has run, measured 2026-12-06:** the official 4.7.2 arm64 binary ran
`build-godot.sh`'s own commands (with a stand-in for `docker run`), the
self-test passed, `check-godot.py` passed the export, and it played in
headless Chromium on WebGL 2 on its own and inside the game page. **What has
not:** building `Dockerfile.godot` itself -- CI's `godot` job is its first run.
**Not yet a forge target:** `godot` is not in `TARGETS`; that is the next
prompt.

## The stealth template, desktop builds and story mode (Prompt 49)

**BELOW the first `---`, like the blocks above it, and for their reason.**

`templates-godot/stealth/` is a third-person 3D stealth game: light and shadow,
guards with sight cones, hearing and a suspicion meter, takedowns, carrying
and finding bodies, cameras, lockpicking, a pellet gun for lamps, noise makers,
night vision, a campaign with ratings and saves. Read its `README.md` before
touching it -- it is also the mission-format reference the agent writes from.
Five things that cost time to establish:

- **Visibility is computed, never read off the picture.** `visibility_at()`
  sums ambient, moonlight and every lamp and flashlight that reaches a point
  with a clear ray. So the desktop build (Forward+, volumetric fog, brighter
  lamps) and the web build (Compatibility) play IDENTICALLY, and a lamp's
  rendered energy can be retuned without touching a single rule.
- **A mission is data.** `missions/*.json` plus `campaign.json`; the scripts
  change only when a rule does. The self-test validates EVERY mission --
  ragged rows, unreachable objectives or route points, a knockout target that
  is not a guard -- and `test/scripts/godot-template.test.js` repeats the cheap
  half on the host, so CI's fast jobs catch a broken mission without Godot.
- **The self-test freezes the live loop** (`_freeze()`) and drives guards by
  hand. Without it a guard ticks during an `await` and acts before the check
  that was meant to watch him -- which looked exactly like a broken rule.
- **Desktop builds are `build-godot.sh --desktop`**, checked from their bytes
  by `scripts/check-godot-desktop.py` (ELF/PE plus Godot's embedded-pack
  footer: an 8-byte size and `GDPC`), zipped per platform by
  `package-godot.sh`, offered on the game page at `/desktop/<slug>/<platform>`.
  Two settings fail only at export time and are pinned by test: Windows needs
  `application/modify_resources=false` (no rcedit in the box), a universal Mac
  build needs `import_etc2_astc=true`. **None of the builds is signed**; every
  README and the game page say what the first launch looks like.
- **Story mode is arithmetic plus one agent run.** `forge/story.js` turns
  hours into missions and acts (20 min a mission), checks the model's
  `story.json` (refusing other franchises' names), and writes a `PLAN.md` with
  one milestone per mission that `forge/plan.js` parses -- so `forge studio`
  builds a long story a mission per session with nothing new.
  `node forge/story-cli.js plan` runs it today; the website previews the shape
  (`GET /api/story/shape`) and says plainly that planning from the page is not
  wired to the queue yet.

**What has run, measured 2026-12-06 with the official 4.7.2 x86-64 binary:**
the self-test (both missions, every rule; shown to fail on three deliberate
breaks), the web build in headless Chromium, stills in Forward+ and
Compatibility, Linux/Windows/macOS exports through `build-godot.sh --desktop`
(with a stand-in for `docker run`), and the Linux build booting. **What has
not:** the Windows and macOS builds on those systems, a play-through with a
real GPU and mouse, and a live `story-cli.js plan` run against the model.


## The cinematic template and Slack Water (Prompt 51)

**BELOW the first `---`, like the blocks above it, and for their reason.**

`templates-godot/cinematic-stealth/` is story mode's default: realistic
Rocketbox people (MIT), places built in code from physically based shaders,
and the story in cutscenes that `templates-godot/cinematic-stealth/scripts/cutscene.gd` directs from
`story.json`. `games/slack-water/` is a twenty-one-chapter story made with it (fifteen when
this line was written; the second pass took it to 21, four acts, five choices
and two endings -- `missions/campaign.json` is the count that matters).
Read the template's `README.md` before touching either. Six things that cost
time to establish:

- **The people are downloaded, never committed.** `assets/rocketbox-manifest.json`
  names exactly the 15 avatars and 56 clips; `tools/fetch_assets.py` (stdlib)
  fetches them into the gitignored `assets/rocketbox/`. Without them every
  person is a grey stand-in and the self-test still passes -- so a green
  self-test does NOT prove the cast loads. `build-godot.sh` refuses to build a
  game whose cast is missing, because the build box has no network.
- **Desktop only, said in words.** `project.godot` says DESKTOP ONLY and the
  export presets have no Web entry; `test/scripts/godot-template.test.js` skips
  the web checks only for a template that says so, and `build-godot.sh`
  requires `--desktop` for it.
- **On the software Vulkan renderer (lavapipe) two things fail silently**:
  GPU particles never draw (rain is `CPUParticles3D` everywhere), and a shader
  that writes both `SSS_STRENGTH` and `ALPHA_SCISSOR_THRESHOLD` hangs pipeline
  compilation -- which is why skin (`person.gdshader`) and lashes/hair
  (`person_cut.gdshader`) are two shaders.
- **The lens-finish quad must draw FIRST among transparent passes**
  (`render_priority = -128`). It copies the opaque image; drawn later, it
  painted over every raindrop.
- **The catalogue is pinned three ways.** `story/catalogue.json` (what the
  engine reads), `CINEMATIC_CATALOGUE` in `forge/story.js` (what a story is
  checked against) and the manifest's looks/actions: a JS test compares the
  first two, the self-test compares the first and the third.
- **A shot nobody checked can be a black screen.** The director framed
  over-the-shoulder shots from behind the listener's head and never looked:
  a quarter of the prologue was the back of a jacket. Every non-wide shot is
  now tested for a person between the lens and each face (a capsule per
  person, `Geometry3D.get_closest_points_between_segments`), swung round or
  lifted until clear, and kept inside a room's walls (`out["room"]`). The
  self-test frames every beat with no camera and fails on any blocked shot,
  because a director that has never been watched is the same as one that
  has never run.
- **Export presets must include the data that is not a resource**:
  `story.json`, `missions/*.json`, `assets/*.json` and the Rocketbox licence.
  The first export preset written for this template left the story out of the
  build, and nothing but an export would have shown it.

### The second pass: voices, choices, a journey, and a new look

- **The voices cannot be made in the cloud workspace, and the reason is the
  network, not the model.** Hugging Face is refused by the egress proxy both in
  the cloud box and in the desktop bridge's Linux VM (HTTP 403 on CONNECT), and
  the VM has 3 GB of RAM. So `tools/make_voices.py` runs on the user's Mac
  (Claude Code, MPS, float32) and everything around it is built and tested
  here with `--fake` placeholder tones -- which must never ship: `--check`
  exits 1 on a fake manifest, and the README says so.
- **A character stays one person by CLONING, not by designing every line.**
  Qwen3-TTS's VoiceDesign drifts between calls; the Base model clones. So: one
  designed neutral reference per character, one designed take per mood kept
  only if its speaker embedding is closest to the neutral one, then every line
  cloned from its mood's take. Whisper (WER) and an ECAPA speaker check gate
  each line. The voice key is `sha1(who|text)[:16]` in BOTH Python and
  GDScript (`Cutscene.voice_key`); change one, change both.
- **Rocketbox heads have a face rig, measured, not guessed.** `Bip01 MJaw`
  opens about -Z in its own space (`tools/face_probe.gd` renders the axes);
  eyelids and brows move by sliding a few millimetres along the head's +X (up
  the face), which needs no axis at all. The idle captures leave these bones
  still, which is what made faces look like masks.
- **Every choice is tested by playing the story twice.** Conditions are one
  flag each and every choice sets one of two, so a run taking every first
  answer and a run taking every second play every beat between them; the
  self-test marks beats as played and fails on any never reached. Story mode
  refuses a condition no choice sets.
- **Rendering and the self-test cannot run together here.** With 31 avatars
  both Godot processes passed 3 GB and the kernel killed them (exit 137).
  Run them one after another.
- **The film grade's S-curve must be clamped to 0..1.** `x*x*(3-2x)` turns
  over above 1.0 and goes negative past 1.5, and the post pass reads HDR
  linear colour -- so every bright warm light (a lamp, a lit window, a hair
  highlight) came out teal. It was blamed on lavapipe for a whole round,
  in a trailer shown to the owner. Measure a colour artefact before naming a
  cause; the shader is `shaders/post.gdshader`.
- **VehicleWheel3D's rest length is `wheel_rest_length`**, not
  `suspension_rest_length`: the second was written from memory and failed at
  run time. List a class's properties with `ClassDB.class_get_property_list`
  in a throwaway `--script` before using a Godot API you have not read.
- **Soft sun shadows (PCSS) are cheap on a GPU and slow on lavapipe**; the
  trailer turns them off (`Sets.soft_shadows`), the game keeps them. Bounce
  light (SSIL) left teal blotches on lit walls under lavapipe, so it is in
  Ultra only.

## Security (Prompt 55)

**BELOW the first `---`, for the same reason as the blocks above.** Read
**`docs/SECURITY.md`** before touching `server/security.js`, `/play`, sign-in, or anything a
child process inherits. Four rules that are not up for re-deciding:

- **A game's code never runs on the site's origin.** Web builds play only from
  `QUOVEL_PLAY_ORIGIN`, a different registrable domain. A subdomain is same-site to the
  cookie, so `index.js` refuses one at startup. Signed-in with no play origin, browser play
  is off.
- **Every Godot export passes `scripts/check-godot-safety.py` first.** It is a deny-list over
  source. Widening a template so it needs a refused API means changing the rule and saying
  why, never skipping the check.
- **Unsafe methods from another Origin are refused globally** (`originGuard`). Do not add a
  route that works around it, and do not rely on JSON content types as the CSRF defence again.
- **A child process gets `childEnv()`, never `process.env`.** Keep the token key only for a
  child that decrypts a connection itself.

## The play-test loop (Prompt 57)

**BELOW the first `---`, like the blocks above it, and for their reason.**
Read **`docs/STUDIO.md`, "The play-test loop"** before touching
`forge/playtest.js`, `toolchain/playtest-godot.sh` or `run_playtest`. Four rules:

- **`run_playtest` is on the STUDIO set only**, beside `run_build`, and is
  absent (not refusing) elsewhere -- the `record_note` rule. `runSdkQuery`
  throws if a set names it with nothing to run it.
- **Exit 2 means nothing was played** (no game, no self-test, no Docker) and
  costs the agent nothing; exit 1 means played and failed. Keep the two apart.
- **The exit code decides, the parse explains.** A zero exit with no
  `quovel selftest: PASS` line is a failure.
- **The import runs in the checkout**, so an untracked `.godot/` is build
  output in `forge/git.js`. Do not add `*.import` or `*.uid` to that list:
  Godot's guidance is to commit them.

**Measured 2026-12-11** with the official 4.7.2 x86-64 binary and a stand-in
for `docker run`: the real studio worker played `templates-godot/stealth`,
failed with 8 failures after a scripted break, and passed after the fix.
**Not run:** the script inside the real Godot image, and a live agent session.

## Railway: the site without builds (December 2026)

**BELOW the first `---`, like the blocks above it, and for their reason.**
Read **`docs/DEPLOY.md` section 13** before touching `railway.json`,
`deploy/railway-start.sh`, `/healthz` or `QUOVEL_BUILDS`. Three rules:

- **Railway has no Docker, so it cannot build.** `QUOVEL_BUILDS=off` makes
  `BUILD_ROUTES` in `server/app.js` answer 501 `not_configured`. A new route
  that starts a build must be added to that list and to
  `test/server/railway.test.js`, or it will queue a build that can only fail.
- **The data lives on ONE volume, through symlinks.** `games/`, `state/`,
  `workspace/` and `dist/` are links onto it, made by the start script, which
  refuses to start with no volume. A new directory the server writes at
  runtime must be added to that script's list, or it is wiped on every deploy.
- **`/healthz` is mounted before the host guard on purpose** (Railway's
  checker sends `Host: healthcheck.railway.app`). It must keep returning one
  word and nothing else.

## Anything blocked on Linden goes in `docs/followups/` as a doc

**If a session ends with something outstanding that only Linden can do, it is a
file in `docs/followups/`, not a paragraph in a report that scrolls away.**
One doc per item, `NNN-short-name.md`, with a row added to that folder's
README. The report then points at it.

What qualifies is narrow and it is worth being strict, because the folder stops
being read the moment it fills with things that are merely hard:

- a credential, a permission or an account only Linden can grant;
- a playtest, or any judgement about how something *feels*;
- anything needing hardware this machine cannot reach (a console, an SD Gecko);
- a decision about Linden's own intent that no evidence settles;
- an outward-facing action that needs his sign-off.

**What does NOT qualify: work.** Not work that is large, not work a session
found late, not a gap written up instead of built. A gap is a finding that
*starts* work, and a doc in here describing unbuilt code is the same refusal
wearing a hat. Size means sequencing it into commits; a phase boundary means a
new branch and saying so. If a session could have finished it, the session
should have.

Each doc says four things: what is blocked, **why a session cannot do it**,
exactly what to do, and what becomes unblocked afterwards. Delete the file and
its row when it is done — the CHANGELOG records what the work unblocked, and a
stale entry here reads as a live request.

## REPO DISCIPLINE — APPLIES TO EVERY PROMPT

*Transcribed verbatim from page 1 of `retro-forge-prompts.pdf`.*

> This is a real repository, not a one-shot generation. These rules bind
> every session; Prompt 1 writes them into CLAUDE.md so no session forgets:
>
> - One prompt = one branch = one merge. Work on prompt-NN-short-name;
>   merge to main only after the done-when passes, with the evidence
>   (command + output) pasted into the merge commit message.
> - Small, reviewable increments — never a feature dump. Edit a few files,
>   build, commit; repeat. Conventional Commits (feat:, fix:, test:,
>   docs:, chore:). A single commit that "implements the whole prompt" is
>   forbidden.
> - Self-review before merge: run `git diff main` and read it as a
>   reviewer — delete dead code, debug prints, commented-out blocks and
>   stray TODOs BEFORE merging. Append a 3-line CHANGELOG.md entry per
>   prompt.
> - CI from Prompt 3 onward: .github/workflows/ci.yml runs the build on
>   every push (later smoke.sh and `make verify`). Red CI never merges —
>   no exceptions, including for you.
> - Style by config, not vibes: .editorconfig + .clang-format committed in
>   Prompt 1 and applied to all C; `node --check` on every JS file in CI.
> - Tests ride with the code: where a prompt builds logic (collision math,
>   slug/parse code, the queue, limits), its unit test lands in the same
>   branch, host-runnable, wired into `make test` / smoke.sh.

---

## Environment (verified 2026-10-11, this machine)

| Tool | Version | Note |
|---|---|---|
| Docker | 29.4.3, Docker Desktop | `hello-world` runs; host is `aarch64` |
| git | 2.50.1 (Apple Git-155) | |
| Node.js | v24.16.0 | satisfies the 20+ rule |
| Python | 3.13.13 | |
| GNU Make | 3.81 (Apple's) | ancient, but console builds run in Docker |
| clang-format | 21.0.0 | **not on `PATH`** — invoke as `xcrun clang-format` |
| Dolphin | 2609a, `/Applications/Dolphin.app` | installed 2026-10-11; **GUI only** — see below |
| devkitPro | not installed on the host | correct: it lives in the container |

- **`devkitpro/devkitppc` publishes a native `arm64` image**, so the build box
  runs natively on Apple Silicon with no QEMU emulation penalty. Verify with
  `docker manifest inspect devkitpro/devkitppc:latest` before assuming an
  image is multi-arch — most retro toolchain images are amd64-only, and a
  silently emulated build is slow enough to look broken.
- Apply the C style with `xcrun clang-format -i <files>`; check it with
  `xcrun clang-format --dry-run -Werror <files>`.
- **Dolphin cannot be driven from a shell session here — the playtest is
  Linden's, every time.** The verdict stands; **re-diagnosed 2026-10-18 and the
  old reason was wrong**, so this is the version to trust. `Dolphin 2609a` reads
  the DOL and then stops: its last log line is a complaint about the DOL's
  section alignment, the process stays alive and sleeping with its CPU decaying
  to ~1% and its RSS falling, and **no `CORE`, `VIDEO` or `OSREPORT` line is
  ever written even with every category at `Verbosity = 4`.** The emulated
  machine never starts, so there is nothing to screenshot.

  **The old note's evidence did not support its claim.** It said *"no `[VIDEO]`
  line is ever logged"* — but `Config/Logger.ini` had every category `False`,
  `WriteToFile = False`, and `Logs/dolphin.log` was **0 bytes**. That was
  evidence about the logger, not the renderer. It also blamed
  `DumpFramesAsImages`, which **is not a `[Movie]` key in this version**.

  Run **`./scripts/preview.sh <dol>`** rather than re-deriving any of this: it
  turns logging on, uses the real keys, tries three backends, and **exits 3**
  with the emulator's own log. Its header lists the six avenues ruled out —
  logging, the wrong frame-dump key, FFmpeg (absent, so dumps are PNGs
  already), batch vs windowed (identical), the window server (this shell *does*
  have an Aqua session and `CGSessionCopyCurrentDictionary` returns non-NULL),
  and the first-run consent modal. `QT_QPA_PLATFORM=offscreen` is not available
  either: the bundle ships only `libqcocoa.dylib`.

  The verified config form, since it cost real time to find: `-C` takes
  `<System>.<Section>.<Key>`, where `System::Main` is the string **`Dolphin`**
  and `System::GFX` is **`Graphics`**. Frame dumping is
  `Dolphin.Movie.DumpFrames` + `Dolphin.Movie.DumpFramesSilent` +
  `Dolphin.General.DumpPath` — confirmed honoured, because Dolphin creates the
  DumpPath tree on boot. Always pass `-u <dir>`: `-C` writes into whichever user
  folder is active, so without it a script rewrites your own settings.

  **The alignment lead is now much WEAKER, and Prompt 29 is what weakened it.**
  The standing hypothesis was that the halt might be explained by the last thing
  Dolphin says before it stops — `DolReader: Text section 0 size is not aligned
  to 32 bytes and can cause issues when loaded`. The GameCube target produced a
  binary that is **text-aligned**, measured from the DOL header rather than
  assumed:

  | | text section 0 | data section 0 |
  |---|---|---|
  | Wii `boot.dol` | 1073168 (**16** mod 32) | 497776 (16 mod 32) |
  | GameCube `boot.dol` | 946528 (**0** mod 32) | 468904 (8 mod 32) |

  Dolphin logs only the *Data* warning for the GameCube binary, exactly as that
  table predicts — and then **behaves identically**: three backends tried, zero
  `CORE`, `OSREPORT` or `VIDEO` lines, no frames, exit 3. So a 32-byte-aligned
  text section does not make the emulated machine start, which is the first
  real evidence against text alignment being the blocker. Data alignment
  remains untested. It is still a *warning*, plenty of homebrew is unaligned,
  and **no game built here has ever run on anything** — but this is no longer
  the first thing to check. `scripts/check-dol.py` still does not look at
  alignment.

  (Reading those logs needs `grep -a`. They contain control bytes, so plain
  `grep` treats them as binary and silently matches nothing — which looked
  exactly like "Dolphin logged nothing" until `file` reported `data`.)

  What a session CAN check without the GUI: that the DOL loads, anything
  `scripts/check-dol.py` covers, and — on a screenshot a human captured —
  `node forge/cli.js review <slug> <png>`. Everything about how a game looks,
  feels or saves needs a human at the keyboard.

  The two OS permissions, re-probed **2026-10-16** (one line each, not a
  re-derivation — the answer changed once and may change again):

  | Permission | Probe | State |
  |---|---|---|
  | Accessibility | `osascript -e 'tell application "System Events" to return name of first process'` | **GRANTED** — returns `loginwindow`. Input injection is available. |
  | Screen Recording | `screencapture -x out.png` | **DENIED** — "could not create image from display". No screenshots. |

  So the picture is no longer "both denied". Input injection now works, which
  matters for Prompt 41's third check. Screenshots still do not — and **neither
  permission is the blocker.** Frame dumping is Dolphin's own and needs no
  Screen Recording at all; it produces nothing because the core never starts.
  Granting Screen Recording would buy only a windowed screenshot of a window
  that never shows a game.

## LAUNCH RULE: all three compute modes work before the site goes public

**BELOW the first `---`, like the three blocks above it, and for their reason.**
`forge/instructions.js` sends every forge agent the lead plus *Language rules*
and *Hard rules* and nothing else, and `test/forge/instructions.test.js` caps
that lead at 6,000 bytes. An agent writing a Wii game can act on none of this
and is charged for every byte of it.

**The site does not go public until a test game forges end to end in each of
the three ways a user can pay, and the AI & usage page reflects each one
correctly.** This ships day one, not later. The three are, in full:

1. **the free tier** — the operator's key, counted against the daily allowance
   and the monthly cap;
2. **a user's own API key** — Anthropic *and* OpenAI, both stored encrypted,
   both checked against their own vendor on save;
3. **`forge new --local`** — the agent on the user's machine through their own
   signed-in CLI, the build here.

**Why it is a launch rule rather than a feature.** Today every run spends the
operator's money on the operator's key, which caps the product at whatever he
is willing to pay: a public site where strangers forge games on the house key
is a site with a bill attached to every visitor. Modes 2 and 3 are not
conveniences, they are the thing that makes the front door openable.

**What counts as working.** A page that offers a mode is a promise, so "the
code is there" is not the bar — the bar is a game that came out.
`docs/COMPUTE.md` is the user-facing half and says who pays and where the
model runs for each. The honest-reporting rule applies here harder than anywhere: a mode
that has not been run end to end is listed as unproven, by name, rather than
described in the present tense.

## LAUNCH RULE: the flagship's three templates are hardware-verified first

**BELOW the first `---`, like the blocks above it, and for their reason.**
`forge/instructions.js` sends every forge agent the lead plus *Language rules*
and *Hard rules* and nothing else, and `test/forge/instructions.test.js` caps
that lead at 6,000 bytes. An agent writing a Wii game cannot act on a launch
gate and is charged for every byte of it.

**The site does not go public until the Wii's three templates — pointer-shooter,
platformer and top-down — have each run on a real Wii and been stamped.**
Prompt 43's rule, and it is a gate rather than an aspiration for the same
reason the compute-modes rule above is one: a product that has never been run
on the hardware it targets is a claim, not a tested thing.

**Why the flagship and not all nine.** The Wii is the default target, the three
templates are written for it, and its softmod is free and reversible — so it
is the cheapest honest proof that the whole chain works end to end, from a
prompt to a thing that plays on a television. Nine consoles' worth of
flashcarts is a different project. The other eight are verified as hardware
turns up, and `docs/HARDWARE.md` has the cheapest path for each.

**How a stamp happens, and the one thing a session cannot do.**
`node forge/cli.js verify --hardware <slug>` walks the six-point on-device
checklist and writes `hardwareTested {device, date}` when every point passes;
the gallery renders a "Hardware verified" badge from those two fields.
Nothing in this repository can produce that stamp on its own — it refuses a
non-TTY outright and has no `--yes`, because no flag can mean "I watched the
game run". **So this rule is blocked on Linden by construction**, which is
exactly what `docs/followups/` is for, and it is the only launch gate here
with that property.

**Current state, stated rather than implied: ZERO games are stamped.** The
command exists, the badge renders, the document covers all nine consoles, and
nothing has run on real hardware — see `docs/HARDWARE.md`'s own opening
paragraph, which a test keeps honest. Do not describe any console as
hardware-verified until a record says so.

## Reference

- `PLATFORM_PLAN.md` — what the product is and why.
- `retro-forge-prompts.pdf` — all 47 prompts, the build order, and the
  discipline rules quoted above.
- `retro-forge-plan-analysis.pdf` — the analysis behind the plan.

No PDF tooling is installed here. To read the prompt pack, decode it with
Python's stdlib: the streams are ASCII85 then Flate
(`zlib.decompress(base64.a85decode(raw, adobe=True))`), and non-ASCII is
octal-escaped cp1252.
