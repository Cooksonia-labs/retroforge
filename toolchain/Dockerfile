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

# Games are bind-mounted here.
WORKDIR /game

LABEL org.opencontainers.image.title="retroforge-wii-toolchain" \
      org.opencontainers.image.description="devkitPPC + libogc build box for the Retro Forge Wii target" \
      org.opencontainers.image.source="https://github.com/Clarke-inc/retroforge"

CMD ["make"]
