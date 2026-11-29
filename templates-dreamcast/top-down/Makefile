#---------------------------------------------------------------------------------
# Template Makefile — KallistiOS. Sega Dreamcast.
#
# The same game as templates/top-down, which is devkitPPC/libogc for the Wii
# and the GameCube. Nothing is shared between the two build systems; the game
# logic IS shared, and the staging block below is what makes that safe.
#
# Requires KallistiOS with its environ.sh SOURCED, which is the one thing that
# makes this target's build command different from every other console's:
# `kos-cc` lives in $(KOS_BASE)/utils/build_wrappers and only reaches PATH
# through that script, and KOS_CFLAGS is computed there rather than written
# down anywhere. toolchain/build.sh's dreamcast arm sources it and then runs
# make; a bare `make` in this directory will fail on `kos-cc: not found`,
# which is the error to recognise rather than debug.
#---------------------------------------------------------------------------------
ifeq ($(strip $(KOS_BASE)),)
$(error KOS_BASE is not set. KallistiOS lives under it and supplies both the \
compiler wrappers and the link rules. The build box sets \
KOS_BASE=/opt/toolchains/dc/kos; run this through \
./toolchain/build.sh --target dreamcast rather than by hand.)
endif

#---------------------------------------------------------------------------------
# WHICH CONSOLE. One value, and an $(error) rather than a fallback.
#
# KallistiOS also targets the NAOMI arcade boards, so this is not a
# single-console SDK -- and `--target naomi` would build a perfectly good
# binary and report success for hardware nobody asked for. The $(error) is the
# real gate, because it is what a bare `make` hits too.
#---------------------------------------------------------------------------------
RETROFORGE_TARGET ?= dreamcast

ifneq ($(strip $(RETROFORGE_TARGET)),dreamcast)
$(error RETROFORGE_TARGET must be dreamcast for this template, got "$(RETROFORGE_TARGET)")
endif

export RETROFORGE_TARGET

#---------------------------------------------------------------------------------
# TARGET must stay a `:=` assignment on one line with no trailing comment:
# forge/scaffold.js rewrites it with /^(TARGET\s*:=\s*)\S+$/m when it renames a
# forged game, and anything else on the line makes that substitution miss.
#---------------------------------------------------------------------------------
TARGET      := top-down
BUILD_DIR   := build

# Where the shared tree is, from wherever this template happens to sit:
#
#     templates-dreamcast/top-down/ -> ../../templates
#     games/<slug>/                 -> ../../templates
#
# Both are listed and the first that exists wins -- a template has to keep
# building after forge/cli.js copies it into games/<slug>/.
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
../../templates and ../templates. A game has to sit in \
templates-dreamcast/<name>/ or games/<name>/ for the shared layer to resolve.)
endif

#---------------------------------------------------------------------------------
# THE STAGING BLOCK, AND WHY A -I PATH CANNOT DO ITS JOB
#
# The shared logic is console-free C99 and is COMPILED from templates/, not
# copied here. But those files say `#include "config.h"`, and a quoted
# #include is resolved against the directory of the INCLUDING FILE before any
# -I is consulted -- and templates/top-down/source/ contains the Wii's
# config.h. No include-path ordering can prefer ours.
#
# So the shared sources are COPIED into $(STAGE), which holds no config.h, and
# with no sibling to find the only config.h reachable is this template's
# through -Isource.
#
# THE PROOF THAT IT WORKED IS DIFFERENT ON THIS CONSOLE, AND THAT IS THE ONE
# THING TO READ BEFORE EDITING ANY OF THIS. Every other tree's
# source/config_check.c asserts values that DIFFER from the Wii's, so a
# broken staging fails the build. A Dreamcast screen is 640x480 and SO IS A
# WII'S -- every number in this tree's config.h is the Wii's unchanged, so
# those assertions would pass either way. The guard does not weaken here, it
# stops existing. source/config_check.c therefore requires a MARKER macro
# that no other config.h defines; see the long notes in both files.
#
# config.h is deliberately NOT staged. Staging it would reintroduce the bug
# this block exists to prevent.
#---------------------------------------------------------------------------------
STAGE       := $(BUILD_DIR)/shared

