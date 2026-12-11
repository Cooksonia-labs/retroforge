# 014 — Builds on a separate machine, or gVisor, or rootless Docker

## What is blocked

The server container holds the Docker socket, so it can start containers. That
is **root-equivalent on the host**: anything that can talk to that socket can
mount the host filesystem into a new container and read or write all of it.

Quovel needs it, because building a game means running a toolchain image. The
sandboxing that exists (`toolchain/sandbox.sh`, no network in the build box, a
read-only mount of the game) limits what a *build* can do. It does not change
what the *server* could do if it were compromised.

**December 2026: this risk is LIVE on the main deployment.** The chosen host
is one DigitalOcean server running `docker-compose.yml` (`docs/DEPLOY.md` §0),
which mounts the socket -- so a compromised server process is root on that
machine. Keep that server for Quovel alone until one of the options below is
done. (The Railway fallback, §13, has no socket and so cannot build at all;
the first option below is also what would let it forge again.)

## Why a session cannot do it

This is an **infrastructure choice with a cost**, and the three answers are
genuinely different trades:

- a second machine that only builds, reached over a queue — most isolation,
  most money and most moving parts;
- **gVisor** as the runtime — good isolation, a performance cost, and a
  dependency on the host's kernel support;
- **rootless Docker** — cheapest, least isolation of the three, and some
  toolchain images may not work under it.

Picking one is Linden's decision, not a session's, and none of them can be
tested on a laptop that is also the only machine.

## Exactly what to do

1. Decide which of the three.
2. If a separate machine: give it the toolchain images, and have the server
   hand it jobs rather than a socket.
3. If gVisor or rootless: change the runtime where the compose file names the
   socket, and run the full `scripts/smoke.sh` — the Docker-dependent stages
   are the ones that will tell you whether every toolchain image still builds.

## What becomes unblocked afterwards

A Quovel that can be run for strangers without the server being one bug away
from the host. `docs/SECURITY.md` lists this as the largest piece of residual
risk that remains after Prompt 55.
