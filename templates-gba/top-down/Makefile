#---------------------------------------------------------------------------------
# Template Makefile — devkitARM/libtonc. Game Boy Advance.
#
# The same game as templates/top-down, which is devkitPPC/libogc for the Wii
# and the GameCube. Nothing is shared between the two build systems; the game
# logic IS shared, and the staging block below is what makes that safe.
#
# Requires devkitPro with the gba-dev group; toolchain/Dockerfile.gba asserts
# every piece of it. toolchain/build.sh --target gba is the only supported way
# to run this, so a build is identical on a laptop and in CI.
#---------------------------------------------------------------------------------
.SUFFIXES:
#---------------------------------------------------------------------------------
ifeq ($(strip $(DEVKITARM)),)
$(error "Please set DEVKITARM in your environment. export DEVKITARM=<path to>devkitARM")
endif

include $(DEVKITARM)/gba_rules

#---------------------------------------------------------------------------------
# WHICH CONSOLE. One value, and an $(error) rather than a fallback.
#
# The devkitPPC templates take RETROFORGE_TARGET=wii|gc because one toolchain
# serves two consoles there. devkitARM serves only the GBA here, so this
# accepts exactly one value -- but it still CHECKS, for the reason that file
# gives: `--target gameboy` would otherwise build a perfectly good GBA ROM and
# report success for a console nobody asked for. The Makefile's $(error) is the
# real gate, because it is what a bare `make` hits too.
#---------------------------------------------------------------------------------
RETROFORGE_TARGET ?= gba

ifneq ($(strip $(RETROFORGE_TARGET)),gba)
$(error RETROFORGE_TARGET must be gba for this template, got "$(RETROFORGE_TARGET)")
endif

export RETROFORGE_TARGET

#---------------------------------------------------------------------------------
TARGET      := top-down
BUILD       := build

# Where the shared tree is, from wherever this template happens to sit:
#
#     templates-gba/top-down/  -> ../../templates
#     games/<slug>/            -> ../../templates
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

#---------------------------------------------------------------------------------
# THE STAGING BLOCK, AND WHY A -I PATH CANNOT DO ITS JOB
#
# The shared logic -- the stage curve, the five behaviours, the spawn placer,
# the scoring, the collision maths -- is console-free C99 and is COMPILED from
# templates/, not copied here. forge/lineage.js puts the reason best: "Two
# copies of a fact drift."
#
# But those files say `#include "config.h"`, and this console needs the
# 240x160 config.h in source/ rather than the 640x480 one in templates/. The
# obvious mechanism -- put source/ ahead of the shared tree on the include
# path -- CANNOT WORK, and measuring it is the only way to find that out:
#
#     cc -Isource -Itemplates/top-down/source ...   -> the WII config.h
#     cc -Itemplates/top-down/source -Isource ...   -> the WII config.h
#     cc -iquote source ...                         -> the WII config.h
#
# A quoted #include is resolved against the directory of the INCLUDING FILE
# before any -I or -iquote is consulted, and templates/top-down/source/
# contains config.h. There is no warning in any of those three cases: the
# build would succeed and draw a 612x404 arena on a 240x160 screen.
#
# So the shared sources are COPIED into $(BUILD)/shared, which holds no
# config.h, and with no sibling to find the only config.h reachable is this
# template's. source/config_check.c is the proof it worked -- it static-asserts
# GBA values THROUGH the shared headers, so a broken staging fails the build
# loudly instead of quietly doubling the arena.
#
# Only the six top-down logic files need this. templates/common/ contains no
# config.h at all (verified, not assumed), so its five portable sources are
# staged for a different reason: the directory also holds text.c, controls.c,
# sound.c and art.c, which need GRRLIB and libogc. A $(wildcard $(COMMON)/*.c)
# like the Wii Makefile's would collect all nine and fail to compile four.
# Staging gives an exact list instead of a directory.
#
# config.h is deliberately NOT in either list. Adding it would reintroduce the
# whole bug.
#---------------------------------------------------------------------------------
STAGE       := $(BUILD)/shared

