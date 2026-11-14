# Scrap Runner, PlayStation 1 — PSn00bSDK/CMake.
#
# The same game as templates/top-down, which is devkitPPC/make for the Wii and
# the GameCube. Nothing is shared between the two BUILD systems; a great deal
# is shared between the two GAMES, and that sharing is the point of this file.
#
# ---------------------------------------------------------------------------
# WHY THE GAME LOGIC IS REFERENCED AND NOT COPIED
#
# The stage curve, the five enemy behaviours, the spawn-fairness placer, the
# scoring and the collision maths are console-free C99: no SDK headers, no
# libm, nothing but float arithmetic. They compile for mipsel-none-elf exactly
# as they compile for powerpc-eabi, unmodified.
#
# So they are COMPILED FROM templates/top-down/source rather than copied here.
# forge/lineage.js states the reason better than this comment can: "Two copies
# of a fact drift." 1,503 lines of duplicated game rules would be 1,503 lines
# that diverge the first time somebody tunes a behaviour and forgets there is a
# second tree. The Wii Makefile already resolves templates/common by relative
# path for the same reason; this is that idea with one more hop.
#
# What IS in source/ here is only what the console genuinely changes: the frame
# loop, the GPU work, the pad, the text layer, and a config.h whose numbers
# differ because the screen is 320x240 rather than 640x480.
#
# ---------------------------------------------------------------------------
# WHY psxgte IS NOT LINKED
#
# PSn00bSDK's own README calls the project "a legal gray area", and its
# maintainer is specific about where: the project "cannot really be considered
# clean room ... with the exception of the GTE library which still has some
# Sony code". CLAUDE.md forbids vendor SDK code as a legal boundary rather
# than a preference.
#
# libpsxgte is the 3D geometry coprocessor library. This game is 2D -- its
# entire drawing requirement is a clear, a filled rectangle, a one-pixel
# outline, a filled disc, a semi-transparent rectangle and an 8x8 glyph -- so
# the GTE is not merely avoidable, it is irrelevant. `smd` goes too: smd.s,
# smd_cel.s and smd_flat.s all reference GTE.
#
# The exclusion is not a hope. With these libraries absent, a GTE call does
# not quietly resolve from somewhere else -- it FAILS TO LINK:
#
#     undefined reference to `InitGeom'
#     undefined reference to `isin'
#
# One thing that check cannot see: inline_c.h emits COP2 opcodes INLINE and
# would leave no symbol behind at all. That is why the source scan below
# exists as well, and why neither half is sufficient alone.
# ---------------------------------------------------------------------------
cmake_minimum_required(VERSION 3.21)

project(
    retroforge-top-down-ps1
    LANGUAGES    C ASM
    VERSION      1.0.0
    DESCRIPTION  "Scrap Runner -- a top-down arena game for the PlayStation 1"
)

# ---------------------------------------------------------------------------
# Where the shared code is, from wherever this template happens to be sitting.
#
#     templates-ps1/top-down/   a template       -> ../../templates
#     games/<slug>/             a pre-46 game    -> ../../templates
#     games/<slug>/ps1/         a Prompt 46 game -> ../../../templates
#
# The first two resolve to the same relative depth, which is a happy accident
# of the layout rather than something to rely on; Prompt 46 added a third that
# is one deeper, because a multi-target game gets one directory per tree. All
# are listed and the first that exists wins -- the same
# `$(firstword $(wildcard ...))` trick the Wii Makefile uses, and for the same
# reason: a template has to keep building after forge/cli.js copies it into a
# game.
#
# IDENTIFIED BY common/collide.c, which is what makes a bare EXISTS check safe
# here: it probes for a FILE the repo's shared tree certainly has rather than
# for a directory called `templates`, so a directory of that name sitting
# outside the checkout cannot be mistaken for it.
# ---------------------------------------------------------------------------
set(_shared_candidates
    "${CMAKE_CURRENT_SOURCE_DIR}/../../templates"
    "${CMAKE_CURRENT_SOURCE_DIR}/../templates"
    "${CMAKE_CURRENT_SOURCE_DIR}/../../../templates"
)
set(RF_SHARED "")
foreach(_candidate IN LISTS _shared_candidates)
    if(EXISTS "${_candidate}/common/collide.c")
        get_filename_component(RF_SHARED "${_candidate}" ABSOLUTE)
        break()
    endif()
