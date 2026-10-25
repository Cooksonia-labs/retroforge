# The SERVER's image. The build box is toolchain/Dockerfile and is a
# different thing entirely -- the two share almost nothing, which is why they
# are two images rather than one.
#
#   this image      node, express, the Agent SDK, zip, python3, git, and a
#                   docker CLIENT
#   toolchain image devkitPPC, libogc, GRRLIB, ImageMagick, elf2dol
#
# WHY THERE IS A DOCKER CLIENT IN HERE, AND WHY THAT IS NOT ENOUGH ON ITS OWN.
#
# A forge run shells out to `docker run` three times: toolchain/build.sh,
# scripts/make-icon.sh and scripts/art-retrofit.sh. So the server needs the
# client binary and a socket to talk to -- docker-compose.yml mounts the
# host's.
#
# The part that is easy to get wrong is the bind mounts those scripts pass.
# build.sh computes $REPO_ROOT from its own location and runs
# `docker run -v "$REPO_ROOT":/work`, and a -v flag is resolved by the DAEMON
# against the HOST filesystem -- not by this container. So if the code lived
# at /app in here, the daemon would look for /app on the host, not find it,
# helpfully create an empty directory, and `make` would run in an empty
# /work/games/<slug>. The failure says "no Makefile", not "your mount was
# empty".
#
# The fix is path identity: WORKDIR is /srv/retroforge and compose bind-mounts
# the host's /srv/retroforge to the same path. Then every path this container
# computes is a path the daemon can resolve, and nothing in build.sh had to
# change. That is also why WORKDIR is an absolute, deployment-shaped path
# rather than the conventional /app.
#
# Pinned by digest for the reason toolchain/Dockerfile gives for its own pin:
# development happens on arm64 and a server runs amd64, and a floating tag
# lets those drift without anyone noticing. This digest is a multi-arch index,
# so both resolve to the same Node.
# Verified multi-arch before pinning, the way toolchain/NOTES.md prescribes:
#   $ docker buildx imagetools inspect node:22-bookworm-slim
#     MediaType: application/vnd.oci.image.index.v1+json
#     Digest:    sha256:de170b39439eb0e5a3444ad7d60b015614a381e10fecae2e30ec9e735122f38d
#   $ docker manifest inspect node:22-bookworm-slim
#     linux/amd64, linux/arm, linux/arm64, linux/ppc64le
FROM node:22-bookworm-slim@sha256:de170b39439eb0e5a3444ad7d60b015614a381e10fecae2e30ec9e735122f38d

# zip      scripts/package-sd.sh refuses without it (package-sd.sh:39)
# python3  scripts/gen-art.py draws every sprite by default, and
#          package-sd.sh and make-icon.sh both shell out to it
# git      forge/exec.js reads `git status` to prove the agent did not edit
#          templates/. Without it that guard returns null and goes DARK
#          rather than failing, which is the worst of the three outcomes.
# ca-certificates  the Agent SDK talks to the API over TLS
# curl     only to fetch the docker client below; removed again after
RUN apt-get update && apt-get install -y --no-install-recommends \
        zip \
        python3 \
        git \
        ca-certificates \
        curl \
    && rm -rf /var/lib/apt/lists/*

# THE DOCKER CLIENT ONLY, AND NOT THE `docker.io` PACKAGE.
#
# Debian's docker.io is 126 MB installed and depends on containerd, runc and
# iptables -- an entire daemon stack, none of which is ever used here: this
# container talks to the HOST's daemon over the mounted socket and runs no
# containers of its own. Measured: installing it took the image to 1.65 GB.
#
# There is no docker-cli package in bookworm, so the static client comes from
# Docker's own download host and only the one binary is kept.
#
# TARGETARCH is set by buildx from the platform being built, so this is
# correct on an arm64 laptop and an amd64 VPS without a conditional.
ARG TARGETARCH
ARG DOCKER_CLI_VERSION=27.5.1
RUN set -eux; \
    case "${TARGETARCH:-amd64}" in \
        amd64) arch=x86_64 ;; \
        arm64) arch=aarch64 ;; \
        *) echo "unsupported TARGETARCH: ${TARGETARCH}" >&2; exit 1 ;; \
    esac; \
    curl -fsSL "https://download.docker.com/linux/static/stable/${arch}/docker-${DOCKER_CLI_VERSION}.tgz" \
        -o /tmp/docker.tgz; \
    tar -xzf /tmp/docker.tgz -C /tmp docker/docker; \
    install -m 0755 /tmp/docker/docker /usr/local/bin/docker; \
    rm -rf /tmp/docker.tgz /tmp/docker; \
    docker --version; \
    apt-get purge -y --auto-remove curl; \
    rm -rf /var/lib/apt/lists/*

WORKDIR /srv/retroforge

# Dependencies first, so a code change does not re-resolve the tree.
#
# `npm install --omit=dev` rather than `npm ci`, deliberately and with a cost.
# package-lock.json was generated on macOS and pins
# @anthropic-ai/claude-agent-sdk-darwin-arm64 and -darwin-x64 with
# "os": ["darwin"] constraints, so `npm ci` on linux/amd64 refuses to honour a
# lockfile whose optional set does not apply. The cost is that this resolves
# rather than reproduces; DEPLOY.md says so, and regenerating the lockfile on
# Linux is the proper fix whenever somebody is in a position to commit it.
COPY package.json package-lock.json ./
# The cache is cleaned in the SAME layer, or it stays in the image: measured
# at 490 MB for the layer against 333 MB of node_modules, so ~150 MB of it was
# npm's download cache that nothing at runtime reads.
RUN npm install --omit=dev --no-audit --no-fund \
    && npm cache clean --force

# Then the code. games/ and dist/ are deliberately absent -- see
# .dockerignore -- because they live on the volume.
COPY . .

# Loopback is the wrong default INSIDE a container: nothing outside the
# network namespace could reach it, so Caddy in a sibling container could not
# either. index.js refuses a non-loopback bind unless a sign-in provider is
# configured, which is Prompt 26's guard working exactly as intended -- so a
# public deployment has to configure GitHub, and that is the point.
ENV HOST=0.0.0.0 \
    PORT=3000 \
    NODE_ENV=production

EXPOSE 3000

# No HEALTHCHECK on purpose. The honest check is "does the gallery answer",
# which is `GET /api/games` -- and on an instance with no games that is a
# 200 with an empty list, indistinguishable from a healthy empty server. The
# compose file does the check instead, where the command can be read and
# changed without rebuilding.
CMD ["node", "server/index.js"]