# The six that see config.h: both halves, because a staged .c including
# "arena.h" must find a staged arena.h -- an arena.h left behind in
# templates/top-down/source/ would resolve ITS "config.h" against its own
# directory and we would be back where we started.
STAGE_TD    := arena stages enemy input run spawn

# The five console-free sources from templates/common. Headers are not staged:
# they are reached with -I$(COMMON) and none of them includes config.h.
STAGE_COMMON := collide sprite game_state font8x8 hiscore

# HEADER-ONLY, AND IT NEEDS ITS OWN LIST because STAGE_TD stages a .c AND a
# .h for every name in it -- theme.h has no .c and the loop would fail on the
# missing file.
#
# theme.h is Prompt 46's: the 56 constants that do not change when the screen
# does -- the title, the run length, frame counts, ratios, scores and every
# colour -- which used to be copied into all eight config.h files. It lives
# once, in templates/top-down/source/, and this tree reads that copy.
#
# WHY STAGING IT IS WHAT MAKES IT RESOLVE. source/config.h does
# `#include "theme.h"`. A quoted include is searched in the INCLUDING file's
# own directory first -- source/ -- which does not have it; then the -I list
# below, where $(STAGE) does. Putting theme.h in source/ instead would work
# for this template and defeat the whole point: a forged game's own
# source/theme.h must be the one that wins, and it wins by being in the
# including file's directory.
#
# AND IT IS NOT config.h. The assertion further down still requires that no
# config.h reaches $(STAGE) -- that is the bug this staging block exists to
# prevent, and theme.h carries no screen size, no distance and no speed, so
# it cannot reintroduce it.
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
# options for code generation
#
# OUTSIDE the two-pass branch below, like the devkitPPC templates', and that
# placement is load-bearing: this Makefile re-invokes itself with -C $(BUILD),
# and it is the SECOND pass that compiles. A CFLAGS defined only on the first
# pass leaves devkitPro's base_rules %.o rule expanding to a bare
# `arm-none-eabi-gcc -c foo.c` with no flags and no -I at all -- which fails on
# the first #include of a staged header and looks exactly like a broken
# staging block.
#---------------------------------------------------------------------------------
# -mthumb -mthumb-interwork is devkitPro's own GBA default: THUMB code is half
# the size and the GBA's 16-bit cartridge bus makes smaller usually faster,
# while interwork lets the ARM-coded interrupt path call into it.
ARCH        := -mthumb -mthumb-interwork

# -Wextra -Werror, unlike the devkitPPC templates' bare -Wall, and for the
# reason templates-ps1 gives: this code is being compiled for a new
# architecture, and a sloppy conversion that powerpc-eabi tolerated is exactly
# what would surface. -Wno-unused-parameter because the shim signatures take
# arguments this console has nothing to do with.
#
# No -ffast-math, which the stock devkitPro GBA template does pass. The shared
# logic's determinism is the point of it -- runs are reproducible because the
# game uses its own integer hash and its own sqrt approximation rather than
# rand() -- and relaxing float semantics for a game with no FPU buys nothing
# while putting that reproducibility at risk.
CFLAGS      = -g -O2 -Wall -Wextra -Werror -Wno-unused-parameter \
              -mcpu=arm7tdmi -mtune=arm7tdmi -fomit-frame-pointer \
              $(ARCH) $(INCLUDE)
CXXFLAGS    = $(CFLAGS)

# gba_rules' %.elf rule supplies -specs=gba.specs itself, so it is not
# repeated here.
LDFLAGS     = -g $(ARCH) -Wl,-Map,$(notdir $@).map

