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
COMMON_SRC := $(COMMON)/collide.c $(COMMON)/sprite.c $(COMMON)/hiscore.c \
              $(COMMON)/art.c $(COMMON)/controls_math.c \
              $(COMMON)/game_state.c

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

COMMON_OBJ := $(patsubst $(COMMON)/%.c,$(OBJ_DIR)/common_%.o,$(COMMON_SRC))
PS_OBJ     := $(patsubst $(PS_DIR)/%.c,$(OBJ_DIR)/ps_%.o,$(PS_SRC))
PLAT_OBJ   := $(patsubst $(PLAT_DIR)/%.c,$(OBJ_DIR)/plat_%.o,$(PLAT_SRC))
TD_OBJ     := $(patsubst $(TD_DIR)/%.c,$(OBJ_DIR)/td_%.o,$(TD_SRC))

COMMON_TESTS := $(wildcard $(TEST_DIR)/common/test_*.c)
PS_TESTS     := $(wildcard $(TEST_DIR)/pointer-shooter/test_*.c)
PLAT_TESTS   := $(wildcard $(TEST_DIR)/platformer/test_*.c)
TD_TESTS     := $(wildcard $(TEST_DIR)/top-down/test_*.c)

# Binaries are prefixed by group, so two templates can both have a
# test_run.c without one silently overwriting the other's binary.
COMMON_BIN := $(patsubst $(TEST_DIR)/common/test_%.c,$(BIN_DIR)/common_%,$(COMMON_TESTS))
PS_BIN     := $(patsubst $(TEST_DIR)/pointer-shooter/test_%.c,$(BIN_DIR)/ps_%,$(PS_TESTS))
PLAT_BIN   := $(patsubst $(TEST_DIR)/platformer/test_%.c,$(BIN_DIR)/plat_%,$(PLAT_TESTS))
TD_BIN     := $(patsubst $(TEST_DIR)/top-down/test_%.c,$(BIN_DIR)/td_%,$(TD_TESTS))

TEST_BIN := $(COMMON_BIN) $(PS_BIN) $(PLAT_BIN) $(TD_BIN)

INC_COMMON := -I$(COMMON) -I$(TEST_DIR)
INC_PS     := $(INC_COMMON) -I$(PS_DIR)
INC_PLAT   := $(INC_COMMON) -I$(PLAT_DIR)
INC_TD     := $(INC_COMMON) -I$(TD_DIR)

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
JS_TESTS     := $(FORGE_TESTS) $(SERVER_TESTS) $(PUBLIC_TESTS)

# "test" is also a directory name, so without .PHONY make would decide the
# target is already up to date and do nothing.
.PHONY: all test test-c test-js clean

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

$(OBJ_DIR)/test_common_%.o: $(TEST_DIR)/common/test_%.c | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INC_COMMON) -MMD -MP -c -o $@ $<

$(OBJ_DIR)/test_ps_%.o: $(TEST_DIR)/pointer-shooter/test_%.c | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INC_PS) -MMD -MP -c -o $@ $<

$(OBJ_DIR)/test_plat_%.o: $(TEST_DIR)/platformer/test_%.c | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INC_PLAT) -MMD -MP -c -o $@ $<

$(OBJ_DIR)/test_td_%.o: $(TEST_DIR)/top-down/test_%.c | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INC_TD) -MMD -MP -c -o $@ $<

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

ALL_OBJ := $(COMMON_OBJ) $(PS_OBJ) $(PLAT_OBJ) $(TD_OBJ) \
  $(patsubst $(TEST_DIR)/common/test_%.c,$(OBJ_DIR)/test_common_%.o,$(COMMON_TESTS)) \
  $(patsubst $(TEST_DIR)/pointer-shooter/test_%.c,$(OBJ_DIR)/test_ps_%.o,$(PS_TESTS)) \
  $(patsubst $(TEST_DIR)/platformer/test_%.c,$(OBJ_DIR)/test_plat_%.o,$(PLAT_TESTS)) \
  $(patsubst $(TEST_DIR)/top-down/test_%.c,$(OBJ_DIR)/test_td_%.o,$(TD_TESTS))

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
	@echo "JavaScript test files: $(words $(JS_TESTS))"
	node --test $(JS_TESTS)

clean:
	rm -rf $(BUILD_DIR)
