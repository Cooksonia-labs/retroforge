#---------------------------------------------------------------------------------
# Template Makefile — libdragon. Nintendo 64.
#
# The same game as templates/top-down, which is devkitPPC/libogc for the Wii
# and the GameCube. Nothing is shared between the two build systems; the game
# logic IS shared, and the staging block below is what makes that safe.
#
# Requires libdragon; toolchain/Dockerfile.n64 asserts every piece of it.
# toolchain/build.sh --target n64 is the only supported way to run this, so a
# build is identical on a laptop and in CI.
#---------------------------------------------------------------------------------
ifeq ($(strip $(N64_INST)),)
$(error N64_INST is not set. libdragon's n64.mk lives under it and supplies the \
rule that turns an ELF into a .z64. The build box sets N64_INST=/opt/libdragon; \
run this through ./toolchain/build.sh --target n64 rather than by hand.)
endif

#---------------------------------------------------------------------------------
# WHICH CONSOLE. One value, and an $(error) rather than a fallback.
#
# libdragon serves only the N64, so this accepts exactly one value -- but it
# still CHECKS, for the reason templates-gba's Makefile gives: `--target n64dd`
# would otherwise build a perfectly good cartridge and report success for a
# console nobody asked for.
#---------------------------------------------------------------------------------
RETROFORGE_TARGET ?= n64

ifneq ($(strip $(RETROFORGE_TARGET)),n64)
$(error RETROFORGE_TARGET must be n64 for this template, got "$(RETROFORGE_TARGET)")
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
#     templates-n64/top-down/  -> ../../templates
#     games/<slug>/            -> ../../templates
#
# Both are listed and the first that exists wins -- a template has to keep
# building after forge/cli.js copies it into games/<slug>/.
SHARED      := $(firstword $(wildcard ../../templates ../templates))
COMMON      := $(SHARED)/common

ifeq ($(strip $(SHARED)),)
$(error Cannot find the shared template tree from $(CURDIR) -- looked for \
../../templates and ../templates. A game has to sit in templates-n64/<name>/ \
or games/<name>/ for the shared layer to resolve.)
endif

#---------------------------------------------------------------------------------
# THE STAGING BLOCK, AND WHY A -I PATH CANNOT DO ITS JOB
#
# The shared logic is console-free C99 and is COMPILED from templates/, not
# copied here. But those files say `#include "config.h"`, and this console
# needs the 320x240 config.h in source/ rather than the 640x480 one in
# templates/. The obvious mechanism -- put source/ ahead of the shared tree on
# the include path -- CANNOT WORK: a quoted #include is resolved against the
# directory of the INCLUDING FILE before any -I is consulted, and
# templates/top-down/source/ contains config.h. There is no warning: the build
# would succeed and draw a 612x404 arena on a 320x240 screen.
#
# So the shared sources are COPIED into $(STAGE), which holds no config.h, and
# with no sibling to find the only config.h reachable is this template's
# through -Isource. source/config_check.c is the proof it worked.
#
# THIS TREE USES THE GBA'S ARRANGEMENT AND NOT THE MEGA DRIVE'S. That port had
# to invert it -- source/ on no include path, config.h staged beside the
# sources -- because SGDK ships a config.h of its own and one of its headers
# reaches for it from a subdirectory. libdragon ships no config.h, checked
# with `ls $(N64_INST)/include`, so the straightforward arrangement is safe
# here.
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

STAGED_SRC  := $(addprefix $(STAGE)/,$(addsuffix .c,$(STAGE_TD))) \
               $(addprefix $(STAGE)/,$(addsuffix .c,$(STAGE_COMMON)))
OWN_SRC     := $(wildcard source/*.c)

SRC         := $(OWN_SRC) $(STAGED_SRC)
OBJS        := $(SRC:%.c=$(BUILD_DIR)/%.o)

include $(N64_INST)/include/n64.mk

#---------------------------------------------------------------------------------
# -Werror, unlike libdragon's own flags, and for the reason templates-ps1
# gives: this code is being compiled for a new architecture, and a sloppy
# conversion that powerpc-eabi tolerated is exactly what would surface.
# -Wno-unused-parameter because the shim signatures take arguments this
# console has nothing to do with.
#
# No -ffast-math: the shared logic's determinism is the point of it -- runs
# are reproducible because the game uses its own integer hash and its own sqrt
# approximation rather than rand() -- and relaxing float semantics on a
# machine that HAS an FPU buys nothing while putting that at risk.
#---------------------------------------------------------------------------------
N64_CFLAGS  += -Isource -I$(STAGE) -I$(COMMON) -Wall -Wextra -Werror \
               -Wno-unused-parameter

N64_ROM_TITLE = "Scrap Runner"

.PHONY: all stage clean

all: $(TARGET).z64

#---------------------------------------------------------------------------------
# STAGED IN A RECIPE WITH AN ORDER-ONLY DEPENDENCY, so every object waits for
# the copy without re-copying once per object.
#
# cmp-then-copy rather than a plain cp so an unchanged file keeps its mtime and
# does not force a rebuild of everything downstream of it every single run.
#
# The result is CHECKED, including the one failure that has no other symptom:
# a config.h that reached the staging directory.
#---------------------------------------------------------------------------------
stage:
	@set -e; \
	mkdir -p $(STAGE); \
	for b in $(STAGE_TD); do \
	    for ext in c h; do \
	        cmp -s $(SHARED)/top-down/source/$$b.$$ext $(STAGE)/$$b.$$ext \
	          || cp $(SHARED)/top-down/source/$$b.$$ext $(STAGE)/$$b.$$ext; \
	    done; \
	done; \
	for b in $(STAGE_COMMON); do \
	    cmp -s $(COMMON)/$$b.c $(STAGE)/$$b.c || cp $(COMMON)/$$b.c $(STAGE)/$$b.c; \
	done; \
	for b in $(STAGE_HDR); do \
	    test -f $(SHARED)/top-down/source/$$b.h \
	      || { echo "FATAL: $(SHARED)/top-down/source/$$b.h is missing." >&2; exit 1; }; \
	    cmp -s $(SHARED)/top-down/source/$$b.h $(STAGE)/$$b.h \
	      || cp $(SHARED)/top-down/source/$$b.h $(STAGE)/$$b.h; \
	done; \
	test ! -e $(STAGE)/config.h \
	  || { echo "FATAL: a config.h reached $(STAGE); the shared logic would" >&2; \
	       echo "       compile against the wrong screen size." >&2; exit 1; }; \
	test -s $(STAGE)/arena.c \
	  || { echo "FATAL: staging copied nothing into $(STAGE)." >&2; exit 1; }

$(OBJS): | stage

$(BUILD_DIR)/$(TARGET).elf: $(OBJS)

$(TARGET).z64: $(BUILD_DIR)/$(TARGET).elf

clean:
	@echo clean ...
	@rm -rf $(BUILD_DIR) $(TARGET).z64

-include $(wildcard $(BUILD_DIR)/*.d) $(wildcard $(BUILD_DIR)/*/*.d) \
         $(wildcard $(BUILD_DIR)/*/*/*.d)