#---------------------------------------------------------------------------------
# libraries to link with
#---------------------------------------------------------------------------------
# libtonc only. No -lm: the shared logic calls nothing from math.h -- enemy.c
# carries its own sqrtf approximation and its own oscillator precisely so the
# game needs no libm on any console -- and on a machine with no FPU, linking
# one in would be an invitation to start using it.
#
# gba_rules sets LIBGBA but says nothing about libtonc, so the path has to be
# named here; that is why its absence would surface as a missing tonc.h rather
# than as a missing package. toolchain/Dockerfile.gba asserts both the header
# and the archive, and links a real libtonc call, so the image cannot be
# missing it silently.
LIBTONC     := $(DEVKITPRO)/libtonc
LIBS        := -ltonc
LIBDIRS     := $(PORTLIBS) $(LIBTONC)

#---------------------------------------------------------------------------------
ifneq ($(BUILD),$(notdir $(CURDIR)))
#---------------------------------------------------------------------------------

# Checked on this pass only: the recursive $(MAKE) -C $(BUILD) below measures
# the relative wildcard from build/ and finds nothing there.
ifeq ($(strip $(SHARED)),)
$(error Cannot find the shared template tree from $(CURDIR) -- looked for \
../../templates and ../templates. A game has to sit in templates-gba/<name>/ \
or games/<name>/ for the shared layer to resolve.)
endif

#---------------------------------------------------------------------------------
# STAGED AT PARSE TIME, NOT IN A RECIPE, and that is load-bearing.
#
# SOURCES below is consumed by a $(wildcard) on this pass, which runs while
# make is still reading this file. A recipe -- even one attached to $(BUILD) --
# runs afterwards, so on a CLEAN build the wildcard would find an empty
# staging directory, OFILES would omit every shared object, and the link would
# fail on undefined references to the whole game. It would then succeed on a
# second `make`, which is the worst shape a build bug can take.
#
# cmp-then-copy rather than a plain cp so an unchanged file keeps its mtime and
# does not force a rebuild of everything downstream of it every single run.
#
# The result is CHECKED. A $(shell) whose command failed would otherwise leave
# an empty directory and surface as a confusing link error several minutes
# later, which is the silent-zero shape every other guard in this repo is
# written to avoid.
#---------------------------------------------------------------------------------
STAGE_RESULT := $(shell \
    set -e; \
    mkdir -p $(STAGE); \
    for b in $(STAGE_TD); do \
        for ext in c h; do \
            s=$(GAMEPLAY)/$$b.$$ext; \
            d=$(STAGE)/$$b.$$ext; \
            cmp -s $$s $$d 2>/dev/null || cp $$s $$d; \
        done; \
    done; \
    for b in $(STAGE_COMMON); do \
        s=$(COMMON)/$$b.c; \
        d=$(STAGE)/$$b.c; \
        cmp -s $$s $$d 2>/dev/null || cp $$s $$d; \
    done; \
    for b in $(STAGE_HDR); do \
        s=$(GAMEPLAY)/$$b.h; \
        d=$(STAGE)/$$b.h; \
        test -f $$s; \
        cmp -s $$s $$d 2>/dev/null || cp $$s $$d; \
    done; \
    test ! -e $(STAGE)/config.h; \
    echo staged)

ifneq ($(STAGE_RESULT),staged)
$(error staging the shared sources into $(STAGE) failed: "$(STAGE_RESULT)" -- \
if this mentions config.h, a config.h reached the staging directory and the \
shared logic would compile against the wrong screen size; if it is EMPTY, a \
file in STAGE_TD, STAGE_COMMON or STAGE_HDR is missing from $(SHARED) -- \
check templates/top-down/source/theme.h exists)
endif

# source first so this template's own headers win, then the staged tree, then
# templates/common for the headers that were not staged.
#
# templates/top-down/source is DELIBERATELY ABSENT. Putting it here would let a
# shared header be found in its original directory, next to the Wii config.h,
# and the staging above would be decoration.
SOURCES     := source $(STAGE)
DATA        := data
INCLUDES    := source $(STAGE) $(COMMON)

