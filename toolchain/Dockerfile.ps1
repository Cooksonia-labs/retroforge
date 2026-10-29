# Retro Forge build box — PlayStation 1 (PSn00bSDK + GCC mipsel-none-elf).
#
# The SECOND build box in this repo. toolchain/Dockerfile serves the Wii and
# the GameCube from one devkitPPC install, because those two share a compiler,
# libogc, the GX core and the .dol container. The PS1 shares NONE of that: a
# MIPS R3000A instead of a PowerPC 750, PSn00bSDK instead of libogc/GRRLIB,
# CMake instead of make, and a .bin/.cue disc image instead of an executable.
# A separate image is not a convenience here, it is the only honest shape.
#
# Named by SDK family, not by console, matching the pattern the first image
# already set when it stopped being "wii-toolchain": one image per toolchain,
# however many consoles that toolchain serves.
#
# ---------------------------------------------------------------------------
# WHY THIS IS A DOWNLOAD AND NOT A BUILD
#
# PSn00bSDK ships prebuilt Linux binaries on its release page, so this image
# does not compile a cross-GCC — which would be a 30-60 minute multi-stage
# build. It downloads, verifies, extracts, and then PROVES the result works.
#
# It also ships no Dockerfile of its own: a code search across the upstream
# repository returns zero hits for one. This file is therefore ours, and the
# asserts below are the only thing standing between a bad download and a
# confusing failure inside somebody's game.
#
# ---------------------------------------------------------------------------
# x86_64 ONLY, AND THAT IS MEASURED RATHER THAN ASSUMED
#
#     $ file bin/mipsel-none-elf-gcc
#     ELF 64-bit LSB executable, x86-64, ... dynamically linked
#
# Upstream publishes exactly one Linux asset per release, built on GitHub's
# ubuntu-latest runners, and there is no arm64 Linux build in any release.
# Development here happens on arm64 (Apple Silicon) while CI runs amd64, so
# this image is pinned to linux/amd64 and runs under emulation locally. GCC is
# integer compute and emulates acceptably; the alternative is building the
# cross-compiler from source for arm64, which is worth doing only if somebody
# measures the emulated loop as actually painful.
#
# The guard below refuses to build on the wrong architecture rather than
# producing an image whose compiler cannot execute.
#
# ---------------------------------------------------------------------------
# BOTH ARCHIVES ARE REQUIRED, which is not obvious and cost a check to learn.
#
# PSn00bSDK-0.24-Linux.zip looks self-contained: it carries bin/
# mipsel-none-elf-gcc, 27 binutils binaries, lib/gcc/.../libgcc.a, every
# header, the ldscripts and the CMake machinery. It does NOT carry libexec/,
# so there is no cc1 — its gcc is a driver with nothing behind it, and a
# one-archive image would fail at the first compile with "cc1: not found".
# The GCC archive is what supplies libexec/gcc/mipsel-none-elf/12.3.0/cc1.
#
# ---------------------------------------------------------------------------
# THE CHECKSUMS ARE OURS. The GitHub releases API reports "digest": null for
# every asset of v0.24 — upstream published no checksums. The two SHA256
# values below were computed on 2026-10-29 by streaming each asset from the
# v0.24 release tag and hashing it locally. They are a pin against the bytes
# CHANGING under a stable URL, not a verification of provenance. Changing
# either one requires a recorded re-verification, because an unexplained hash
# is worse than no hash.
# ---------------------------------------------------------------------------
FROM --platform=linux/amd64 debian:bookworm-slim

ARG SDK_VERSION=0.24
ARG GCC_VERSION=12.3.0
ARG GCC_TARGET=mipsel-none-elf
ARG RELEASE_BASE=https://github.com/Lameguy64/PSn00bSDK/releases/download

ARG GCC_SHA256=228f031a25cf2687d8845fd1421f625bafc211fa27da428e458e80d030a726f8
ARG SDK_SHA256=5ada7c9478d795b22bde96ee23d6869290c14a740bcde3d57c01c342a26ded35

# An image whose compiler is the wrong architecture fails here, in one line,
# rather than at the first `cmake --build` with an exec format error.
RUN set -eux; \
    arch="$(uname -m)"; \
    [ "$arch" = "x86_64" ] || { \
        echo "FATAL: PSn00bSDK publishes x86_64 Linux assets only; this is $arch." >&2; \
        echo "       Build with: docker build --platform=linux/amd64 ..." >&2; \
        exit 1; }

