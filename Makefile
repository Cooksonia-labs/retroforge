# Retro Forge -- host-side tests.
#
# These run on your machine with nothing but a C compiler: no Docker, no
# devkitPro, no Wii, no emulator. They cover the parts of the shared engine
# and of each game template that are plain arithmetic or generated data,
# which is where the fiddly bugs live.
#
#     make test
#
# Console code is built with toolchain/build.sh; this Makefile deliberately
# does not touch it.
#
# ---------------------------------------------------------------------------
# WHY THE TESTS ARE GROUPED BY TEMPLATE
#
# Every template owns a private config.h. If two of them were on one include
# path, `#include "config.h"` would resolve to whichever -I came first and
# compile silently against the wrong game's feel constants:
#
#     cc -Ipointer-shooter/source -Iplatformer/source   -> pointer-shooter
#     cc -Iplatformer/source -Ipointer-shooter/source   -> platformer
#
# No warning, no error. So each group below is compiled with ONLY its own
# template on the include path, and shared tests see no template at all.
# Adding a template means adding a group, never widening an existing one.
# ---------------------------------------------------------------------------

CC      ?= cc
# -Werror on purpose: a warning in shared code should fail the suite rather
# than scroll past. These sources are also compiled for PowerPC, where a
# sloppy conversion is much harder to notice.
CFLAGS  ?= -std=c99 -Wall -Wextra -Werror -O1 -g

COMMON    := templates/common
TEST_DIR  := test
BUILD_DIR := build/test
OBJ_DIR   := $(BUILD_DIR)/obj
BIN_DIR   := $(BUILD_DIR)/bin

# Only the console-independent shared sources. text.c and sound.c need GRRLIB
# or libogc and are not host-buildable; sprite.c, hiscore.c and art.c are,
# because what they need from the console sits behind #ifdef GEKKO. art.c
# compiles to just its power-of-two predicate on the host, which is the only
# part of it a laptop can reach -- and the part whose failure is silent on
# hardware.
#
# game_state.c JOINED THIS LIST IN PROMPT 30, and compiling it here is what
# ENFORCES the claim rather than just stating it. It was always console-free in
# substance -- it includes nothing but its own header and <stddef.h> -- and the
# single thing keeping it out was a <grrlib.h> in game_state.h used only for
# `bool`. Now that the header asks for <stdbool.h> instead, a future edit that
# reaches for a console API breaks `make test` on a laptop instead of breaking
# the PS1 port silently. The host build is also stricter than the device one:
# -Wextra -Werror here against -Wall there.
#
# controls_math.c is the arithmetic half of the input shim and needs NOTHING
# from either console -- that is the whole reason it is a separate file from
# controls.c, which is all libogc and is deliberately NOT listed here. The
# GameCube stick conversion is the only input path in the repo that no
# emulator here can reach, so the host is the only place it gets checked at
# all.
COMMON_SRC := $(COMMON)/collide.c $(COMMON)/collide3.c $(COMMON)/sprite.c \
              $(COMMON)/hiscore.c $(COMMON)/art.c $(COMMON)/controls_math.c \
              $(COMMON)/game_state.c $(COMMON)/perf.c

# One group per template: where its sources are, and which of them are
# host-buildable. main.c and hud.c are the only files in a template that
# genuinely need the console.
PS_DIR    := templates/pointer-shooter/source
PS_SRC    := $(PS_DIR)/wave.c $(PS_DIR)/target.c $(PS_DIR)/run.c

PLAT_DIR  := templates/platformer/source
PLAT_SRC  := $(PLAT_DIR)/levels.c $(PLAT_DIR)/physics.c $(PLAT_DIR)/boss.c \
             $(PLAT_DIR)/run.c

TD_DIR    := templates/top-down/source
TD_SRC    := $(TD_DIR)/arena.c $(TD_DIR)/stages.c $(TD_DIR)/enemy.c \
             $(TD_DIR)/input.c $(TD_DIR)/run.c $(TD_DIR)/spawn.c

# HEADER-ONLY SHARED FILES, which need their own list because every staged
# group's $(*_BASE) is used to name a `.c` AND a `.h`. theme.h has no `.c`.
#
# AND IT IS STAGED WHILE config.h IS NOT, which looks like a contradiction of
# the long staging comments below and is the opposite of one. Those say staging
# a config.h would reintroduce the whole bug -- correctly: config.h is the file
# whose entire purpose is to DIFFER per console, so a copy from templates/ would
# shadow the one the group exists to test. theme.h is the file whose entire
# purpose is NOT to differ, so a copy is how the staged sources reach it at all.
# The two rules are the same rule: a staged directory holds exactly the files
# that are the same everywhere, and nothing that is supposed to vary.
#
# The $(*_STAGE)/%.h pattern rules and the .PRECIOUS lines below already cover
# any header, so adding a name here is the whole change.
TD_HDR_ONLY := theme

# A NEW GROUP, NOT A WIDENED ONE -- the rule this file states at the top, and
# the reason is the same here as everywhere: stealth-3d has its own config.h,
# and putting -I on both its source directory and another template's would let
# a quoted include resolve against whichever came first. The staging comment
# further down is the long version.
#
# main.c, hud.c and render.c are absent because they genuinely need the
# console: GX, GRRLIB and libfat. Everything else in the template is
# console-free so that the camera, the patrol, the cone and the exposure curve
# are checkable here -- which on this machine is the only place they can be
# checked at all.
#
# model.c IS here, and only half of it compiles: everything above its `#ifdef
# GEKKO` is the header parser, which is the half that could be silently wrong
# and the half a host can check. The GX drawing below that guard is absent from
# a host build, so test_budget.c can read a real baked mesh through the real
# parser without needing a console.
S3D_DIR   := templates/stealth-3d/source
S3D_SRC   := $(S3D_DIR)/level.c $(S3D_DIR)/camera.c $(S3D_DIR)/watchman.c \
             $(S3D_DIR)/stealth.c $(S3D_DIR)/input.c $(S3D_DIR)/model.c

