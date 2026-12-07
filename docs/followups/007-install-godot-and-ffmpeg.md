# 007 — Godot 4.7.2 and ffmpeg are not on this machine

**Blocked on:** two installs, and the disk to hold what they produce.

## What is blocked

Everything in Prompts 49 and 51 that needs the engine. None of it has run
here, and the pull requests say so rather than implying otherwise:

- the stealth template's self-test (both missions);
- `templates-godot/top-down`'s self-test;
- the cinematic template's self-test (1 mission);
- Slack Water's self-test (21 chapters);
- any web or desktop export, so `scripts/check-godot.py` and
  `scripts/check-godot-desktop.py` have run on no artefact here;
- the GPU pass over every scene, and the trailer.

What **did** run is the whole host-side half: `make test` 2,532 passing with
0 failures, `SMOKE_DOCKER=skip ./scripts/smoke.sh` green, and the mission and
preset checks in `test/scripts/godot-template.test.js`, which exist precisely
so CI catches a broken mission without the engine.

## Why a session cannot do it

`godot --version` is "command not found" and there is no `/Applications/Godot.app`.
`ffmpeg` is absent too. The brief that commissioned this work says to ask
before installing the engine, and to take it from godotengine.org rather than
a package manager's older build — so the version is a decision, not a lookup.

## What to do

1. Install Godot **4.7.2** from godotengine.org. The prompt pack pins that
   version and `toolchain/Dockerfile.godot` pins its SHA-512.
2. `brew install ffmpeg` for the trailer, and `brew install imagemagick` if you
   want the contact sheet as a `montage`.
3. Free disk first — see the measurements below.

## The disk and memory problem, measured rather than assumed

| | this machine | what the work wants |
|---|---|---|
| free disk | **29 GB** (94% full) | the brief's own preflight asks for **≥ 30 GB** |
| RAM | **8 GB** | the brief's hard rule 7: at ≤ 16 GB a second Godot process is killed |

On top of that, from `AUDIT.md` #11: the two walk-and-talk chapters hold
1.4–1.6 GB each, and recording the trailer grew past **6 GB**. Add ~1.4 GB of
fetched textures (`templates-godot/cinematic-stealth/tools/fetch_assets.py`) and the import cache beside them.

So the trailer should be recorded **in parts** (`-- --from=N --to=M`, then
ffmpeg's concat demuxer with a 0.25 s audio fade at each join) and not before
there is room.

One more thing worth knowing before trusting a fetch: `fetch_assets.py` skips
any destination that merely exists and is non-empty, so a truncated or
rate-limited download is never retried. Check the sizes against
`templates-godot/cinematic-stealth/assets/rocketbox-manifest.json` rather than assuming a second run repaired it.

## What becomes unblocked

Every Godot gate in Parts A and B, the GPU pass, and the trailer.
