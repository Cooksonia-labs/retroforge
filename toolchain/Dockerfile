# Retro Forge build box — Wii and GameCube targets (devkitPPC + libogc).
#
# This image is the only thing that compiles console code. Nothing needs to be
# installed on a developer machine except Docker.
#
# ONE IMAGE, TWO TARGETS. devkitPPC ships both `wii_rules` and `gamecube_rules`
# and the base image installs both the `wii-dev` and `gamecube-dev` package
# groups, so the compiler, libogc and elf2dol are shared. The targets differ in
# four things only, all of them inside the rules file the game's Makefile picks:
# `$(PORTLIBS)` (portlibs/wii vs portlibs/gamecube, both plus portlibs/ppc),
# `$(LIBOGC_LIB)` (libogc/lib/wii vs libogc/lib/cube), `$(MACHDEP)` (-mrvl vs
# -mogc, which is what predefines HW_RVL vs HW_DOL), and PATH. The `%.dol:
# %.elf` elf2dol rule is byte-identical in both, which is why one .dol checker
# serves both targets. See toolchain/NOTES.md.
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
# GRRLIB -- the friendly wrapper over the GX core (sprites, PNG/JPEG,
# TrueType). Pinned to a release tag AND verified by commit, because a tag can
# be moved and a commit cannot.
#
# BUILT TWICE, ONCE PER TARGET. GRRLIB is the only dependency here that is not
# a package: nothing in dkp-pacman owns `libgrrlib.a`, so it is compiled from
# source, and a compiled library is per-target. Upstream supports GameCube
# itself -- GRRLIB/GRRLIB/Makefile switches to `gamecube_rules` and installs to
# `portlibs/gamecube` when PLATFORM=cube -- so this is two invocations of the
# prescribed command, not a patch. Its one Wii-only call, CONF_GetAspectRatio
# (which does not exist in libogc/lib/cube), sits inside `#if defined(HW_RVL)`
# in GRRLIB_core.c, and there is an `#ifdef HW_DOL` component-cable branch
# beside it: the GameCube path is upstream's, deliberate and maintained.
# ---------------------------------------------------------------------------
ARG GRRLIB_TAG=v4.6.1
ARG GRRLIB_COMMIT=8feae891610ccd08ea2d2cb5d987fc74c47ad57c

# GRRLIB's README says to install libfat-ogc, ppc-libpng, ppc-freetype and
# ppc-libjpeg-turbo first. The base image's ppc-portlibs/wii-portlibs groups
# already ship all four, so installing them would mean a network package sync
# for no gain. Assert instead: if a future base-image bump drops one, this
# fails here with a clear message rather than halfway through GRRLIB's build.
#
# gamecube-pkg-config is asserted for the same reason and is NOT cosmetic: a
# template's link line calls `$(PREFIX)pkg-config freetype2 libpng libjpeg
# --libs`, and on a GameCube build $(PREFIX) resolves through
# portlibs/gamecube/bin. Without that package the GC link fails with a
# pkg-config-not-found error that reads like a broken Makefile.
RUN set -eux; \
    for pkg in libfat-ogc ppc-libpng ppc-freetype ppc-libjpeg-turbo \
               gamecube-pkg-config wii-pkg-config; do \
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
    # Exactly the command GRRLIB's README prescribes, once per target. The
    # outer Makefile is an aggregator over depth-2 Makefiles, so each pass
    # builds libpngu and libgrrlib together.
    #
    # The `clean` in the second pass is load-bearing, not copied boilerplate:
    # both passes compile into the SAME object directory, so without it the
    # GameCube link would pick up -mrvl objects left by the Wii pass. Wii runs
    # first and GameCube second only so that a failure in the newer, less
    # travelled path cannot be mistaken for a broken Wii build.
    make -C GRRLIB clean all install; \
    make -C GRRLIB PLATFORM=cube clean all install; \
    rm -rf /tmp/grrlib

# GRRLIB's install target is a loop of `@cp` with silenced output; a partial
# install would otherwise produce a perfectly green image that cannot compile
# anything. Fail the build here instead.
#
# Both targets are asserted. libpngu is checked once and only once because it
# is genuinely shared: GRRLIB/lib/pngu/Makefile includes `base_rules` rather
# than either target's rules and installs to portlibs/ppc, which both
# $(PORTLIBS) expansions contain. That is also why the second pass reinstalling
# it is harmless rather than a Wii/GameCube collision.
RUN set -eux; \
    for target in wii gamecube; do \
        test -f "${DEVKITPRO}/portlibs/$target/include/grrlib.h"; \
        test -d "${DEVKITPRO}/portlibs/$target/include/grrlib"; \
        test -f "${DEVKITPRO}/portlibs/$target/lib/libgrrlib.a"; \
    done; \
    test -f "${DEVKITPRO}/portlibs/ppc/include/pngu.h"; \
    test -f "${DEVKITPRO}/portlibs/ppc/lib/libpngu.a"; \
    echo "GRRLIB ${GRRLIB_TAG} installed:"; \
    ls -l "${DEVKITPRO}/portlibs/wii/lib/libgrrlib.a" \
          "${DEVKITPRO}/portlibs/gamecube/lib/libgrrlib.a" \
          "${DEVKITPRO}/portlibs/ppc/lib/libpngu.a"

# The two archives must be built for DIFFERENT machines, and `test -f` cannot
# see that. A PLATFORM=cube pass that silently fell back to wii_rules would
# install a second Wii archive under portlibs/gamecube and pass every check
# above, then fail much later as an unintelligible link error in a game.
#
# CONF_GetAspectRatio is the probe because it is exactly the symbol that
# divides them: GRRLIB_core.o references it on Wii and must NOT reference it on
# GameCube, where libogc does not define it.
RUN set -eux; \
    rvl="$(powerpc-eabi-nm --undefined-only \
        "${DEVKITPRO}/portlibs/wii/lib/libgrrlib.a" | grep -c CONF_GetAspectRatio || true)"; \
    dol="$(powerpc-eabi-nm --undefined-only \
        "${DEVKITPRO}/portlibs/gamecube/lib/libgrrlib.a" | grep -c CONF_GetAspectRatio || true)"; \
    echo "CONF_GetAspectRatio references -- wii: $rvl, gamecube: $dol"; \
    [ "$rvl" -ge 1 ] \
      || { echo "FATAL: the wii GRRLIB does not reference CONF_GetAspectRatio; it was not built with -mrvl." >&2; exit 1; }; \
    [ "$dol" -eq 0 ] \
      || { echo "FATAL: the gamecube GRRLIB references CONF_GetAspectRatio; PLATFORM=cube did not take effect." >&2; exit 1; }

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

LABEL org.opencontainers.image.title="retroforge-toolchain" \
      org.opencontainers.image.description="devkitPPC + libogc build box for the Retro Forge Wii and GameCube targets" \
      org.opencontainers.image.source="https://github.com/Clarke-inc/retroforge"

CMD ["make"]
