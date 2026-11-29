#---------------------------------------------------------------------------------
# Template Makefile — devkitPPC/libogc. Wii or GameCube, from one file.
#
# Requires devkitPro with both the wii-dev and gamecube-dev package groups; the
# toolchain image has both. Which console this builds for is RETROFORGE_TARGET
# below, and toolchain/build.sh sets it from its --target flag.
#---------------------------------------------------------------------------------
.SUFFIXES:
#---------------------------------------------------------------------------------
ifeq ($(strip $(DEVKITPPC)),)
$(error "Please set DEVKITPPC in your environment. export DEVKITPPC=<path to>devkitPPC")
endif

#---------------------------------------------------------------------------------
# WHICH CONSOLE. One codebase, two targets, decided here and nowhere else.
#
# A make COMMAND-LINE variable is what toolchain/build.sh passes
# (`make RETROFORGE_TARGET=gc`), and it has to be: the rules file arrives via
# `include`, which runs at PARSE time, so an answer supplied any later than
# this would be too late to pick one. A command-line override also reaches the
# recursive `$(MAKE) -C $(BUILD)` pass below on its own through MAKEFLAGS; the
# `export` is for the other case, so `RETROFORGE_TARGET=gc make` works from a
# shell too.
#
# The two rules files differ in four things, all of them inside the file:
# $(PORTLIBS), $(LIBOGC_LIB), $(MACHDEP) (-mrvl predefines HW_RVL, -mogc
# predefines HW_DOL -- that pair is what templates/common/controls.h switches
# on) and PATH. The elf2dol rule that turns the .elf into a .dol is identical
# in both, which is why one .dol and one checker serve both targets.
#
# An unrecognised value is an $(error) and NOT a fallback to Wii. A typo like
# `--target gamecube` would otherwise build a perfectly good Wii game, report
# success, and not be noticed until it failed to boot on the console somebody
# actually asked for.
#---------------------------------------------------------------------------------
RETROFORGE_TARGET ?= wii

ifeq ($(strip $(RETROFORGE_TARGET)),wii)
include $(DEVKITPPC)/wii_rules
# wiiuse is the Wiimote, bte the Bluetooth stack underneath it. Neither exists
# for the GameCube -- libogc/lib/cube contains no libwiiuse.a and no libbte.a
# at all -- which is the whole reason this list is per-target.
PLATFORM_LIBS := -lfat -lasnd -lwiiuse -lbte -logc -lm
else ifeq ($(strip $(RETROFORGE_TARGET)),gc)
include $(DEVKITPPC)/gamecube_rules
# The GameCube pad lives in libogc proper (ogc/pad.h, PAD_*), so there is no
# separate input library to link against here.
PLATFORM_LIBS := -lfat -lasnd -logc -lm
else
$(error RETROFORGE_TARGET must be wii or gc, got "$(RETROFORGE_TARGET)")
endif

export RETROFORGE_TARGET

#---------------------------------------------------------------------------------
# TARGET is the name of the output (.elf / .dol)
# BUILD is the directory where object files & intermediate files will be placed
# SOURCES is a list of directories containing source code
#---------------------------------------------------------------------------------
TARGET      := top-down
BUILD       := build

# The shared state machine, text layer and font live in templates/common, and
# where that is RELATIVE TO HERE depends on where this game sits:
#
#     templates/top-down/    a template       -> ../common
#     games/<slug>/          a pre-46 game    -> ../../templates/common
#     games/<slug>/ppc/      a Prompt 46 game -> ../../../templates/common
#
# All three are listed so one Makefile works from any of them, which is what
# lets a template be copied -- by forge/cli.js or by hand -- and still build.
# The first that exists wins. toolchain/build.sh mounts the repository root for
# games inside it, so these relative paths resolve in the container exactly as
# they do for a local devkitPro install.
#
# `ppc` and not `wii`: Prompt 46 gives a game one directory per TREE, and this
# tree is both consoles. Naming it for the toolchain rather than for the Wii is
# what keeps it honest in a GameCube-only game -- see gameTreeDir() in
# forge/game-json.js.
COMMON      := $(firstword $(wildcard ../common ../../templates/common \
                                      ../../../templates/common))

