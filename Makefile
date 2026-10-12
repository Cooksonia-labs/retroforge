# Retro Forge -- host-side tests.
#
# These run on your machine with nothing but a C compiler: no Docker, no
# devkitPro, no Wii, no emulator. They cover the parts of templates/common
# that are plain arithmetic or generated data, which is where the fiddly
# bugs live.
#
#     make test
#
# Console code is built with toolchain/build.sh; this Makefile deliberately
# does not touch it.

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

# Only the console-independent sources. game_state.c, text.c and sound.c
# need libogc or GRRLIB and are not host-buildable; sprite.c is, because its
# drawing sits behind #ifdef GEKKO.
COMMON_SRC := $(COMMON)/collide.c $(COMMON)/sprite.c
COMMON_OBJ := $(patsubst $(COMMON)/%.c,$(OBJ_DIR)/common_%.o,$(COMMON_SRC))

# The parts of a game template that are arithmetic rather than rendering:
# the difficulty curve, the movement patterns, the save-file format. Same
# #ifdef GEKKO split as sprite.c, so these compile here. main.c is the only
# file in a template that genuinely needs the console.
GAME     := templates/pointer-shooter/source
GAME_SRC := $(GAME)/wave.c $(GAME)/target.c $(GAME)/hiscore.c $(GAME)/run.c
GAME_OBJ := $(patsubst $(GAME)/%.c,$(OBJ_DIR)/game_%.o,$(GAME_SRC))

TEST_SRC := $(wildcard $(TEST_DIR)/test_*.c)
TEST_OBJ := $(patsubst $(TEST_DIR)/%.c,$(OBJ_DIR)/%.o,$(TEST_SRC))
TEST_BIN := $(patsubst $(TEST_DIR)/%.c,$(BIN_DIR)/%,$(TEST_SRC))

INCLUDES := -I$(COMMON) -I$(GAME) -I$(TEST_DIR)

# "test" is also a directory name, so without .PHONY make would decide the
# target is already up to date and do nothing.
.PHONY: all test clean

all: test

$(OBJ_DIR) $(BIN_DIR):
	@mkdir -p $@

# Each translation unit is compiled separately, which is what makes header
# tracking work. Building several sources straight to an executable shares a
# single -MF, so every input overwrites the last and only the final file's
# headers get recorded. That left edits to the generated audio headers
# triggering no rebuild at all, and the suite re-running a stale binary --
# two deliberate corruptions of sfx_data.h passed before this was fixed.
$(OBJ_DIR)/%.o: $(TEST_DIR)/%.c | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INCLUDES) -MMD -MP -c -o $@ $<

$(OBJ_DIR)/common_%.o: $(COMMON)/%.c | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INCLUDES) -MMD -MP -c -o $@ $<

$(OBJ_DIR)/game_%.o: $(GAME)/%.c | $(OBJ_DIR)
	$(CC) $(CFLAGS) $(INCLUDES) -MMD -MP -c -o $@ $<

$(BIN_DIR)/%: $(OBJ_DIR)/%.o $(COMMON_OBJ) $(GAME_OBJ) | $(BIN_DIR)
	$(CC) $(CFLAGS) -o $@ $^

-include $(TEST_OBJ:.o=.d) $(COMMON_OBJ:.o=.d) $(GAME_OBJ:.o=.d)

test: $(TEST_BIN)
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
	echo "all host tests passed"

clean:
	rm -rf $(BUILD_DIR)
