# Retro Forge -- host-side tests.
#
# These run on your machine with nothing but a C compiler: no Docker, no
# devkitPro, no Wii, no emulator. They cover the parts of templates/common
# that are plain arithmetic, which is where the fiddly bugs live.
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

COMMON     := templates/common
TEST_DIR   := test
BUILD_DIR  := build/test

# Only the console-independent sources. game_state.c and text.c need GRRLIB
# and are not host-buildable; sprite.c is, because its drawing is behind
# #ifdef GEKKO.
COMMON_SRC := $(COMMON)/collide.c $(COMMON)/sprite.c

TEST_SRC := $(wildcard $(TEST_DIR)/test_*.c)
TEST_BIN := $(patsubst $(TEST_DIR)/%.c,$(BUILD_DIR)/%,$(TEST_SRC))

INCLUDES := -I$(COMMON) -I$(TEST_DIR)

# "test" is also a directory name, so without .PHONY make would decide the
# target is already up to date and do nothing.
.PHONY: all test clean

all: test

$(BUILD_DIR):
	@mkdir -p $@

$(BUILD_DIR)/%: $(TEST_DIR)/%.c $(COMMON_SRC) | $(BUILD_DIR)
	$(CC) $(CFLAGS) $(INCLUDES) -o $@ $< $(COMMON_SRC)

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