export OUTPUT   := $(CURDIR)/$(TARGET)
export VPATH    := $(foreach dir,$(SOURCES),$(CURDIR)/$(dir)) \
                   $(foreach dir,$(DATA),$(CURDIR)/$(dir))
export DEPSDIR  := $(CURDIR)/$(BUILD)

CFILES      := $(foreach dir,$(SOURCES),$(notdir $(wildcard $(dir)/*.c)))
CPPFILES    := $(foreach dir,$(SOURCES),$(notdir $(wildcard $(dir)/*.cpp)))
sFILES      := $(foreach dir,$(SOURCES),$(notdir $(wildcard $(dir)/*.s)))
SFILES      := $(foreach dir,$(SOURCES),$(notdir $(wildcard $(dir)/*.S)))
BINFILES    := $(foreach dir,$(DATA),$(notdir $(wildcard $(dir)/*.*)))

# The staging above is what makes this check meaningful: if it silently copied
# nothing, CFILES would hold only this template's own half-dozen files and the
# link would fail with a wall of undefined references. Counting them here says
# which half went missing.
ifeq ($(strip $(CFILES)),)
$(error No C sources found. SOURCES=$(SOURCES))
endif

ifeq ($(strip $(CPPFILES)),)
    export LD := $(CC)
else
    export LD := $(CXX)
endif

export OFILES_BIN     := $(addsuffix .o,$(BINFILES))
export OFILES_SOURCES := $(CPPFILES:.cpp=.o) $(CFILES:.c=.o) $(sFILES:.s=.o) $(SFILES:.S=.o)
export OFILES         := $(OFILES_BIN) $(OFILES_SOURCES)
export HFILES         := $(addsuffix .h,$(subst .,_,$(BINFILES)))

export INCLUDE  := $(foreach dir,$(INCLUDES),-I$(CURDIR)/$(dir)) \
                   $(foreach dir,$(LIBDIRS),-I$(dir)/include) \
                   -I$(CURDIR)/$(BUILD)

export LIBPATHS := $(foreach dir,$(LIBDIRS),-L$(dir)/lib)

.PHONY: $(BUILD) clean

#---------------------------------------------------------------------------------
$(BUILD):
	@[ -d $@ ] || mkdir -p $@
	@$(MAKE) --no-print-directory -C $(BUILD) -f $(CURDIR)/Makefile

#---------------------------------------------------------------------------------
clean:
	@echo clean ...
	@rm -fr $(BUILD) $(OUTPUT).elf $(OUTPUT).gba

#---------------------------------------------------------------------------------
else

DEPENDS := $(OFILES:.o=.d)

#---------------------------------------------------------------------------------
# main targets
#---------------------------------------------------------------------------------
# gba_rules turns the .elf into a .gba with objcopy and then runs
# `gbafix -t$(GAME_TITLE) -c$(GAME_CODE) -m$(MAKER_CODE)`, which is what writes
# the header complement check at 0xBD. GAME_TITLE defaults to the output name
# and gbafix truncates it to the twelve bytes the header has room for, so a
# long forged slug is shortened rather than rejected. scripts/check-gba.py
# recomputes that complement on every ROM, which is how the repo knows gbafix
# ran at all.
$(OUTPUT).gba: $(OUTPUT).elf
$(OUTPUT).elf: $(OFILES)

$(OFILES_SOURCES) : $(HFILES)

#---------------------------------------------------------------------------------
# Binary data, the same two rules the devkitPPC templates carry: devkitPro's
# base_rules has no generic binary rule, so every asset extension needs its own
# line or DATA collects the file and make stops with "No rule to make target".
#---------------------------------------------------------------------------------
%.bin.o %_bin.h : %.bin
	@echo $(notdir $<)
	@$(bin2o)

%.png.o %_png.h : %.png
	@echo $(notdir $<)
	@$(bin2o)

-include $(DEPENDS)

#---------------------------------------------------------------------------------
endif
#---------------------------------------------------------------------------------
