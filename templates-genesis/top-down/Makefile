#---------------------------------------------------------------------------------
# Template Makefile — SGDK. Sega Mega Drive / Genesis.
#
# The same game as templates/top-down, which is devkitPPC/libogc for the Wii
# and the GameCube. Nothing is shared between the two build systems; the game
# logic IS shared, and the staging block below is what makes that safe.
#
# Requires SGDK; toolchain/Dockerfile.genesis asserts every piece of it.
# toolchain/build.sh --target genesis is the only supported way to run this, so
# a build is identical on a laptop and in CI.
#---------------------------------------------------------------------------------
.SUFFIXES:

ifeq ($(strip $(GDK)),)
$(error GDK is not set. SGDK's own makefile.gen is what this delegates to, and \
it lives at $$GDK. The build box sets GDK=/sgdk; run this through \
./toolchain/build.sh --target genesis rather than by hand.)
endif

#---------------------------------------------------------------------------------
# WHICH CONSOLE. One value, and an $(error) rather than a fallback.
#
# The devkitPPC templates take RETROFORGE_TARGET=wii|gc because one toolchain
# serves two consoles there. SGDK serves only the Mega Drive, so this accepts
# exactly one value -- but it still CHECKS, for the reason that file gives:
# `--target megacd` would otherwise build a perfectly good Mega Drive ROM and
# report success for a console nobody asked for. The Makefile's $(error) is the
# real gate, because it is what a bare `make` hits too.
#---------------------------------------------------------------------------------
RETROFORGE_TARGET ?= genesis

ifneq ($(strip $(RETROFORGE_TARGET)),genesis)
$(error RETROFORGE_TARGET must be genesis for this template, got "$(RETROFORGE_TARGET)")
endif

export RETROFORGE_TARGET

#---------------------------------------------------------------------------------
# TARGET must stay a `:=` assignment on one line with no trailing comment:
# forge/scaffold.js rewrites it with /^(TARGET\s*:=\s*)\S+$/m when it renames a
# forged game, and anything else on the line makes that substitution miss.
#---------------------------------------------------------------------------------
TARGET      := top-down
BUILD       := build

# Where the shared tree is, from wherever this template happens to sit:
#
#     templates-genesis/top-down/  -> ../../templates
#     games/<slug>/                -> ../../templates
#
# Both are listed and the first that exists wins, the same
# $(firstword $(wildcard ...)) the Wii Makefile uses and for the same reason:
# a template has to keep building after forge/cli.js copies it into
# games/<slug>/.
# WHERE THE SHARED TREE AND THE SHARED ENGINE ARE, which since Prompt 46
# depends on whether this directory is a template in the repo or one tree of a
# forged game.
#
#     templates-<console>/top-down/   a template            -> ../../templates
#     games/<slug>/                   a game's PRIMARY tree -> ../../templates
#     games/<slug>/<tree>/            a game's EXTRA tree   -> ../../../templates
#
# A multi-target game keeps its primary console's tree AT THE GAME ROOT, exactly
# where a single-target game has always been, and adds one subdirectory per
# further tree. So the first two rows are the old layout unchanged and only the
# third is new -- which is why nothing the agent is told, and no doc that says
# `source/config.h`, had to change.
#
# DETECTED FROM THIS DIRECTORY'S POSITION rather than by trying both depths in a
# wildcard. A wildcard list cannot tell the contexts apart -- `../../templates`
# and `../../../templates` are simply different places -- and it would happily
# match a directory called `templates` sitting OUTSIDE the repo, beside it. An
# extra tree is the only one of the three whose grandparent is `games`.
#
# (It can be fooled by a checkout whose own root directory is named `games`,
# which would make a template look like an extra tree. Mentioned rather than
# guarded: that misreads as a missing file at the first compile, loudly, rather
# than as a wrong build.)
RF_IN_GAME  := $(filter games,$(notdir $(abspath ../..)))
ifeq ($(strip $(RF_IN_GAME)),)
RF_REPO     := $(firstword $(wildcard ../../templates ../templates))
else
RF_REPO     := ../../../templates
endif

SHARED      := $(RF_REPO)
COMMON      := $(RF_REPO)/common

ifeq ($(strip $(SHARED)),)
$(error Cannot find the shared template tree from $(CURDIR) -- looked for \
../../templates and ../templates. A game has to sit in templates-genesis/<name>/ \
or games/<name>/ for the shared layer to resolve.)
endif

#---------------------------------------------------------------------------------
# THE STAGING BLOCK, AND WHY A -I PATH CANNOT DO ITS JOB
#
# The shared logic -- the stage curve, the five behaviours, the spawn placer,
# the scoring, the collision maths -- is console-free C99 and is COMPILED from
# templates/, not copied here. forge/lineage.js puts the reason best: "Two
# copies of a fact drift."
#
# But those files say `#include "config.h"`, and this console needs the 320x224
# config.h in source/ rather than the 640x480 one in templates/. The obvious
# mechanism -- put source/ ahead of the shared tree on the include path --
# CANNOT WORK: a quoted #include is resolved against the directory of the
# INCLUDING FILE before any -I or -iquote is consulted, and
# templates/top-down/source/ contains config.h. There is no warning: the build
# would succeed and draw a 612x404 arena on a 320x224 screen.
#
# So the sources are COPIED into $(STAGE), away from the Wii's config.h, and
# this template's config.h is copied in beside them -- see the second note
# below, which is where that differs from every other port.
# source/config_check.c is the proof it worked: it static-asserts Mega Drive
# values THROUGH the shared headers.
#
# ---------------------------------------------------------------------------
# THIS TREE STAGES ITS OWN SOURCES TOO, WHICH NO OTHER PORT DOES.
#
# templates-gba and templates-psp hand devkitPro a LIST of source directories
# and stage only the shared half. SGDK's makefile.gen takes exactly one:
#
#     SRC := src
#     SRC_C = $(wildcard *.c) $(wildcard $(SRC)/*.c) $(wildcard $(SRC)/*/*.c) ...
#
# One root, globbed three levels deep. There is no second root to add, so
# either this template's own files move into the staging directory with the
# shared ones, or they are not compiled at all. They move -- and `source/`
# stays the only directory anybody edits, because $(SRC_ROOT) is under
# $(BUILD), which is gitignored and which build.sh stamps with the target it
# was built for.
#
# ---------------------------------------------------------------------------
# AND CONFIG.H MOVES WITH THEM, WHICH INVERTS WHAT EVERY OTHER PORT DOES.
#
# templates-gba, templates-psp and templates-ps1 all stage into a directory
# that must hold NO config.h, and then put `source` on the include path so the
# staged sources find theirs that way. Doing that here breaks SGDK, and it
# took the build failing to find out why:
#
#     /sgdk/inc/ext/console.h:27:  #include "config.h"
#
# SGDK HAS A CONFIG.H OF ITS OWN -- MODULE_MEGAWIFI, ENABLE_BANK_SWITCH and
# the rest -- at $GDK/inc/config.h, and seven of its headers include it by
# that name. Six of them sit in that same directory, so the own-directory rule
# finds it and no include path can interfere. `ext/console.h` sits one level
# down in inc/ext/, where the own-directory rule finds nothing -- so it falls
# through to the -I list, and with `-Isource` on that list it got OURS.
#
# The symptom is not a missing macro. SGDK's types.h aliases int8_t to its own
# s8 only when <stdint.h> has not been seen; our config.h includes pad.h which
# includes <stdint.h>; so SGDK's alias and newlib's typedef collided and the
# error was `conflicting types for 's8'` inside a header neither file names.
#
# So the arrangement here is the other way round: `source/` is NEVER on the
# include path, and config.h is staged INTO $(STAGE) beside the sources that
# need it. The own-directory rule then gives every staged file ours, and
# SGDK's ext/ headers -- which cannot see $(STAGE), because the include path
# names only its parent -- get SGDK's.
#
# The guard that protects this is stronger than the "no config.h here" one it
# replaces: the staged copy must be BYTE-IDENTICAL to source/config.h, so a
# Wii config.h arriving by any route is still caught, and so is a staging step
# that silently copied nothing.
#---------------------------------------------------------------------------------
SRC_ROOT    := $(BUILD)/src
STAGE       := $(SRC_ROOT)/game
BOOT        := $(SRC_ROOT)/boot

# SGDK's, and not a choice -- see the OUT note below.
OUT_DIR     := out

# The six that see config.h: both halves, because a staged .c including
# "arena.h" must find a staged arena.h -- an arena.h left behind in
# templates/top-down/source/ would resolve ITS "config.h" against its own
# directory and we would be back where we started.
STAGE_TD    := arena stages enemy input run spawn

# The five console-free sources from templates/common. Headers are not staged:
# they are reached with -I$(COMMON) and none of them includes config.h. An
# explicit list rather than $(wildcard $(COMMON)/*.c), which would also collect
# text.c, controls.c, sound.c and art.c -- four files that need GRRLIB and
# libogc and cannot compile here.
STAGE_COMMON := collide sprite game_state font8x8 hiscore

# HEADER-ONLY, AND ON THIS TREE IT IS STAGED FOR THE INVERTED REASON.
#
# Prompt 46 moved the 56 constants that do not change when the screen does --
# the title, the run length, frame counts, ratios, scores and every colour --
# out of all eight config.h files into templates/top-down/source/theme.h, so a
# reskin written once reaches every console the creator picked. It needs its
# own list because STAGE_TD names a .c AND a .h per entry and theme.h has no .c.
#
# Everywhere else theme.h is staged so the -I list can find it. HERE the
# including file is $(STAGE)/config.h -- this tree copies its OWN config.h into
# the staging directory rather than keeping it beside SGDK's, for the reason the
# long note below gives -- so a quoted "theme.h" is searched in $(STAGE) first
# and found there without -I entering into it. Same copy, different lookup.
#
# NOT picked up by the `source/*.h` glob further down: theme.h is not in
# source/, which is the whole point of it being shared.
#
# SGDK ships no theme.h, checked rather than assumed -- `find / -name theme.h`
# in retroforge/toolchain-genesis:dev returns nothing, so this cannot repeat
# what its config.h did. (The devkitPro and libdragon images each have one, at
# lib/gcc/*/plugin/include/text-art/theme.h: a GCC plugin header, on no normal
# include path and reached as "text-art/theme.h".)
STAGE_HDR   := theme

# WHERE THE GAMEPLAY COMES FROM, which is the one thing Prompt 46 really moved.
#
# The gameplay sources -- the stage curve, the five behaviours, the spawn
# placer, the scoring, and theme.h, which is the title and the palette -- are
# what the agent edits to make a game be a game. They exist ONCE per game, in
# the game root's source/, and every extra tree stages them from `../source`.
#
# Before this they were staged out of PRISTINE templates/ while a Wii game had
# its own editable copies, because templates/ is simultaneously the canonical
# gameplay copy and the devkitPPC console layer. So the agent had strictly more
# editing power on a Wii game than on any other console, and a wii+gba game
# would have shipped the real game for the Wii and the untouched template for
# the GBA -- which forge/run.js refuses by name as "the dangerous success".
#
# The probe is the FIRST STAGED BASENAME rather than a file named here, so this
# cannot drift from the list it is about.
GAMEPLAY    := $(if $(wildcard ../source/$(firstword $(STAGE_TD) $(STAGE_BASE)).c),../source,$(SHARED)/top-down/source)

#---------------------------------------------------------------------------------
# The ROM header's title, which is not GAME_TITLE.
#
# config.h's GAME_TITLE is what the game PRINTS. This is what the cartridge
# header DECLARES, which is what a flashcart menu lists and what
# scripts/check-genesis.py reads back. It comes from $(TARGET) so that a forged
# game renamed by forge/scaffold.js is renamed here too, with no second place
# to remember.
#
# Written to a generated header rather than passed as -DRF_ROM_TITLE=... because
# the title contains spaces: a quoted string that has to survive this recipe,
# the sub-make below and the shell that finally runs gcc arrives as two
# arguments and a syntax error.
#---------------------------------------------------------------------------------
ROM_TITLE   := $(shell echo '$(TARGET)' | tr 'a-z-' 'A-Z ')

#---------------------------------------------------------------------------------
# What SGDK's makefile.gen is told, and why each one.
#
#   SRC=$(SRC_ROOT)   the single source root. Its SUBDIRECTORIES hold the
#                     sources -- game/ and boot/ -- because makefile.gen puts
#                     -I$(SRC) on the include path and config.h must not be on
#                     it. See the staging note above.
#   EXTRA_FLAGS       prepended to SGDK's own DEFAULT_FLAGS, so this is the
#                     one hook for -Werror and for the shared common headers.
#
# OUT IS NOT OVERRIDDEN, AND IT CANNOT BE. The first version of this passed
# OUT=build/out to keep every generated file under the one directory build.sh
# stamps, and the build failed in the assembler:
#
#     build/src/boot/sega.s:52: Error: file not found: out/rom_head.bin
#
# because sega.s -- SGDK's boot code, which is what places the ROM header --
# reaches for that file with a LITERAL relative path:
#
#     .incbin "out/rom_head.bin", 0, 0x100
#
# makefile.gen's OUT variable moves where the build writes rom_head.bin, and
# nothing moves where sega.s looks for it. So SGDK's output directory is a
# fixed name dressed as a variable, the objects land in out/, and .gitignore
# learns about a third generated directory. Patching the SDK's own boot file
# to agree would be worse.
#
# INCLUDE is deliberately NOT overridden. makefile.gen defaults it to `inc`,
# which this tree does not have, so the -I it produces names a directory that
# does not exist and is ignored. Pointing it at `source` is exactly the
# mistake the staging note above describes.
#
# -Werror, unlike SGDK's own flags, and for the reason templates-ps1 gives:
# this code is being compiled for a new architecture, and a sloppy conversion
# that powerpc-eabi tolerated is exactly what would surface. SGDK already
# passes -Wall -Wextra and its own -Wno-unused-parameter, so this adds the
# promotion and nothing else.
#
# -Wno-builtin-declaration-mismatch IS THE PRICE OF THAT PROMOTION, and it is
# SGDK's warning rather than ours. Its memory.h declares
# `void memset(void *to, u8 value, u16 len)` and its string.h declares strlen,
# strnlen and strcmp with 16-bit lengths -- deliberately, because that is what
# is fast on a 68000 -- and GCC warns that each disagrees with the builtin it
# knows. Three warnings in headers this template cannot edit would be three
# errors under -Werror and no build at all. Narrowed to the one warning class
# rather than dropped, so a mismatch in OUR code still fails.
#
# No -ffast-math and no -fno-strict-aliasing: SGDK chooses -O3 with LTO and the
# shared logic's determinism is the point of it -- runs are reproducible
# because the game uses its own integer hash and its own sqrt approximation
# rather than rand().
#
# NOTHING IS ADDED TO THE LINK, which took a detour to establish. SGDK's
# libmd has no snprintf, vsnprintf or strncmp, and adding -lc to pick them up
# -- LIBGCC is a plain `:=` in common.mk and so the one overridable hook --
# resolves them and then fails with ten undefined references of newlib's own,
# for sbrk, write, _exit and seven more. source/rf_format.c carries the whole
# story and the three functions.
#---------------------------------------------------------------------------------
# -include source/rf_prelude.h forces <stdint.h> to the top of every C file,
# which is what lets SGDK's types.h stand aside instead of colliding with
# newlib's. The header carries the whole explanation, including why it is a
# file with an __ASSEMBLER__ guard rather than `-include stdint.h` -- the
# short version is that EXTRA_FLAGS reaches the assembler too, and SGDK's
# boot code is assembled with the C preprocessor.
#
# The path is relative to the compiler's working directory, which is this
# template's root, and deliberately NOT found through an -I: putting source/
# on the include path is the mistake described in the staging note above.
# ---------------------------------------------------------------------------
GEN_FLAGS   := -Werror -Wno-builtin-declaration-mismatch \
               -include source/rf_prelude.h -I$(COMMON)

GEN_ARGS     = -f $(GDK)/makefile.gen \
               SRC=$(SRC_ROOT) \
               EXTRA_FLAGS="$(GEN_FLAGS)"

.PHONY: all stage clean

all: $(TARGET).gen

#---------------------------------------------------------------------------------
# STAGED IN A RECIPE, NOT AT PARSE TIME, which is the opposite of what
# templates-gba does and is correct for the same reason.
#
# That Makefile has to stage while make is still READING it, because its own
# $(wildcard) over the staging directory runs on that pass. Here the wildcards
# that matter are makefile.gen's, and makefile.gen is read by the SUB-MAKE
# below -- which starts after this recipe has finished. Staging at parse time
# would work and would also run on `make clean`.
#
# cmp-then-copy rather than a plain cp so an unchanged file keeps its mtime and
# does not force a rebuild of everything downstream of it every single run.
#
# The result is CHECKED, including the one failure that has no other symptom: a
# config.h that reached the staging directory. `set -e` plus the final `test !
# -e` is what turns that into a failed build instead of a 612x404 arena.
#---------------------------------------------------------------------------------
stage:
	@set -e; \
	mkdir -p $(STAGE) $(BOOT); \
	for b in $(STAGE_TD); do \
	    for ext in c h; do \
	        cmp -s $(GAMEPLAY)/$$b.$$ext $(STAGE)/$$b.$$ext \
	          || cp $(GAMEPLAY)/$$b.$$ext $(STAGE)/$$b.$$ext; \
	    done; \
	done; \
	for b in $(STAGE_COMMON); do \
	    cmp -s $(COMMON)/$$b.c $(STAGE)/$$b.c || cp $(COMMON)/$$b.c $(STAGE)/$$b.c; \
	done; \
	for b in $(STAGE_HDR); do \
	    test -f $(GAMEPLAY)/$$b.h \
	      || { echo "FATAL: $(GAMEPLAY)/$$b.h is missing." >&2; exit 1; }; \
	    cmp -s $(GAMEPLAY)/$$b.h $(STAGE)/$$b.h \
	      || cp $(GAMEPLAY)/$$b.h $(STAGE)/$$b.h; \
	done; \
	for f in source/*.c source/*.h; do \
	    base=$$(basename $$f); \
	    if [ "$$base" = rom_head.c ]; then continue; fi; \
	    cmp -s $$f $(STAGE)/$$base || cp $$f $(STAGE)/$$base; \
	done; \
	cmp -s source/rom_head.c $(BOOT)/rom_head.c \
	  || cp source/rom_head.c $(BOOT)/rom_head.c; \
	printf '#define RF_ROM_TITLE "%s"\n' '$(ROM_TITLE)' > $(BOOT)/.title.tmp; \
	cmp -s $(BOOT)/.title.tmp $(BOOT)/rf_rom_title.h \
	  || cp $(BOOT)/.title.tmp $(BOOT)/rf_rom_title.h; \
	rm -f $(BOOT)/.title.tmp; \
	test ! -e $(SRC_ROOT)/config.h \
	  || { echo "FATAL: a config.h is sitting in $(SRC_ROOT), which IS on the" >&2; \
	       echo "       include path -- SGDK's inc/ext headers would find it" >&2; \
	       echo "       instead of their own. It belongs in $(STAGE)." >&2; exit 1; }; \
	cmp -s source/config.h $(STAGE)/config.h \
	  || { echo "FATAL: $(STAGE)/config.h is not this template's config.h." >&2; \
	       echo "       The shared logic would compile against the wrong" >&2; \
	       echo "       screen size; see the staging note in this Makefile." >&2; exit 1; }; \
	for b in $(STAGE_HDR); do \
	    cmp -s $(GAMEPLAY)/$$b.h $(STAGE)/$$b.h \
	      || { echo "FATAL: $(STAGE)/$$b.h is not the shared one. The staged" >&2; \
	           echo "       config.h includes it by name from this directory," >&2; \
	           echo "       so a stale copy would silently win." >&2; exit 1; }; \
	done; \
	test -s $(STAGE)/arena.c \
	  || { echo "FATAL: staging copied no shared sources into $(STAGE)." >&2; exit 1; }; \
	test -s $(STAGE)/main.c \
	  || { echo "FATAL: this template's own sources did not reach $(STAGE)." >&2; exit 1; }

#---------------------------------------------------------------------------------
# `release` is SGDK's own goal and it is the one to use: makefile.gen declares
# `release: padROM`, so a release build ends by padding the ROM to a 128 KiB
# boundary and writing the header checksum. Asking for $(OUT_DIR)/rom.bin
# directly would skip both -- and would also leave CFLAGS unset, because
# makefile.gen defines them per-goal.
#
# The ROM then keeps the GAME'S OWN NAME, like the GBA's and unlike the PSP's
# fixed EBOOT.PBP: a flashcart presents a directory of ROMs and the player
# picks one by name.
#---------------------------------------------------------------------------------
$(TARGET).gen: stage
	$(MAKE) $(GEN_ARGS) release
	cp $(OUT_DIR)/rom.bin $@

clean:
	@echo clean ...
	@rm -fr $(BUILD) $(OUT_DIR) $(TARGET).gen
