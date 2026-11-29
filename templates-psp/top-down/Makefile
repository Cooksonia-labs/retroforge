#---------------------------------------------------------------------------------
# Template Makefile — pspdev/PSPSDK. PlayStation Portable.
#
# The same game as templates/top-down, which is devkitPPC/libogc for the Wii
# and the GameCube. The game LOGIC is shared; the staging block below is what
# makes that safe.
#
# Requires pspdev with PSPSDK; toolchain/Dockerfile.psp asserts every piece of
# it. toolchain/build.sh --target psp is the only supported way to run this, so
# a build is identical on a laptop and in CI.
#---------------------------------------------------------------------------------
# := and not =, which matters for a reason outside this file.
#
# forge/scaffold.js renames a copied template by rewriting this line, and its
# pattern is /^(TARGET\s*:=\s*)\S+$/m -- the form every other template uses.
# With a plain `=` the rename is a NO-OP: it reports "found no Makefile TARGET
# to rewrite", the forged game keeps the template's name, and the EBOOT is
# built as top-down.elf inside somebody else's game directory.
TARGET := top-down

# What the PSP's own menu shows under the icon. mksfoex writes it into
# PARAM.SFO, which is a different string from config.h's GAME_TITLE -- that one
# is drawn by the game, this one is read by the firmware. Kept short because
# the XMB truncates.
PSP_EBOOT_TITLE = Scrap Runner

# ASKED FOR EXPLICITLY, and this is the line that is easy to leave out.
# build.mak's `all` is `$(EXTRA_TARGETS) $(FINAL_TARGET)`, so without this the
# build produces a plain ELF, exits 0, and leaves nothing a PSP can boot --
# and toolchain/build.sh then fails looking for an EBOOT.PBP that was never
# requested.
EXTRA_TARGETS = EBOOT.PBP

#---------------------------------------------------------------------------------
# WHICH CONSOLE. One value, and an $(error) rather than a fallback.
#
# PSPSDK serves one console, so this accepts exactly one value -- but it still
# CHECKS, for the reason the devkitPPC templates give: a typo like
# `--target playstation` would otherwise build a perfectly good PSP EBOOT and
# report success for a console nobody asked for. The Makefile's $(error) is the
# real gate, because it is what a bare `make` hits too.
#---------------------------------------------------------------------------------
RETROFORGE_TARGET ?= psp

ifneq ($(strip $(RETROFORGE_TARGET)),psp)
$(error RETROFORGE_TARGET must be psp for this template, got "$(RETROFORGE_TARGET)")
endif

#---------------------------------------------------------------------------------
# Where the shared tree is, from wherever this template happens to sit:
#
#     templates-psp/top-down/  -> ../../templates
#     games/<slug>/            -> ../../templates
#
# Both are listed and the first that exists wins, the same
# $(firstword $(wildcard ...)) the other three templates use and for the same
# reason: a template has to keep building after forge/cli.js copies it into
# games/<slug>/.
#---------------------------------------------------------------------------------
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
../../templates and ../templates. A game has to sit in templates-psp/<name>/ \
or games/<name>/ for the shared layer to resolve.)
endif

#---------------------------------------------------------------------------------
# THE STAGING BLOCK, AND WHY AN -I PATH CANNOT DO ITS JOB
#
# The shared logic -- the stage curve, the five behaviours, the spawn placer,
# the scoring, the collision maths -- is console-free C99 and is COMPILED from
# templates/, not copied here. forge/lineage.js puts the reason best: "Two
# copies of a fact drift."
#
# But those files say `#include "config.h"`, and this console needs the 480x272
# config.h in source/ rather than the 640x480 one in templates/. The obvious
# mechanism -- put source/ ahead of the shared tree on the include path --
# CANNOT WORK. A quoted #include is resolved against the directory of the
# INCLUDING FILE before any -I is consulted, and templates/top-down/source/
# contains config.h. Measured, in this repo, both ways round and with -iquote:
# the Wii config.h wins every time, with no warning. The build would succeed
# and draw a 612x404 arena on a 480x272 screen.
#
# So the shared sources are COPIED into $(STAGE), which holds no config.h, and
# with no sibling to find the only config.h reachable is this template's.
# source/config_check.c is the proof it worked -- it static-asserts PSP values
# THROUGH the shared headers, so a broken staging fails the build loudly.
#
# BOTH HALVES ARE STAGED, .c and .h. A staged arena.c including "arena.h" must
# find a staged arena.h: one left behind in templates/top-down/source/ would
# resolve ITS "config.h" against its own directory and we would be back where
# we started.
#
# config.h is deliberately NOT in the list. Adding it would reintroduce the
# whole bug.
#
# theme.h IS staged, and that is the same rule rather than an exception to it.
# Prompt 46 moved the 56 constants that do not change when the screen does --
# the title, the run length, frame counts, ratios, scores and every colour --
# out of all eight config.h files and into templates/top-down/source/theme.h,
# so a reskin written once reaches every console the creator picked. A staged
# directory holds exactly the files that are identical everywhere; config.h
# exists to DIFFER per console, theme.h exists NOT to.
#
# Staging is also how it resolves. source/config.h does `#include "theme.h"`,
# which is searched in source/ first -- not there -- and then the -I list,
# where $(STAGE) is. Keeping a copy in source/ would work here and defeat the
# point: a forged game's own source/theme.h has to be the one that wins, and
# it wins by sitting in the including file's own directory.
#
# It needs its own list because STAGE_BASE names a .c AND a .h for every entry
# and theme.h has no .c.
#---------------------------------------------------------------------------------
STAGE := build/shared
STAGE_BASE := arena stages enemy input run spawn
STAGE_HDR_ONLY := theme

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