# NOTHING MORE IS NEEDED FOR PROMPT 46, and that is worth saying because every
# sibling tree gained a $(GAMEPLAY) variable.
#
# This tree is the devkitPPC console layer AND the canonical home of the
# gameplay sources -- arena.c, stages.c and the rest are siblings of its
# config.h rather than staged -- which is exactly the asymmetry Prompt 46 had
# to fix for the OTHER consoles. The fix was to put the gameplay in the game
# root's source/, which for a game whose primary tree is this one is where it
# already was. So a wii or gc game is laid out byte for byte as before, and the
# extra trees stage from ../source.
#
# The third COMMON candidate above is insurance rather than a live path: the
# devkitPPC tree is always a game's PRIMARY tree today, because gameTrees()
# orders by TARGETS and `wii` is first in it. Should that order ever change,
# this tree would find itself one level deeper and the candidate is what would
# keep it building instead of failing on a missing collide.c.
SOURCES     := source $(COMMON)
DATA        := data
INCLUDES    := $(COMMON) source

#---------------------------------------------------------------------------------
# options for code generation
#---------------------------------------------------------------------------------
CFLAGS      = -g -O2 -Wall $(MACHDEP) $(INCLUDE)
CXXFLAGS    = $(CFLAGS)
LDFLAGS     = -g $(MACHDEP) -Wl,-Map,$(notdir $@).map

#---------------------------------------------------------------------------------
# libraries to link with
#---------------------------------------------------------------------------------
# GRRLIB first, then its own dependencies, then libogc's. The linker resolves
# left to right, so a library must come after whatever references it. This
# line is copied from GRRLIB's upstream examples/*/Makefile.
#
# -lgrrlib is the same NAME for both targets but a different FILE: libgrrlib.a
# is compiled once per target into portlibs/<target>/lib, and -L picks the
# right one up through $(PORTLIBS). libpngu is genuinely shared -- it is built
# against base_rules with no target at all and installed to portlibs/ppc,
# which both targets' $(PORTLIBS) contains.
#
# $(PLATFORM_LIBS) carries the rest, including the -lasnd-ahead-of-logc
# ordering that matters there: libasnd pulls 12 symbols out of libogc.
LIBS        := -lgrrlib -lpngu \
               `$(PREFIX)pkg-config freetype2 libpng libjpeg --libs` \
               $(PLATFORM_LIBS)

# Without this, #include <grrlib.h> does not resolve: devkitPro finds the
# portlibs trees through the project Makefile, not via a default search path.
# Each rules file expands PORTLIBS to its own tree plus the shared ppc one --
# portlibs/wii + portlibs/ppc, or portlibs/gamecube + portlibs/ppc -- which
# the rules below turn into -I<dir>/include and -L<dir>/lib.
LIBDIRS     := $(PORTLIBS)

#---------------------------------------------------------------------------------
ifneq ($(BUILD),$(notdir $(CURDIR)))
#---------------------------------------------------------------------------------

# Checked here and not beside the COMMON assignment above: this Makefile
# re-invokes itself with -C $(BUILD), and on that second pass the relative
# wildcard is measured from build/ and finds nothing. Only the first pass
# consumes SOURCES and INCLUDES, so only the first pass can judge them.
ifeq ($(strip $(COMMON)),)
# COMMON being empty USED TO BE the whole test, and that tested a proxy rather
# than the rule. The rule is "the shared engine's sources can be compiled";
# "../common or ../../templates/common exists" is merely the way that is true
# INSIDE this repository. A self-contained source export -- what the Source
# tab's "Download source" and `forge open` produce -- satisfies the rule a
# different way: the engine is copied INTO source/, which SOURCES already
# compiles and INCLUDES already searches, so COMMON is correctly empty and
# every file is present. The old guard failed that tree with a message telling
# the user to move their game back into a checkout they may not have.
#
# So test for the engine itself. game_state.h is the marker: it is the shared
# layer's and no game's own source/ declares it.
ifeq ($(wildcard source/game_state.h),)
$(error Cannot find the shared engine from $(CURDIR) -- looked for ../common, \
../../templates/common, and source/game_state.h for a self-contained export. \
A game has to sit in templates/<name>/ or games/<name>/ inside a checkout, or \
carry the engine in its own source/.)
endif
endif