endforeach()
if(RF_SHARED STREQUAL "")
    message(FATAL_ERROR
        "Cannot find the shared template tree from ${CMAKE_CURRENT_SOURCE_DIR}. "
        "Looked for common/collide.c under: ${_shared_candidates}. "
        "This template has to sit in templates-ps1/<name>/ or games/<name>/ "
        "for the shared layer to resolve.")
endif()

# ---------------------------------------------------------------------------
# THE SHARED SOURCES ARE STAGED, AND -I ORDER IS WHY.
#
# Console-free and reused verbatim: every one of these compiles for MIPS with
# no edit, measured rather than assumed. But they CANNOT be compiled where
# they sit, and the reason is the subtlest thing in this file.
#
# They live beside the WII config.h. C resolves a quoted #include against the
# directory of the INCLUDING FILE before it consults any -I, so when the
# shared arena.h asks for "config.h" it gets the 640x480 one next to it --
# whichever order the include path is in. Measured both ways round:
#
#     cc -Isource -I${RF_SHARED}/top-down/source ...   -> the WII config.h
#     cc -I${RF_SHARED}/top-down/source -Isource ...   -> the WII config.h
#
# Nothing warns. The result would be a 612x404 arena drawn on a 320x240
# screen: enemies spawning off-screen, the player clamped to a wall nobody
# can see, and a build that exits 0.
#
# So each shared source and header is COPIED into a directory of this build
# tree that holds no config.h. With no sibling to find, the only config.h
# reachable is this template's. The copies are in the CMake binary dir, which
# is already gitignored, and copy_if_different means an untouched source does
# not force a rebuild.
#
# config.h IS DELIBERATELY NOT STAGED. Staging it would put the Wii file back
# beside the sources and reintroduce the entire bug.
#
# source/config_check.c is the proof this worked: it static-asserts PS1 values
# through the SHARED headers, so a broken staging fails the build instead of
# shipping a wrong-sized game. The root Makefile's tdps1_ group does the same
# thing for the host tests, and the two mechanisms are deliberately identical.
# ---------------------------------------------------------------------------
set(RF_SHARED_BASENAMES stages enemy arena run spawn input)

# RF_SHARED is the ENGINE's home and stays in the repo. The GAMEPLAY the agent
# edits may live in the GAME instead.
#
# Prompt 46 gives a multi-target game one copy of arena.c, stages.c and theme.h
# in the game root's source/, and every extra console's tree -- including this
# one -- stages from `../source`. That is what makes a reskin reach every
# console the creator picked instead of only the primary one.
#
# PROBED BY A FILE, not by a directory name. `../source` exists for a template
# too (it is templates-ps1/source, which is not there) -- so the test is
# whether a gameplay source the staging loop below will actually ask for is
# sitting in it. The first staged basename is used rather than a name written
# here, so this cannot drift from the list it is about.
#
# Empty in the template tree, where RF_GAMEPLAY falls back to the repo's copy
# and nothing changes.
# NORMALISED BEFORE THE EXISTS, which is the whole reason this is three lines
# rather than one. CMake documents EXISTS as "well-defined only for full
# paths", and `<dir>/../source/stages.c` is full but not normalised -- it
# returned false for a file the container could plainly see, so the probe
# silently chose the fallback and a forged PlayStation game built the PRISTINE
# TEMPLATE's gameplay. It compiled and packaged, and only the title inside the
# .bin said so: `SCRAP RUNNER` instead of the game's own.
get_filename_component(_rf_game_src "${CMAKE_CURRENT_SOURCE_DIR}/../source" ABSOLUTE)
list(GET RF_SHARED_BASENAMES 0 _rf_probe)
if(EXISTS "${_rf_game_src}/${_rf_probe}.c")
    set(RF_GAMEPLAY "${_rf_game_src}")
else()
    set(RF_GAMEPLAY "${RF_SHARED}/top-down/source")
