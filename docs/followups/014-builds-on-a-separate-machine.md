# 014 — Builds on a separate machine, or gVisor, or rootless Docker

## What is blocked

The server container holds the Docker socket, so it can start containers. That
is **root-equivalent on the host**: anything that can talk to that socket can
mount the host filesystem into a new container and read or write all of it.

Quovel needs it, because building a game means running a toolchain image. The
sandboxing that exists (`toolchain/sandbox.sh`, no network in the build box, a
read-only mount of the game) limits what a *build* can do. It does not change
what the *server* could do if it were compromised.

**December 2026: this now also decides whether the Railway deployment can
build at all.** Railway gives a service no Docker socket, so the site there
runs with `QUOVEL_BUILDS=off` (`docs/DEPLOY.md` §13). The first option below --
a separate build machine reached over a queue -- is the one that would let a
Railway-hosted site forge games again.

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