export OUTPUT   := $(CURDIR)/$(TARGET)
export VPATH    := $(foreach dir,$(SOURCES),$(CURDIR)/$(dir)) \
                   $(foreach dir,$(DATA),$(CURDIR)/$(dir))
export DEPSDIR  := $(CURDIR)/$(BUILD)

CFILES      := $(foreach dir,$(SOURCES),$(notdir $(wildcard $(dir)/*.c)))
CPPFILES    := $(foreach dir,$(SOURCES),$(notdir $(wildcard $(dir)/*.cpp)))
sFILES      := $(foreach dir,$(SOURCES),$(notdir $(wildcard $(dir)/*.s)))
SFILES      := $(foreach dir,$(SOURCES),$(notdir $(wildcard $(dir)/*.S)))
BINFILES    := $(foreach dir,$(DATA),$(notdir $(wildcard $(dir)/*.*)))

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
                   -I$(CURDIR)/$(BUILD) \
                   -I$(LIBOGC_INC)

export LIBPATHS := $(foreach dir,$(LIBDIRS),-L$(dir)/lib) \
                   -L$(LIBOGC_LIB)

export OUTPUT   := $(CURDIR)/$(TARGET)
.PHONY: $(BUILD) clean

#---------------------------------------------------------------------------------
$(BUILD):
	@[ -d $@ ] || mkdir -p $@
	@$(MAKE) --no-print-directory -C $(BUILD) -f $(CURDIR)/Makefile

#---------------------------------------------------------------------------------
clean:
	@echo clean ...
	@rm -fr $(BUILD) $(OUTPUT).elf $(OUTPUT).dol

#---------------------------------------------------------------------------------
run: $(BUILD)
	wiiload $(OUTPUT).dol

#---------------------------------------------------------------------------------
else

DEPENDS := $(OFILES:.o=.d)

#---------------------------------------------------------------------------------
# main targets
#---------------------------------------------------------------------------------
$(OUTPUT).dol: $(OUTPUT).elf
$(OUTPUT).elf: $(OFILES)

$(OFILES_SOURCES) : $(HFILES)

#---------------------------------------------------------------------------------
# This rule links in binary data with the .bin extension
#---------------------------------------------------------------------------------
%.bin.o %_bin.h : %.bin
	@echo $(notdir $<)
	@$(bin2o)

#---------------------------------------------------------------------------------
# And this one does the same for .png, which is how generated sprite art gets
# into the binary (scripts/gen-art.py writes data/<name>.png).
#
# devkitPro's base_rules has NO generic binary rule -- only .c/.cpp/.m/.s/.S --
# so every asset extension needs its own line here. Without it, DATA := data
# collects the file, OFILES_BIN asks for player.png.o, and make stops with
# "No rule to make target 'player.png.o'". The official Wii template does
# exactly this for .jpg.
#
# bin2o emits a 32-byte-aligned array plus a header, so data/player.png
# becomes `player_png[]` and `#include "player_png.h"`. See templates/common/art.h.
#---------------------------------------------------------------------------------
%.png.o %_png.h : %.png
	@echo $(notdir $<)
	@$(bin2o)

-include $(DEPENDS)

#---------------------------------------------------------------------------------
endif
#---------------------------------------------------------------------------------
