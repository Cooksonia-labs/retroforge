#---------------------------------------------------------------------------------
# wii-starter Makefile — standard devkitPPC/libogc Wii build
# Requires devkitPro with the wii-dev package group installed.
#---------------------------------------------------------------------------------
.SUFFIXES:
#---------------------------------------------------------------------------------
ifeq ($(strip $(DEVKITPPC)),)
$(error "Please set DEVKITPPC in your environment. export DEVKITPPC=<path to>devkitPPC")
endif

include $(DEVKITPPC)/wii_rules

#---------------------------------------------------------------------------------
# TARGET is the name of the output (.elf / .dol)
# BUILD is the directory where object files & intermediate files will be placed
# SOURCES is a list of directories containing source code
#---------------------------------------------------------------------------------
TARGET      := pong-but-the-paddles-are-sharks
BUILD       := build

# The shared state machine, text layer and font live in templates/common, and
# where that is RELATIVE TO HERE depends on where this game sits:
#
#     templates/top-down/  -> ../common
#     games/<slug>/        -> ../../templates/common
#
# Both are listed so one Makefile works from either, which is what lets a
# template be copied -- by forge/cli.js or by hand -- and still build. The
# first that exists wins. toolchain/build.sh mounts the repository root for
# games inside it, so these relative paths resolve in the container exactly
# as they do for a local devkitPro install.
COMMON      := $(firstword $(wildcard ../common ../../templates/common))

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
# libraries to link with: wiiuse (Wiimote), bte (bluetooth), ogc (core), m (math)
#---------------------------------------------------------------------------------
# GRRLIB first, then its own dependencies, then libogc's. The linker resolves
# left to right, so a library must come after whatever references it. This
# line is copied from GRRLIB's upstream examples/*/Makefile.
# -lasnd ahead of -logc: libasnd pulls 12 symbols out of libogc, and the
# linker resolves left to right.
LIBS        := -lgrrlib -lpngu \
               `$(PREFIX)pkg-config freetype2 libpng libjpeg --libs` \
               -lfat -lasnd -lwiiuse -lbte -logc -lm

# Without this, #include <grrlib.h> does not resolve: devkitPro finds the
# portlibs trees through the project Makefile, not via a default search path.
# wii_rules expands PORTLIBS to portlibs/wii and portlibs/ppc, which the
# rules below turn into -I<dir>/include and -L<dir>/lib.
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

-include $(DEPENDS)

#---------------------------------------------------------------------------------
endif
#---------------------------------------------------------------------------------