# The six that see config.h: both halves, because a staged .c including
# "arena.h" must find a staged arena.h -- an arena.h left behind in
# templates/top-down/source/ would resolve ITS "config.h" against its own
# directory and we would be back where we started.
STAGE_TD    := arena stages enemy input run spawn

# The five console-free sources from templates/common. Headers are not staged:
# they are reached with -I$(COMMON) and none of them includes config.h. An
# explicit list rather than $(wildcard $(COMMON)/*.c), which would also
# collect text.c, controls.c, sound.c and art.c -- four files that need GRRLIB
# and libogc and cannot compile here.
STAGE_COMMON := collide sprite game_state font8x8 hiscore

# HEADER-ONLY, AND IT NEEDS ITS OWN LIST because STAGE_TD names a .c AND a .h
# for every entry -- theme.h has no .c.
#
# Prompt 46 moved the 56 constants that do not change when the screen does --
# the title, the run length, frame counts, ratios, scores and every colour --
# out of all eight config.h files into templates/top-down/source/theme.h, so a
# reskin written once reaches every console the creator picked.
#
# Staging it is NOT an exception to the config.h rule above, it is the same
# rule: a staged directory holds exactly the files that are identical on every
# console. config.h exists to differ; theme.h exists not to. And staging is how
# it resolves -- source/config.h does `#include "theme.h"`, which is searched in
# source/ first (not there) and then the -I list, where $(STAGE) is. A copy left
# in source/ would work here and defeat the point: a forged game's own
# source/theme.h must be the one that wins, by sitting in the including file's
# own directory.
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

STAGED_SRC  := $(addprefix $(STAGE)/,$(addsuffix .c,$(STAGE_TD))) \
               $(addprefix $(STAGE)/,$(addsuffix .c,$(STAGE_COMMON)))