endif()
message(STATUS "RetroForge shared sources: ${RF_SHARED}")
message(STATUS "RetroForge gameplay sources: ${RF_GAMEPLAY}")
set(RF_STAGE_DIR "${CMAKE_CURRENT_BINARY_DIR}/shared-top-down")

# HEADER-ONLY SHARED FILES, which need their own list because the loop below
# stages a .c AND a .h for every entry in RF_SHARED_BASENAMES. theme.h has no
# .c, so putting it there would fail the EXISTS check on theme.c.
#
# theme.h is Prompt 46's: the 56 constants that do NOT change when the screen
# does -- the title, the run length, frame counts, ratios, scores and every
# colour -- which used to be copied into all eight config.h files. A game is
# for the consoles its creator picked, so the agent's reskin has to reach every
# one of them, and it cannot while each tree owns a private copy of the title
# and the palette.
#
# STAGED WHILE config.h IS NOT, which is the same rule and not an exception to
# it. The staging directory holds exactly the files that are identical on every
# console. config.h exists to DIFFER -- staging it would put the Wii's 640x480
# numbers back beside the shared sources and reintroduce the whole bug -- and
# theme.h exists NOT to, so a copy here is the only way the staged sources
# reach it. source/config.h does `#include "theme.h"` and this template's
# source/ has none, so the lookup falls through to the -I list, where
# RF_STAGE_DIR already is.
#
# That same fall-through is what lets a forged GAME's own theme.h win instead:
# a game owns a file by that name in its own source directory, and C searches
# the including file's own directory before any -I.
set(RF_SHARED_HEADER_ONLY theme)

set(RF_GAME_SOURCES "")
set(RF_STAGED_HEADERS "")
foreach(_base IN LISTS RF_SHARED_BASENAMES)
    foreach(_ext c h)
        set(_from "${RF_GAMEPLAY}/${_base}.${_ext}")
        set(_to "${RF_STAGE_DIR}/${_base}.${_ext}")

        if(NOT EXISTS "${_from}")
            message(FATAL_ERROR
                "the shared source ${_from} is missing, so this template has "
                "nothing to compile. Has templates/top-down been moved?")
        endif()

        add_custom_command(
            OUTPUT "${_to}"
            COMMAND "${CMAKE_COMMAND}" -E copy_if_different "${_from}" "${_to}"
            DEPENDS "${_from}"
            COMMENT "staging ${_base}.${_ext} away from the Wii config.h"
            VERBATIM
        )

        if(_ext STREQUAL "c")
            list(APPEND RF_GAME_SOURCES "${_to}")
        else()
            # Listed on the target as well, or nothing would depend on the
            # staged HEADERS and the first build would fail to find arena.h.
            list(APPEND RF_STAGED_HEADERS "${_to}")
        endif()
    endforeach()
endforeach()

foreach(_base IN LISTS RF_SHARED_HEADER_ONLY)
    set(_from "${RF_GAMEPLAY}/${_base}.h")
    set(_to "${RF_STAGE_DIR}/${_base}.h")

    if(NOT EXISTS "${_from}")
        message(FATAL_ERROR
            "the shared header ${_from} is missing. source/config.h includes "
            "it by name, so this template cannot compile without it.")
    endif()

    add_custom_command(
        OUTPUT "${_to}"
        COMMAND "${CMAKE_COMMAND}" -E copy_if_different "${_from}" "${_to}"
        DEPENDS "${_from}"
        COMMENT "staging ${_base}.h, the console-independent constants"
        VERBATIM
    )

    list(APPEND RF_STAGED_HEADERS "${_to}")
endforeach()

# ---------------------------------------------------------------------------
# THE GUARDS. Three of them, because the first two each miss a way to break it.
#
# config_check.c is NOT sufficient on its own, and that is measured rather
# than suspected. Reverting just the SOURCE list to the unstaged paths --
# leaving the staged headers in place -- builds cleanly with every static
# assert passing, because config_check.c reaches config.h through the staged
# headers and therefore still sees the PS1 one, while arena.c and friends
# compile in place against the Wii's. The result is a binary whose game logic
# and whose HUD disagree about how big the arena is, with nothing said.
#
# So the rule is encoded here, where it can be checked directly: the game
# sources MUST be the staged copies.
# ---------------------------------------------------------------------------