# cmake >= 3.21 is a hard requirement of the SDK's own sdk.cmake. Bookworm
# ships 3.25, which satisfies it; the assert below proves that rather than
# trusting the distro. ninja because the SDK's CMakePresets.json names it.
RUN set -eux; \
    apt-get update; \
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        ca-certificates curl unzip file \
        cmake ninja-build make; \
    rm -rf /var/lib/apt/lists/*

# ---------------------------------------------------------------------------
# The toolchain and the SDK, pinned, verified, extracted, and the archives
# deleted in the same layer so they are not carried in the image.
#
# The GCC prefix goes FIRST on PATH below. Both archives ship a
# mipsel-none-elf-gcc, and only the GCC one has a cc1 behind it, so the order
# is load-bearing rather than cosmetic.
# ---------------------------------------------------------------------------
RUN set -eux; \
    mkdir -p /opt/mipsel-none-elf /opt/psn00bsdk /tmp/dl; \
    cd /tmp/dl; \
    gcc_zip="gcc-${GCC_TARGET}-${GCC_VERSION}-linux.zip"; \
    sdk_zip="PSn00bSDK-${SDK_VERSION}-Linux.zip"; \
    curl -fsSL -o gcc.zip "${RELEASE_BASE}/v${SDK_VERSION}/${gcc_zip}"; \
    curl -fsSL -o sdk.zip "${RELEASE_BASE}/v${SDK_VERSION}/${sdk_zip}"; \
    echo "${GCC_SHA256}  gcc.zip" | sha256sum -c -; \
    echo "${SDK_SHA256}  sdk.zip" | sha256sum -c -; \
    unzip -q gcc.zip -d /opt/mipsel-none-elf; \
    unzip -q sdk.zip -d /tmp/dl/sdk; \
    mv "/tmp/dl/sdk/PSn00bSDK-${SDK_VERSION}-Linux"/* /opt/psn00bsdk/; \
    cd /; rm -rf /tmp/dl

ENV PSN00BSDK_LIBS=/opt/psn00bsdk/lib/libpsn00b
ENV PATH=/opt/mipsel-none-elf/bin:/opt/psn00bsdk/bin:${PATH}

# ---------------------------------------------------------------------------
# ASSERTIONS. Every one of these has a failure mode that is cheap to diagnose
# here and expensive to diagnose later.
# ---------------------------------------------------------------------------
RUN set -eux; \
    \
    # The compiler is the pinned version, targets MIPS, and HAS A cc1. The
    # last one is the whole reason both archives are downloaded: without it
    # the driver exists and compiles nothing.
    "${GCC_TARGET}-gcc" --version | head -1; \
    "${GCC_TARGET}-gcc" --version | grep -qF "${GCC_VERSION}"; \
    [ "$("${GCC_TARGET}-gcc" -dumpmachine)" = "${GCC_TARGET}" ]; \
    test -x "/opt/mipsel-none-elf/libexec/gcc/${GCC_TARGET}/${GCC_VERSION}/cc1"; \
    \
    # It can actually produce an object. `-dumpmachine` is satisfied by a
    # driver alone; this is not.
    printf 'int answer(void) { return 19; }\n' > /tmp/probe.c; \
    "${GCC_TARGET}-gcc" -c -O2 -o /tmp/probe.o /tmp/probe.c; \
    file /tmp/probe.o | grep -q "MIPS"; \
    rm -f /tmp/probe.c /tmp/probe.o; \
    \
    # SOFT FLOAT IS NOT OPTIONAL ON THIS CONSOLE. The R3000A has no FPU, and
    # PSn00bSDK's flags.cmake passes -msoft-float unconditionally. Assert the
    # multilib is present, because its absence would surface as a link error
    # about __mulsf3 deep inside a game rather than here.
    test -f "/opt/psn00bsdk/lib/gcc/${GCC_TARGET}/${GCC_VERSION}/soft-float/libgcc.a"; \
    \
    # cmake meets sdk.cmake's cmake_minimum_required(VERSION 3.21).
    cmake --version | head -1; \
    printf 'cmake_minimum_required(VERSION 3.21)\n' > /tmp/v.cmake; \
    cmake -P /tmp/v.cmake; rm -f /tmp/v.cmake; \
    \
    # The SDK is laid out where its own CMake machinery expects.
    test -f "${PSN00BSDK_LIBS}/cmake/sdk.cmake"; \
    test -f "${PSN00BSDK_LIBS}/cmake/internal_setup.cmake"; \
    test -f "${PSN00BSDK_LIBS}/cmake/flags.cmake"; \
    test -f "${PSN00BSDK_LIBS}/ldscripts/exe.ld"; \
    test -f /opt/psn00bsdk/include/libpsn00b/psxgpu.h; \
    test -f "${PSN00BSDK_LIBS}/release/libpsxgpu_exe_gprel.a"; \
    \
    # The tools psn00bsdk_add_executable and psn00bsdk_add_cd_image shell out
    # to. mkpsxiso is the one that makes the .bin/.cue, which is this target's
    # entire deliverable.
    command -v elf2x; \
    command -v mkpsxiso; \
    \
    echo "PSn00bSDK ${SDK_VERSION} + GCC ${GCC_VERSION} ${GCC_TARGET}: ready"

# Games are bind-mounted here, matching toolchain/Dockerfile.
WORKDIR /work

LABEL org.opencontainers.image.title="retroforge-toolchain-ps1" \
      org.opencontainers.image.description="PSn00bSDK + GCC mipsel-none-elf build box for the Retro Forge PlayStation 1 target" \
      org.opencontainers.image.source="https://github.com/Clarke-inc/retroforge"

CMD ["cmake", "--version"]