OWN_SRC     := $(wildcard source/*.c)

SRC         := $(OWN_SRC) $(STAGED_SRC)
OBJS        := $(SRC:%.c=$(BUILD_DIR)/%.o)

#---------------------------------------------------------------------------------
# -Werror, unlike KallistiOS's own flags, and for the reason templates-ps1
# gives: this code is being compiled for a new architecture, and a sloppy
# conversion that powerpc-eabi tolerated is exactly what would surface.
# -Wno-unused-parameter because the shim signatures take arguments this
# console has nothing to do with.
#
# CFLAGS and not KOS_CFLAGS: `kos-cc` adds KOS_CFLAGS itself, and overwriting
# that variable would drop every -I KallistiOS needs for its own headers.
# These are the flags on TOP of the SDK's.
#
# No -ffast-math. The shared logic's determinism is the point of it -- runs
# are reproducible because the game uses its own integer hash and its own sqrt
# approximation rather than rand() -- and relaxing float semantics on a
# machine that HAS an FPU buys nothing while putting that at risk.
#---------------------------------------------------------------------------------
CFLAGS      += -Isource -I$(STAGE) -I$(COMMON) \
               -Wall -Wextra -Werror -Wno-unused-parameter

.PHONY: all stage clean

#---------------------------------------------------------------------------------
# TWO ARTIFACTS, AND BOTH ARE WANTED.
#
#   $(TARGET).elf    what every Dreamcast EMULATOR loads directly, and what
#                    scripts/check-dreamcast.py parses. An SH-4 ELF linked at
#                    0x8c010000.
#   1ST_READ.BIN     what a real console executes from a disc: the ELF
#                    flattened and then SCRAMBLED, which is two tools rather
#                    than the one every tutorial names -- see the rule below.
#
# So the ELF is the thing a gate can run and the BIN is the thing a person
# burns, and shipping only one of them would make either the emulator or the
# hardware path impossible. scripts/package-sd.sh puts both in the zip.
#---------------------------------------------------------------------------------
all: $(TARGET).elf 1ST_READ.BIN

#---------------------------------------------------------------------------------
# STAGED IN A RECIPE WITH AN ORDER-ONLY DEPENDENCY, so every object waits for
# the copy without re-copying once per object.
#
# cmp-then-copy rather than a plain cp so an unchanged file keeps its mtime
# and does not force a rebuild of everything downstream of it every run.
#
# The result is CHECKED, including the one failure that has no other symptom:
# a config.h that reached the staging directory.
#---------------------------------------------------------------------------------
stage:
	@set -e; \
	mkdir -p $(STAGE); \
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
	test ! -e $(STAGE)/config.h \
	  || { echo "FATAL: a config.h reached $(STAGE); the shared logic would" >&2; \
	       echo "       compile against the wrong console's constants." >&2; exit 1; }; \
	test -s $(STAGE)/arena.c \
	  || { echo "FATAL: staging copied nothing into $(STAGE)." >&2; exit 1; }

$(OBJS): | stage

#---------------------------------------------------------------------------------
# Our own compile rule rather than the one in $(KOS_BASE)/Makefile.rules.
#
# That file's `%.o: %.c` rule writes the object BESIDE the source, which for
# this tree would scatter .o files through source/ and build/shared/ and leave
# them untracked in the repository -- `.gitignore` covers build/ and nothing
# else. This rule puts every object under $(BUILD_DIR), so `clean` is one
# `rm -rf` and a half-finished build leaves nothing behind.
#
# `kos-cc` is the wrapper, not sh-elf-gcc: it supplies KOS_CFLAGS, the
# -nostdlib/-nostartfiles specs and the include paths. It is on PATH only
# because environ.sh put it there -- see the header.
#---------------------------------------------------------------------------------
$(BUILD_DIR)/%.o: %.c
	@mkdir -p $(dir $@)
	kos-cc $(CFLAGS) -MMD -MP -c $< -o $@

#---------------------------------------------------------------------------------
# kos-cc for the link too, which is what supplies KOS_START (the startup
# object), the linker script and -lkallisti. Calling sh-elf-gcc directly here
# would produce an ELF with no entry point and no C library.
#
# -lm, WHICH templates-gba AND templates-nds DELIBERATELY DO NOT LINK -- and
# the difference is the FPU rather than a change of mind.
#
# Those two consoles have none, so pulling in a maths library would mean
# soft-float routines for every call; their draw.c carries an integer isqrt
# precisely to avoid it, and the shared logic avoids math.h on every console
# for the same reason. An SH-4 HAS an FPU, so libm here is real instructions.
#
# And one call has no integer substitute: pad.c converts the analogue stick to
# the shared polar form with atan2f. draw.c's __builtin_sqrtf also lowers to a
# libm call rather than an fsqrt instruction at this optimisation level.
# Without -lm the link fails on exactly three symbols:
#
#     undefined reference to `_atan2f'
#     undefined reference to `_sqrtf'   (draw.c, and pad.c)
#
# After the objects, not before: ld resolves left to right.
#---------------------------------------------------------------------------------
$(TARGET).elf: $(OBJS)
	kos-cc -o $@ $(OBJS) -lm

#---------------------------------------------------------------------------------
# The scrambled binary a real console runs, in TWO steps -- and the tool that
# would have done it in one is not there.
#
# Every Dreamcast tutorial reaches for `elf2bin`, and
# $(KOS_BASE)/utils/Makefile's SUBDIRS does not list it, so a default
# KallistiOS build does not produce it. `scramble` IS in that list. So this
# does what elf2bin would have done, with the two tools that exist:
#
#   objcopy -O binary   flattens the ELF to the raw image for 0x8c010000
#   scramble            applies the Dreamcast's binary scrambling, which the
#                       IP.BIN bootstrap on a disc expects
#
# BOTH STEPS, OR NEITHER WORKS. An unscrambled file under the right name does
# not boot on hardware, and a scrambled file that was never flattened is an
# ELF header the bootstrap cannot read. The name is not a choice either: the
# bootstrap looks for that literal filename, in capitals, in the root of the
# disc -- the same way a PSP's firmware looks for EBOOT.PBP.
#
# -R .stack keeps the uninitialised stack section out of the image, which
# would otherwise pad the file with a megabyte of nothing.
#---------------------------------------------------------------------------------
1ST_READ.BIN: $(TARGET).elf
	sh-elf-objcopy -R .stack -O binary $< $(BUILD_DIR)/$(TARGET).bin
	scramble $(BUILD_DIR)/$(TARGET).bin $@

clean:
	@echo clean ...
	@rm -rf $(BUILD_DIR) $(TARGET).elf 1ST_READ.BIN

-include $(wildcard $(BUILD_DIR)/*.d) $(wildcard $(BUILD_DIR)/*/*.d) \
         $(wildcard $(BUILD_DIR)/*/*/*.d)
