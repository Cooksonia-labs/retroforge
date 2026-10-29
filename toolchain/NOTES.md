# Toolchain notes

Facts about the build box that are not obvious from reading the Dockerfile.

## GRRLIB

**Version:** v4.6.1, pinned to commit `8feae891610ccd08ea2d2cb5d987fc74c47ad57c`.
The Dockerfile clones the tag and then verifies the commit, because a tag can
be moved and a commit cannot.

**Built with the command GRRLIB's README prescribes**, from the repo root:

```sh
make -C GRRLIB clean all install
```

That outer `GRRLIB/Makefile` is an aggregator — it globs every Makefile two
levels down and runs each — so the single command builds **both** `libpngu`
and `libgrrlib`. There is no separate pngu step to remember.

**Where it lands:**

| Artifact | Path |
|---|---|
| `grrlib.h` | `$DEVKITPRO/portlibs/<target>/include/` |
| inline headers | `$DEVKITPRO/portlibs/<target>/include/grrlib/` |
| `libgrrlib.a` | `$DEVKITPRO/portlibs/wii/lib/` (385 KB) |
| `libgrrlib.a` | `$DEVKITPRO/portlibs/gamecube/lib/` (383 KB) |
| `pngu.h`, `libpngu.a` | `$DEVKITPRO/portlibs/ppc/` (79 KB) |

### Built TWICE, once per target (Prompt 29)

`make -C GRRLIB clean all install` then
`make -C GRRLIB PLATFORM=cube clean all install`. Upstream supports the
GameCube itself — `GRRLIB/GRRLIB/Makefile` switches to `gamecube_rules` and
retargets `DESTDIR` on `PLATFORM=cube` — so this is two invocations of the
prescribed command, not a patch.

**The `clean` between them is load-bearing.** Both passes compile into the same
object directory, so without it the GameCube link picks up `-mrvl` objects from
the Wii pass.

**`libpngu` is genuinely shared and is installed once.**
`GRRLIB/lib/pngu/Makefile` includes `base_rules` rather than either target's
rules and installs to `portlibs/ppc`, which both `$(PORTLIBS)` expansions
contain. The second pass reinstalling it is harmless rather than a collision.

**`test -f` on both trees is NOT enough**, which is why the Dockerfile also
diffs the two archives by symbol. A `PLATFORM=cube` pass that silently fell
back to `wii_rules` would install a second *Wii* archive under
`portlibs/gamecube` and pass every file check, then fail much later as an
unintelligible link error inside somebody's game. `CONF_GetAspectRatio` is the
probe because it is exactly what divides them — `GRRLIB_core.o` references it
on the Wii and must not on the GameCube, where `libogc/lib/cube` does not
define it at all:

```
CONF_GetAspectRatio references -- wii: 1, gamecube: 0
```

The `1` is what makes the `0` mean something.

### The dependencies are already in the base image

GRRLIB's README says to install `libfat-ogc ppc-libpng ppc-freetype
ppc-libjpeg-turbo` with `dkp-pacman` first. **Do not.** The base image's
`ppc-portlibs`, `wii-portlibs` and `gamecube-portlibs` groups already ship all
four — it installs `gamecube-dev wii-dev wiiu-dev` and the matching portlibs,
not `wii-dev` alone:

```
libfat-ogc 2.1.0-4        ppc-libpng 1.6.55-1
ppc-freetype 2.14.1-1     ppc-libjpeg-turbo 3.1.4.1-1
wii-pkg-config 0.28-5     gamecube-pkg-config 0.28-5
```

The two `pkg-config` packages joined the assertion in Prompt 29 and are not
cosmetic: a template's link line calls
`` `$(PREFIX)pkg-config freetype2 libpng libjpeg --libs` ``, and `$(PREFIX)`
resolves through `portlibs/<target>/bin`. Without the GameCube one a GameCube
link fails with a pkg-config-not-found error that reads like a broken
Makefile.

Installing them again would mean a package-database sync at image build time —
a network dependency and a source of nondeterminism for no gain. The
Dockerfile **asserts** they are present instead, so if a future base-image
bump drops one, the build fails there with a clear message rather than
somewhere inside GRRLIB's compile.

Note also that `dkp-pacman` is the command in this image; there is no bare
`pacman`. A `pacman -Q` check silently "fails" for every package and looks
exactly like a missing dependency.

### A game must opt in with one line

Installing GRRLIB into the image does **not** by itself make
`#include <grrlib.h>` resolve. devkitPro finds portlibs through the project
Makefile, not through a default search path:

```make
LIBDIRS := $(PORTLIBS)
```

`wii_rules` expands `PORTLIBS` to `portlibs/wii portlibs/ppc`, and the project
Makefile turns each entry into `-I<dir>/include` and `-L<dir>/lib`.

**`wii-starter/Makefile` currently has `LIBDIRS :=` — empty.** It does not use
GRRLIB, so nothing is broken, but any game that wants GRRLIB needs that line.
This is the one manual step; everything else is baked into the image.

The link line, copied from GRRLIB's own `examples/*/Makefile`:

```make
LIBS := -lgrrlib -lpngu `$(PREFIX)pkg-config freetype2 libpng libjpeg --libs` \
        -lfat -lwiiuse -lbte -logc -lm
```

Order matters — see the measured dependency chain in `docs/ARCHITECTURE.md`.

### pkg-config

GRRLIB's own `CFLAGS` shell out to `powerpc-eabi-pkg-config`, which lives in
`portlibs/wii/bin` and is **not** on the image's default `PATH`. It resolves
anyway because GRRLIB's Makefile includes `wii_rules`, which prepends the
portlibs `bin` directories inside make. Nothing to fix — but if you ever call
`pkg-config` from a plain `docker run`, extend `PATH` yourself.

### Verified

A ten-line `test.c` calling `GRRLIB_Init` was compiled **and linked** to a
`.dol` inside the container, through a Makefile using `LIBDIRS := $(PORTLIBS)`
rather than hand-written include flags — i.e. the same path a real game takes:

```
test.c
linking ... grrlibtest.elf
output ... grrlibtest.dol
-rw-r--r-- 1 root root 1383728 grrlibtest.dol

$ powerpc-eabi-nm grrlibtest.elf | grep ' T GRRLIB_'
80004284 T GRRLIB_Exit
8000437c T GRRLIB_Init
800048ec T GRRLIB_Render
```

Linking matters more than compiling here: a successful compile only proves the
header was found, while the link proves `libgrrlib.a` and its
png/jpeg/freetype/pngu chain all resolve. The resulting `.dol` passes the same
header validation CI applies to `wii-starter`.

`wii-starter` still builds byte-identically in the GRRLIB image (317,388
bytes, entry `0x80003F00`), so adding the library cost no regression.

### Bumping GRRLIB

1. Pick the new release tag; resolve it to a commit
   (`gh api repos/GRRLIB/GRRLIB/git/ref/tags/<tag>` — releases use *annotated*
   tags, so dereference `.object.sha` through `git/tags/<sha>` to get the
   commit).
2. Update `GRRLIB_TAG` and `GRRLIB_COMMIT` in `toolchain/Dockerfile`.
3. Rebuild, re-run the test above, confirm `wii-starter` is unaffected.

## Base image

Pinned by multi-arch digest rather than `:latest`; see the comment at the top
of `toolchain/Dockerfile` for why and how to bump it.

Adding GRRLIB did not measurably change the image size — still ~607 MB, since
the clone is removed in the same layer and the installed libraries are under
half a megabyte.

## Unused shared code costs nothing

devkitPPC's gcc specs compile with `-ffunction-sections -fdata-sections` and
link with `--gc-sections`. Unreferenced functions are dropped from the final
`.elf`, so a game that includes `templates/common` but calls only part of it
pays only for what it uses.

This surprises you the first time: after adding `collide.c` and `sprite.c` to
the shared sources, the build log shows them compiling and `build/collide.o`
contains `rect_overlap`, yet `powerpc-eabi-nm wii-starter.elf` finds nothing.
That is correct, not a broken build. Reference one function from the game and
the symbol reappears.

So **`nm` on the linked ELF is the wrong way to check that shared code is
being compiled.** Use the build log, or the object files in `build/`, or
break a shared source on purpose and confirm the build fails.

## The build directory is tied to one mount layout

`toolchain/build.sh` mounts the repo root at `/work` for in-repo games. The
`.d` dependency files generated under `build/` record absolute paths, so a
tree built that way cannot then be re-made from a container mounting the game
at `/game`: make reports `No rule to make target '/work/.../main.c'`. Delete
`build/` when switching how you invoke the compiler.

**The same stale-`.d` failure happens when a shared source MOVES.** Promoting
`hiscore.c` from `templates/pointer-shooter/source/` to `templates/common/`
left the old path in `build/hiscore.d`, and the next build stopped with:

```
No rule to make target '/work/templates/pointer-shooter/source/hiscore.c',
needed by 'hiscore.o'
```

The file was fine, the Makefile was fine, and the error names a path that no
longer exists. `rm -rf <game>/build` and rebuild. Worth knowing because the
message points at the game you did not change rather than at the move you
did.

## Dolphin warns about DOL section alignment, for every game

Loading any `.dol` this toolchain produces makes Dolphin log, at boot:

```
DolReader: Text section 0 size is not aligned to 32 bytes and can cause
           issues when loaded
DolReader: Data section 0 size is not aligned to 32 bytes ...
```

**It is not a defect in the game, and it is not worth chasing.** `elf2dol`
aligns section *offsets* to 32 bytes but not section *sizes*, and it does so
identically for everything built here — checked by parsing both headers:

| game | text size | data size |
|---|---|---|
| wii-starter | 1,061,764 (%32 = 4) | 491,952 (%32 = 16) |
| pointer-shooter | 1,071,248 (%32 = 16) | 494,224 (%32 = 16) |

Offsets are aligned in both; only the sizes are not. `wii-starter` boots and
runs on this exact warning, so the warning is cosmetic for our purposes.

Worth knowing because it is the *first* thing in Dolphin's log and reads like
a cause when you are investigating something else entirely.
