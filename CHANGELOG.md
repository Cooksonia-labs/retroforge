# Changelog

Three lines per prompt, newest first.

## Prompt 17 — the Wii brain

- Added `forge/system-prompt.md`, prepended to every forge run with `--append-system-prompt-file` (append, not `--system-prompt`, which would discard Claude Code's own system prompt and everything it knows about using its tools). Role, scope, an API cheatsheet, hardware rules and content rules, with the REAL-GAME BAR transcribed verbatim from the plan's Phase 4 preamble and framed as *"the template already has all of it, do not break it"* rather than as a list to build. The seven constraints it now owns are deleted from `instructions.js`, which points at it instead — one statement of a rule cannot disagree with itself — and the per-run message shrank 23,336 → 22,537 bytes. `description.md` became a required output: checked after the build rather than after each invocation, because it is the last thing the agent is asked for and so the first thing a budget-truncated invocation skips, which is exactly what the Prompt 16 live run did.
- **Every API fact was read out of the installed headers, and checking caught two errors in the first draft**: `GRRLIB_Init`'s failure is *negative* (the templates test `< 0`), not non-zero; and the sideways D-pad's `WPAD_BUTTON_UP` is the player's **left**, not right (`RUN_LEFT_BUTTON` in `platformer/source/config.h`). A cheatsheet the agent trusts and that is wrong manufactures precisely the invented signatures `CLAUDE.md` forbids, so it is gated: every `WPAD_`/`GRRLIB_`/`SYS_`/`VIDEO_` symbol must either appear in template or common source — which compiles `-Wall -Wextra -Werror` against the real headers, so its existence is proven — or sit on an explicit list naming the header it came from, and that list fails if an entry could have been proven from source instead. Two symbols are named *as not existing* (`WPAD_BUTTON_C`/`_Z`), so the gate has three buckets, not two.
- **Three deviations from the prompt's literal wording, all found by checking rather than assuming.** (1) It says the frame loop "ends in `VIDEO_WaitVSync`"; all three templates explicitly forbid that, because `GRRLIB_Render()` already flips *and* waits, so an extra wait halves the frame rate and — since every timer counts frames — the whole game runs at half speed, invisibly: it compiles, links, makes a valid DOL and passes all 28,934 host checks, which test arithmetic rather than the frame loop. (2) "~88MB RAM" is two pools (`SYS_GetArena1Size` + `SYS_GetArena2Size`), and stating a flat 88 invites an allocation that cannot succeed. (3) "copy a file in if it must change" is safe for a `.c` (`source/` shadows `common/` via VPATH order) and a trap for a `.h` — verified from a real build's dependency output, where `collide.o` saw `source/collide.h`, `sprite.o` saw `common/collide.h`, and `run.o`/`main.o` saw **both**; same include guard, so the layout a file sees depends on its own directory and include order, and a changed struct links cleanly while writing garbage on the console. 122 host JS checks (22 new), and `scripts/forge-smoke.sh` now proves both halves of the done-when against the real build with a stub agent — *and* proves the new requirement can fail, refusing to package when `description.md` is missing.

## Prompt 16 — forge v0

- Added `forge/` (the repo's first JavaScript: ES modules, no dependencies, no build step): `node forge/cli.js "<prompt>"` slugifies a sentence, keyword-matches a template against `templates/README.md`, copies it to `games/<slug>/`, renames it, hands it to `claude -p` running *in* the game directory, compiles with `toolchain/build.sh`, re-invokes with the compiler log up to three times on failure, then makes an icon and packages an SD zip — recording every invocation and its output in `games/<slug>/forge-log.md`. The agent gets Read/Write/Edit/Glob/Grep and **not** Bash: forge owns the build loop, so there is exactly one path to a compiler and one place its output is recorded. It does get `--add-dir templates/` because coding against a libogc signature from memory is forbidden and those headers are the only cure — which also grants write access there, so the enforcement is a `git status` diff **baselined before the run**, since several sessions work in this checkout at once and a dirty tree is normal.
- **A copied template could not build, and a copied template could be shipped as a game.** Both were latent before this prompt. The Makefiles hard-coded `../common`, which resolves only from `templates/<name>/`; from `games/<slug>/` the `$(wildcard)` found nothing *silently*, surfacing much later as an unresolved `#include`. `COMMON` now takes the first of `../common` and `../../templates/common` that exists, with an `$(error)` when neither does. And `build.sh` accepts a lone `*.dol` when it cannot find `<game-name>.dol` (`build.sh:108-117`) — so a copied `platformer.dol` was a file it would settle for, meaning a run that compiled nothing could package and ship an unmodified Cavern Run under a new name. The copy excludes build output and `assertNoArtifacts()` re-checks it; separately, `fingerprint()` refuses to package a game that is still byte-identical to the template, because a build succeeding is not evidence that any work was done.
- 100 host JS checks (`make test` now runs `test-c` and `test-js`, both with an empty-glob guard — a suite matching zero files reports green forever). The load-bearing ones are the discriminating and negative cases: three prompts each written in one template's own vocabulary must each pick that template, without which a matcher returning the default unconditionally would satisfy every other assertion including the done-when; the wandering guard is tested in **both** directions, since without the pre-existing-dirt case it would pass against an implementation that aborted on any dirty tree. The matcher is honest about the usual case — "pong but the paddles are sharks" shares no word with the catalog, so it scores 0/0/0 and reports a *default*, not a match, rather than being made to pass by adding "paddle" to a keyword list. `scripts/forge-smoke.sh` proves the seam fakes cannot, driving the real `build.sh` with a stub agent that breaks the game on call 1 and fixes it on call 2.

## Prompt 15 — the template catalog

- Added `templates/README.md` (the catalog the forge agent reads: one row per template — pitch, controls, reskin files, behaviour files, test directory) and `templates/CUSTOMIZING.md` (ten common mutations, each naming the file, the function, and which test catches a mistake). The three templates were deliberately built to one shape, which is what lets a single catalog describe all of them.
- The five highest-impact constants per template have **measured** ranges, not guessed ones: `scripts/config-sweep.py` sets each to a ladder of values, rebuilds from clean and records the first failing assertion, which the tables then cite by file and line. Three rows read "unbounded" — `SHOT_COOLDOWN_FRAMES`, `COYOTE_FRAMES` above 3, and top-down's `RUN_SPEED` upward are genuinely unconstrained by the suite, so they are pure feel. The catalog states plainly that a range means *coherent*, not *fun*, and that **no template has been played** in Dolphin or on hardware.
- The sweep found a defect in the tests it was measuring: `test_levels.c` pinned the jump apex and reach to the literal pixel values in `config.h`'s comment, so *every* non-default `GRAVITY`, `JUMP_VELOCITY` and `RUN_SPEED` failed a check about a comment rather than about the game, making all three look un-tunable. Replaced by the real contract with `levels.h` (a two-tile climb, three-tile gaps). It also corrected arithmetic twice: gravity's binding constraint is the gap, not the climb (0.48–0.63, not 0.48–0.70), and `JUMP_VELOCITY 8.4` satisfies the continuous formula but fails the *simulated* jump, because discrete frames reach less than the maths predicts — the usable floor is 8.8.
- `scripts/check-doc-references.sh` makes the done-when checkable instead of promised: 25 paths, 25 `file:line` citations and 27 function names must all resolve, bare filenames are resolved by search and an ambiguous one is an error. Proved to fail on a dead path, a line past EOF, an invented function, an ambiguous name, and — the guard on the guard — on extracting nothing at all, which is exactly what the first version did over 25 unverified citations.

## Prompt 14 — templates/top-down

- Added `templates/top-down` ("Scrap Runner"): D-pad or nunchuk stick moves the player in an arena, pickups spawn, five kinds of homing enemy (chaser, drifter, weaver, sprinter, orbiter) plus a boss, twelve stages with a boss every third — and the pickup quota *is* the boss's HP, so one verb covers the whole game including the climax. Lives, streak scoring, looping music, SD high score, both endings. Same file split as the other two templates, every file under 500 lines. `.dol` 1,569,584 bytes. Phase 4 complete: three templates, all on `common/`.
- The load-bearing gate here is that **nothing spawns on top of the player** — this template's version of the unclearable wave and the unreachable exit. `arena_free_spot()` keeps a centre-to-centre `SPAWN_CLEARANCE` from the player and everything else, refuses when a crowded arena has nowhere fair, and leaves `*out` untouched on refusal so a caller ignoring the return value cannot drop an enemy on the player. `spawn.c` was split out of `main.c` specifically so the rule is testable end-to-end with the real occupied list, not just at the placer's unit level; the player is the first entry in that list so a truncated one still contains the box that matters.
- 28,934 host checks across four test groups. Mutation-tested with `scripts/mutate.py`: arena+stages 26/26, enemy 22/22, input 14/14, spawn+run 19/19 — but eight of those needed two or three rounds, and every survivor was a test that could not *reach* the guard rather than a guard that did not work: a clearance check asserting enemies never get near the player (which is the game), a refusal path unreachable through real game state, and a slot check shadowed by the stage limit. Two real design bugs came out of it too: the weaver added a perpendicular velocity, making it 5.9 px/frame against `RUN_SPEED` 3.4 — so it outran the player while `test_stages.c`'s "nothing is faster than you" check still passed, because that reads the stage spec and not the behaviour; and the sprinter's dash was made to home, which kept every sprinter assertion green while turning it undodgeable.

## Prompt 13 — templates/platformer

- Added `templates/platformer` ("Cavern Run"): sideways Wiimote (D-pad runs, 2 jumps), gravity and a jump arc tuned in `config.h`, seven levels of `const char` art in `levels.h` — six on a rising curve plus a boss arena you clear by stomping — lives, coins, looping music, a high score on SD and both endings. Same file split as pointer-shooter (`config.h`/`levels`/`physics`/`boss`/`run`/`hud`/`main`), every file under 500 lines. `.dol` 1,569,648 bytes, +3.7 KB over pointer-shooter for a whole second game.
- Two structural fixes first, because they only bite once a *second* template exists: `hiscore` moved to `templates/common/` and made generic (stage not wave, game name at mount, `hiscore_set_stage_limit()` so a shared format still refuses level 400 of a seven-level game), and `test/` split per template — two templates each with a private `config.h` on one include path resolve to whichever `-I` comes first, silently, which would have let platformer tests pass against pointer-shooter's constants.
- 18,306 host checks. The levels are held to the jump arc `config.h` actually produces (apex `v²/2g`, derived not guessed) and a flood fill from `P` must reach the goal — a *generous* over-approximation, stated as such. Writing that gate found a bug in the gate: it checked only the destination cell, so it walked through walls and would have called an exit bricked up on all sides reachable. Mutation-tested with the new `scripts/mutate.py`: levels 17/17, physics 25/25, boss 17/17, hiscore 23/23. Three of those tallies took two or three rounds, and the survivors were all tests being masked rather than code being right — plus a genuine off-by-one where the boss's stun was ticked before its patrol, making it one frame short.

## Prompt 12 — templates/pointer-shooter

- Added `templates/pointer-shooter`: IR crosshair, A shoots hit-scan, 20 waves with a boss every fifth, six movement patterns, lives, combo scoring, looping music, and a high score written to SD. Split `config.h` (every feel constant) / `wave.c` (the curve) / `target.c` (the patterns) / `run.c` (the run's state) / `hud.c` (every pixel) / `main.c` (the rules), each file under 500 lines. `.dol` 1.57 MB — +11.7 KB over wii-starter, since libfat, GRRLIB and the audio were already linked there.
- The REAL-GAME BAR is enforced as arithmetic rather than asserted in prose: `test_wave.c` holds the boss cadence, the escalating curve, 22m40s of wave clocks against the bar's 15 minutes, a distinct pattern set per wave with something new in each, every clamp in `config.h` being reached by some wave, and every wave having more spawn capacity than the kills it demands. The save file is one checksummed line of text, so a half-written one reads as "no score" instead of replacing a real one.
- 11,096 host checks across four new suites, every one mutation-tested: 70 deliberate breakages one at a time, 68 caught. Three suites had to be sharpened first, and the holes were instructive. `test_hiscore.c` caught 13 of 21 because every bad-line case also carried a bad checksum, so nine other guards were never exercised at all — fixed by exposing `hiscore_checksum()` and forging lines wrong in exactly one way, with a control line that must *parse*. `test_target.c`'s helper relabelled a target's pattern after spawn had already set its velocity from it, hiding a real defect. And `run_add_score()` added into a `long` on the assumption it was wider than `int`; `powerpc-eabi` makes both 32 bits (verified with the cross compiler), so a large award overflowed negative and the score went backwards. The two surviving mutations are documented where they live: one is provably equivalent, the other unreachable on a 64-bit host by construction. Turning `WAVE_COUNT` down to 5 — which `config.h` recommends for reaching the ending quickly — then failed three suites for reasons unrelated to the game, all since fixed; the one check it still fails is the 15-minute bar, correctly, and `config.h` says so.

## Prompt 11 — sound

- Added `scripts/gen-sfx.py` (deterministic, all waveforms synthesised — no third-party audio) and `templates/common/sound.{h,c}` on asndlib: `sound_play(SfxId)`, `music_play(MusicMood)`/`music_stop()`.
- Effects are baked PCM (24.7 KB); music is note tables synthesised at runtime, because baking three moods came to 458 KB of audio and a 2.86 MB source file that `--gc-sections` could not drop. `.dol` grew 40 KB total.
- `test/test_sfx_data.c` enforces asndlib's "aligned and padded to 32 bytes" rule. Mutation-testing it exposed a real defect in the test Makefile — header edits triggered no rebuild, so corrupted data passed; each unit now compiles separately with its own `.d`.

## Prompt 10 — sprite, collide, and the first host-side tests

- Added `templates/common/collide.{h,c}` (AABB, circle, point-in-rect; no console dependency at all) and `sprite.{h,c}` (pos/vel/size, clamp, wrap, draw behind `#ifdef GEKKO` so the motion math is host-testable).
- Added a root `Makefile` with `make test`: 75 checks in `test/test_collide.c` and `test/test_sprite.c`, plain `cc`, sub-second, no Docker or emulator. Wired into CI.
- The suite was mutation-tested, not assumed: nine deliberate breakages introduced one at a time, all nine caught. Half-open boundary rules are documented in `collide.h` and pinned by tests.

## Prompt 9 — templates/common: state machine and text

- Added `templates/common/`: `game_state.{h,c}` (TITLE/PLAYING/PAUSED/GAME_OVER as enter/update/draw function pointers, transitions deferred to the end of a tick) and `text.{h,c}` with a hand-drawn 8×8 font built into a GRRLIB texture at runtime — no PNG, no `data/`, no generated file committed.
- Ported `wii-starter` onto both; it now flows title → play → pause → game over. `.dol` 1.50 MB → 1.51 MB.
- `toolchain/build.sh` now mounts the repo root for in-repo games so `../templates/common` resolves; out-of-repo games keep the old single-directory mount.

## Prompt 8 — Real-hardware deploy path

- Added `scripts/deploy-wii.sh <game-dir> [wii-ip]`: pushes `dist/<game>/boot.dol` to a Wii over `wiiload` (TCP 4299), run from the toolchain container so nothing extra is installed locally.
- A bounded preflight means a mistyped address fails in ~5s with an ordered checklist instead of hanging; verified it discriminates (unreachable fails, a real listener passes through to wiiload).
- README gains a complete hardware section: finding the Wii's IP, the SD-card alternative, and a five-point on-console checklist. Real-hardware transfer itself is untested — no Wii and no LAN on this machine.

## Prompt 7 — GRRLIB graphics in wii-starter

- Rewrote `source/main.c` (217 lines) on GRRLIB: coloured field, D-pad-driven rounded rectangle, IR crosshair, FPS counter; HOME still quits. `.dol` grows 317 KB → 1.50 MB as GRRLIB/png/jpeg/freetype link in.
- Deleted the `VIDEO_WaitVSync()` call: `GRRLIB_Render()` already vsyncs, so keeping both would have halved the frame rate and made the new FPS counter read 30.
- `wii-starter/Makefile` gains `LIBDIRS := $(PORTLIBS)` and the GRRLIB link line — the prerequisite `toolchain/NOTES.md` flagged after Prompt 4.

## Prompt 5 — Toolchain wrapper scripts

- Added `toolchain/build.sh` (compile → `dist/<game>/boot.dol`, last 80 compiler lines and make's exit code on failure), `scripts/make-icon.sh` (128×48 icon, deterministic colour from the title) and `scripts/package-sd.sh` (`apps/<game>/{boot.dol,meta.xml,icon.png}` zip).
- ImageMagick now lives in the toolchain image (+14 MB) rather than on the developer's machine; CI runs all three scripts on `wii-starter` and asserts the zip layout with `unzip -Z1`.
- Fixed two defects found by testing: ImageMagick stamped timestamps into the PNG (icons are now byte-reproducible), and `zip` appends to an existing archive (now removed first, verified by packaging twice).

## Prompt 4 — GRRLIB in the toolchain image

- `toolchain/Dockerfile` now installs GRRLIB v4.6.1 (pinned by tag *and* verified commit) via the README's own `make -C GRRLIB clean all install`; image size unchanged at ~607 MB.
- Proved it by compiling **and linking** a ten-line `GRRLIB_Init` test to a 1.38 MB `.dol` inside the container, through a Makefile using `LIBDIRS := $(PORTLIBS)` — the path a real game takes. Zero of the three allowed fixes were needed.
- Added `toolchain/NOTES.md`: the dependency install is skipped (all four already in the base image, now asserted), and a game still needs `LIBDIRS := $(PORTLIBS)` to see the header.

## Maintenance (after Prompt 3)

- Bumped CI actions to their node24 majors (checkout v4→v7, setup-node v4→v7, setup-buildx v3→v4, build-push v6→v7), clearing the Node 20 deprecation annotation; verified 0 annotations remain on the run.
- Pinned `runs-on: ubuntu-24.04` ahead of the `ubuntu-latest` → Ubuntu 26 migration on 2026-10-19.
- Protected `main` against force-pushes and deletion (`enforce_admins: true`); required status checks deliberately left off so the local merge-commit workflow keeps working.

## Prompt 3 — Containerised toolchain and CI

- Added `toolchain/Dockerfile` (devkitPPC pinned by multi-arch digest, `devkitPPC/bin` on `PATH`) and compiled `wii-starter` in it: a real 317,388-byte `.dol`, entry point `0x80003F00`.
- Added `.github/workflows/ci.yml`: builds the image with a GHA cache, repeats the compile, validates the DOL header, and runs `node --check` over tracked JS. Red CI blocks merges from here.
- The DOL gate was proven to bite (empty, truncated, chopped-body and zeroed-entry files all fail); CI on amd64 produced a `.dol` identical in size and entry point to the local arm64 build.

## Prompt 2 — Architecture documentation

- Added `docs/ARCHITECTURE.md`: the `.c → .o → .elf → .dol` pipeline with the real `wii_rules`/`base_rules` recipes, libogc/WPAD/GRRLIB, the VI frame loop, the Homebrew Channel SD layout, and a 10-term glossary.
- Every API claim is traced to an installed header or a cited source; 44/44 named symbols and 14/14 line citations verified against `devkitpro/devkitppc`.
- Library link order is now backed by `nm` symbol counts (wiiuse→bte 33, bte→ogc 18, all reverse directions 0) instead of convention.

## Prompt 1 — Environment & project memory

- Verified docker 29.4.3 (`hello-world`, native arm64) and git 2.50.1; Dolphin is absent — `brew install --cask dolphin`.
- Seeded the repo from `wii-starter/` + `PLATFORM_PLAN.md` + the prompt pack, with `.editorconfig`, `.clang-format` and `CHANGELOG.md`.
- Wrote `CLAUDE.md`: mission, folder map, language rules and the TypeScript ban, hard rules, and the repo discipline block verbatim.