# ---------------------------------------------------------------------------
# THE PS1 TOP-DOWN GROUP (Prompt 30) -- a new group, not a widened one.
#
# This group is unlike the other three. templates-ps1/top-down does not carry
# its own copy of the game logic: it COMPILES THE SAME SIX SOURCES as the TD
# group above, against its own config.h, because the stage curve, the five
# enemy behaviours, the spawn placer and the scoring are console-free C99 and
# "two copies of a fact drift". So this group re-runs the whole inherited
# top-down suite with 320x240 constants, and what it is really testing is that
# the shared logic is genuinely resolution-independent.
#
# WHY THE SOURCES ARE STAGED INTO build/ FIRST, which is the one thing here
# that is not obvious.
#
# The header comment at the top of this file says two templates must never
# share an include path, because `#include "config.h"` would resolve to
# whichever -I came first. For THIS group that understates the problem: -I
# order cannot fix it at all. The shared sources live in $(TD_DIR), beside the
# Wii config.h, and C resolves a quoted include against the including file's
# own directory BEFORE any -I. Measured both ways round:
#
#     cc -I<ps1>/source -I$(TD_DIR) ...   -> the Wii config.h
#     cc -I$(TD_DIR) -I<ps1>/source ...   -> the Wii config.h
#
# No warning either way. So the six sources and their headers are copied into
# $(TDPS1_STAGE), which contains no config.h, and with no sibling to find the
# only config.h reachable is the PS1 one. tdps1_config_check.o is what proves
# that actually happened -- it static-asserts PS1 values through the shared
# headers, so if this staging ever breaks, `make test` fails loudly instead of
# the PS1 arena quietly becoming twice the size of the PS1 screen.
#
# config.h is deliberately NOT in the staged list. Adding it would reintroduce
# the entire bug.
# ---------------------------------------------------------------------------
TDPS1_DIR   := templates-ps1/top-down/source
TDPS1_STAGE := $(BUILD_DIR)/tdps1-shared
TDPS1_BASE  := arena stages enemy input run spawn

TDPS1_SRC        := $(addprefix $(TDPS1_STAGE)/,$(addsuffix .c,$(TDPS1_BASE)))
TDPS1_STAGED_HDR := $(addprefix $(TDPS1_STAGE)/,$(addsuffix .h,$(TDPS1_BASE) $(TD_HDR_ONLY)))

# ---------------------------------------------------------------------------
# THE GBA AND PSP GROUPS (Prompt 39) -- the same thing again, twice.
#
# Everything the long comment above says about the PS1 group applies verbatim
# to these two: the sources are staged into a directory with no config.h
# because -I order cannot select one, config.h is deliberately not staged, and
# the per-template config_check.o is what proves the staging took. Read that
# comment; this is not a different mechanism, it is the same mechanism for the
# third and fourth sibling trees.
#
# What these groups buy is the thing a port cannot otherwise have: the whole
# inherited top-down suite, re-run against 240x160 and 480x272 constants. An
# inherited test that still passes is evidence the shared logic is genuinely
# resolution-independent; one that fails is evidence a port's config.h got a
# number wrong. Without them, the only check on those numbers is that the ROM
# compiles.
# ---------------------------------------------------------------------------
TDGBA_DIR   := templates-gba/top-down/source
TDGBA_STAGE := $(BUILD_DIR)/tdgba-shared
TDGBA_BASE  := arena stages enemy input run spawn

TDGBA_SRC        := $(addprefix $(TDGBA_STAGE)/,$(addsuffix .c,$(TDGBA_BASE)))
TDGBA_STAGED_HDR := $(addprefix $(TDGBA_STAGE)/,$(addsuffix .h,$(TDGBA_BASE) $(TD_HDR_ONLY)))

TDPSP_DIR   := templates-psp/top-down/source
TDPSP_STAGE := $(BUILD_DIR)/tdpsp-shared
TDPSP_BASE  := arena stages enemy input run spawn

TDPSP_SRC        := $(addprefix $(TDPSP_STAGE)/,$(addsuffix .c,$(TDPSP_BASE)))
TDPSP_STAGED_HDR := $(addprefix $(TDPSP_STAGE)/,$(addsuffix .h,$(TDPSP_BASE) $(TD_HDR_ONLY)))

# ---------------------------------------------------------------------------
# AND THE MEGA DRIVE (Prompt 40), which is a fifth screen for one suite.
#
# Same mechanism again, and on this console the group earns its keep twice
# over. The port's config.h does not merely scale the Wii's numbers -- it
# ROUNDS every drawn size up to the 8-pixel tile grid, because a Mega Drive
# sprite's size is a count of tiles. PLAYER_SIZE went from a scaled 12.6 to
# 16 and ENEMY_SIZE from 11.2 to 16, so the player and the ordinary enemy
# are the same size here where they differ everywhere else.
#
# Those are exactly the numbers an inherited test can judge and a compiler
# cannot. The ROM builds whatever they say; whether a 16-pixel player still
# fits the spawn clearance, and whether the late-game enemy speed is still
# outrunnable after a different rounding, is what test/top-down asks.
# ---------------------------------------------------------------------------
TDGEN_DIR   := templates-genesis/top-down/source
TDGEN_STAGE := $(BUILD_DIR)/tdgen-shared
TDGEN_BASE  := arena stages enemy input run spawn

TDGEN_SRC        := $(addprefix $(TDGEN_STAGE)/,$(addsuffix .c,$(TDGEN_BASE)))
TDGEN_STAGED_HDR := $(addprefix $(TDGEN_STAGE)/,$(addsuffix .h,$(TDGEN_BASE) $(TD_HDR_ONLY)))

# ---------------------------------------------------------------------------
# And the Nintendo 64 group, Prompt 40's second.
#
# Its config.h is the PlayStation's to the decimal -- both consoles draw a
# 320x240 screen, so the halved Wii geometry is identical in the two files by
# intent rather than by coincidence. That makes this group's value a
# DIFFERENTIAL one: it re-runs the whole inherited top-down suite against
# those numbers, and if templates-n64 and templates-ps1 ever disagree about
# how big a player is, one of them is wrong and these binaries are what say
# so. Nothing in either ROM build would notice.
# ---------------------------------------------------------------------------
TDN64_DIR   := templates-n64/top-down/source
TDN64_STAGE := $(BUILD_DIR)/tdn64-shared
TDN64_BASE  := arena stages enemy input run spawn

TDN64_SRC        := $(addprefix $(TDN64_STAGE)/,$(addsuffix .c,$(TDN64_BASE)))
TDN64_STAGED_HDR := $(addprefix $(TDN64_STAGE)/,$(addsuffix .h,$(TDN64_BASE) $(TD_HDR_ONLY)))

