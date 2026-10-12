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

# Games are bind-mounted here.
WORKDIR /game

LABEL org.opencontainers.image.title="retroforge-wii-toolchain" \
      org.opencontainers.image.description="devkitPPC + libogc build box for the Retro Forge Wii target" \
      org.opencontainers.image.source="https://github.com/Clarke-inc/retroforge"

CMD ["make"]
