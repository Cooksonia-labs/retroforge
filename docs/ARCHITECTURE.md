# How a Wii game actually works

Written for someone who can read C but has never built for a console. Every
API claim here was read out of the real headers in the real toolchain
(`devkitpro/devkitppc`), not from memory. Header paths are given so you can
check any of it yourself.

**On the base image's package groups**, since this line was wrong until Prompt
29: it installs `gamecube-dev`, `wii-dev` and `wiiu-dev`, plus the matching
portlibs groups — not `wii-dev` alone. That is why a GameCube target cost
almost nothing: `$DEVKITPPC/gamecube_rules`, `libogc/lib/cube` and
`portlibs/gamecube` were all already there. The one thing that was not is
GRRLIB, which no package owns and which `toolchain/Dockerfile` therefore
builds from source — now once per target.

**This document is still about the Wii specifically.** The GameCube differs in
four places, all of them small and all of them named where they arise: the
rules file a Makefile includes, the input API (`PAD_*` instead of `WPAD_*`,
behind `templates/common/controls.h`), libfat's device names (`carda:` rather
than `sd:`), and how a `.dol` is loaded (Swiss from an SD Gecko, not the
Homebrew Channel). The `.dol` container, the GX graphics core, the compiler and
`elf2dol` are shared.

**THE PLAYSTATION 1 TARGET IS NOT A VARIATION ON ANY OF THIS, and nothing
below applies to it.** Prompt 30 added a third console that shares no sentence
with this document: not the compiler, not the libraries, not the executable
format, not the frame loop, not the input API, and not the medium. Where this
file says "the Wii" you should read "the devkitPPC consoles"; where it
describes a mechanism, assume the PlayStation does it differently until you
have read otherwise.

**AND THERE ARE NOW SIX MORE, each further from this document than the
PlayStation is.** Prompts 31, 39 and 40 added the Game Boy Advance, the PSP,
the Sega Mega Drive, the Nintendo 64, the Nintendo DS and the Sega Dreamcast.
This file was not widened to nine columns, because the practice those prompts established reads better: a tree's
`README.md` and `CUSTOMIZING.md` ARE that console's half of this document,
exactly as the closing paragraph below says of `templates-ps1/`. For the Mega
Drive in particular, start at `templates-genesis/top-down/source/gfx.h` — it
has no framebuffer, so almost every mechanism described here is answered
differently there. For the Nintendo 64, start at
`templates-n64/top-down/source/pad.c`: it is the only target besides the Wii
with an analogue stick, which makes it the only other one where this
document's input section has a counterpart at all. For the Nintendo DS, start
at `templates-nds/top-down/source/gfx.c` — it is the only target with TWO
screens, and the only one besides the Wii that reports a POINTER, which is a
direct consequence of which screen the game was put on.

**The Dreamcast is the one target where this document's geometry applies
UNCHANGED**, because its screen is 640x480 like the Wii's — so
`templates-dreamcast/top-down/source/config.h` scales nothing. That is also
what makes it the one tree whose staging proof could not be a value
assertion; its `config_check.c` explains why at length, and it is the most
transferable lesson of the four consoles Prompt 40 added.

| | Wii / GameCube | PlayStation 1 |
|---|---|---|
| CPU | PowerPC 750 (Gekko/Broadway), **has an FPU** | MIPS R3000A, **no FPU at all** — `-msoft-float`, so every `float` op is a libgcc call |
| Toolchain | devkitPPC, GNU Make | PSn00bSDK + `mipsel-none-elf` GCC 12.3, CMake + Ninja |
| Image | `retroforge/toolchain` | `retroforge/toolchain-ps1` (`toolchain/Dockerfile.ps1`) |
| Libraries | libogc, GRRLIB, libfat | `psxgpu`/`psxapi`/`psxetc`/… — and **never `psxgte`**, for the legal reason `CLAUDE.md` gives |
| Graphics | GX, immediate-mode GRRLIB calls | a linked list of primitives handed to the GPU once per frame |
| Output | `boot.dol`, an executable | `<game>.bin` + `<game>.cue`, a disc image |
| Validated by | `scripts/check-dol.py` | `scripts/check-psx.py` |
| Frame boundary | `GRRLIB_Render()` | `gpu_end()` — one `VSync` per frame, same rule, different call |
| Medium | SD card, Homebrew Channel or Swiss | a disc image: an emulator, or a modchip/ODE. **A stock console cannot boot a burned disc.** |
| Templates | `templates/` | `templates-ps1/` |