# BOTH lists, not just the first. When RF_SHARED_HEADER_ONLY was added for
# theme.h it created a second way to stage a header by name, and a guard that
# only watched the original list would have let `config` through it silently --
# which is the whole bug, arriving by the newer door. The rule is "config.h is
# never staged", so the check is over every list that can stage one.
foreach(_list RF_SHARED_BASENAMES RF_SHARED_HEADER_ONLY)
    if("config" IN_LIST ${_list})
        message(FATAL_ERROR
            "config.h must never be staged (found in ${_list}): it would put "
            "the Wii config.h back beside the shared sources, which is the bug "
            "the staging exists to prevent. See the comment above.")
    endif()
endforeach()

# A loop over an empty list passes, so the count is checked before the loop
# rather than trusting it to be non-empty.
list(LENGTH RF_GAME_SOURCES _rf_game_count)
if(NOT _rf_game_count EQUAL 6)
    message(FATAL_ERROR
        "expected 6 staged game sources, got ${_rf_game_count}. The staging "
        "loop above did not produce what the rest of this file assumes.")
endif()

foreach(_src IN LISTS RF_GAME_SOURCES)
    string(FIND "${_src}" "${RF_STAGE_DIR}/" _rf_at)
    if(NOT _rf_at EQUAL 0)
        message(FATAL_ERROR
            "${_src} is not a staged copy. Every shared game source must be "
            "compiled from ${RF_STAGE_DIR}, never from its original "
            "directory: the original sits beside the Wii config.h, and C "
            "resolves a quoted include against the including file's own "
            "directory before any -I. Compiling in place silently gives the "
            "game logic 640x480 constants while this template's own files "
            "use 320x240 ones. source/config_check.c CANNOT catch this on "
            "its own -- it reaches config.h through the staged headers and "
            "passes. See the comment above.")
    endif()
endforeach()
message(STATUS "staged game sources: ${_rf_game_count}, all under ${RF_STAGE_DIR}")

# templates/common/ holds no config.h, so those sources are safe to compile
# where they are and are not staged.
set(RF_COMMON_SOURCES
    "${RF_SHARED}/common/collide.c"
    "${RF_SHARED}/common/sprite.c"
    "${RF_SHARED}/common/game_state.c"
    "${RF_SHARED}/common/font8x8.c"
    "${RF_SHARED}/common/hiscore.c"
)

# ---------------------------------------------------------------------------
# THE LINK LIST. Upstream's order, minus psxgte and smd.
#
# internal_setup.cmake says "DON'T CHANGE THE ORDER or you'll break the
# libraries' internal dependencies", so the order here is its order with two
# entries removed rather than a list rebuilt from scratch.
#
# This must sit AFTER project() and BEFORE psn00bsdk_add_executable():
# internal_setup.cmake runs DURING project() via CMAKE_PROJECT_INCLUDE and
# would overwrite an earlier assignment, and the executable reads the variable
# at call time.
# ---------------------------------------------------------------------------
set(PSN00BSDK_EXECUTABLE_LINK_LIBRARIES
    psxgpu
    psxspu
    psxcd
    psxpress
    psxsio
    psxetc
    psxapi
    lzp
    c
)

foreach(_banned psxgte smd)
    if(_banned IN_LIST PSN00BSDK_EXECUTABLE_LINK_LIBRARIES)
        message(FATAL_ERROR
            "${_banned} must not be linked: it carries GTE code, and PSn00bSDK's "
            "maintainer states the GTE library still contains Sony code. "
            "See the header of this file.")
    endif()
endforeach()

psn00bsdk_add_executable(top-down GPREL
    source/main.c
    source/gpu.c
    source/draw.c
    source/text.c
    source/hud.c
    source/pad.c
    # Draws nothing and is called by nobody: it static-asserts that the
    # staging above actually worked. See its own header.
    source/config_check.c
    ${RF_GAME_SOURCES}
    # Header-only targets of the staging commands. Without these the custom
    # commands have no consumer and the staged headers are never produced.
    ${RF_STAGED_HEADERS}
    ${RF_COMMON_SOURCES}
)

