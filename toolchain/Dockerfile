# Retro Forge build box — Wii target (devkitPPC + libogc).
#
# This image is the only thing that compiles console code. Nothing needs to be
# installed on a developer machine except Docker.
#
# Pinned by digest rather than :latest on purpose. Development here happens on
# arm64 (Apple Silicon) while CI runs on amd64, and a floating tag lets those
# two build against different compilers without anyone noticing. This digest is
# an OCI image index covering linux/amd64 and linux/arm64, so both resolve to
# the same toolchain release.
#
# To bump: docker pull devkitpro/devkitppc, take the printed digest, confirm
# with `docker manifest inspect <digest>` that it still lists both platforms,
# then update the FROM line in its own commit.
FROM devkitpro/devkitppc@sha256:44cb1a920e1ec3ec7c06767493c3b85f8d643d6137cc4661f0201895ac6e4967

# The base image provides DEVKITPRO=/opt/devkitpro and
# DEVKITPPC=/opt/devkitpro/devkitPPC, and puts tools/bin (elf2dol, bin2s) on
# PATH -- but not devkitPPC/bin. Builds work regardless, because devkitPro's
# base_tools prepends it inside make. Interactive and diagnostic commands do
# not, so `docker run ... powerpc-eabi-gcc --version` fails confusingly on the
# stock image. Put the compilers on PATH so the container behaves the way
# someone debugging it expects.
ENV PATH="${DEVKITPPC}/bin:${PATH}"