The one thing the two really do share is the GAME: roughly 1,500 lines of
console-free C — the stage curve, the enemy behaviours, the spawn placer, the
collision maths, the scoring and the state machine — compile for both
architectures unmodified. `templates-ps1/README.md` and
`templates-ps1/CUSTOMIZING.md` are the PlayStation's half of this document.

Everything below refers to `wii-starter/`, the seed game in this repo.

---

## 1. What a Wii game *is*

A `.dol` file. That's it.

There's no installer, no bundle, no runtime to ship alongside it. `boot.dol`
is a flat image of machine code and data plus a 256-byte table saying where in
the Wii's RAM each piece should be copied and which address to jump to. The
Homebrew Channel reads that table, copies the pieces into memory, and jumps.

There is no operating system underneath you in the PC sense. There's **IOS** —
a small system running on the Wii's secondary ARM processor that owns the
hardware (Bluetooth, SD, DVD, USB) and answers requests — but nothing is
scheduling your code, nothing will preempt you, and nothing will reclaim
memory when you leak it. Your `main()` owns the PowerPC until it returns.

This is why the starter's main loop is `while (1)` with no exit condition
except `exit(0)` on HOME. There's nothing to yield to.

## 2. From C to a `.dol`

Three steps. The Makefile makes them look like one, so here they are
separately.

### 2.1 `.c` → `.o` — cross-compile to PowerPC

The Wii's CPU ("Broadway") is a 32-bit PowerPC 750CL. Your Mac is ARM64, so
every tool is a *cross* tool prefixed `powerpc-eabi-`. From
`$DEVKITPPC/base_tools`:

```make
PREFIX  :=  powerpc-eabi-

export AS       :=  $(PREFIX)as
export CC       :=  $(PREFIX)gcc
export CXX      :=  $(PREFIX)g++
export AR       :=  $(PREFIX)gcc-ar
export OBJCOPY  :=  $(PREFIX)objcopy
export STRIP    :=  $(PREFIX)strip
export NM       :=  $(PREFIX)gcc-nm
export RANLIB   :=  $(PREFIX)gcc-ranlib
```

Note what is *absent*: there is no `LD`. devkitPro deliberately leaves the
linker to the project — see §2.2.

The compile recipe itself lives in `$DEVKITPPC/base_rules`:

```make
%.o: %.c
	$(SILENTCMD)$(CC) -MMD -MP -MF $(DEPSDIR)/$*.d $(CPPFLAGS) $(CFLAGS) -c $< -o $@
```

`-MMD -MP -MF` writes a `.d` dependency file next to each object so that
editing a header rebuilds everything that included it. That's the whole reason
`-include $(DEPENDS)` appears at the bottom of the starter's Makefile.

The console-specific flags come from `$DEVKITPPC/wii_rules`:

```make
MACHDEP = -DGEKKO -mrvl -mcpu=750 -meabi -mhard-float
```

- `-DGEKKO` — a define libogc's headers switch on. ("Gekko" was the GameCube
  CPU; the Wii's Broadway is the same architecture clocked higher, which is
  why one define covers both.)
- `-mrvl` — "Revolution", the Wii's development codename. Selects the Wii
  linker script and startup files rather than the GameCube ones.
- `-mcpu=750` — generate code for the PowerPC 750 family.
- `-meabi` — the Embedded ABI: how arguments go in registers, how the stack
  frame is laid out. Everything you link against must agree on this.
- `-mhard-float` — use the real FPU. The 750CL has one; floats are not
  emulated. (`ir.x` and `ir.y` in the starter are genuine `float`s.)

The project Makefile adds `CFLAGS = -g -O2 -Wall $(MACHDEP) $(INCLUDE)`.

### 2.2 `.o` → `.elf` — link

From `wii_rules`:

```make
%.elf:
	$(SILENTCMD)$(LD)  $^ $(LDFLAGS) $(LIBPATHS) $(LIBS) -o $@
```

`$(LD)` here is **not** `powerpc-eabi-ld`. `base_tools` never defines `LD`;
the project Makefile does, and it picks a compiler driver, not the raw linker:

```make
ifeq ($(strip $(CPPFILES)),)
    export LD := $(CC)      # no C++ in the project -> link with gcc
else
    export LD := $(CXX)     # any .cpp present    -> link with g++
endif
```

That matters. Linking through the `gcc` driver is what supplies the C runtime
startup object, the `-mrvl` specs and the default libraries; calling `ld`
directly would get you none of them. The `ifeq` exists because a C++ program
additionally needs the C++ standard library, which only the `g++` driver adds.

ELF (Executable and Linkable Format) is the standard Unix executable
container: a header, a program-header table, and named sections (`.text` for
code, `.data` for initialised data, `.bss` for zero-filled space, plus symbols
and debug info). Linux runs ELF natively; macOS uses Mach-O, a different
container solving the same problem. **The Wii runs neither.**

`-mrvl` pulls in `$DEVKITPPC/powerpc-eabi/lib/rvl.ld`, which fixes where
things land in memory:

```ld
/* stub is loaded at physical address 0x00003400 */
. = 0x00003400;
.stub : { KEEP(*(.stub)) } :stub = 0

/* Default base address */
. = 0x80003f00;
```

So your code is linked to live at `0x80003f00` upward. Addresses starting
`0x8…` are cached virtual addresses; `0xC…` is the same physical memory seen
*uncached*. That distinction matters in §4.

### 2.3 `.elf` → `.dol` — strip it down

```make
%.dol: %.elf
	$(SILENTCMD)elf2dol $< $@
```

`elf2dol` describes itself as: *"Convert an ELF file to a DOL file (by
segments)."* It throws away everything the console can't use — symbol tables,
debug info, section names, the ELF headers themselves — and emits the flat
format the Wii's loader understands.