# ---------------------------------------------------------------------------
# And the Nintendo DS group, Prompt 40's third and the SMALLEST SCREEN of the
# eight -- 256x192, every distance the Wii's x 0.4.
#
# That makes this group the one where a careless scale factor runs out of room
# first: the arena has to fit the HUD band, two margins and the player inside
# 192 rows, and templates-nds/top-down/source/config_check.c asserts exactly
# that arithmetic. These binaries then run the whole inherited behavioural
# suite against those numbers, which is the half config_check cannot do --
# whether a 10-pixel player can still outrun a late-stage enemy is not a
# compile-time question.
# ---------------------------------------------------------------------------
TDNDS_DIR   := templates-nds/top-down/source
TDNDS_STAGE := $(BUILD_DIR)/tdnds-shared
TDNDS_BASE  := arena stages enemy input run spawn

TDNDS_SRC        := $(addprefix $(TDNDS_STAGE)/,$(addsuffix .c,$(TDNDS_BASE)))
TDNDS_STAGED_HDR := $(addprefix $(TDNDS_STAGE)/,$(addsuffix .h,$(TDNDS_BASE) $(TD_HDR_ONLY)))

# ---------------------------------------------------------------------------
# And the Dreamcast group, Prompt 40's fourth -- AND THE ONLY ONE WHOSE
# CONSTANTS ARE THE WII'S.
#
# A Dreamcast screen is 640x480 and so is a Wii's, so templates-dreamcast's
# config.h is the shared one's geometry unchanged. This group does the same
# job as the other seven: compile the inherited test/top-down/ suite against
# this tree's config.h and run it, so a retune that makes a late stage
# unoutrunnable fails on the host.
#
# WHAT IS DIFFERENT HERE IS THE STAGING PROOF, NOT THIS GROUP. Every other
# tree's source/config_check.c detects a broken staging by asserting values
# that DIFFER from the Wii's; on this console those values are the same, so
# that mechanism silently stops working. templates-dreamcast's config_check.c
# uses a MARKER macro instead -- see the long notes in it and in its
# config.h. This group is what still exercises the numbers.
#
# A NOTE AGAINST A PLAUSIBLE WRONG IDEA, because it was written here first
# and measured afterwards: comparing this group's output against the
# `wii/gc` group's proves nothing. Every group reports the same CHECK COUNTS
# -- 4107 for arena, 1105 for stages and so on -- because the suite runs a
# fixed number of assertions regardless of what the constants are. Only
# pass-versus-fail differs. There is no cross-group differential to read.
# ---------------------------------------------------------------------------
TDDC_DIR   := templates-dreamcast/top-down/source
TDDC_STAGE := $(BUILD_DIR)/tddc-shared
TDDC_BASE  := arena stages enemy input run spawn

TDDC_SRC        := $(addprefix $(TDDC_STAGE)/,$(addsuffix .c,$(TDDC_BASE)))
TDDC_STAGED_HDR := $(addprefix $(TDDC_STAGE)/,$(addsuffix .h,$(TDDC_BASE) $(TD_HDR_ONLY)))

COMMON_OBJ := $(patsubst $(COMMON)/%.c,$(OBJ_DIR)/common_%.o,$(COMMON_SRC))
S3D_OBJ    := $(patsubst $(S3D_DIR)/%.c,$(OBJ_DIR)/s3d_%.o,$(S3D_SRC))
PS_OBJ     := $(patsubst $(PS_DIR)/%.c,$(OBJ_DIR)/ps_%.o,$(PS_SRC))
PLAT_OBJ   := $(patsubst $(PLAT_DIR)/%.c,$(OBJ_DIR)/plat_%.o,$(PLAT_SRC))
TD_OBJ     := $(patsubst $(TD_DIR)/%.c,$(OBJ_DIR)/td_%.o,$(TD_SRC))

# The staged shared logic, plus the PS1 template's own one host-buildable
# file. Everything else in templates-ps1/top-down/source needs PSn00bSDK.
TDPS1_OBJ  := $(patsubst $(TDPS1_STAGE)/%.c,$(OBJ_DIR)/tdps1_%.o,$(TDPS1_SRC)) \
              $(OBJ_DIR)/tdps1own_config_check.o

# The same shape for the two newer ports. config_check.c is the only file in
# either template's source/ that builds on a host -- everything else needs
# libtonc or PSPSDK -- and it is the one that matters here, because it is the
# staging proof.
TDGBA_OBJ  := $(patsubst $(TDGBA_STAGE)/%.c,$(OBJ_DIR)/tdgba_%.o,$(TDGBA_SRC)) \
              $(OBJ_DIR)/tdgbaown_config_check.o
TDPSP_OBJ  := $(patsubst $(TDPSP_STAGE)/%.c,$(OBJ_DIR)/tdpsp_%.o,$(TDPSP_SRC)) \
              $(OBJ_DIR)/tdpspown_config_check.o
TDGEN_OBJ  := $(patsubst $(TDGEN_STAGE)/%.c,$(OBJ_DIR)/tdgen_%.o,$(TDGEN_SRC)) \
              $(OBJ_DIR)/tdgenown_config_check.o
TDN64_OBJ  := $(patsubst $(TDN64_STAGE)/%.c,$(OBJ_DIR)/tdn64_%.o,$(TDN64_SRC)) \
              $(OBJ_DIR)/tdn64own_config_check.o
TDNDS_OBJ  := $(patsubst $(TDNDS_STAGE)/%.c,$(OBJ_DIR)/tdnds_%.o,$(TDNDS_SRC)) \
              $(OBJ_DIR)/tdndsown_config_check.o
TDDC_OBJ   := $(patsubst $(TDDC_STAGE)/%.c,$(OBJ_DIR)/tddc_%.o,$(TDDC_SRC)) \
              $(OBJ_DIR)/tddcown_config_check.o

COMMON_TESTS := $(wildcard $(TEST_DIR)/common/test_*.c)
PS_TESTS     := $(wildcard $(TEST_DIR)/pointer-shooter/test_*.c)
PLAT_TESTS   := $(wildcard $(TEST_DIR)/platformer/test_*.c)
TD_TESTS     := $(wildcard $(TEST_DIR)/top-down/test_*.c)
S3D_TESTS    := $(wildcard $(TEST_DIR)/stealth-3d/test_*.c)

