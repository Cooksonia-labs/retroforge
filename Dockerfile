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
# docker-cli  the three docker run calls above
# ca-certificates  the Agent SDK talks to the API over TLS
RUN apt-get update && apt-get install -y --no-install-recommends \
        zip \
        python3 \
        git \
        ca-certificates \
        docker.io \
    && rm -rf /var/lib/apt/lists/*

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
RUN npm install --omit=dev --no-audit --no-fund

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