The DOL header is **256 bytes**, all fields big-endian 32-bit
([wiibrew.org/wiki/DOL](https://wiibrew.org/wiki/DOL)):

| Offset | Contents |
|---|---|
| `0x00`–`0x1B` | File offsets of up to **7 text sections** |
| `0x1C`–`0x47` | File offsets of up to **11 data sections** |
| `0x48`–`0x8F` | Load address of each of those 18 sections |
| `0x90`–`0xD7` | Size of each of those 18 sections |
| `0xD8` | BSS address |
| `0xDC` | BSS size |
| `0xE0` | Entry point |
| `0xE4`–`0xFF` | Padding |

BSS gets an address and a size but no file offset — it's zero-filled space, so
storing it would be storing zeros. That's why a `.dol` is smaller than the RAM
it occupies.

Sections must be 32-byte aligned in both offset and size "or they will be
rejected by the Gamecube's IPL and Wii's IOS." You never arrange this
yourself; `elf2dol` does.

Keep the `.elf` around during development — it has the symbols, so a crash
dump address can be turned back into a function name. Ship the `.dol`.

### 2.4 The whole chain

```
main.c  --powerpc-eabi-gcc-->  main.o  --powerpc-eabi-gcc (as linker)-->
wii-starter.elf  --elf2dol-->  wii-starter.dol  --rename-->  boot.dol
```

### 2.5 Why the Makefile calls itself

This is the most confusing thing in `wii-starter/Makefile`, and it isn't
specific to the Wii — it's a devkitPro convention you'll see in every
template.

```make
ifneq ($(BUILD),$(notdir $(CURDIR)))
```

`BUILD` is `build`. `$(notdir $(CURDIR))` is the name of the directory make is
currently running in.

**First run**, from `wii-starter/`: `notdir $(CURDIR)` is `wii-starter`, which
isn't `build`, so the condition is true and make takes the *top* branch. That
branch defines and `export`s a pile of variables, then:

```make
$(BUILD):
	@[ -d $@ ] || mkdir -p $@
	@$(MAKE) --no-print-directory -C $(BUILD) -f $(CURDIR)/Makefile
```

It creates `build/` and **re-runs itself inside it**, with the same Makefile.

**Second run**, from `wii-starter/build/`: now `notdir $(CURDIR)` *is* `build`,
so the condition is false and make takes the `else` branch — the one with the
real targets. Object files land in the current directory, which is now
`build/`, which is exactly the point: the source tree stays clean without a
single `-o build/...` anywhere.

It finds the sources through `VPATH`, exported by the first pass:

```make
export VPATH := $(foreach dir,$(SOURCES),$(CURDIR)/$(dir)) ...
```

And these two lines in the second pass look broken but aren't:

```make
$(OUTPUT).dol: $(OUTPUT).elf
$(OUTPUT).elf: $(OFILES)
```

They declare *dependencies only*, with no recipe. The recipes come from the
`%.dol: %.elf` and `%.elf:` pattern rules in `wii_rules` shown above. The
project Makefile is just saying "this elf is made of these objects"; devkitPro
already said how.

One consequence worth knowing: the `%.elf:` recipe links `$^` — the
prerequisites of the *explicit* rule. That's why `$(OUTPUT).elf: $(OFILES)`
has to exist at all.

## 3. The libraries

`wii-starter/Makefile` links four:

```make
LIBS := -lwiiuse -lbte -logc -lm
```

### libogc

The open-source replacement for Nintendo's official SDK, which homebrew
developers cannot legally use. It is the entire platform layer. `#include
<gccore.h>` pulls in 40-odd headers covering video, GX, audio, DSP, threads
(`lwp.h`), mutexes, message queues, interrupts, caches, the SD/USB stack,
IOS IPC, memory cards and more
(`$DEVKITPRO/libogc/include/gccore.h`, lines 39–80).

Installed at `$DEVKITPRO/libogc/`, with the Wii build of each library in
`lib/wii/`. There are fourteen; the starter uses three of them plus libm:

| Archive | What it is |
|---|---|
| `libogc.a` (3.6 MB) | the core — VIDEO, GX, SYS, console, threads, IPC |
| `libwiiuse.a` (473 KB) | Wiimote protocol: buttons, accelerometer, IR, expansions |
| `libbte.a` (469 KB) | the Bluetooth stack wiiuse talks over |

The other eleven in that directory, for when you need them: `libfat.a`
(FAT filesystems on SD/USB), `libasnd.a` and `libaesnd.a` (sound),
`libmad.a` (MP3) and `libmodplay.a` (tracker music), `libdi.a` (disc drive),
`libiso9660.a` (disc filesystem), `libwiikeyboard.a` (USB keyboard),
`libtinysmb.a` (network shares), `libgxflux.a` (a GX helper layer) and
`libdb.a` (remote debugging). Anything beyond that — PNG, JPEG, FreeType —
comes from devkitPro's *portlibs*, a separate tree at
`$DEVKITPRO/portlibs/wii/`, not from libogc.

**Link order matters.** The linker resolves left to right, so a library must
appear *after* whatever references it. `-lwiiuse -lbte -logc -lm` is exactly
that order, and the dependency chain is strictly one-directional — measured
with `powerpc-eabi-nm` over the archives:

| Needs symbols from → | `libbte.a` | `libogc.a` | `libm.a` |
|---|---|---|---|
| `libwiiuse.a` | **33** | 26 | 7 |
| `libbte.a` | — | **18** | 0 |
| `libogc.a` | 0 | — | **4** |

Every reverse direction is zero: libogc needs nothing from bte or wiiuse, and
bte needs nothing from wiiuse. (`libwiiuse.a` pulls `BTE_ApplyPatch`,
`BTE_Close`, `bte_connectasync` and friends out of bte; bte pulls
`LWP_ThreadSleep`, `LWP_InitQueue`, `__IPC_ClntInit` out of ogc; the libm
symbols are float maths — `sqrtf`, `cosf`, `sincosf`.)

Shuffle the order and you get undefined-reference errors that look like a
broken toolchain install but are nothing of the kind.

### WPAD

WPAD is libogc's Wiimote API — the friendly layer over wiiuse. Declared in
`$DEVKITPRO/libogc/include/wiiuse/wpad.h`:

```c
s32  WPAD_Init(void);
s32  WPAD_SetDataFormat(s32 chan, s32 fmt);
s32  WPAD_SetVRes(s32 chan, u32 xres, u32 yres);
s32  WPAD_ScanPads(void);
u32  WPAD_ButtonsDown(int chan);
u32  WPAD_ButtonsHeld(int chan);
void WPAD_IR(int chan, struct ir_t *ir);
```

`chan` is which remote: `WPAD_CHAN_0` through `WPAD_CHAN_3` (an enum at
`wpad.h:41`), up to four.

The data format is an enum at `wpad.h:107` and it's a cost/benefit choice —
more data means more Bluetooth traffic:

```c
WPAD_FMT_BTNS = 0,     /* buttons only */
WPAD_FMT_BTNS_ACC,     /* + accelerometer */
WPAD_FMT_BTNS_ACC_IR   /* + IR pointer  <- what the starter asks for */
```

Buttons are bit flags, not an enum (`wpad.h:56`–`62`):

```c
#define WPAD_BUTTON_A     0x0008
#define WPAD_BUTTON_HOME  0x0080
#define WPAD_BUTTON_LEFT  0x0100
#define WPAD_BUTTON_RIGHT 0x0200
#define WPAD_BUTTON_DOWN  0x0400
#define WPAD_BUTTON_UP    0x0800
```

So you test them with `&`, and `WPAD_ButtonsHeld()` returns all of them
OR'd together.

### GRRLIB — not installed yet

GRRLIB is, in its own words, *"a C/C++ 2D/3D graphics library for Wii
application developers… essentially a wrapper which presents a friendly
interface to the Nintendo GX core"*
([github.com/GRRLIB/GRRLIB](https://github.com/GRRLIB/GRRLIB), MIT licensed).
It gives you sprites, PNG/JPEG loading and TrueType text instead of raw GX
command buffers. It depends on libfat, libjpeg, libpngu, libpng and
libfreetype.

**It is not in the toolchain image.** Verified:
`ls $DEVKITPRO/portlibs/wii/include/grrlib.h` → no such file. Prompt 4 adds
it. Until then, `#include <grrlib.h>` will not compile, and nothing in this
repo should pretend otherwise.

### GX, and why the starter doesn't use it

GX is the Wii's actual graphics hardware interface — you build display lists
of vertices and render state and hand them to the GPU ("Hollywood"). It's
declared in `ogc/gx.h` and it is a large API.

The starter sidesteps it entirely. It writes text into the framebuffer through
libogc's console instead, which is why its "rendering" is ANSI escape codes.
That is a deliberate floor, not a limitation of the platform — see §4.

## 4. The frame loop

### What the VI is

The **Video Interface** is the hardware that reads a framebuffer out of RAM
and shovels it at the TV, continuously, forever, whether or not you've
finished drawing. You don't "present a frame"; you tell the VI which buffer to
scan out, and it keeps scanning.

A TV draws top to bottom, then spends a short interval moving back to the top
without drawing. That interval is the **vertical blank**. It is the only
window in which changing what's on screen doesn't produce a visible tear.

### `video_init()`, line by line

From `wii-starter/source/main.c:24`–`41`:

```c
VIDEO_Init();                                    /* ogc/video.h:68  */
rmode = VIDEO_GetPreferredMode(NULL);            /* ogc/video.h:200 */
xfb = MEM_K0_TO_K1(SYS_AllocateFramebuffer(rmode));
```

`VIDEO_Init()` is documented as *"Initializes the VIDEO subsystem. This call
should be done in the early stages of your main()"* — it is the first thing
`video_init()` does, and nothing else here works before it.

`VIDEO_GetPreferredMode(GXRModeObj *mode)` returns a `GXRModeObj *` describing
the mode to use — resolution, scan mode, filters. Worth being honest about
this one: unlike its neighbours it carries **no doc comment** in `video.h`, so
the header alone does not tell you how it decides. What the header *does* show
is that libogc can see the relevant console state directly — the adjacent
`VIDEO_HaveComponentCable()` *"returns 1 when a Component (YPbPr) cable is
connected"* and `VIDEO_GetVideoScanMode()` reports the current scan mode. The
practical upshot, which you can confirm by running one `.dol` on an NTSC and a
PAL console, is that the same binary adapts without a build flag.

`SYS_AllocateFramebuffer(GXRModeObj *rmode)` (`ogc/system.h:300`) allocates a
correctly sized, correctly aligned external framebuffer.

`MEM_K0_TO_K1` is the subtle one (`ogc/system.h:144`):

```c
#define MEM_K0_TO_K1(x) (void*)((u32)(x) + (SYS_BASE_UNCACHED - SYS_BASE_CACHED))
/* Cast cached virtual address to uncached virtual address, e.g. 0x8xxxxxxx -> 0xCxxxxxxx */
```

The CPU has a write-back cache. The VI reads RAM directly and knows nothing
about that cache. If you wrote pixels through the cached `0x8…` address, they
could sit in cache while the VI scans stale memory underneath — garbage on
screen. Writing through the uncached `0xC…` alias makes every store go to RAM
immediately. Slower per write, correct without manual cache flushes.

```c
console_init(xfb, 20, 20, rmode->fbWidth, rmode->xfbHeight,
             rmode->fbWidth * VI_DISPLAY_PIX_SZ);
```

`console_init` is not a function. From `ogc/console.h:16`:

```c
#define console_init     CON_Init
```

The real signature (`ogc/console.h:64`) is:

```c
void CON_Init(void *framebuffer, int xstart, int ystart,
              int xres, int yres, int stride);
```

So: draw into `xfb`, inset 20 pixels from the left and top, as wide and tall as
the framebuffer, with each row `fbWidth * VI_DISPLAY_PIX_SZ` bytes apart.
`VI_DISPLAY_PIX_SZ` is `2` (`ogc/video_types.h:47`, *"multiplier to get real
pixel size in bytes"*) — the Wii's framebuffer is **16 bits per pixel, and in
a YUV format rather than RGBA**. libogc confirms the colour space in passing:
`VIDEO_ClearFrameBuffer`'s header comment documents its `color` parameter as
*"YUYUV value to use for clearing"* (`ogc/video.h`). If you ever write pixels
by hand, that is the encoding you have to produce.

(Note `gccore.h` includes `ogc/consol.h`, spelled without the `e`. That file
is one line: `#include "console.h"`. Both spellings work; `console.h` is where
the declarations actually live.)

```c
VIDEO_Configure(rmode);          /* push the mode to the hardware     */
VIDEO_SetNextFramebuffer(xfb);   /* "scan out this buffer from now on" */
VIDEO_SetBlack(FALSE);           /* stop forcing the output black      */
VIDEO_Flush();                   /* commit the register writes         */
VIDEO_WaitVSync();
if (rmode->viTVMode & VI_NON_INTERLACE)
    VIDEO_WaitVSync();
```

`VIDEO_Flush()` matters: the `VIDEO_Set*` calls stage values, and `Flush`
commits them to the VI registers at the next opportunity. Then you wait for a
vblank so the change has actually taken effect before drawing.

### That conditional second wait

`VI_NON_INTERLACE` is `1` (`ogc/video_types.h:55`), and `viTVMode` packs two
things (`ogc/video_types.h:120`):

```c
#define VI_TVMODE(fmt, mode)   ( ((fmt) << 2) + (mode) )
```

Format in the upper bits, scan mode in the low two: `VI_INTERLACE` = 0,
`VI_NON_INTERLACE` = 1, `VI_PROGRESSIVE` = 2. libogc confirms that numbering
from the other direction too — `VIDEO_GetVideoScanMode()` is documented as
returning *"0 when interlaced, 1 when non interlaced and 2 when progressive"*
(`ogc/video.h`).

So `rmode->viTVMode & VI_NON_INTERLACE` is a **test of bit 0**, not an
equality check. Bit 0 is set for mode 1 only, so the branch is taken for
non-interlaced modes and *not* for progressive (mode 2 — bit 0 clear) or
interlaced (mode 0). The effect: in a non-interlaced mode the code waits two
retraces before returning instead of one.

Why it waits twice is not documented anywhere in the libogc headers. This is
the stock devkitPro template idiom, copied verbatim into every example
including this starter, and the honest answer is that it is cargo that works
rather than something the SDK explains. Treat it as "settling time the
templates all use", not as a rule you understand — and don't build logic on
top of an assumed meaning.

### The loop itself

```c
while (1) {
    WPAD_ScanPads();                       /* sample all remotes, once */
    u32 pressed = WPAD_ButtonsDown(WPAD_CHAN_0);
    u32 held    = WPAD_ButtonsHeld(WPAD_CHAN_0);
    ...
    VIDEO_WaitVSync();                     /* ogc/video.h:149 */
}
```

`VIDEO_WaitVSync()`'s header comment is exactly one line: *"Wait on the next
vertical retrace."* It blocks. That single call is what paces the entire game
— there is no timer, no sleep, no frame scheduler. The TV is the clock.

That gives you **59.94 Hz on NTSC** (the familiar "60fps") and **50 Hz on
PAL**, and the number is a property of the user's television, not your code.

Which means: *do not assume 60*. Move the player two pixels per iteration and
they travel 119.9 px/s on NTSC but only 100 px/s on PAL — the PAL player is
**about 17% slower**, or equivalently the NTSC one is 20% faster. That is a
difference you can feel. Real games either scale movement by the detected
field rate or run a fixed timestep and interpolate. The starter does neither;
it is a skeleton, and this is a bug every game grown from it inherits until
someone fixes it.

Overrun has no safety net either. If your frame takes longer than one retrace,
`VIDEO_WaitVSync()` simply returns at the *next* one and you are running at
half rate.

`ScanPads` / `ButtonsDown` / `ButtonsHeld` is the standard edge-versus-level
split: `ButtonsDown` reports buttons that became pressed since the last
`ScanPads` (use it for "jump", "confirm"), `ButtonsHeld` reports what is
currently down (use it for movement). The starter uses each correctly — HOME
and A on `pressed`, the D-pad on `held`.

One C detail in that block, since it reads oddly:

```c
if (held & WPAD_BUTTON_UP && py > 4)
```

`&` binds tighter than `&&`, and `>` binds tighter than both, so this parses
as `(held & WPAD_BUTTON_UP) && (py > 4)`. It is correct. Parenthesising it
would still be kinder to the reader.

### IR

```c
ir_t ir;
WPAD_IR(WPAD_CHAN_0, &ir);
if (ir.valid) ...
```

`ir_t` (`wiiuse/wiiuse.h:394`) carries far more than a cursor: four raw dot
positions, a dot count, raw/smoothed/bounded coordinate pairs, `distance` in
sensor-bar pixel width, `z` as *"calculated distance in meters"*, `angle`
relative to the sensor bar, and the aspect/sensor-bar-position settings.

`ir.x` / `ir.y` are the **bounded** coordinates — the ones already clamped to
the screen resolution you declared with `WPAD_SetVRes()`. `ir.valid` is
whether that bounded position is currently meaningful, which is `0` whenever
the remote isn't pointed at the sensor bar. Always check it; the starter does.

## 5. Getting it onto a Wii

### The SD card layout

The Homebrew Channel scans an `apps` folder at the root of the SD card. One
subfolder per application
([wiibrew.org/wiki/Homebrew_Channel](https://wiibrew.org/wiki/Homebrew_Channel)):

```
(SD card root)
└── apps/
    └── wii-starter/
        ├── boot.dol     <- required: wii-starter.dol, renamed
        ├── meta.xml     <- optional: what HBC displays
        └── icon.png     <- optional: exactly 128x48, alpha supported
```

The executable must be named `boot.dol` (or `boot.elf` — HBC loads both). The
folder name is yours; it's the identifier, not the display name.

### meta.xml

The starter ships a valid one. Every field:

```xml
<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<app version="1">
  <name>Wii Starter</name>                 <!-- title in the HBC grid      -->
  <coder>Your Name</coder>                 <!-- author                     -->
  <version>0.1</version>
  <release_date>20261011000000</release_date>  <!-- YYYYmmddHHMMSS         -->
  <short_description>Minimal starter game</short_description>
  <long_description>...</long_description>
</app>
```

`short_description` is shown on the HBC main menu; `long_description` appears
once the application is selected. `release_date` is a 14-digit timestamp —
that format is load-bearing, not decorative.

Two things to fix before anything ships: `<coder>` still says "Your Name", and
there is no `icon.png` at all, so the app shows a blank tile.

### The development loop

Copying to an SD card every build is miserable. `wiiload` pushes a `.dol` to a
running Homebrew Channel over the network, and the starter already wires it
up:

```make
run: $(BUILD)
	wiiload $(OUTPUT).dol
```

Build, `make run`, the game launches on the console seconds later. That's the
loop to live in once a real Wii is in play. Before that, Dolphin opens a
`.dol` directly with File → Open.

### A note on discs

The Wii's homebrew medium is the SD card. As `wii-starter/README.md` puts it,
burned DVD-Rs "only work on older, drive-modded consoles (post-2009 Wiis can't
read DVD-R at all), so treat disc releases as a collector's edition for
modded-console owners, not your main channel." That is where `CLAUDE.md`'s
"the SD package is the default output" rule comes from — it is a hardware
constraint, not a preference.

---

## Glossary

**`.dol`** — The Wii/GameCube executable format, and the thing you actually
ship. A 256-byte header of section offsets, load addresses and sizes, followed
by flat code and data. Named for Dolphin, the GameCube's development codename.

**`elf2dol`** — The devkitPro tool that converts a linked `.elf` into a `.dol`,
discarding symbols and debug info. Lives at `$DEVKITPRO/tools/bin/elf2dol`;
invoked by the `%.dol: %.elf` rule in `wii_rules`.

**devkitPPC** — The PowerPC cross-compiler toolchain (`powerpc-eabi-gcc` and
friends) plus the shared Makefile fragments `base_rules` and `wii_rules`. Part
of devkitPro. Currently gcc 16.1.0 in our image.

**libogc** — The open-source replacement for Nintendo's Wii/GameCube SDK, and
the only reason homebrew is legal. Video, graphics, audio, input, threads,
filesystems, IOS communication. `#include <gccore.h>` gets you most of it.

**GX** — The Wii's graphics hardware interface: display lists of vertices and
render state submitted to the GPU. Powerful, verbose, and what GRRLIB wraps.

**XFB (external framebuffer)** — The buffer in main RAM that the VI scans out
to the TV. Two bytes per pixel (`VI_DISPLAY_PIX_SZ`), in a YUV encoding rather
than RGBA. Always written through an uncached (`0xC…`) address so the VI never
reads stale cache.

**VI (Video Interface) / vblank** — The hardware that continuously reads the
XFB and drives the TV. The **vertical blank** is the gap between the end of
one scan and the start of the next; `VIDEO_WaitVSync()` blocks until it, and
that is what paces a Wii game — 59.94 Hz NTSC, 50 Hz PAL.

**WPAD** — libogc's Wiimote API over the wiiuse library and the bte Bluetooth
stack. `WPAD_ScanPads()` once per frame, then `WPAD_ButtonsDown()` for edges
and `WPAD_ButtonsHeld()` for levels, on channels 0–3.

**IOS** — The system software on the Wii's secondary ARM processor. It owns
Bluetooth, SD, USB and the disc drive; your PowerPC code asks it for things
over an IPC channel. It is not an OS for your game — nothing preempts you.

**Homebrew Channel (HBC)** — The channel installed by softmodding a Wii that
lists and launches homebrew from `apps/` on an SD card, and receives `wiiload`
pushes over the network. The target for everything we build.

---

*Sources: libogc headers under `$DEVKITPRO/libogc/include/` and the Makefile
fragments under `$DEVKITPPC/`, both read inside `devkitpro/devkitppc`;
[wiibrew.org/wiki/DOL](https://wiibrew.org/wiki/DOL);
[wiibrew.org/wiki/Homebrew_Channel](https://wiibrew.org/wiki/Homebrew_Channel);
[github.com/GRRLIB/GRRLIB](https://github.com/GRRLIB/GRRLIB).*