# Binaries are prefixed by group, so two templates can both have a
# test_run.c without one silently overwriting the other's binary.
COMMON_BIN := $(patsubst $(TEST_DIR)/common/test_%.c,$(BIN_DIR)/common_%,$(COMMON_TESTS))
PS_BIN     := $(patsubst $(TEST_DIR)/pointer-shooter/test_%.c,$(BIN_DIR)/ps_%,$(PS_TESTS))
PLAT_BIN   := $(patsubst $(TEST_DIR)/platformer/test_%.c,$(BIN_DIR)/plat_%,$(PLAT_TESTS))
TD_BIN     := $(patsubst $(TEST_DIR)/top-down/test_%.c,$(BIN_DIR)/td_%,$(TD_TESTS))
S3D_BIN    := $(patsubst $(TEST_DIR)/stealth-3d/test_%.c,$(BIN_DIR)/s3d_%,$(S3D_TESTS))

# The PS1 group runs the SAME test sources as the TD group, which is the
# point: an inherited test that still passes at 320x240 is evidence the
# shared logic is resolution-independent, and one that fails is evidence the
# PS1 config.h got a number wrong. Binaries are tdps1_-prefixed so they do
# not overwrite the Wii group's.
TDPS1_BIN  := $(patsubst $(TEST_DIR)/top-down/test_%.c,$(BIN_DIR)/tdps1_%,$(TD_TESTS))
TDGBA_BIN  := $(patsubst $(TEST_DIR)/top-down/test_%.c,$(BIN_DIR)/tdgba_%,$(TD_TESTS))
TDPSP_BIN  := $(patsubst $(TEST_DIR)/top-down/test_%.c,$(BIN_DIR)/tdpsp_%,$(TD_TESTS))
TDGEN_BIN  := $(patsubst $(TEST_DIR)/top-down/test_%.c,$(BIN_DIR)/tdgen_%,$(TD_TESTS))
TDN64_BIN  := $(patsubst $(TEST_DIR)/top-down/test_%.c,$(BIN_DIR)/tdn64_%,$(TD_TESTS))
TDNDS_BIN  := $(patsubst $(TEST_DIR)/top-down/test_%.c,$(BIN_DIR)/tdnds_%,$(TD_TESTS))
TDDC_BIN   := $(patsubst $(TEST_DIR)/top-down/test_%.c,$(BIN_DIR)/tddc_%,$(TD_TESTS))

TEST_BIN := $(COMMON_BIN) $(PS_BIN) $(PLAT_BIN) $(TD_BIN) $(TDPS1_BIN) \
            $(TDGBA_BIN) $(TDPSP_BIN) $(TDGEN_BIN) $(TDN64_BIN) $(TDNDS_BIN) \
            $(TDDC_BIN) $(S3D_BIN)

INC_COMMON := -I$(COMMON) -I$(TEST_DIR)
INC_PS     := $(INC_COMMON) -I$(PS_DIR)
INC_PLAT   := $(INC_COMMON) -I$(PLAT_DIR)
INC_TD     := $(INC_COMMON) -I$(TD_DIR)
# NOTE WHAT IS ABSENT, as in the PS1/GBA/PSP lines below: no -I$(TD_DIR) and no
# -I$(PLAT_DIR). stealth-3d has its own config.h, and a second template's
# source directory on this include path would let a quoted include resolve
# against the wrong one -- silently, and in whichever order the flags happened
# to be in.
INC_S3D    := $(INC_COMMON) -I$(S3D_DIR)

# NOTE WHAT IS ABSENT: no -I$(TD_DIR). Putting it here would hand the Wii
# config.h back to every shared header through the very lookup the staging
# exists to defeat, and nothing would warn.
INC_TDPS1  := $(INC_COMMON) -I$(TDPS1_DIR) -I$(TDPS1_STAGE) \
             -DRF_TEST_GROUP='"ps1"'
# Same absence of -I$(TD_DIR) in both, for the same reason as above.
INC_TDGBA  := $(INC_COMMON) -I$(TDGBA_DIR) -I$(TDGBA_STAGE) \
             -DRF_TEST_GROUP='"gba"'
INC_TDPSP  := $(INC_COMMON) -I$(TDPSP_DIR) -I$(TDPSP_STAGE) \
             -DRF_TEST_GROUP='"psp"'
INC_TDGEN  := $(INC_COMMON) -I$(TDGEN_DIR) -I$(TDGEN_STAGE) \
             -DRF_TEST_GROUP='"genesis"'
INC_TDN64  := $(INC_COMMON) -I$(TDN64_DIR) -I$(TDN64_STAGE) \
             -DRF_TEST_GROUP='"n64"'
INC_TDNDS  := $(INC_COMMON) -I$(TDNDS_DIR) -I$(TDNDS_STAGE) \
             -DRF_TEST_GROUP='"nds"'
INC_TDDC   := $(INC_COMMON) -I$(TDDC_DIR) -I$(TDDC_STAGE) \
             -DRF_TEST_GROUP='"dreamcast"'