STAGE_C := $(addprefix $(STAGE)/,$(addsuffix .c,$(STAGE_BASE)))
STAGE_H := $(addprefix $(STAGE)/,$(addsuffix .h,$(STAGE_BASE) $(STAGE_HDR_ONLY)))

# templates/common is staged too, into a SEPARATE directory, and for a
# different reason: it holds no config.h at all, so there is nothing to isolate
# it from. Two reasons it is copied anyway.
#
# FIRST, WRITABILITY. toolchain/build.sh mounts the repository root READ-ONLY
# and only the game directory writable, so an object compiled beside its source
# in templates/common/ cannot be created at all -- the build dies on a
# permission error inside somebody else's tree.
#
# SECOND, an exact list. The directory also holds text.c, controls.c, sound.c
# and art.c, which need GRRLIB and libogc; a wildcard would collect all nine
# and fail to compile four.
#
# A separate directory rather than one shared staging dir, so the two pattern
# rules below can never be ambiguous about which tree a basename came from.
COMMON_STAGE := build/common
COMMON_BASE := collide sprite game_state font8x8 hiscore

COMMON_C := $(addprefix $(COMMON_STAGE)/,$(addsuffix .c,$(COMMON_BASE)))

#---------------------------------------------------------------------------------
# OBJS is an explicit list, which is PSPSDK's convention and not devkitPro's.
#
# The devkitPPC templates wildcard a set of SOURCE DIRECTORIES and let a
# recursive make find everything in them. build.mak takes objects instead, so
# every file is named here -- which is more typing and one less way to pick up
# a source nobody meant to compile.
#---------------------------------------------------------------------------------
OBJS = source/main.o \
       source/gfx.o \
       source/draw.o \
       source/text.o \
       source/hud.o \
       source/pad.o \
       source/config_check.o \
       $(STAGE_C:.c=.o) \
       $(COMMON_C:.c=.o)

#---------------------------------------------------------------------------------
# source first so this template's own headers win, then the staged tree, then
# templates/common for the headers that were not staged.
#
# templates/top-down/source IS DELIBERATELY ABSENT. Putting it here would let a
# shared header be found in its original directory, next to the Wii config.h,
# and the staging above would be decoration.
#---------------------------------------------------------------------------------
INCDIR = source $(STAGE) $(COMMON)

# -Wextra -Werror, unlike the devkitPPC templates' bare -Wall, and for the
# reason templates-ps1 gives: this code is being compiled for a new
# architecture, and a sloppy conversion that powerpc-eabi tolerated is exactly
# what would surface. -Wno-unused-parameter because the shim signatures take
# arguments this console has nothing to do with.
#
# -G0 is PSPSDK's own requirement: it disables the MIPS small-data area, which
# the PSP's loader does not relocate. Without it a build links and then
# misbehaves at runtime in ways that look like memory corruption.
CFLAGS = -O2 -G0 -Wall -Wextra -Werror -Wno-unused-parameter
CXXFLAGS = $(CFLAGS) -fno-exceptions -fno-rtti
ASFLAGS = $(CFLAGS)

# -lpspgu, and NOT -lm.
#
# build.mak links a default set that covers the kernel, the display and the
# controller, but the GU is its own library and is not in it -- so an empty
# LIBS compiles every file and then fails the link with a wall of
# `undefined reference to sceGuInit`, which reads like a broken SDK rather than
# a missing line here.
#
# -lm stays out: the shared logic calls nothing from math.h -- enemy.c carries
# its own sqrt approximation and draw.c its own integer one, precisely so the
# game needs no libm on any console -- and linking one in would invite its use.
LIBS = -lpspgu

PSPSDK = $(shell psp-config --pspsdk-path)
include $(PSPSDK)/lib/build.mak

#---------------------------------------------------------------------------------
# The staging rules, after the include so build.mak's own rules are in place
# first.
#
# .PRECIOUS IS LOAD-BEARING, AND ITS ABSENCE IS A SILENT FAILURE. Files made by
# a pattern rule are "intermediates": make deletes them when it is done and --
# the part that bites -- will not rebuild a MISSING intermediate when the thing
# that consumed it still looks up to date. The result is a first build that
# works, a staged tree that is then removed, and a second build that compiles
# nothing and reports success over stale objects.
#
# cmp-then-copy rather than a plain cp, so re-staging an unchanged source does
# not retouch it and force a rebuild of everything downstream every run.
#---------------------------------------------------------------------------------
.PRECIOUS: $(STAGE)/%.c $(STAGE)/%.h $(COMMON_STAGE)/%.c

$(STAGE) $(COMMON_STAGE):
	@mkdir -p $@

$(STAGE)/%.c: $(GAMEPLAY)/%.c | $(STAGE)
	@cmp -s $< $@ 2>/dev/null || cp $< $@

$(STAGE)/%.h: $(GAMEPLAY)/%.h | $(STAGE)
	@cmp -s $< $@ 2>/dev/null || cp $< $@

$(COMMON_STAGE)/%.c: $(COMMON)/%.c | $(COMMON_STAGE)
	@cmp -s $< $@ 2>/dev/null || cp $< $@

# The staged HEADERS are a real prerequisite of every object, not an order-only
# one: without them the first build cannot find arena.h, and with them
# order-only an edit to a shared header would re-stage nothing and the build
# would compile against the previous copy.
$(OBJS): $(STAGE_H)