# NOTE WHAT IS ABSENT: ${RF_GAMEPLAY}. Putting it back would let
# a shared header be found in its original directory, next to the Wii
# config.h, and hand the 640x480 constants straight back to the build through
# the very lookup the staging exists to defeat. config_check.c would catch it,
# which is the only reason this is a comment and not a disaster.
target_include_directories(top-down PRIVATE
    source
    "${RF_STAGE_DIR}"
    "${RF_SHARED}/common"
)

# -Wextra -Werror here, unlike the devkitPPC templates' -Wall: this code is
# being compiled for a second architecture for the first time, and a sloppy
# conversion that powerpc-eabi tolerated is exactly what would surface.
# -Wno-unused-parameter because the SDK's own callback shapes require them.
target_compile_options(top-down PRIVATE
    -Wall -Wextra -Werror -Wno-unused-parameter
    # ---------------------------------------------------------------------
    # -fno-strict-aliasing, AND IT IS A CORRECTNESS FLAG HERE, NOT A MUTE.
    #
    # PSn00bSDK's entire primitive API is built on punning a pointer to
    # P_TAG *:
    #
    #     #define setlen(p, _len)   (((P_TAG *) (p))->len  = ...)
    #     #define setaddr(p, _addr) (((P_TAG *) (p))->addr = ...)
    #
    # so gpu.c, which keeps its display-list head as a uint32_t and tags it
    # with setlen(), writes the same storage through two unrelated types.
    # Under -Wall -Wextra -Werror that is an error:
    #
    #     psxgpu.h:122: dereferencing type-punned pointer will break
    #                   strict-aliasing rules [-Werror=strict-aliasing]
    #
    # AND THE WARNING IS RIGHT. With strict aliasing in force the optimiser
    # may assume those two writes cannot touch the same object and is free to
    # reorder or drop one -- which would corrupt a display list at -O2 only,
    # silently, in the Release build and not the debug one. -Wno-strict-
    # aliasing would hide that; -fno-strict-aliasing removes it.
    #
    # The SDK's own flags.cmake passes -fno-builtin and -fno-strict-overflow
    # but NOT this, because it also does not pass -Wall or -Werror, so the
    # question never comes up in a default PSn00bSDK build. It comes up here
    # because this template compiles stricter than upstream does, which is
    # the right trade: keep the strict warnings, fix the aliasing properly.
    # ---------------------------------------------------------------------
    -fno-strict-aliasing
)

# ---------------------------------------------------------------------------
# THE SOURCE HALF OF THE GTE GATE.
#
# The link refuses a GTE *call*, and a post-build symbol scan would catch a
# GTE *symbol*. Neither sees inline_c.h, which emits COP2 opcodes directly and
# leaves nothing to find. So the includes are banned by name, at configure
# time, over this template's own sources.
# ---------------------------------------------------------------------------
file(GLOB_RECURSE _rf_sources "${CMAKE_CURRENT_SOURCE_DIR}/source/*.c"
                              "${CMAKE_CURRENT_SOURCE_DIR}/source/*.h")
list(LENGTH _rf_sources _rf_source_count)
if(_rf_source_count EQUAL 0)
    # A scan that matched no files would pass silently and prove nothing.
    message(FATAL_ERROR "the GTE include scan found no sources to scan")
endif()
foreach(_file IN LISTS _rf_sources)
    file(READ "${_file}" _text)
    if(_text MATCHES "#[ \t]*include[ \t]*<psxgte\\.h>")
        message(FATAL_ERROR "${_file} includes <psxgte.h>; see the header of this file.")
    endif()
    if(_text MATCHES "#[ \t]*include[ \t]*<inline_c\\.h>")
        message(FATAL_ERROR
            "${_file} includes <inline_c.h>, which emits GTE (COP2) instructions "
            "inline and would leave no symbol for the link or a symbol scan to "
            "catch. See the header of this file.")
    endif()
endforeach()
message(STATUS "GTE include scan: ${_rf_source_count} files, clean")

# <name>.bin + <name>.cue. toolchain/build.sh copies the pair out of build/
# under the game's own name and rewrites the cue's FILE reference to match.
psn00bsdk_add_cd_image(iso top-down iso.xml DEPENDS top-down system.cnf)