# ---------------------------------------------------------------------------
# ImageMagick, for scripts/make-icon.sh. It lives in the build box rather than
# on the developer's machine so that generating an icon needs nothing but
# Docker -- the same promise the compiler makes.
#
# Debian 12 ships ImageMagick 6, whose CLI entry point is `convert`; `magick`
# only exists in ImageMagick 7. The guard below accepts either so a future
# base-image bump to IM7 does not break the build.
#
# fonts-dejavu-core is a separate package and genuinely required: with no font
# installed, ImageMagick still installs happily and only fails later, at the
# moment a script first tries to draw text.
# ---------------------------------------------------------------------------
RUN set -eux; \
    apt-get update; \
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        imagemagick fonts-dejavu-core; \
    rm -rf /var/lib/apt/lists/*; \
    im="$(command -v magick || command -v convert)"; \
    "$im" -version | head -1; \
    "$im" -list font | grep -qi 'DejaVu-Sans' \
      || { echo "FATAL: ImageMagick cannot see the DejaVu-Sans font." >&2; exit 1; }

# ---------------------------------------------------------------------------
# GRRLIB -- the friendly wrapper over the Wii's GX core (sprites, PNG/JPEG,
# TrueType). Pinned to a release tag AND verified by commit, because a tag can
# be moved and a commit cannot.
# ---------------------------------------------------------------------------
ARG GRRLIB_TAG=v4.6.1
ARG GRRLIB_COMMIT=8feae891610ccd08ea2d2cb5d987fc74c47ad57c

# GRRLIB's README says to install libfat-ogc, ppc-libpng, ppc-freetype and
# ppc-libjpeg-turbo first. The base image's ppc-portlibs/wii-portlibs groups
# already ship all four, so installing them would mean a network package sync
# for no gain. Assert instead: if a future base-image bump drops one, this
# fails here with a clear message rather than halfway through GRRLIB's build.
RUN set -eux; \
    for pkg in libfat-ogc ppc-libpng ppc-freetype ppc-libjpeg-turbo; do \
        dkp-pacman -Q "$pkg" \
          || { echo "FATAL: GRRLIB dependency '$pkg' is missing from the base image." >&2; exit 1; }; \
    done

RUN set -eux; \
    git clone --depth 1 --branch "${GRRLIB_TAG}" \
        https://github.com/GRRLIB/GRRLIB.git /tmp/grrlib; \
    cd /tmp/grrlib; \
    actual="$(git rev-parse HEAD)"; \
    [ "$actual" = "${GRRLIB_COMMIT}" ] \
      || { echo "FATAL: ${GRRLIB_TAG} resolved to $actual, expected ${GRRLIB_COMMIT}." >&2; exit 1; }; \
    # Exactly the command GRRLIB's README prescribes. The outer Makefile is an
    # aggregator over depth-2 Makefiles, so this builds libpngu and libgrrlib
    # in one pass.
    make -C GRRLIB clean all install; \
    rm -rf /tmp/grrlib

# GRRLIB's install target is a loop of `@cp` with silenced output; a partial
# install would otherwise produce a perfectly green image that cannot compile
# anything. Fail the build here instead.
RUN set -eux; \
    test -f "${DEVKITPRO}/portlibs/wii/include/grrlib.h"; \
    test -d "${DEVKITPRO}/portlibs/wii/include/grrlib"; \
    test -f "${DEVKITPRO}/portlibs/wii/lib/libgrrlib.a"; \
    test -f "${DEVKITPRO}/portlibs/ppc/include/pngu.h"; \
    test -f "${DEVKITPRO}/portlibs/ppc/lib/libpngu.a"; \
    echo "GRRLIB ${GRRLIB_TAG} installed:"; \
    ls -l "${DEVKITPRO}/portlibs/wii/lib/libgrrlib.a" "${DEVKITPRO}/portlibs/ppc/lib/libpngu.a"

# ---------------------------------------------------------------------------
# wit (Wiimms ISO Tools) -- authors the collector disc image
# (scripts/make-disc.sh). Lives in the build box for the same reason the
# compiler does: a disc should need nothing on a developer's machine but
# Docker. That also sidesteps wiimms-iso-tools issue #18, where the upstream
# prebuilt macOS arm64 binaries die with "Killed: 9" until they are manually
# re-signed. Built from source for Linux, that cannot arise.
#
# AxioDL/nod was the first choice and was rejected after testing, not on
# paper: it is the better-maintained project (last pushed 2026-01-03 vs
# 2022-08-27) but `nodtool extract` dies on this very template image. It
# preallocates the disc's full capacity in memory, so it is OOM-killed inside
# a Docker Desktop VM -- SIGSEGV unoptimised, SIGKILL under a debugger. wit
# streams and uses ~2 MB. See docs/DISC-FINDINGS.md.
#
# Pinned to the commit that IS the v3.05a release, and the version string is
# asserted below: a commit cannot be moved, and the banner proves the binary
# that got built is the one intended.
# ---------------------------------------------------------------------------
ARG WIT_COMMIT=fc1c0b840cb3ac41ca6e4f1d5e16da12b47eab58
ARG WIT_VERSION=v3.05a

# zlib and ncurses are both genuinely required: without ncurses the build gets
# all the way to linking the `gen-ui` helper and only then fails with
# "cannot find -lncurses", which reads like a broken source tree rather than a
# missing package.
RUN set -eux; \
    apt-get update; \
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        build-essential zlib1g-dev libncurses-dev; \
    rm -rf /var/lib/apt/lists/*

# `git clone --branch` takes a ref, never a SHA, so a pinned commit has to be
# fetched explicitly. --depth 1 against the SHA keeps it to one object walk.
# The sources live under project/, not at the repository root.
RUN set -eux; \
    mkdir -p /tmp/wit; \
    cd /tmp/wit; \
    git init -q .; \
    git remote add origin https://github.com/Wiimm/wiimms-iso-tools.git; \
    git fetch -q --depth 1 origin "${WIT_COMMIT}"; \
    git checkout -q FETCH_HEAD; \
    actual="$(git rev-parse HEAD)"; \
    [ "$actual" = "${WIT_COMMIT}" ] \
      || { echo "FATAL: wit checkout is $actual, expected ${WIT_COMMIT}." >&2; exit 1; }; \
    make -C project -j"$(nproc)" wit; \
    install -m 0755 project/bin/wit /usr/local/bin/wit; \
    rm -rf /tmp/wit

# A build that produced an unrunnable binary (missing shared library, wrong
# arch) fails here rather than inside a developer's first disc build. The
# banner is also the only place the release number is observable, so assert it.
RUN set -eux; \
    wit --version; \
    wit --version | grep -q "${WIT_VERSION}" \
      || { echo "FATAL: wit does not report ${WIT_VERSION}." >&2; exit 1; }

# Games are bind-mounted here.
WORKDIR /game

LABEL org.opencontainers.image.title="retroforge-wii-toolchain" \
      org.opencontainers.image.description="devkitPPC + libogc build box for the Retro Forge Wii target" \
      org.opencontainers.image.source="https://github.com/Clarke-inc/retroforge"

CMD ["make"]