# The JavaScript half: node's own test runner and nothing else. Files are
# listed explicitly rather than discovered by `node --test test/forge/` so
# that the empty-glob guards in the test-js target below can actually see a
# zero.
#
# ONE GLOB PER DIRECTORY, AND ONE GUARD PER GLOB. A single combined variable
# would be non-empty as soon as either directory had a file in it, so adding
# test/server/ and forgetting to collect it would leave the server suite
# running over nothing while `make test-js` stayed green -- which is the exact
# failure the guard was written to prevent, just moved one level up.
FORGE_TESTS  := $(wildcard $(TEST_DIR)/forge/*.test.js)
SERVER_TESTS := $(wildcard $(TEST_DIR)/server/*.test.js)
# public/ got its first tests in Prompt 23. The modules under test there are
# written to touch no DOM at top level -- they return strings and plain data --
# which is what lets `node --test` import them with no jsdom, no Playwright and
# no devDependency, none of which this repo is allowed to add.
PUBLIC_TESTS := $(wildcard $(TEST_DIR)/public/*.test.js)
# cli/ arrived with Prompt 36 -- the installable `forge` command. Its modules
# import Node builtins and their own siblings only, so unlike the server half
# NONE of these tests skip on a machine with no node_modules, which is what CI
# runs. That is the point of them: the done-when is about a machine with only
# Node on it.
CLI_TESTS    := $(wildcard $(TEST_DIR)/cli/*.test.js)
# scripts/ got its first test in Prompt 45: make-dreamcast-iso.py writes an
# ISO9660 filesystem by hand, and the only honest way to check a byte format
# is to hand it to somebody else's reader -- so that test drives the operating
# system's own ISO driver. It is a .test.js running a Python script because
# node --test is the one runner this repo has; there is no pytest here and
# adding one would be a new dependency for a single file.
SCRIPT_TESTS := $(wildcard $(TEST_DIR)/scripts/*.test.js)
MCP_TESTS    := $(wildcard $(TEST_DIR)/mcp/*.test.js)
# mcp/ arrived with Prompt 38 -- the MCP server, a separate npm package. It is
# the one directory here that HAS a dependency, so unlike cli/ a couple of
# these do skip without node_modules: the SDK wiring and the end-to-end test.
# The other seven do not, because tools.js and everything under it is plain
# Node on purpose -- the alternative was declaring tool schemas in zod and
# having this package's whole suite skip on exactly the machine CI uses.
DOCS_TESTS   := $(wildcard $(TEST_DIR)/docs/*.test.js)
# docs/ got its first test in Prompt 43, and the reason it needs its own glob
# is the reason this comment exists: docs/HARDWARE.md tells somebody what
# HARDWARE TO BUY, and it repeats public/install.js's `needs` string per
# console. Two copies of one fact with nothing between them is how a document
# keeps recommending the wrong adapter after the website is corrected. There
# is no gate on prose otherwise -- typecheck, lint and the suite all pass
# while a sentence lies.
#
# THE FIRST VERSION OF THAT TEST NEVER RAN, which is why the guard below
# matters more than the glob. The file was written, it passed, and it was in a
# directory that appeared in no variable on this line -- so `make test`
# collected it nowhere and the suite reported success having never opened it.
# A test that is not collected is indistinguishable from a test that passes,
# which is exactly what test/scripts/every-gate-is-wired.test.js says about
# check scripts one prompt earlier. Same bug, different noun; see the
# JS_TEST_DIRS assertion in that same test file for the guard on the class.
JS_TESTS     := $(FORGE_TESTS) $(SERVER_TESTS) $(PUBLIC_TESTS) $(CLI_TESTS) \
                $(SCRIPT_TESTS) $(MCP_TESTS) $(DOCS_TESTS)

# "test" is also a directory name, so without .PHONY make would decide the
# target is already up to date and do nothing.
.PHONY: all test test-c test-js verify verify-one verify-golden godot godot-stealth clean

all: test

$(OBJ_DIR) $(BIN_DIR):
	@mkdir -p $@

# Each translation unit is compiled separately, which is what makes header
# tracking work. Building several sources straight to an executable shares a
# single -MF, so every input overwrites the last and only the final file's
# headers get recorded. That left edits to the generated audio headers
# triggering no rebuild at all, and the suite re-running a stale binary --
# two deliberate corruptions of sfx_data.h passed before this was fixed.
$(OBJ_DIR)/common_%.o: $(COMMON)/%.c | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INC_COMMON) -MMD -MP -c -o $@ $<

$(OBJ_DIR)/ps_%.o: $(PS_DIR)/%.c | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INC_PS) -MMD -MP -c -o $@ $<

$(OBJ_DIR)/plat_%.o: $(PLAT_DIR)/%.c | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INC_PLAT) -MMD -MP -c -o $@ $<

$(OBJ_DIR)/td_%.o: $(TD_DIR)/%.c | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INC_TD) -MMD -MP -c -o $@ $<

$(OBJ_DIR)/s3d_%.o: $(S3D_DIR)/%.c | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INC_S3D) -MMD -MP -c -o $@ $<

# --- the PS1 group: stage, then compile ------------------------------------
#
# copy-if-different rather than cp, so re-staging an unchanged shared source
# does not retouch it and trigger a pointless recompile of the whole group.
$(TDPS1_STAGE):
	@mkdir -p $@

# .PRECIOUS IS LOAD-BEARING, AND ITS ABSENCE IS A SILENT FAILURE.
#
# Files made by a pattern rule are "intermediates": make deletes them once it
# has finished, and -- the part that bites -- it will not rebuild a MISSING
# intermediate when the thing that consumed it still looks up to date. So the
# first `make test` worked, the staged tree was then removed, and the next run
# compiled nothing and reported success over stale objects. The first version
# of this group did exactly that; the giveaway was an `rm build/test/
# tdps1-shared/...` line at the end of a failed run.
.PRECIOUS: $(TDPS1_STAGE)/%.c $(TDPS1_STAGE)/%.h

$(TDPS1_STAGE)/%.c: $(TD_DIR)/%.c | $(TDPS1_STAGE)
	@cmp -s $< $@ 2>/dev/null || cp $< $@

$(TDPS1_STAGE)/%.h: $(TD_DIR)/%.h | $(TDPS1_STAGE)
	@cmp -s $< $@ 2>/dev/null || cp $< $@

# The staged HEADERS are a real prerequisite, not an order-only one: without
# them the first build cannot find arena.h (no .d file exists yet to record
# the dependency), and with them order-only an edit to a shared header would
# re-stage nothing and the group would compile against the previous copy.
$(OBJ_DIR)/tdps1_%.o: $(TDPS1_STAGE)/%.c $(TDPS1_STAGED_HDR) | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INC_TDPS1) -MMD -MP -c -o $@ $<

# The PS1 template's own host-buildable sources, which are not staged because
# the PS1 config.h is supposed to be their sibling.
$(OBJ_DIR)/tdps1own_%.o: $(TDPS1_DIR)/%.c $(TDPS1_STAGED_HDR) | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INC_TDPS1) -MMD -MP -c -o $@ $<

# --- the GBA and PSP groups: stage, then compile --------------------------
#
# .PRECIOUS on both, and it is as load-bearing here as it is above: without it
# make deletes the staged copies as intermediates and then declines to rebuild
# the missing ones, so the NEXT run compiles nothing and reports success over
# stale objects.
$(TDGBA_STAGE) $(TDPSP_STAGE) $(TDGEN_STAGE) $(TDN64_STAGE) $(TDNDS_STAGE) \
$(TDDC_STAGE):
	@mkdir -p $@

.PRECIOUS: $(TDGBA_STAGE)/%.c $(TDGBA_STAGE)/%.h \
           $(TDPSP_STAGE)/%.c $(TDPSP_STAGE)/%.h \
           $(TDGEN_STAGE)/%.c $(TDGEN_STAGE)/%.h \
           $(TDN64_STAGE)/%.c $(TDN64_STAGE)/%.h \
           $(TDNDS_STAGE)/%.c $(TDNDS_STAGE)/%.h \
           $(TDDC_STAGE)/%.c $(TDDC_STAGE)/%.h

$(TDGBA_STAGE)/%.c: $(TD_DIR)/%.c | $(TDGBA_STAGE)
	@cmp -s $< $@ 2>/dev/null || cp $< $@

$(TDGBA_STAGE)/%.h: $(TD_DIR)/%.h | $(TDGBA_STAGE)
	@cmp -s $< $@ 2>/dev/null || cp $< $@

$(TDPSP_STAGE)/%.c: $(TD_DIR)/%.c | $(TDPSP_STAGE)
	@cmp -s $< $@ 2>/dev/null || cp $< $@

$(TDPSP_STAGE)/%.h: $(TD_DIR)/%.h | $(TDPSP_STAGE)
	@cmp -s $< $@ 2>/dev/null || cp $< $@

$(TDGEN_STAGE)/%.c: $(TD_DIR)/%.c | $(TDGEN_STAGE)
	@cmp -s $< $@ 2>/dev/null || cp $< $@

$(TDGEN_STAGE)/%.h: $(TD_DIR)/%.h | $(TDGEN_STAGE)
	@cmp -s $< $@ 2>/dev/null || cp $< $@

$(TDN64_STAGE)/%.c: $(TD_DIR)/%.c | $(TDN64_STAGE)
	@cmp -s $< $@ 2>/dev/null || cp $< $@

$(TDN64_STAGE)/%.h: $(TD_DIR)/%.h | $(TDN64_STAGE)
	@cmp -s $< $@ 2>/dev/null || cp $< $@

$(TDNDS_STAGE)/%.c: $(TD_DIR)/%.c | $(TDNDS_STAGE)
	@cmp -s $< $@ 2>/dev/null || cp $< $@

$(TDNDS_STAGE)/%.h: $(TD_DIR)/%.h | $(TDNDS_STAGE)
	@cmp -s $< $@ 2>/dev/null || cp $< $@

$(TDDC_STAGE)/%.c: $(TD_DIR)/%.c | $(TDDC_STAGE)
	@cmp -s $< $@ 2>/dev/null || cp $< $@

$(TDDC_STAGE)/%.h: $(TD_DIR)/%.h | $(TDDC_STAGE)
	@cmp -s $< $@ 2>/dev/null || cp $< $@

$(OBJ_DIR)/tdgba_%.o: $(TDGBA_STAGE)/%.c $(TDGBA_STAGED_HDR) | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INC_TDGBA) -MMD -MP -c -o $@ $<

$(OBJ_DIR)/tdgbaown_%.o: $(TDGBA_DIR)/%.c $(TDGBA_STAGED_HDR) | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INC_TDGBA) -MMD -MP -c -o $@ $<

$(OBJ_DIR)/tdgen_%.o: $(TDGEN_STAGE)/%.c $(TDGEN_STAGED_HDR) | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INC_TDGEN) -MMD -MP -c -o $@ $<

$(OBJ_DIR)/tdgenown_%.o: $(TDGEN_DIR)/%.c $(TDGEN_STAGED_HDR) | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INC_TDGEN) -MMD -MP -c -o $@ $<

$(OBJ_DIR)/tdn64_%.o: $(TDN64_STAGE)/%.c $(TDN64_STAGED_HDR) | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INC_TDN64) -MMD -MP -c -o $@ $<

$(OBJ_DIR)/tdn64own_%.o: $(TDN64_DIR)/%.c $(TDN64_STAGED_HDR) | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INC_TDN64) -MMD -MP -c -o $@ $<

$(OBJ_DIR)/tdnds_%.o: $(TDNDS_STAGE)/%.c $(TDNDS_STAGED_HDR) | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INC_TDNDS) -MMD -MP -c -o $@ $<

$(OBJ_DIR)/tdndsown_%.o: $(TDNDS_DIR)/%.c $(TDNDS_STAGED_HDR) | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INC_TDNDS) -MMD -MP -c -o $@ $<

$(OBJ_DIR)/tddc_%.o: $(TDDC_STAGE)/%.c $(TDDC_STAGED_HDR) | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INC_TDDC) -MMD -MP -c -o $@ $<

$(OBJ_DIR)/tddcown_%.o: $(TDDC_DIR)/%.c $(TDDC_STAGED_HDR) | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INC_TDDC) -MMD -MP -c -o $@ $<

$(OBJ_DIR)/tdpsp_%.o: $(TDPSP_STAGE)/%.c $(TDPSP_STAGED_HDR) | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INC_TDPSP) -MMD -MP -c -o $@ $<

$(OBJ_DIR)/tdpspown_%.o: $(TDPSP_DIR)/%.c $(TDPSP_STAGED_HDR) | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INC_TDPSP) -MMD -MP -c -o $@ $<

$(OBJ_DIR)/test_common_%.o: $(TEST_DIR)/common/test_%.c | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INC_COMMON) -MMD -MP -c -o $@ $<

$(OBJ_DIR)/test_ps_%.o: $(TEST_DIR)/pointer-shooter/test_%.c | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INC_PS) -MMD -MP -c -o $@ $<

$(OBJ_DIR)/test_plat_%.o: $(TEST_DIR)/platformer/test_%.c | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INC_PLAT) -MMD -MP -c -o $@ $<

$(OBJ_DIR)/test_td_%.o: $(TEST_DIR)/top-down/test_%.c | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INC_TD) -MMD -MP -c -o $@ $<

$(OBJ_DIR)/test_s3d_%.o: $(TEST_DIR)/stealth-3d/test_%.c | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INC_S3D) -MMD -MP -c -o $@ $<

# The same test source as the rule above, compiled a second time against the
# PS1 include path. Two objects from one source, so the two consoles' feel
# constants are both checked by the same assertions.
$(OBJ_DIR)/test_tdps1_%.o: $(TEST_DIR)/top-down/test_%.c $(TDPS1_STAGED_HDR) | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INC_TDPS1) -MMD -MP -c -o $@ $<

# And a third and fourth time, against the GBA's and the PSP's include paths.
# Four objects from one test source: one assertion set, four screens.
$(OBJ_DIR)/test_tdgba_%.o: $(TEST_DIR)/top-down/test_%.c $(TDGBA_STAGED_HDR) | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INC_TDGBA) -MMD -MP -c -o $@ $<

$(OBJ_DIR)/test_tdpsp_%.o: $(TEST_DIR)/top-down/test_%.c $(TDPSP_STAGED_HDR) | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INC_TDPSP) -MMD -MP -c -o $@ $<

# And a fifth and sixth time, against the Mega Drive's and the Nintendo 64's.
# Six objects from one test source now: one assertion set, six screens.
$(OBJ_DIR)/test_tdgen_%.o: $(TEST_DIR)/top-down/test_%.c $(TDGEN_STAGED_HDR) | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INC_TDGEN) -MMD -MP -c -o $@ $<

$(OBJ_DIR)/test_tdn64_%.o: $(TEST_DIR)/top-down/test_%.c $(TDN64_STAGED_HDR) | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INC_TDN64) -MMD -MP -c -o $@ $<

$(OBJ_DIR)/test_tdnds_%.o: $(TEST_DIR)/top-down/test_%.c $(TDNDS_STAGED_HDR) | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INC_TDNDS) -MMD -MP -c -o $@ $<

$(OBJ_DIR)/test_tddc_%.o: $(TEST_DIR)/top-down/test_%.c $(TDDC_STAGED_HDR) | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INC_TDDC) -MMD -MP -c -o $@ $<

# A shared test links only the shared objects: if a test in test/common/
# needed a template's code, it would not be a shared test.
$(BIN_DIR)/common_%: $(OBJ_DIR)/test_common_%.o $(COMMON_OBJ) | $(BIN_DIR)
	$(CC) $(CFLAGS) -o $@ $^

$(BIN_DIR)/ps_%: $(OBJ_DIR)/test_ps_%.o $(COMMON_OBJ) $(PS_OBJ) | $(BIN_DIR)
	$(CC) $(CFLAGS) -o $@ $^

$(BIN_DIR)/plat_%: $(OBJ_DIR)/test_plat_%.o $(COMMON_OBJ) $(PLAT_OBJ) | $(BIN_DIR)
	$(CC) $(CFLAGS) -o $@ $^

$(BIN_DIR)/td_%: $(OBJ_DIR)/test_td_%.o $(COMMON_OBJ) $(TD_OBJ) | $(BIN_DIR)
	$(CC) $(CFLAGS) -o $@ $^

$(BIN_DIR)/s3d_%: $(OBJ_DIR)/test_s3d_%.o $(COMMON_OBJ) $(S3D_OBJ) | $(BIN_DIR)
	$(CC) $(CFLAGS) -o $@ $^

$(BIN_DIR)/tdps1_%: $(OBJ_DIR)/test_tdps1_%.o $(COMMON_OBJ) $(TDPS1_OBJ) | $(BIN_DIR)
	$(CC) $(CFLAGS) -o $@ $^

$(BIN_DIR)/tdgba_%: $(OBJ_DIR)/test_tdgba_%.o $(COMMON_OBJ) $(TDGBA_OBJ) | $(BIN_DIR)
	$(CC) $(CFLAGS) -o $@ $^

$(BIN_DIR)/tdpsp_%: $(OBJ_DIR)/test_tdpsp_%.o $(COMMON_OBJ) $(TDPSP_OBJ) | $(BIN_DIR)
	$(CC) $(CFLAGS) -o $@ $^

$(BIN_DIR)/tdgen_%: $(OBJ_DIR)/test_tdgen_%.o $(COMMON_OBJ) $(TDGEN_OBJ) | $(BIN_DIR)
	$(CC) $(CFLAGS) -o $@ $^

$(BIN_DIR)/tdn64_%: $(OBJ_DIR)/test_tdn64_%.o $(COMMON_OBJ) $(TDN64_OBJ) | $(BIN_DIR)
	$(CC) $(CFLAGS) -o $@ $^

$(BIN_DIR)/tdnds_%: $(OBJ_DIR)/test_tdnds_%.o $(COMMON_OBJ) $(TDNDS_OBJ) | $(BIN_DIR)
	$(CC) $(CFLAGS) -o $@ $^

$(BIN_DIR)/tddc_%: $(OBJ_DIR)/test_tddc_%.o $(COMMON_OBJ) $(TDDC_OBJ) | $(BIN_DIR)
	$(CC) $(CFLAGS) -o $@ $^

ALL_OBJ := $(COMMON_OBJ) $(PS_OBJ) $(PLAT_OBJ) $(TD_OBJ) $(TDPS1_OBJ) \
  $(TDGBA_OBJ) $(TDPSP_OBJ) $(TDGEN_OBJ) $(TDN64_OBJ) $(TDNDS_OBJ) \
  $(TDDC_OBJ) $(S3D_OBJ) \
  $(patsubst $(TEST_DIR)/common/test_%.c,$(OBJ_DIR)/test_common_%.o,$(COMMON_TESTS)) \
  $(patsubst $(TEST_DIR)/pointer-shooter/test_%.c,$(OBJ_DIR)/test_ps_%.o,$(PS_TESTS)) \
  $(patsubst $(TEST_DIR)/platformer/test_%.c,$(OBJ_DIR)/test_plat_%.o,$(PLAT_TESTS)) \
  $(patsubst $(TEST_DIR)/top-down/test_%.c,$(OBJ_DIR)/test_td_%.o,$(TD_TESTS)) \
  $(patsubst $(TEST_DIR)/top-down/test_%.c,$(OBJ_DIR)/test_tdps1_%.o,$(TD_TESTS)) \
  $(patsubst $(TEST_DIR)/top-down/test_%.c,$(OBJ_DIR)/test_tdgba_%.o,$(TD_TESTS)) \
  $(patsubst $(TEST_DIR)/top-down/test_%.c,$(OBJ_DIR)/test_tdpsp_%.o,$(TD_TESTS)) \
  $(patsubst $(TEST_DIR)/top-down/test_%.c,$(OBJ_DIR)/test_tdgen_%.o,$(TD_TESTS)) \
  $(patsubst $(TEST_DIR)/top-down/test_%.c,$(OBJ_DIR)/test_tdn64_%.o,$(TD_TESTS)) \
  $(patsubst $(TEST_DIR)/top-down/test_%.c,$(OBJ_DIR)/test_tdnds_%.o,$(TD_TESTS)) \
  $(patsubst $(TEST_DIR)/top-down/test_%.c,$(OBJ_DIR)/test_tddc_%.o,$(TD_TESTS)) \
  $(patsubst $(TEST_DIR)/stealth-3d/test_%.c,$(OBJ_DIR)/test_s3d_%.o,$(S3D_TESTS))

-include $(ALL_OBJ:.o=.d)

test: test-c test-js

test-c: $(TEST_BIN)
	@if [ -z "$(TEST_BIN)" ]; then \
	    echo "no test binaries were built -- is test/ empty?"; exit 1; \
	fi
	@failed=0; \
	for t in $(TEST_BIN); do \
	    if ! "$$t"; then failed=1; fi; \
	done; \
	if [ "$$failed" -ne 0 ]; then \
	    echo "HOST TESTS FAILED"; exit 1; \
	fi; \
	echo "all host C tests passed"

# The same empty guard as test-c, for the same reason: a glob that matches
# nothing runs nothing and exits 0, and a suite that silently covers zero files
# reports green for as long as nobody looks at it.
test-js:
	@if [ -z "$(FORGE_TESTS)" ]; then \
	    echo "no forge tests were found -- is $(TEST_DIR)/forge/ empty?"; exit 1; \
	fi
	@if [ -z "$(SERVER_TESTS)" ]; then \
	    echo "no server tests were found -- is $(TEST_DIR)/server/ empty?"; exit 1; \
	fi
	@if [ -z "$(PUBLIC_TESTS)" ]; then \
	    echo "no public tests were found -- is $(TEST_DIR)/public/ empty?"; exit 1; \
	fi
	@if [ -z "$(CLI_TESTS)" ]; then \
	    echo "no cli tests were found -- is $(TEST_DIR)/cli/ empty?"; exit 1; \
	fi
	@if [ -z "$(SCRIPT_TESTS)" ]; then \
	    echo "no script tests were found -- is $(TEST_DIR)/scripts/ empty?"; exit 1; \
	fi
	@if [ -z "$(MCP_TESTS)" ]; then \
	    echo "no mcp tests were found -- is $(TEST_DIR)/mcp/ empty?"; exit 1; \
	fi
	@if [ -z "$(DOCS_TESTS)" ]; then \
	    echo "no docs tests were found -- is $(TEST_DIR)/docs/ empty?"; exit 1; \
	fi
	@echo "JavaScript test files: $(words $(JS_TESTS))"
	node --test $(JS_TESTS)

# ---------------------------------------------------------------------------
# `make verify` -- promised in CLAUDE.md since Prompt 3 and absent until now.
#
# The repo-discipline block quoted in CLAUDE.md says CI "runs the build on
# every push (later smoke.sh and `make verify`)", and `grep -i verify Makefile`
# returned nothing for forty-odd prompts. scripts/verify.sh arrived in Prompt
# 41 and scripts/check-golden.sh in Prompt 42; neither had a Make entry point,
# so the sentence described a target that did not exist.
#
# Two, because they answer different questions: `verify` is one game on one
# console, which is what somebody debugging reaches for; `verify-golden` is the
# pinned corpus, which is what a gate runs.
#
# Deliberately NOT part of `make test`. Both need Docker and a built artifact,
# and `test` is the host-only suite CI runs with no images and no node_modules
# -- folding them in would turn the fast gate into the slow one.
# ---------------------------------------------------------------------------
# `verify` IS THE MATRIX, BECAUSE THE PROMPT PACK SAYS WHAT THE NAME MEANS.
#
# Prompt 41: "Then `make verify`: every template x every active target, results
# written to VERIFY.md as a table (target, template, pass/fail, evidence path),
# non-zero exit on any red." Two branches arrived at a `make verify` within a
# day of each other -- this one and Prompt 42's -- and both cited CLAUDE.md's
# Prompt 3 promise. The pack is the authority on which one owns the bare name,
# so the one-game wrapper became `verify-one` and kept everything else.
#
# Three targets now, answering three different questions:
#
#   verify         every live template x console cell -> VERIFY.md
#   verify-one     one game on one console, for somebody debugging
#   verify-golden  the pinned corpus, which is what a gate runs
verify:
	./scripts/verify-all.sh

verify-one:
	@if [ -z "$(GAME)" ] || [ -z "$(TARGET)" ]; then \
	    echo "usage: make verify-one GAME=games/<slug> TARGET=<console>"; \
	    echo "       consoles: wii gc ps1 gba psp genesis n64 nds dreamcast"; \
	    echo "       build it first: ./toolchain/build.sh --target <console> <game-dir>"; \
	    echo "       for the whole matrix instead: make verify"; \
	    exit 2; \
	fi
	./scripts/verify.sh "$(GAME)" "$(TARGET)"

# The Godot web track: export a Godot game and check the export. Needs Docker,
# like `verify`, so it is not part of `make test`.
#   make godot                          (the template)
#   make godot GAME=games/<slug>        (a forged game)
GODOT_GAME ?= $(or $(GAME),templates-godot/top-down)
godot:
	./toolchain/build-godot.sh $(GODOT_GAME)
	python3 scripts/check-godot.py dist/$(notdir $(GODOT_GAME))/godot

# The stealth template: its self-test, the web build AND the Windows, Mac and
# Linux downloads, each checked, then packaged.
godot-stealth:
	./toolchain/build-godot.sh --desktop templates-godot/stealth
	python3 scripts/check-godot.py dist/stealth/godot
	python3 scripts/check-godot-desktop.py dist/stealth/desktop
	./scripts/package-godot.sh templates-godot/stealth

verify-golden:
	./scripts/check-golden.sh

clean:
	rm -rf $(BUILD_DIR)
