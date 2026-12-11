# Changelog

Three lines per prompt, newest first.

## December 2026 — one VPS is the main deployment, and a security and bug review

- **DigitalOcean, step by step.** `docs/DEPLOY.md` §0 walks a beginner from an SSH key to a running site on one 8 GB droplet; Railway (§13) stays as a site-only fallback. `scripts/prebuild-images.sh` builds every console's image once before the site opens (the Dreamcast one alone is about an hour), and `test/scripts/prebuild-images.test.js` keeps its tags equal to the ones `build.sh`, `build-godot.sh` and `verify.sh` look for.
- **`docker-compose.yml` named the old `retroforge/wii-toolchain:dev` image**, so a server built the Wii/GameCube toolchain a second time under a name nothing else uses; it is `retroforge/toolchain:dev` now.
- **The review found two critical holes and fixed both**, with the attacks as tests: a Studio save into `.git/config` ran any command on the server (the jail now refuses `.git`, and Quovel's git ignores a repository's fsmonitor and hooks), and an in-repo build mounted the whole checkout, so a Makefile could print `.env` into its own log (now an allow-list of `templates*/` and the game). Also: repository builds shared `dist/<repo name>` across users, a `$` in a title or description was read as a replacement pattern, the 429 code was undocumented, and the Studio log route crashed whenever there was a log. `docs/SECURITY.md` rows 11-13.

## December 2026 — Railway, and the audit's fixes

- **Ready for Railway, site only.** Railway gives a service no Docker, so it cannot build: `QUOVEL_BUILDS=off` makes every build route answer `501 not_configured` and greys out the home page's prompt; `railway.json` + `deploy/railway-start.sh` put `games/`, `state/`, `workspace/` and `dist/` on the one volume (and refuse to start without it); `GET /healthz` answers Railway's checker past the host guard. `docs/DEPLOY.md` §13 is the walkthrough; `test/server/railway.test.js` pins it.
- **The dead-end game is gone.** `games/pong-but-the-paddles-are-sharks` had no build record, so its page offered nothing to download. Its real failed-build log stays as `test/fixtures/failed-wii-build-forge-log.md`; `source.test.js` and smoke stage 11 now build their C game from `templates/top-down` -- stage 11 used to SKIP without pong, a silent pass on the required gate.
- **Smaller findings.** `perf.test.js`'s twelve toolchain-gated tests now FAIL in CI instead of skipping, and locally the skip names the macOS SDK/linker mismatch (`docs/BUILDING.md`); `pointer-lock` dropped from the play iframe's `allow` (not a Permissions-Policy feature); followup 006 says what is actually left -- the routes job no longer skips, it is just not required. The server image now uses `npm ci`: the lockfile lists every platform's Agent SDK build, so the old macOS-only reason for `npm install` is gone.

## Prompt 56 — closing Quovel as a public portfolio project

- **A front page, a licence and a status.** `README.md` is now what Quovel is: what it does, what is tested, what has never been verified, how to run it, and that it is finished and not actively maintained. MIT `LICENSE` and `THIRD_PARTY_NOTICES.md` beside it; the old front page -- a by-hand Wii build guide -- moves to `docs/BUILDING.md` with its history, and `test/mcp/forge-mcp.test.js` follows it there. `docs/followups/` is reframed as what would come next if the project reopened, and gains the item nothing covered: 016, the hardware playtest, because zero games built here have ever run on a console.
- **The stack had been merged the wrong way round, and main held almost none of it.** PRs #58-#61 were merged in ascending order within 53 seconds, each into its PARENT BRANCH rather than forward into `main`, and no branch was deleted so GitHub never retargeted anything. `main` ended up with Prompt 48 alone while 74 files and 2,892 lines sat on branches: Prompt 51/52's routes-job fix, Prompt 53's demo and `demo-build.yml`, and the whole of Prompt 55. One PR from the chain tip landed the lot, with the only conflict (`docs/followups/README.md`, a strict superset) resolved to the branch.
- **Three claims in the drafted front page were false and one document contradicted another.** Slack Water has five choices, not four (`m05`, `m12`, `m16`, `m19`, `m21`); no single Godot template exports to all four platforms; and "no emulator here can show the picture" reinstated a sentence `CLAUDE.md` had already corrected in Prompt 41, when the GBA's mGBA capture started working. `docs/HARDWARE.md` had the mirror-image error -- it named the Game Boy as the console that can be seen, whose template is blocked on floating point and has never had a game to photograph.

## Prompt 55 — the security sweep

- **Critical:** games' web builds no longer run on the site's origin, where any game could act with the player's session: they play only from a separate play domain (`QUOVEL_PLAY_ORIGIN`) under a policy that lets them reach nothing but their own files, and browser play is off on a signed-in server without one.
- **High:** every Godot export is refused if its scripts can reach the network, start programs, load native code or run code they were not shipped with (`scripts/check-godot-safety.py`); cross-origin writes are refused by Origin; loopback answers only to its own host names (DNS rebinding); "Sign out everywhere" revokes every session.
- **Also:** rate limits on sign-in, key checks, builds and agent runs; OAuth callbacks from `QUOVEL_PUBLIC_ORIGIN`, not a Host header; child processes no longer inherit server secrets; a full CSP; self-hosted fonts. `docs/SECURITY.md` has the findings and what is still true.

## Prompt 53 — Slack Water's demo, on the site

- **A demo cut:** a campaign's optional `"demo"` block (first N missions, then an end card) applies only to a build with the `demo` feature tag; `build-godot.sh --desktop --demo` exports the "... Demo" presets, and `games/slack-water/tools/demo_filter.py` keeps the demo to the 10 people its chapters use (about 330 MB a platform instead of 720).
- **Godot games on the site:** a game folder with `project.godot` is `platform: "desktop"`, with no console rows or SD link, and its card says PC · Mac · Linux; Slack Water (prologue + chapters 1–3) is listed with a record and a description.
- **Found on the way:** the cinematic export presets paired each platform with the NEXT one's options, so the Mac build ignored its own bundle id; `package-godot.sh` refused every desktop-only game; and the credits named a voice engine in builds with no voices. All three fixed and tested.

## Prompt 52 — the code audit's fixes

- **CI ran none of the server's routes:** with no `npm install`, 303 server tests skip themselves; a new `routes` job installs from the lockfile, runs them with a ceiling on skips, and runs `npm audit` on runtime dependencies.
- **Dependencies:** the lockfile drops five vulnerable packages (body-parser's request-body DoS among them); every response now carries frame-ancestors 'self', X-Frame-Options, nosniff and Referrer-Policy (`server/headers.js`), and Caddy sends HSTS.
- Found by reading and measuring the repository with the full suite installed; the evidence for each is in the pull request.

## Prompt 51 — cinematic story mode, and Slack Water

- **`templates-godot/cinematic-stealth`** (now story mode's default): realistic Rocketbox people with motion capture, physically based places built in code, a cutscene director that stages any scene from data, a synthesised score and sound, checkpoints, difficulty, settings, and two new mechanics (tailing, escaping on a clock); desktop-only, with `build-godot.sh --desktop` taught that.
- **Story mode's flaws fixed:** no cutscenes or emotional arc in the schema; model text could inject milestones into `PLAN.md`; double full stops; unchecked cast, acts and twists; "hitman" and "deus ex machina" refused; a non-empty folder overwritten; a refused file re-judged on retry; too small a budget for a scripted story; the stealth hero wearing another game's three green goggle lenses; export presets that left `story.json` out of the build.
- **`games/slack-water`:** planned through `planStory` at fifteen chapters, then expanded to twenty-one in four acts — it leaves the port city for a freighter in a gale, a southern old town, a mountain rail pass and an island, and comes home; 389 lines for 15 people, four choices, two endings; all chapters pass the self-test.
- **Second pass:** every character voiced from a casting description by `make_voices.py` (Qwen3-TTS, run on the Mac; checked by speech recognition and a speaker check) with jaws, blinks and moods on the Rocketbox face rig; choices and conditional scenes; walk-and-talk chapters, a chase on foot, combat with a sidearm and cover, a sinking ship; ten new places and sixteen new people; a new interface (serif titles over live pictures, a quiet HUD, solid white subtitles with no box); a film grade; story mode taught all of it, with a fourth act for long stories.
- **Third pass:** a car chase (chapter 17: Godot vehicle physics, cars modelled in code, a night coast road built from a seed, oncoming traffic, three hits to win); freight wagons on rails as a map tile; a real train carriage with windows onto a passing snowscape; the film grade no longer turns bright warm light teal (its S-curve went negative above 1.5 on HDR values -- the "teal artefacts" were this, not the software renderer); MCP catalogue test fixed for Godot templates.

## Prompt 49 — a 3D stealth template, desktop downloads, and story mode

- **`templates-godot/stealth`:** a third-person 3D stealth game in Godot 4.7 —
  light and shadow, guards who see, hear and search, takedowns, bodies,
  cameras, locks, a pellet gun, noise makers, night vision — with a two-mission
  campaign written as JSON, CC0 art from Kenney, and a self-test that plays
  every rule and validates every mission before each export.
- **Windows, Mac and Linux downloads** for Godot games: `build-godot.sh
  --desktop`, `scripts/check-godot-desktop.py`, per-platform zips, and a
  "Download to your computer" panel on the game page.
- **Story mode:** pick a length (30 min to 10 h) and Quovel plans a campaign —
  acts, missions, a schedule of new ideas — as a `PLAN.md` that `forge studio`
  builds a mission per session (`forge/story.js`, `forge/story-cli.js`,
  `GET /api/story/shape`, and a story option on the make-a-game page).

## Prompt 48 — Quovel: a new name, a redesigned site, the review's fixes, and a Godot web track

- **Renamed to Quovel and redesigned end to end** — clean paper with a terminal
  feel, one theme, a 3-step wizard (describe → console → build) with labelled
  fields, console cards with what each needs, a "more" menu for Studio, the API
  and how-it-works, a styled 404, and no sideways scroll on phones. Display text
  only: `RETROFORGE_*`, package names and image tags are unchanged.
- **The review's fixes:** failures now say why in plain words (`failureReason`
  from the log's "Why it failed" line, `public/failure.js`); a job that died
  before scaffolding no longer shows "queued" forever (`pendingStatus`); Studio
  and Account stop showing env-var names to visitors; the forge agent fills the
  gaps a request leaves and lists them in `choices.md`, which the game page
  shows.
  - **`GET /api/match` is NOT part of this**, though an earlier draft of this
    entry said it was. `11f02d3` left it out on purpose — nothing calls it, and
    `test/server/v1.test.js`'s parity check fails on a route that is mounted
    and undeclared. The wizard's step 2 keeps Prompt 49's story mode instead.
  - **This entry landed ahead of the work it describes**, in `3eb1310`, while
    only the Godot track below was actually on `main`: the rename, the
    redesign, the 404 page, `public/failure.js`, `pendingStatus` and the forge
    half of `choices.md` all arrived later, on `prompt-48-quovel-redesign`.
    Recorded because the handoff's own pre-flight check reads this heading to
    decide whether Prompt 48 is done.
- **Godot web track:** `templates-godot/top-down` with a headless self-test
  that plays it before every export, `toolchain/Dockerfile.godot` (4.7.2,
  checksum-pinned), `build-godot.sh`, `check-godot.py`, `package-godot.sh`, and
  `/play/<slug>/` so a web build plays on its game page. Exported and played in
  Chromium with the real 4.7.2 binary; the Docker image's first build is CI's.
  Not yet a forge target — see the handoff prompt.

## Prompt 43, continued — the walk executed, and the page that said nothing

- **The stamp path was run end to end for the first time, and the badge was
  seen.** Everything Prompt 43 shipped had been read rather than executed.
  Driven over a real pty with `expect` against throwaway records: the non-TTY
  invocation refuses and writes nothing, six passes write
  `hardwareTested {device, date}` and leave every other field intact, a single
  `no` exits 1 and leaves the record `null`, the API carries the field, and the
  gallery renders exactly one badge across three cards. The throwaway records
  were deleted; **zero games are stamped**, which is still what `CLAUDE.md` and
  `docs/HARDWARE.md` say.
- **A stamped game announced itself everywhere except its own page.**
  `hardwareBadge` reaches the gallery and the forge page through `makeCard`,
  and `public/game.js` never called it -- so following a direct link to a
  verified game, which is exactly what that page's QR code produces, showed no
  evidence either way. The facts list now carries a **Real hardware** row. It
  renders the badge's OWN sentence rather than reformatting the record,
  because `hardwareBadge` trims the device and a second rendering would
  disagree with the card's hover text; and the unstamped case is stated rather
  than left blank, since a reader cannot tell "never tested" from "this page
  forgot to say". No new test: the decision half is already covered, the DOM
  half is view -- the repo's pure/view split -- and `element-ids` was
  mutation-checked to confirm it does guard the new id.

## Prompt 43 — real-hardware proof

- **The one field in `game.json` that is a claim about the physical world,
  and the trap it walked into.** `hardwareTested {device, date}` is the first
  value here that is an OBJECT, and `JSON.stringify`'s array replacer filters
  key names at EVERY depth -- so a list naming only `hardwareTested`
  serialises a stamp as `{}`, which `readGameJson` hands back as TRUTHY. The
  badge would have rendered for a game whose device and date were discarded on
  write. The obvious fix, adding the nested names to `GAME_JSON_KEYS`, breaks
  that list's own invariant -- two tests assert it EQUALS the record's
  top-level keys, which is what makes it readable as the format's spec -- so
  the schema and the replacer are now separate constants. That also moved a
  security boundary: `no-tokens-in-game-json`'s allowlist assertion guards
  "the only thing standing between a credential and a committed file", and
  after the split the list that decides what reaches the file was the
  unpinned one. Both are pinned now, and so is their difference.
- **`forge verify --hardware <slug>` is the only writer, and it cannot be
  automated on purpose.** It walks the six-point checklist -- boots, title
  readable on a real TV, input feels right, audio plays, ten minutes without
  a crash, safe power-off -- and stamps only on a clean sweep. A single no
  writes NOTHING and names the point, because the gallery's badge has no
  gradations: a stored "four of six" would be displayed by its only consumer
  as a full verification. There is deliberately no `--yes` and a non-TTY is
  refused, since no flag can mean "I watched the game run"; `--hardware`
  itself is mandatory so the command never guesses it meant the artifact
  check that `scripts/verify.sh` already does. The checklist lives in the
  module as data and `docs/HARDWARE.md` is held against it -- titles and
  numbering -- so the command and the document cannot drift.
- **`docs/HARDWARE.md` says what nothing here has done.** All nine consoles,
  each with the device, the mod or flashcart, and a rough cost band; the "what
  you need" column is `public/install.js`'s own `needs` string, held by a test,
  because a buying guide must not contradict the button somebody clicked. Two
  honesty clauses are ASSERTED rather than trusted: that nothing built here
  has ever run on a real console, and that no price was checked against a live
  listing. The launch rule is in `CLAUDE.md` -- the Wii's three templates
  stamped before the site goes public -- and it is the only gate there that is
  blocked on a person by construction. Zero games are stamped today.

## Prompt 41 — the verifier

- **One console now sees the PICTURE, and CLAUDE.md's standing sentence had to
  be corrected rather than extended.** It read "no gate here sees the PICTURE,
  on any console" from Prompt 31; `retroforge/mgba` now also carries the SDL
  frontend, `scripts/capture-frames.sh` runs it under Xvfb and takes its
  window with `xwd`, and `templates-gba/top-down` measures as a 240x160 frame
  with 5 distinct colours and 10.85% coverage -- byte-identical across two
  captures five seconds apart, 93.06% of whose pixels change when an A press
  is injected. The three findings that cost the time: `mgba-perf` is a
  benchmark tool with no frame output of any kind, the SDL frontend has no
  screenshot key either, and `xdotool key --window` silently does nothing
  because SDL ignores XSendEvent -- whose honest reading was "this game
  ignores input", which was false.
- **`scripts/check-screenshot.py` is the arithmetic, and coverage rather than
  the colour count is what carries it.** SameBoy's own probe frame has TWO
  distinct colours and is still nothing -- thirty pixels of 23,040 -- so the
  floor is on the share of pixels away from the modal colour, at 1%, picked
  out of the gap between 0.13% and 6.88% the way the Mega Drive's event-bytes
  floor was picked out of a 20x one. Stdlib netpbm, BMP and PNG, because
  there is no PIL and no numpy here; 16 bits a sample turned out to be the
  common case rather than the exotic one. Exit 1 means the frame is blank and
  2 means the capture could not be read, because those need different people.
- **`make verify` exists, thirty-eight prompts after CLAUDE.md promised it,
  and `ok` on a `bytes` row still means nobody has seen the thing run.**
  `scripts/verify-all.sh` puts every live template x console cell through
  `verify.sh` and writes `VERIFY.md`; each console declares the tier it OWES
  and earning less when the check RAN is a failure, which is what stops a
  gate quietly losing its sight. `--picture` is opt-in so the eleven pinned
  games in `check-golden.sh` do not each grow an emulator run.

## Prompt 45 — conception to SD card, memory stick or disc

- **Three installers, and no per-console code in any of them.**
  `scripts/package-sd.sh` zips from INSIDE its staging directory, so the
  archive's first path component already IS the on-media layout -- `apps/` for
  the Homebrew Channel, `PSP/GAME/` for a PSP, `<game>/` for the seven others,
  checked against all nine. Installing is therefore "extract this at the root
  of the card", so the web button, `forge install` and `forge burn` share one
  answer and none of them can be wrong for one machine. The per-console
  knowledge stays in `public/install.js`, whose new `cardLayout` copy is now
  held against the packager's own `zip_root` by a test -- the sentence on
  screen and the code that writes the files had separate sources and nothing
  would have noticed them drifting.
- **The web fallback is the MAIN path, which is a measurement rather than a
  hedge.** The File System Access API is at 30.9% global support, desktop
  Chromium only; Firefox, Safari and every mobile browser say no, and MDN does
  not call it Baseline. So the download keeps the primary button, "Install to
  card" is quiet beside it, and where the API is missing the button is ABSENT
  with the per-console steps in its place. Free space is not checked on the
  web and no figure is shown, because there is no API for a mounted card's
  free space -- `navigator.storage.estimate()` reports the origin's fuzzed
  quota. Conflicts are checked, because those can be. Two clicks, never one.
- **`forge install` asks before it writes, and `forge burn` verifies before it
  burns.** The first interactive read in this repository: it names the volume,
  its filesystem, its free space and the exact tree, accepts only a typed yes,
  refuses a non-TTY stdin rather than defaulting either way, and refuses `/`,
  `$HOME` and its ancestors on the RESOLVED path with or without `--yes`.
  Nothing mounted is a refusal, not a guess; two cards is a refusal that lists
  them. `forge burn` reads the image rather than trusting it -- signature,
  declared size against real length, and `1ST_READ.BIN` in the root DIRECTORY
  rather than merely somewhere in the bytes -- then drives `hdiutil burn` or
  prints `xorriso -as cdrecord` exactly. The Dreamcast still does not
  SELF-boot without the user's own IP.BIN, and all five surfaces say so.
## Prompt 44 — bring your own compute

- **A page that offers a way to pay is a promise, so the bar is a game that
  came out.** Three modes now, each saying who pays and where the model runs:
  the free tier on the operator's key, a user's own Anthropic *or* OpenAI key
  on this server, and `forge new --local`, which runs the agent on the user's
  own machine through their signed-in Claude Code or Codex CLI and only the
  build here. The third exists because a consumer subscription **cannot** be
  used from a server -- it is a browser login belonging to a person -- and
  that single fact shapes the whole mode. `CLAUDE.md` gained a launch rule:
  all three work before the site goes public, and `docs/COMPUTE.md` is the
  user-facing half.
- **Four quiet money bugs, each of which would have billed the wrong person
  with nothing logged.** The key store defaulted to the Anthropic verifier, so
  an OpenAI key would have been offered to `api.anthropic.com` and reported as
  "Anthropic rejected that key" -- about a key the user never gave Anthropic.
  `forgeEnv` cleared one vendor's variables, leaving a child with two
  credentials and `FORGE_PROVIDER` to choose between them. `paymentFor` asked
  only about Anthropic, so an OpenAI-only account was put on the house key and
  counted against the free tier. And the usage route did the same, so the
  meter would have reported a free tier untouched by runs that happened. The
  AAD now binds the provider as well as the owner, which forced the migration
  to RE-SEAL a v1 key rather than carry it across: an AAD lives in the GCM tag,
  so a verbatim carry would leave exactly the accounts that predate this prompt
  permanently unable to tell one vendor's key from another's.
- **`--bare` looks like the right flag for a headless agent and silently turns
  this feature off.** Its own help text: *"Anthropic auth is strictly
  ANTHROPIC_API_KEY or apiKeyHelper via --settings (OAuth and keychain are
  never read)"* -- and a subscription login is OAuth.
  `CLAUDE_CODE_DISABLE_CLAUDE_MDS=1` does the useful half and keeps the login,
  proven by differential against the real binary rather than by reading a flag
  list. A real build also showed what no unit test could: `build.sh` mounts an
  out-of-repo game as a single `/game`, so a self-contained upload failed as
  the Makefile's own "Cannot find templates/common" -- which reads as a broken
  GAME rather than as a mount one directory too deep.
## Prompt 47 — the IDE: your code, visible and editable

- **The exported source tree is FLATTENED, and the obvious layout is the one
  that breaks.** A game directory alone does not compile: its `main.c` calls
  functions declared in `templates/common`, twenty-six files that are not
  inside it. Shipping those as a sibling `common/` is what the game's own
  Makefile looks for first and it works perfectly in a checkout — and dies the
  moment `forge build` uploads the tree, because the server hands the uploaded
  directory to `import <dir>` AS the game directory, so nothing above it
  exists on the far side. Flattened into `source/`, `SOURCES` already compiles
  it and `INCLUDES` already finds its headers. Proven rather than argued: the
  extracted zip builds a 1,571,664-byte `boot.dol` in `/tmp` with nothing
  around it, and `forge open` → `forge build` round-trips the same tree
  through the server. The templates' shared-layer guard had to change to allow
  it — it tested whether `COMMON` was SET, a proxy, instead of whether the
  engine can be compiled, which is the rule.
- **Build compiles a DIRECTORY, not a branch, and `/api/build/repo` would have
  looked like it worked.** That route takes the `owner/repo` leg, which runs
  `prepareClone` — `checkout --detach origin/<default>`, `reset --hard`,
  `clean -fdx`. A Build button wired there would destroy the uncommitted edit
  AND compile the default branch instead of the user's unpushed `agent/*`
  work, reporting success the whole way. `POST /api/v1/build/project` builds
  the tree as it sits. Save commits rather than merely writing, for the
  adjacent reason: a reused clone is hard-reset before every session, so an
  uncommitted edit does not survive to the next one.
- **`git add --all` was committing build output into strangers' repositories,
  and that predates this prompt.** Since Prompt 33 the agent's own `run_build`
  compiles a clone in place, so agent pull requests could carry object files, a
  `.elf` and a `.dol`. Prompt 47 made it routine by giving the user a Build
  button over the same clone — one real run left seventeen untracked
  artefacts beside the edit. `commitAll` now stages tracked changes plus
  non-artefact untracked files; the rule is about untracked files rather than
  names, because a pathspec exclusion would silently stop committing a project
  that legitimately versions a `build/` directory.

## Prompt 37 — the public API, and a record that did not say who paid

- **`/api/v1` is a URL REWRITE, not a second registration, and that is the
  decision the rest of the prompt rests on.** "Turn the internal routes into
  a documented public API" -- and the word is *turn*: there is one
  implementation of forging a game and `/api/v1/forge` has to be it, because
  two handlers drift and the drift is invisible until somebody's script
  breaks. The obvious alternative, handing every `register*Routes` an array
  of mount points, costs a loop in each registrar and a bug in the ones
  holding per-mount state -- `registerBuildRoutes` keeps `let clients = 0`
  for the 50-stream ceiling, and registered twice that is a cap of a hundred,
  which a reviewer cannot see from the call site. One middleware rewriting
  `req.url` before dispatch has none of that. What it does cost is the twelve
  sites that built `stream`, `game`, `build` and `download` as hard-coded
  `/api/` strings: a v1 response handing back a legacy link walks a client
  off the version on its second call, so they interpolate `apiBase(req)` now.
  Not `${base}${rest}` -- `/downloads` does not live under `/api` at all, and
  an interpolation would have produced `/api/downloads/x` for every existing
  client. Every refusal gained a `code` from one frozen registry that
  re-exports the thirteen that already existed rather than respelling them,
  because `cli/api.js` imports six by value and a second copy of
  `token_revoked` is a second thing to keep in step with nothing to catch the
  drift. `fail()` now throws on a missing or unrecognised code, which is what
  made sixty-odd call sites a mechanical change rather than a hopeful one.
  **Done when: `./scripts/check-openapi.sh` -- 30 routes, 30 documented, 31
  codes -- all agree; and `node --test test/server/done-when.test.js` drives
  the whole loop with real curl, 5 pass.**

- **The cap now pauses the free tier and nothing else, and the test that
  asserted otherwise was rewritten rather than deleted.** Prompt 28 made the
  monthly cap pause the whole instance "for everybody, including an admin,
  which is the point of a cap rather than a quota" -- right about the bill,
  wrong about the blast radius. It does not pause the operator's own account,
  the one account whose spending it exists to protect, and it does not pause
  somebody forging on their own key, which is a bill this instance is not on.
  `game.json` gained `keySource`, which was three edits with one that fails
  silently: `GAME_JSON_KEYS` doubles as `JSON.stringify`'s replacer, so a
  field not listed there is dropped with no error. Absent means `house`,
  which is a reading of history rather than a convenient default; a value
  that is PRESENT and unrecognised is refused, because a cap you can escape
  by misspelling a field is not a cap. A user's own Anthropic key is stored
  under the same AES-256-GCM machinery as the GitHub tokens, verified by one
  `max_tokens: 1` call before it is written -- a shape check would accept a
  revoked or wrong-vendor key and surface it as a forge that died twenty
  minutes in, recorded as `byok` while the agent had no credential at all --
  and managed by a browser session only, never a token, because a leaked
  `forge` token should be able to spend your free tier and not to delete the
  key that stops it being free. semgrep caught the GCM tag length while that
  file was being written: Node verifies whatever length it is handed, so a
  truncated tag passes a check exponentially weaker than it looks.
  `github-tokens.js` had the identical gap and is fixed in the same commit.
  **Done when: `node --test test/server/quotas.test.js` 42 pass -- a
  free-tier stranger is still paused at the cap, the operator is not, a BYOK
  account is not, and a BYOK run's $90 does not enter the monthly total.**

- **The record did not say who paid, and only a test driven by curl found
  it.** The server resolved the key, decrypted it, put it in the child's
  environment and recorded `keySource: "house"` anyway -- because nothing
  ever told the child. An API key in the environment looks identical whoever
  it belongs to, so every BYOK run would have been counted against the free
  tier and added to the operator's cap: billed twice, silently, with every
  test green. The key travels in the environment and the word in argv, since
  argv is world-readable through `ps` and "byok" is not a secret. Mutating
  `isHouseRun` to `return true` then found a second gap of the same kind --
  no test asserted that a stored BYOK record's COST stays out of the monthly
  sum, because every cap fixture had no `keySource` at all. `docs/openapi.yaml`
  is hand-written and read by `server/yaml.js`, a deliberately strict parser:
  flow mappings, anchors, tabs and DUPLICATE KEYS are errors naming the line,
  because a lenient parser mis-reading a hand-edit would leave the spec
  parsing, `/docs` rendering, and the document describing something that is
  not the API. Rendering that page in a browser found the last bug: the curl
  examples were built from "is this a GET?", so the one for
  `POST /api/v1/device/code` told a reader to send a token they do not have
  yet. Auth is machine-readable now and the gate checks it. **NOT claimed:
  that the document validates against a third-party OpenAPI tool -- this repo
  has three production dependencies and CI installs none of them, so nothing
  here can run one. `npx @redocly/cli lint docs/openapi.yaml` on a machine
  with network npm.** **Done when: `make test-js` 1549 pass, 0 fail, 0
  skipped over 90 files, and `./scripts/smoke.sh` stages 1-4 green with stage
  4 reporting 824 constants, 90 paths and 30 routes.**
## Prompt 35 — the Studio UI, and a live log the parent could not have written

- **The workspace is gated on `requireUser`, NOT on the connect panel, and
  that one decision is what makes the feature exist on this machine.**
  `/api/github` reports `available:false` unless five separate things are
  configured, so the obvious reading of "connected repo + file tree" -- nest
  the panels inside the Connect gate -- would have made every one of them
  invisible on any instance nobody has set up an OAuth app for, including the
  one that has to demonstrate them. Every panel reads LOCAL DISK: a clone, its
  `PLAN.md`, its toolchain, the session ledger. Two gates, one page, and
  `createApp` is built in the test with no `github` key at all so the
  condition is asserted rather than assumed. **Done when: `studio.html?repo=`
  renders five milestones off the real `templates/stealth-3d/PLAN.md`, 2 of 5
  done, with no credential anywhere on the machine.**
- **The live log is written by the CHILD, because the parent is asleep.** The
  obvious approach -- tee `studioSession`'s existing `say` callback into a
  file -- cannot work, and the reason is one line: `runClaudeViaSdk` drives
  the agent with **`spawnSync`**, so the parent blocks for the whole session
  and every `say()` fires before it starts or after it ends. Teeing it yields
  six lines, ninety minutes of silence, then a burst: the end-of-run
  `.task-log.md` with extra machinery. So `sessionLogPath` travels to the
  worker through `request.json`, the single existing `record` sink at
  `agent-sdk.js` is widened to an optional `onToolCall`, and the header
  carries the start timestamp because `server/tail.js` tells a re-run from a
  continuation by fingerprinting it. **Done when: a tool call is readable by
  another process BEFORE the session ends -- asserted by reading the file from
  inside a later tool call -- and buffering instead of flushing fails six
  assertions.**
- **The build matrix names the instance, not the project, because the
  per-repository version has no data source.** Four measurements, not an
  opinion: a studio session builds for exactly ONE target; the attempt is
  recorded as `attempt N: BUILT|FAILED` with the console only in the string
  handed to the agent; `prepareClone` runs `git clean -fdx`, which destroys
  `build/.retroforge-target` every session; and `game.json` keeps one build,
  overwritten on re-run. Nine green cells would be fiction and nine "n/a"
  cells the same dishonesty inverted, so the table reports what this instance
  has forged per console and the heading says so. The project's own console is
  a strip beside it from `detectToolchain` -- whose REFUSAL is designed first,
  since it refuses on Retro Forge's own root exactly as `CLAUDE.md` predicts.
  **Done when: a console nobody has built reads "Never built here" and not
  "failed", and the refusal carries its reason and the markers it looked for.**

## Prompt 46 — pick your consoles: multi-target forging

- **A game is for the consoles its creator picks, and several is ONE forge.**
  `game.json` carries `targets: [...]`; the picker takes one or more and the
  CLI takes `--target wii,gba,psp`. One multi-console run counts ONCE against
  the daily cap, and that needed no code at all -- `server/queue.js` DERIVES
  the count from on-disk records plus in-flight forge jobs, so it holds as
  long as a run stays one `enqueue()` writing one `game.json`. A loop there
  would have multiplied it silently, which is why the comment at that call
  says so. Builds fan out INSIDE the repair loop, so a game that compiles for
  the Wii and fails for the GBA gets repaired rather than reported, and a game
  is `ok` only when EVERY console asked for built and verified. **Done when:
  one prompt forged for `wii,gba,psp` -- three packages with three distinct
  names, `verify.sh` passing per target (`bytes` for the Wii, `boot` for the
  other two), and the negative half: a stub that breaks only the GBA's draw.c
  leaves `status: failed` and NO zip at all.**

- **The prerequisite was `theme.h`, and without it the done-when could not
  have been claimed honestly.** Every non-Wii tree STAGED its gameplay out of
  pristine `templates/` while a Wii game had its own editable copies, because
  `templates/` is simultaneously the canonical gameplay copy and the devkitPPC
  console layer. So a `wii+gba` game would have shipped the real game for the
  Wii and the untouched template for the GBA -- which `forge/run.js` already
  refuses by name as "the dangerous success". The 56 constants that do not
  change when the screen does -- the title, the run length, frame counts,
  ratios, scores and every colour -- now live once, and every console's tree
  stages the GAME's copy. Proven by reading the compiler's own `-MMD` output
  rather than trusting a green build: the staged file is byte-identical to the
  Wii's, so success alone cannot tell them apart.

- **Three bugs found on the way out, each bigger than the change that
  surfaced it.** `applyRename`'s `else` branch assumed the PlayStation and
  opened an `iso.xml` six trees do not have, so `forge --target gba` -- and
  psp, genesis, n64, nds, dreamcast -- could not scaffold a game AT ALL; their
  TEMPLATES build, because `smoke.sh` builds templates, and nothing had ever
  forged one. `verifyRename`'s devkitPPC predicate had drifted from
  `applyRename`'s, rejecting N64 and Dreamcast games for lacking a Homebrew
  Channel manifest neither console can use. And the PS1's new gameplay probe
  used `EXISTS` on an unnormalised path, which CMake documents as undefined --
  it returned false for a file the container could plainly see, so a forged
  PlayStation game silently staged the pristine template and only the title
  inside the `.bin` said otherwise.

## Prompt 38 — the MCP server, and two endpoints that disagree

- **`mcp/`, Retro Forge as six tools an agent calls.** `list_templates`,
  `forge_game`, `get_build_log`, `build_repo`, `download_package` and
  `publish_to_gallery`, over stdio, authenticating with Prompt 36's personal
  access tokens and honouring its three scopes. **Its own npm package**,
  `retroforge-mcp`, rather than a second `bin` on the root: the root's
  stated design is that `npm i -g` ships a `forge` whose modules pull in
  nothing, and an MCP server must import the SDK -- a separate manifest is
  also what lets this directory honestly DECLARE a dependency where `cli/`
  may not. The rule it gets instead is builtins, siblings, and declared
  dependencies **imported lazily, in `mcp/server.js` alone**, enforced by a
  source scan that checks the KIND of import as well as the name. That is
  not a tidiness preference: CI runs `make test` with no `npm install`, and
  a static import does not make one test skip, it stops the module graph
  resolving. Tool schemas are therefore declared as plain objects and
  translated to zod at startup, so 128 of the 143 tests run on a bare
  machine and only the SDK wiring and the done-when are gated -- both
  naming their reason, because a dependency-gated skip is how a suite
  reports green while covering nothing. **Done when: `node --test
  test/mcp/e2e.test.js` -- a real server on an ephemeral port, the real
  `mcp/forge-mcp.js` as a child process, the SDK's own `Client` over
  stdio, and `a-game-about-sharks-sd.zip` on disk with its bytes checked.**

- **The first `publish_to_gallery` call never writes, and that is the
  whole mechanism.** It reads the game's current visibility and returns
  what it WOULD do -- the levels, who could then see it, and the exact
  arguments to replay -- so the decision stays the person's rather than
  the model's. CLAUDE.md asks for outward-facing actions to be confirmed,
  and an agent calling a tool is precisely the case that rule was written
  for. **Widening is gated; narrowing is not**: `public -> private` is the
  REMEDY for having published, and a round trip in front of somebody
  undoing a mistake gets the incentives backwards. Elicitation is used
  where the client advertises it and never attempted blind, since the SDK
  throws rather than degrading. Only a literal `true` confirms -- the
  string `"false"` is truthy, and a model that sent it must not publish.
  The gate is pure so the negative is provable, and it is proven twice:
  against a recording fetch that sees no PATCH, and end to end by reading
  the server's own record back.

- **Two endpoints disagree about a game that has been accepted and not yet
  scaffolded, and `get_build_log` believed the wrong one.**
  `GET /api/games/:slug` synthesises a record from the live JOB when there
  is no directory -- "a queued job has no directory yet, but it is still a
  real thing somebody can ask about" -- while the log route consults only
  the filesystem and answers 404 `no such game` for the same few seconds.
  So the FIRST poll after every `forge_game` refused, telling a model the
  game it had just made did not exist. The detail call decides existence;
  a 404 from the log after it has succeeded can only mean "no directory
  yet", and only that status is swallowed. **It was found by the
  end-to-end test and only with the whole suite running at once** -- the
  stub forge scaffolds in ten milliseconds, so a lightly loaded machine
  never opens the window and the file passed alone. A second find came
  from reading rather than running: `list_templates` was offering
  `stealth-3d`, which `forge/catalog.js` deliberately keeps out of the
  catalog, and the test missed it because it compared against the template
  DIRECTORIES -- the obvious source of truth and the wrong one.

## Prompt 36 — the forge CLI, and three scopes that were not scopes

- **`cli/`, an installable `forge` that needs Node and nothing else.** The
  directory `forge/cli.js:249` has been pointing at since Prompt 32 -- "there
  is no bin yet; Prompt 36 is the installable CLI". `login` is a device-code
  flow: print a short code and a URL, the user approves in a browser where
  they are already signed in, the terminal polls and stores a personal token
  in `~/.forge/config.json` at 0600. `new` runs a forge on the server and
  streams the same SSE the website reads; `build` uploads the folder you are
  standing in and compiles it in the server's container; `list`, `open`,
  `publish` and `tokens` are the rest. **Every module under `cli/` imports
  Node builtins and its own siblings only**, enforced by a source scan, for
  three reasons that agree: the directory is published, so reaching into
  `server/` would ship a client depending on files `files: ["cli/"]` does not
  include; CI never runs `npm install`, so a dependency would make this CLI's
  own tests the ones that skip, on precisely the bare-Node machine the
  done-when describes; and builtins cover all of it. The cost is three
  hand-copied rules -- the 0600 atomic write, the target/visibility/scope
  lists, and the upload path rule -- each of which a test imports BOTH sides
  of and compares, which turns a copy from a risk into a pinned duplicate.
  **Done when: `node --test test/cli/e2e.test.js` -- a real server, the real
  binary as a child process, a real `~/.forge/config.json` at mode 600 and
  `a-game-about-sharks-sd.zip` on disk in `./dist/`.**

- **A present `Authorization` header is AUTHORITATIVE, and that is the
  load-bearing line.** A bearer token that is malformed, unknown, revoked or
  expired is a refusal -- never a fall-through to the cookie, and never to
  `LOCAL_OWNER`. Mode 2 is why: with no identity provider `auth.js` answered
  `LOCAL_OWNER` for every request, so a fall-through would have accepted a
  REVOKED token as the operator and this prompt's done-when would have gone
  green for the wrong reason on exactly the single-operator machine it
  describes. The tests therefore run in UNCONFIGURED mode, which is the case
  that was blind; configured mode passes either way. Tokens are stored as
  `sha256(token)` rather than encrypted -- `github-tokens.js` must RECOVER
  GitHub's token and we only ever verify ours -- which also means there is no
  key to configure and `forge login` works on a clean checkout. Revocation
  leaves a tombstone, so "revoked" and "unknown" stay different answers.
  **Done when: a revoked token answers `{"code":"token_revoked"}` with exit 2
  and a no-header control on the same server still returns
  `local:operator`.**

- **An end-to-end test found two of the three scopes enforced NOWHERE.**
  `forge publish` succeeded with a forge-only token, and `forge` was unchecked
  on all three create routes -- the ones that spend money. They were granted
  at login, displayed on the approval page and listed by `forge tokens`; only
  `build` was actually wired. A scope promised everywhere and checked in one
  place is worse than no scope at all. The fix is three lines; the guard
  against it recurring is `test/server/scopes.test.js`, an INVENTORY rather
  than a sample -- a table of every route that spends money, consumes the
  compiler or is seen by strangers, each checked three ways (refused without
  the scope, **not** refused with it, **not** refused for a browser session),
  plus an assertion that the table covers every scope `PAT_SCOPES` declares.
  Two further bugs came from the same habit of letting a test disagree: a
  build counted against the owner's `maxStoredGamesPerUser`, so a refusal
  said "You have 3 games" to somebody who had none, and a build id with a
  hyphen could collide with a slugified prompt in a queue keyed by slug.
  **Done when: `make test-js` 1395 pass, 0 fail, 0 skipped over 82 files, and
  each of the three scope checks fails its inventory test when mutated away.**
## Prompts 32 & 33 — the audit pass: a marker that matched nothing

- **A detector that supported eight consoles and claimed nine.** The `genesis`
  marker matched NO file in this repository. It required `include
  ...makefile.gen` or `$(MAKE) ...-f ...makefile.gen` on one line, and
  `templates-genesis/top-down/Makefile` splits them -- `GEN_ARGS = -f
  $(GDK)/makefile.gen` is an assignment, and the `$(MAKE) $(GEN_ARGS) release`
  that consumes it names neither the flag nor the file. It LOOKED supported
  because that template also declares `RETROFORGE_TARGET ?= genesis`, and a
  declaration short-circuits the marker scan -- so the one project that could
  have exercised the marker never reached it, and a foreign SGDK repository was
  undetectable. **And detection alone would not have saved it:** `build.sh`
  wanted a `.gen`, which is written by OUR template's copy step and not by
  SGDK, so a stock checkout compiled and then died "produced no .gen"; and the
  target stamp was written to `$game_dir/build/` without creating it, so a
  project that compiles beside its sources died on a shell redirection AFTER a
  successful build. Three defects, one shape: our bookkeeping failing on
  somebody else's layout.
- **Three tests named "every" that enumerated five, seven and four.** Prompt 40
  added `nds`, `n64`, `genesis` and `dreamcast`, updated the test that counts
  the targets -- which only checks each marker's `target` STRING is in
  `TARGETS` and reads no Makefile -- and left the behavioural tables alone. So
  "every marker routes to its own target" covered 5 of 9, "every real console
  project in this repository" omitted all four new templates, and "removing a
  marker changes the answer -- every one of them" mutated 4. The fix is
  structural rather than four more rows: one `PER_MARKER_FIXTURE` table keyed by
  target feeds both the routing and the mutation test with a completeness
  assertion against `MARKERS`, so a tenth console shows up as a missing key.
  Plus the test that would actually have caught it -- strip the declaration from
  every real single-console template and assert the MARKER finds it, which is
  the path a stranger's repository takes. A both-ways `gba`/`nds` assertion,
  because devkitARM serves both and `build.sh` maps them to ONE image, so
  confusing them compiles in the right container and writes the wrong console's
  artifact. The unsupported-console refusal, which still offered five consoles
  and told a Mega Drive owner they were unsupported, is now derived from the
  marker table; its old assertion was `/devkitPro|PSPSDK|PSn00bSDK/`, an
  alternation satisfiable by any one of three words however stale the rest.
- **Done when:** `make test` **895 tests, 895 pass, 0 fail, 0 skipped** with
  dependencies present (774 + 121 skipped without, which is what CI runs);
  `./scripts/smoke.sh` stages **1-4 green**, and stage 5 green for **eight of
  nine targets** -- wii and gc through the script, then ps1, gba, psp, genesis,
  n64 and nds built directly and each passed its own oracle
  (`check-psx/gba/pbp/genesis/n64/nds`). **The dreamcast leg is UNRUN here and
  that is an image, not a defect:** `retroforge/toolchain-dreamcast:dev` is the
  one box this machine has never built, and building it compiles two cross
  compilers from source -- the local run was SIGTERMed 578 seconds into sh-elf
  GCC 13.2.0 pass1. CI builds all twelve images and runs the same file, so that
  is where this leg is proven. Every fix re-broken to prove its oracle bites --
  the old genesis pattern fails 3 tests, the stale refusal fails 1, a renamed
  `runTask` key and a plausible stand-in each fail the new seam test, a
  one-letter oracle typo fails the path check, and dropping a console from
  `build.sh`'s validator fails the new cross-language seam test. The foreign
  SGDK case proven through a real Docker build: detected `genesis` by marker
  with no declaration, `rom.bin -> dist/foreign-sgdk/genesis/foreign-sgdk.gen`,
  bytes identical to the project's own `out/rom.bin`; and no regression on ours
  -- `top-down.gen (131072 bytes)`, `check-genesis.py` OK. **Two gaps closed on
  the Prompt 32 side:** `runTask: repoTask` in `readGitHub`, the single line
  joining `POST /api/github/task` to the pipeline, had no assertion at all
  (every `runTask` in the suite is an injected fake, so renaming it leaves the
  suite green and the route answering 501); and `public/studio.js`, which had no
  test because it resolves its elements at import time, now keeps its DOM and
  hands the decision to `public/studio-view.js` -- where a stored connection
  that cannot be READ is asserted not to render as "not connected". **One thing
  is UNRUN and labelled:** the new opt-in `SMOKE_GITHUB` stage, which asserts
  the remote's default branch does not move, needs an OAuth app, a stored token
  and a throwaway repo, and spends money; its skip and refusal paths are proven,
  its live path is not.

## Prompt 40 — the Dreamcast: a burned CD-R, and a proof that had to change

- **The ninth console, and the only build box here that compiles its own
  compiler.** KallistiOS publishes no toolchain in any form -- every GitHub
  release has ZERO assets, its repository has one CI workflow and it is a
  SourceForge mirror job, `ghcr.io/kallistios/*` does not exist, and the one
  community image was last pushed 2021-03-15, five years and three minor
  releases behind. So `toolchain/Dockerfile.dreamcast` follows upstream's own
  `dc-chain` recipe and builds TWO cross compilers from source: sh-elf GCC
  13.2.0 for the SH-4 and arm-eabi GCC **8.5.0** for the sound chip, pinned
  there because support for the AICA's ARM7DI core was removed after 8.5.0.
  Two bugs on the way, both about things not being set: `ARG KOS_COMMIT` with
  no default is not placed in a RUN's environment and Docker does no
  substitution inside a RUN, so `set -u` killed the step AFTER it had printed
  the commit it resolved -- `ARG KOS_COMMIT=` is the whole fix; and dc-chain's
  default `ftpmirror.gnu.org` is a redirector that handed the build a dead
  mirror (`curl: (7) Failed to connect to mirror2.evolution-host.com`), which
  is not how an hour-long compiler build should begin. **Done when:
  `KallistiOS probe OK` from a box that builds both compilers and then links a
  program against libkallisti.**
- **Its screen is the Wii's, which BREAKS THE STAGING PROOF every other tree
  uses -- and breaks it by being correct.** Every port here detects a
  regressed staging block by asserting values that DIFFER from the Wii's: a
  320-wide assertion against a 640-wide header fails and the build stops. A
  Dreamcast screen is 640x480 and so is a Wii's, so every number in this
  tree's `config.h` is the shared one's unchanged and those assertions pass
  whichever header was found. The guard does not weaken, it STOPS EXISTING,
  while still reporting success. So `config.h` defines
  `RF_CONFIG_IS_DREAMCAST`, which no other config.h does, and
  `config_check.c` `#error`s without it -- a marker, which is the stronger
  mechanism and would have been right everywhere. **Done when: deleting that
  one macro gives `config_check.c:45:2: error: "the shared logic is NOT
  reading templates-dreamcast/top-down/source/config.h..."`, and breaking an
  unpinned constant instead gives `top-down/stages [dreamcast]: 18 of 1105
  checks FAILED` -- one group, correctly named.**
- **The strongest byte oracle in the repo, because this console's artifact has
  nothing to parse.** The build flattens an ELF with `objcopy` and runs it
  through KallistiOS's `scramble`; the result has no header, no magic and no
  checksum. Three different failures all produce a file of plausible size --
  scramble skipped, objcopy skipped, or a stale binary beside a rebuilt ELF --
  and none is visible in either file alone. So `scripts/check-dreamcast.py`
  DESCRAMBLES the binary in Python, with the algorithm transcribed from
  `scramble.c`, and compares it to the ELF's loadable image, then says which
  of the three happened. **Done when: the Python inverse reproduces
  KallistiOS's own C exactly across eight sizes including partial slices and
  multi-chunk cases (32, 64, 1024, 4096, 65536, 65568, 100000, 1000003 bytes
  all MATCH), and smoke.sh's negative control -- the unscrambled image under
  the right name, which is what a build with scramble missing produces -- is
  rejected with `the file matches the ELF WITHOUT descrambling`.**

## Prompt 40 — the Nintendo DS, the console that cost no Dockerfile

- **The eighth console, and the first that needed no new build box at all.**
  `toolchain/Dockerfile.ps1`'s rule is one image per TOOLCHAIN however many
  consoles it serves, and devkitARM serves the Game Boy Advance AND the
  Nintendo DS. Measured inside the existing `retroforge/toolchain-gba` rather
  than assumed: `libnds`, `$DEVKITARM/ds_rules`, `ndstool` and calico's
  prebuilt `ds7_maine.elf` are all already in it -- so a DS program is two
  processors and the template compiles only the ARM9, because the audio and
  touch-screen core arrives prebuilt. The cost is that the image's NAME is now
  wrong: it is named for one of the two consoles it builds, which is the thing
  that rule exists to prevent, and renaming it was deliberately not bundled
  into the prompt that added a console. **Done when: `build.sh: top-down.nds
  -> dist/top-down/nds/top-down.nds (225280 bytes)` out of an image this
  prompt did not create, and `top-down/arena [nds]: 4107 checks passed`.**
- **Three real bugs, every one found by measuring rather than by reading.**
  libnds DEFINES `SCREEN_WIDTH` and `SCREEN_HEIGHT` itself in
  `nds/arm9/video.h`, so any file including both `<nds.h>` and our `config.h`
  failed with `'SCREEN_WIDTH' redefined [-Werror]` -- this console's version
  of the Mega Drive's `config.h` collision, and `-Werror` making it a hard
  error was the GOOD outcome, because the bad one is the SDK's definition
  winning in one translation unit while ours wins everywhere else. `config.h`
  now `#undef`s both and `gfx.c` static-asserts ours against `LCD_WIDTH` and
  `LCD_HEIGHT`, turning a name clash into a check that the config matches the
  hardware. `MODE_FB0` -- the LCD-direct framebuffer, which looks like exactly
  the right mechanism -- COMPILES, RUNS AND DISPLAYS NOTHING; `grep -rl
  MODE_FB0 $DEVKITPRO/examples/nds` returns nothing, so `gfx.c` uses
  `MODE_5_2D` with a bitmap background double-buffered across two VRAM banks.
  And the cartridge BANNER shipped reading `built with devkitARM /
  http://devkitpro.org`, because `ds_rules` defaults those strings when it is
  INCLUDED and they were set two hundred lines lower, inside a branch the
  second make pass never reads. **Done when: the banner reads `Scrap Runner /
  made with Retro Forge / original content only`, read back out of the ROM by
  `scripts/check-nds.py`.**
- **Three recomputed checksums, and the first logo this repo can actually
  VERIFY.** A `.nds` carries a header CRC16, a banner CRC16 and a CRC16 of
  Nintendo's logo -- and the first two are the reverse of the obvious guess,
  which the first version of the checker got wrong: 0x15C is the LOGO's and
  0x15E is the HEADER's. `scripts/check-gb.py` can only test that the Game
  Boy's logo area is non-zero, because comparing it would mean carrying
  Nintendo's bitmap here; a CRC is a sixteen-bit fact ABOUT the bitmap that
  cannot reconstruct it, so this is the one console where the logo the
  firmware checks is genuinely verified. The run gate is honest about its
  limit with upstream's own binary as the control: our ROM and **devkitPro's
  own `ansi_console` example** both capture as ONE distinct colour under
  Xvfb, against 218 for an `xclock` control -- Debian's DeSmuME is 0.9.11 and
  current libnds is built on calico, a 2023 rewrite. **Done when: `NDS check
  OK: ... header CRC 0xC51F and logo CRC 0xCF56 both recomputed`, four
  mutations each rejected, and `NDS run OK: ... ran it for 10s without
  faulting` against `NDS run FAILED for garbage.nds ... (exit 255)`.**

## Prompt 40 — the Game Boy: two images shipped, the template blocked

- **The first gate in this repo that can see the PICTURE, and it is not on the
  console it was built for.** `toolchain/Dockerfile.sameboy` builds SameBoy's
  `tester`, which runs a ROM for N seconds and writes the final frame to a BMP
  -- and, in `Tester/main.c`, only when that frame is not blank, so "did
  anything appear" is finally a question this repo can ask. It needs RGBDS
  built from source first (`apt-cache policy rgbds` returns nothing in
  bookworm or trixie) to assemble SameBoy's OWN boot ROMs, which are
  open-source replacements and the only reason this image can exist at all.
  mGBA was tried first and measured out: `mgba-perf -N -F 60 probe.gb` exits 1
  with ZERO bytes of output while the same binary reports
  `60 frames in 45387 microseconds` for a `.gba` -- it is the GBA benchmark
  tool, not a general frontend. **Done when: `SameBoy guard OK: two models,
  two different 92230-byte frames`.**
- **Its guard is a MODEL differential, because a hand-made cartridge never
  executes.** Every other emulator box here proves itself on a ROM built with
  `printf`, so the judge never depends on the build box. SameBoy's boot ROM is
  faithful enough to run the real logo check, so a cartridge with a zeroed
  logo halts in the boot ROM -- measured: two probes, one writing BGP and one
  touching nothing, produced BYTE-IDENTICAL frames because neither ever
  started. The 48 bytes that would fix that are Nintendo's bitmap and
  CLAUDE.md's original-content-only rule is a legal boundary. So the same ROM
  is run as a DMG and as a CGB and the two frames are required to DIFFER,
  which proves the dump tracks emulator state rather than being a fixed-size
  blob the image would write for anything. **Done when: the DMG frame has 2
  distinct colours and the CGB frame has 4.**
- **The template is BLOCKED on floating point, and the blocker is telling the
  truth about the hardware.** `toolchain/Dockerfile.gb` is GBDK-2020 4.5.0 and
  is the only toolchain here besides devkitARM/devkitPPC with a native arm64
  build, so it needs no QEMU on either arch. But GBDK ships no `math.h`
  anywhere and none of its ten target libraries holds SDCC's soft-float
  helpers, and the shared game logic is float throughout. A fixed-point build
  of `templates/top-down/source` is the right answer and is a SEVEN-console
  change -- the inherited suite asserts against float values -- so it is not
  going in behind one console's branch; a soft-float library for the sm83
  would link and still miss 60 fps on a 4.19 MHz CPU with no multiply
  instruction. One fix did ship from this work: SDCC accepts no compound
  literals at any `--std`, so six `(Vec2){x, y}` in the shared `enemy.c` are
  now explicit field assignments, which every console compiles identically.
  **Done when: `find /opt/gbdk -iname '*float*'` is empty,
  `strings lib/sm83/sm83.lib | grep __fs` is empty, and a four-line float
  program exits 1 with `Undefined Global '___fssub'`.**

## Prompt 40 — the Nintendo 64, and a console no emulator here can run

- **The seventh console, and the first that built right the first time.**
  `toolchain/Dockerfile.n64` pins libdragon in two halves because upstream
  publishes them two ways: the compiler is a release `.deb` with an arm64
  build, so this box runs natively here AND on amd64 CI with no QEMU -- the
  second after GBDK to manage that -- and the library has no releases at all
  (`git ls-remote --tags` returns only toolchain builds), so it is pinned by
  commit off `preview`. A SHALLOW FETCH of that one commit, not a clone: the
  first version downloaded a decade of history and spent four hours before
  dying on `RPC failed; curl 56 GnuTLS recv error`. libdragon ships no
  `config.h`, so this tree uses the GBA's staging arrangement rather than the
  Mega Drive's inversion, and `templates-n64/top-down` then compiled and
  linked on the first attempt -- 150456 text, 28524 data, a 147456-byte
  `.z64`. It is also the first analogue stick since the Wii, so the shared
  `input_from_stick` finally has a caller on a console other than the one it
  was written for. **Done when: `N64 check OK: dist/top-down/n64/top-down.z64
  - 147456 bytes, title 'Scrap Runner', entry 0x80000400 agreed by the ELF at
  0x1E00, 1997 bytes of IPL3, CRC1 0x00000000 CRC2 0x00000000 (not checked)`.**
- **No checksum to recompute, so the oracle is an agreement between two
  tools.** Every other target has a field that proves its last build step ran
  -- the Mega Drive's SGDK checksum, the GBA's complement, the Game Boy's at
  0x14D. A `.z64` has CRC1/CRC2 and libdragon leaves them ZERO, correctly: the
  CRC is checked by IPL3, which on a retail cartridge is Nintendo's, and
  libdragon ships its own open-source replacement that does not check it. A
  checker that recomputed the CIC CRC would fail every good ROM here. So
  `scripts/check-n64.py` cross-checks the boot address `n64tool` writes at
  0x08 against the `e_entry` the LINKER wrote into the ELF embedded in the
  ROM: two tools, two places, and a stale or missing payload shows up here and
  in no other check. **Done when: three mutations each caught --
  `THE ENTRYPOINTS DISAGREE: the header at 0x08 boots 0x80000500 and the
  embedded ELF's e_entry is 0x80000400`, `the image starts 0x37804012 ... that
  is a byte-swapped .v64 (Doctor V64)`, and `holds 0 non-zero bytes, under a
  floor of 512; n64tool did not prepend an IPL3`.**
- **The first console here that NO emulator can run, traced to the line in
  both source trees.** ares is ruled out on LICENSING rather than capability:
  `mia/resource/resource.bml` embeds `Firmware/Nintendo 64/pif.ntsc.rom` and
  `cic.6102.rom`, so building it would carry Nintendo's boot ROM into this
  repo through a side door -- the ground cen64 was already ruled out on.
  mupen64plus needs no BIOS and fails differently: its `rdram.c` emulates
  RDRAM holding garbage during the boot ROM's calibration and detects that
  window by pattern-matching Nintendo's IPL3, under a comment that calls
  itself a HACK -- broadcast DELAY turns corruption on, broadcast MODE turns
  it off. libdragon's `boot/rdram.c` broadcasts MODE early and DELAY later,
  then only writes MODE per-chip, so corruption goes on and never comes off.
  All three CPU cores die and 2.5.9 has the same hack. Patching the emulator
  would fix it and is deliberately not done: a judge modified until the thing
  it judges passes has stopped being a judge. So the gate is a LOAD gate that
  says so in its own output, with every assertion derived from the file rather
  than a constant. **Done when: `N64 load OK: ... mupen64plus ingested 147456
  bytes (MD5 D0A6E57736A1EA6EC81463315217B044), read the name 'Scrap Runner'
  from the header, and started the Dynamic Recompiler.` and, on a megabyte of
  zeroes, `N64 load FAILED ... mupen64plus refused the file (exit 10)`.**

## Prompt 40 — the Mega Drive, and the first console with no framebuffer

- **The sixth console, and the first whose SDK fought the shared game.** SGDK
  publishes no Docker image of its own -- its readme says so and points at
  doragasu's, which `toolchain/Dockerfile.genesis` starts FROM, pinned by
  digest and `amd64`-only like the PS1 and PSP boxes. Five collisions between
  the SDK and `templates/`, each found by a build failure rather than by
  reading: SGDK ships its own `config.h` and `inc/ext/console.h` includes it
  by name from a SUBdirectory, so the own-directory rule misses and `-Isource`
  handed SGDK OURS -- surfacing as `conflicting types for 's8'` in a header
  neither file mentions, because SGDK aliases `int8_t` only when `<stdint.h>`
  has not been seen. So this tree INVERTS the staging every other port uses:
  `source` goes on no include path and its `config.h` is staged beside the
  shared sources, guarded by a byte-identical comparison. `<stdbool.h>` makes
  `bool` a macro and SGDK typedefs it unguarded; its `types.h` defines a
  `Circle` and `collide.h` defines a different one, so the SDK cannot enter a
  translation unit that includes the game headers -- `main.c` now includes no
  SDK header at all and `gfx.h` exposes the one fact it wanted. And `libmd`
  has no `snprintf`, `vsnprintf` or `strncmp`: adding `-lc` resolves them and
  then fails on `sbrk`, `write` and eight more, so `source/rf_format.c` is a
  bounded formatter over the `%d`, `%s` and `%u` the game actually uses,
  measured by grepping every format string in the shared tree.
- **No framebuffer, so scenery is tilemap cells and moving things are
  sprites.** Every other port draws pixels; this one cannot. SGDK's own
  `bmp.h` rules out its software bitmap engine in its own words -- 256x160 and
  "approximately 10 frames to blit an entire buffer" -- and a third of the
  frame rate is a third of the speed of a game whose every clock is a frame
  count. A vertical blank carries about 7.8 KB to VRAM; a 256x160 4bpp buffer
  is 20 KB and a full-screen 40x28 tilemap is 2.2 KB, because a cell NAMES a
  tile instead of containing one. So `draw.c` routes a rectangle by ALIGNMENT
  rather than size -- grid-aligned in position and size means cells, anything
  else means hardware sprites placed to the pixel -- and `config.h` rounds
  every drawn size up to the 8-pixel grid, which is why the player and the
  ordinary enemy are both 16 here and differ on every other console. The pause
  veil is the one place this console wins: a VDP shadow bit halves the whole
  display in hardware and spares high-priority pixels, so the pause text stays
  bright over a dimmed world for free.
- **The gate asks what the game did to the VIDEO HARDWARE, and three guards
  that would have lied got fixed.** `-l` was the obvious oracle -- "Log 68K
  code addresses" -- and the recompiler that writes them is x86-only, so on
  this arm64 machine the log came out empty; `-e` is emitted from BlastEm's VDP
  model in plain C, so `scripts/check-genesis-boot.sh` requires 40 bytes of
  hardware events a frame, measured from 99,647 for this template against
  4,836 for a ROM that only branches to itself. That closes the hole
  `check-gba-boot.sh` names in mgba-perf: the inert ROM exits 0 and reaches
  600 frames, so the exit code alone would have passed it. The checksum at
  0x18E is SGDK's XOR over the whole file and not Sega's sum from 0x200 --
  `check-genesis.py` failed on a good ROM until its source was read, and the
  accident is a good one, because the Sega formula cannot see a corrupted
  vector table and this one can. The config-guard anchor was folded away by
  `-flto --gc-sections` and reported MISSING on a build where it was present,
  fixed with `externally_visible` the way SGDK marks its own ROM header, and
  the dependency proved separately by deleting the file and reading the
  undefined reference. And `check-doc-references.sh` could not see a tree with
  a DIGIT in its name, so `templates-ps1`'s cited paths had never been checked
  -- the Prompt 39 widening that was verified in an all-letters tree.
  **Done when:** all six targets build and their artifacts are distinct
  (`ARTIFACTS want=6 count=6 distinct=6`), `check-genesis.py` and
  `check-genesis-boot.sh` pass and reject their negative controls,
  `make test-c` runs the top-down suite five times, and the picker lists six
  consoles.

## Prompt 35 — the Studio UI, and a live log the parent could not have written

- **The workspace is gated on `requireUser`, NOT on the connect panel, and
  that one decision is what makes the feature exist on this machine.**
  `/api/github` reports `available:false` unless five separate things are
  configured, so the obvious reading of "connected repo + file tree" -- nest
  the panels inside the Connect gate -- would have made every one of them
  invisible on any instance nobody has set up an OAuth app for, including the
  one that has to demonstrate them. Every panel reads LOCAL DISK: a clone, its
  `PLAN.md`, its toolchain, the session ledger. Two gates, one page, and
  `createApp` is built in the test with no `github` key at all so the
  condition is asserted rather than assumed. **Done when: `studio.html?repo=`
  renders five milestones off the real `templates/stealth-3d/PLAN.md`, 2 of 5
  done, with no credential anywhere on the machine.**
- **The live log is written by the CHILD, because the parent is asleep.** The
  obvious approach -- tee `studioSession`'s existing `say` callback into a
  file -- cannot work, and the reason is one line: `runClaudeViaSdk` drives
  the agent with **`spawnSync`**, so the parent blocks for the whole session
  and every `say()` fires before it starts or after it ends. Teeing it yields
  six lines, ninety minutes of silence, then a burst: the end-of-run
  `.task-log.md` with extra machinery. So `sessionLogPath` travels to the
  worker through `request.json`, the single existing `record` sink at
  `agent-sdk.js` is widened to an optional `onToolCall`, and the header
  carries the start timestamp because `server/tail.js` tells a re-run from a
  continuation by fingerprinting it. **Done when: a tool call is readable by
  another process BEFORE the session ends -- asserted by reading the file from
  inside a later tool call -- and buffering instead of flushing fails six
  assertions.**
- **The build matrix names the instance, not the project, because the
  per-repository version has no data source.** Four measurements, not an
  opinion: a studio session builds for exactly ONE target; the attempt is
  recorded as `attempt N: BUILT|FAILED` with the console only in the string
  handed to the agent; `prepareClone` runs `git clean -fdx`, which destroys
  `build/.retroforge-target` every session; and `game.json` keeps one build,
  overwritten on re-run. Nine green cells would be fiction and nine "n/a"
  cells the same dishonesty inverted, so the table reports what this instance
  has forged per console and the heading says so. The project's own console is
  a strip beside it from `detectToolchain` -- whose REFUSAL is designed first,
  since it refuses on Retro Forge's own root exactly as `CLAUDE.md` predicts.
  **Done when: a console nobody has built reads "Never built here" and not
  "failed", and the refusal carries its reason and the markers it looked for.**

## Prompts 32 & 33 — the audit pass: a marker that matched nothing

- **A detector that supported eight consoles and claimed nine.** The `genesis`
  marker matched NO file in this repository. It required `include
  ...makefile.gen` or `$(MAKE) ...-f ...makefile.gen` on one line, and
  `templates-genesis/top-down/Makefile` splits them -- `GEN_ARGS = -f
  $(GDK)/makefile.gen` is an assignment, and the `$(MAKE) $(GEN_ARGS) release`
  that consumes it names neither the flag nor the file. It LOOKED supported
  because that template also declares `RETROFORGE_TARGET ?= genesis`, and a
  declaration short-circuits the marker scan -- so the one project that could
  have exercised the marker never reached it, and a foreign SGDK repository was
  undetectable. **And detection alone would not have saved it:** `build.sh`
  wanted a `.gen`, which is written by OUR template's copy step and not by
  SGDK, so a stock checkout compiled and then died "produced no .gen"; and the
  target stamp was written to `$game_dir/build/` without creating it, so a
  project that compiles beside its sources died on a shell redirection AFTER a
  successful build. Three defects, one shape: our bookkeeping failing on
  somebody else's layout.
- **Three tests named "every" that enumerated five, seven and four.** Prompt 40
  added `nds`, `n64`, `genesis` and `dreamcast`, updated the test that counts
  the targets -- which only checks each marker's `target` STRING is in
  `TARGETS` and reads no Makefile -- and left the behavioural tables alone. So
  "every marker routes to its own target" covered 5 of 9, "every real console
  project in this repository" omitted all four new templates, and "removing a
  marker changes the answer -- every one of them" mutated 4. The fix is
  structural rather than four more rows: one `PER_MARKER_FIXTURE` table keyed by
  target feeds both the routing and the mutation test with a completeness
  assertion against `MARKERS`, so a tenth console shows up as a missing key.
  Plus the test that would actually have caught it -- strip the declaration from
  every real single-console template and assert the MARKER finds it, which is
  the path a stranger's repository takes. A both-ways `gba`/`nds` assertion,
  because devkitARM serves both and `build.sh` maps them to ONE image, so
  confusing them compiles in the right container and writes the wrong console's
  artifact. The unsupported-console refusal, which still offered five consoles
  and told a Mega Drive owner they were unsupported, is now derived from the
  marker table; its old assertion was `/devkitPro|PSPSDK|PSn00bSDK/`, an
  alternation satisfiable by any one of three words however stale the rest.
- **Done when:** `make test` **895 tests, 895 pass, 0 fail, 0 skipped** with
  dependencies present (774 + 121 skipped without, which is what CI runs);
  `./scripts/smoke.sh` stages **1-4 green**, and stage 5 green for **eight of
  nine targets** -- wii and gc through the script, then ps1, gba, psp, genesis,
  n64 and nds built directly and each passed its own oracle
  (`check-psx/gba/pbp/genesis/n64/nds`). **The dreamcast leg is UNRUN here and
  that is an image, not a defect:** `retroforge/toolchain-dreamcast:dev` is the
  one box this machine has never built, and building it compiles two cross
  compilers from source -- the local run was SIGTERMed 578 seconds into sh-elf
  GCC 13.2.0 pass1. CI builds all twelve images and runs the same file, so that
  is where this leg is proven. Every fix re-broken to prove its oracle bites --
  the old genesis pattern fails 3 tests, the stale refusal fails 1, a renamed
  `runTask` key and a plausible stand-in each fail the new seam test, a
  one-letter oracle typo fails the path check, and dropping a console from
  `build.sh`'s validator fails the new cross-language seam test. The foreign
  SGDK case proven through a real Docker build: detected `genesis` by marker
  with no declaration, `rom.bin -> dist/foreign-sgdk/genesis/foreign-sgdk.gen`,
  bytes identical to the project's own `out/rom.bin`; and no regression on ours
  -- `top-down.gen (131072 bytes)`, `check-genesis.py` OK. **Two gaps closed on
  the Prompt 32 side:** `runTask: repoTask` in `readGitHub`, the single line
  joining `POST /api/github/task` to the pipeline, had no assertion at all
  (every `runTask` in the suite is an injected fake, so renaming it leaves the
  suite green and the route answering 501); and `public/studio.js`, which had no
  test because it resolves its elements at import time, now keeps its DOM and
  hands the decision to `public/studio-view.js` -- where a stored connection
  that cannot be READ is asserted not to render as "not connected". **One thing
  is UNRUN and labelled:** the new opt-in `SMOKE_GITHUB` stage, which asserts
  the remote's default branch does not move, needs an OAuth app, a stored token
  and a throwaway repo, and spends money; its skip and refusal paths are proven,
  its live path is not.

## Prompt 34 — long-project mode, and the GX 3D stealth starter

- **Sessions accumulate now, and the file that makes them accumulate is
  deliberately NOT in the repository.** `forge studio <owner/repo> --milestone
  M3` reads a milestone out of the project's own `PLAN.md` -- the shape Prompt
  33 fixed for exactly this consumer -- builds the prompt from that plus
  everything earlier sessions recorded, runs the agent on an `agent/*` branch,
  marks the milestone from the agent's own verdict inside the commit, and
  appends one entry to the project memory. The memory is a SIBLING of the
  clone for three separate reasons, each of which kills the obvious design: a
  reused clone is hard-reset between sessions, so an uncommitted file there is
  gone; `commitAll` runs `git add --all`, which is the `description.md` bug one
  file over; and committing it on purpose fails too, because session 2 branches
  from `origin/<default>` and would read a memory missing exactly session 1's
  unmerged pull request. The parent writes it, from `record_note` calls -- the
  same arrangement as git, because a memory a model can rewrite is a memory
  that can lose a hardware finding in a tidy-up. `done()` requires an
  acceptance VERDICT, the one tool argument whose absence had to be a refusal
  rather than a default: `forge` writes it into `PLAN.md` and the next session
  believes that file, so defaulting either way lies. The em dash in the plan
  contract (U+2014) is not what anybody types, so the parser requires the id
  and accepts any separator or none.

- **What a session is NOT told is the design.** The milestone in full, every
  other milestone by title only, under a line saying not to work on them -- a
  session that can see them all starts on the next one, and a session that can
  see no plan re-proposes architecture the project settled two sessions ago. A
  first session is TOLD it is the first, because a prompt that merely omits the
  memory leaves a session unable to tell "this project has decided nothing"
  from "you were not told what it decided". Budgets are separate from the
  forge's and derived rather than picked: $14 and ninety minutes against the
  forge's $5 and thirty, since a measured reskin cost $5.17 over 47 turns and
  died on that cap; six builds against a repo task's ZERO, because a session
  writing console C against a cross compiler it cannot otherwise see cannot
  meet "never let a session end with a broken build". Session spend now lands
  in `state/sessions/<yyyy-mm>.jsonl` and is printed per run, and is
  deliberately NOT fed into the monthly cap -- that cap pauses the whole
  instance, and one operator's long project must not pause forging for
  strangers.

- **Three bugs the tests found before any of it ran for real.** A FAILED
  session lost everything it had learned: `repoTask` throws on one, and the
  capture only ran inside the default `runAgent` -- so in every test, which is
  the only place the default is not used, the notes and the cost and the fact
  the milestone had been attempted all vanished. A session that changed no
  files still opened a pull request, because the status line forge writes into
  `PLAN.md` was itself the diff, producing a pull request that ticked a
  milestone off and contained no work. And the memory budget was measured in
  BYTES and spent with a character slice, so the em dash in every note's
  provenance made the prompt block overshoot the cap it was enforcing -- it
  budgets by whole notes now, which also means a clipped memory never ends
  mid-sentence. Plus the pin that should have existed already: nothing asserted
  `SUBCOMMANDS` and `USAGE` agreed, and the help text still said "those four
  words" with six subcommands in the list.

- **templates/stealth-3d is the first 3D code in this repository, and it is
  deliberately NOT a forge template.** A courier crossing a lamplit depot past
  one watchman: a chase camera pulled in by a ray test so it cannot enter a
  wall, a patrol that dwells and turns while dwelling, a vision cone that is
  necessary *and* sufficient (the line-of-sight test is what makes a crate
  cover rather than furniture), and an exposure meter that fills only when the
  courier is both lit and looked at. Every other devkitPPC template is GRRLIB
  2D in screen pixels, so this is the first perspective projection, depth
  buffer, vertex array and light here. It has no catalog column, and that is
  enforced three ways -- `STUDIO_STARTERS`, the catalog test, and a new pin on
  the template picker -- because `pickTemplate` scores catalog prose against a
  user's prompt, and a column would let "a stealth game about my cat" land a
  months-long project on somebody expecting a sixty-second forge. There is NO
  trigonometry and no libm anywhere in it: facing is a unit vector, so turning
  is a lerp and a renormalise and the model matrix is built from the vector
  directly -- which is what lets the whole 3D core compile from one source for
  the host and both consoles, and therefore what lets `make test` check a
  vision cone at all. The frame boundary is still `GRRLIB_Render()`, which was
  a gate decision rather than a style one: a raw-GX loop ends
  `VIDEO_WaitVSync()`, which three assertions in system-prompt.test.js forbid
  recommending, and rightly, since GRRLIB already flips *and* waits.

- **The 60fps bar is answered by the game measuring itself, because nothing
  here can run the binary.** `templates/common/perf.c` counts vertical
  retraces through a chained post-retrace callback -- at 60 Hz a delta of
  exactly one on every frame IS 60fps sustained -- and writes the tally to the
  memory card as CSV; `forge perf <capture.csv> <owner/repo>` files it as a
  hardware finding in the project memory, exiting 0 if it held and 1 if it did
  not. `perf_held_sixty()` means EVERY frame, not almost every, because a
  threshold there would be that file deciding how much stutter is acceptable on
  somebody's television. It refuses a capture of zero frames and recomputes the
  file's own summary rather than trusting it, since "0 frames, 0% on time" in a
  permanent record reads as a measurement that failed rather than one that never
  happened. There is no running sum of microseconds anywhere in it: a total
  passes 32 bits after four hours, and `long` being 32 bits on powerpc-eabi and
  64 here means that overflow would happen only on the console, where make test
  cannot reach it. `scripts/check-model-build.sh` proves the mesh chain reaches
  the binary and is proved to BITE, because bin2s puts each blob in its own
  section and the linker drops unreferenced ones -- a loader compiled but never
  called gives a green build, a .dol of the same size, and no figures.

- **Six findings in Part 2, every one from running something rather than
  reading it.** `GRRLIB_GetMatrix()` does not exist and I called it, which is
  exactly what CLAUDE.md's rule about never coding against a GRRLIB API from
  memory is for. `courier_bin_size` is not an extern symbol at all -- bin2s
  emits it as a `static const` IN the generated header -- so a hand-written
  extern compiles perfectly and links against nothing. devkitPro's base_rules
  collects `$(DATA)` on its FIRST pass, so a .bin produced by a Makefile rule
  is invisible to the build that produced it, and an .obj left in data/ becomes
  `courier.obj.o` with no rule to make it. A camera MIN_DISTANCE clamp pushes
  the camera back INTO the wall it was pulled from, which is the
  see-through-the-world failure the pull-in exists to prevent -- a clamp that
  can violate the invariant it sits inside is worse than no clamp, so the wall
  wins and the subject is simply not drawn. A crate whose face sat at exactly
  z = -6.0 BLOCKED the watchman's patrol leg once the courier's radius was
  added, which would have stalled the clock the whole game is timed against
  after one lap. And `RF_NEEDS_STICK` was redefined over the shim's own
  constant, which compiled perfectly on the host -- that build never includes
  controls.h -- and only the cross compiler caught.

- **Two bugs found the same way: by reading what a real session was actually
  sent, rather than by any test.** `parsePlan` read the acceptance from the
  `**Acceptance:**` LINE, and every document here is hard-wrapped at about 79
  columns -- so the starter's own plan gave M1's acceptance as "`...--target
  wii` and", a criterion ending in the word "and", with M3's two other
  conditions gone. `done()` asks the agent to judge that text and `forge`
  writes the verdict into PLAN.md where the next session believes it, so a
  fragment is a milestone marked done against a criterion nobody stated.
  `markMilestoneStatus` then spliced `**Status:** done` in after that first
  line -- INSIDE the sentence. Both now share one `endsAcceptance()`: a
  paragraph ends at a blank line, another bold field, or a heading, and
  deliberately NOT at a list item, since a bulleted acceptance is one criterion
  in parts. The corpus missed it because every acceptance fixture fit on one
  line: it varied the separator, the heading level, the ordering, duplicate ids
  and CRLF, and never varied wrapping. The new pin is on the SHIPPED plan --
  no acceptance may end on a dangling conjunction -- because the artifact
  triggered the bug on all five of its milestones while every fixture stayed
  green.

- **The studio path had been sending the GAME system prompt, and nothing could
  have noticed.** It passed no `systemPromptPath`, so it took the default:
  21,772 bytes of "customise a Wii game template" for an agent writing GX 3D in
  somebody else's repository. Not just 11 KB of waste on every turn of a
  90-minute session -- it carried a `request_art` contract and an instruction
  to finish by writing `description.md`, which `DESCRIBE_MILESTONE` **refuses**
  because that write root is a stranger's checkout. (`request_art` IS on the
  studio set, which I had wrong at first: `STUDIO_TOOL_NAMES` derives from
  `TOOL_NAMES` and the worker leaves it unwired so it refuses. Sending its
  contract is therefore worse rather than better -- a contract reads as a
  promise.) An agent told to do things its tooling blocks
  spends turns fighting it. `forge/studio-prompt.md` (10,121 bytes) replaces it,
  with every GX and `gu*` signature read out of the container's headers and
  gated the same way the game prompt's are -- plus a macro exception for
  `guMtxConcat`, which `gu.h` `#define`s to `c_guMtxConcat` or
  `ps_guMtxConcat`, so grepping for a prototype finds nothing and a symbol
  checker would call a real API absent. The load-bearing test is the WIRING
  one, since a wrong-but-plausible prompt fails nothing: `studio.js` must pass
  that constant and name the game prompt nowhere, and a second test refuses the
  lazy fix of pointing it at `system-prompt.md`.

- **It also says to verify, which no prompt here had said to a studio agent.**
  `forge` does not run the project's tests before it commits -- the pull
  request is the gate and a human is the reviewer -- so until CI runs, the
  agent's verdict is the only evidence attached to the work, and the old prompt
  never once told it to run anything. The new section names the two ways a
  verification lies: reading a *wrapper's* exit code, because a pipeline
  reports the LAST command's status and a suite that died then shows success
  with no output; and reading a pass without its SKIPPED count. Every new guard
  in this prompt is proved to bite -- 18 mutations, 18 caught, 0 survived,
  across the cone and slab maths, the stealth meter, `perf_held_sixty`, the
  memory heading parse, the capture recompute, the prompt budget, both halves
  of the acceptance fix, and the prompt wiring itself.

## Prompt 33 — import any homebrew project

- **The agent can build what it clones now, and most of the work was already
  done.** `toolchain/build.sh` turned out to map all five targets to images
  already, to mount a directory from OUTSIDE this repo already (the `*)` arm of
  its mount case), and to find the produced artefact without being told its
  name — preferring `<dir>.dol`, accepting a single `.dol`, refusing when
  several exist. The one thing it could not do was guess `--target`, so
  `forge/toolchain-detect.js` supplies it and `forge import` is the sequence
  around it. Every marker was read out of a real file rather than recalled, and
  **comments are stripped first**: the PS1 CMakeLists names
  `psn00bsdk_add_executable` in a comment as well as calling it, so a raw-text
  scan would route any project whose comments merely *mention* a toolchain. A
  declared `RETROFORGE_TARGET` is read before the markers, because our own
  templates include two rules files and pick with `ifeq`; two consoles and no
  declaration is a named refusal rather than a coin toss, and exits **2** —
  "we cannot build this" is a different answer from "it did not compile".
- **The done-when, both halves, with no `--target` anywhere.**
  `forge import ./wii-starter` detects wii from the repo's own Makefile and
  passes the DOL oracle; `forge import Linc138/night-courier` clones a
  purpose-built self-contained GBA game, detects gba, builds, passes
  check-gba.py and boots 600 frames in mGBA. wii-starter is imported BY PATH
  and that is not a shortcut: its Makefile reaches into `../templates/common`
  for `game_state.h`, `sound.h` and `text.h`, so as a standalone clone it does
  not compile at all. Vendoring the shared engine into a copy would be "zero
  manual config" with the configuration moved somewhere a reader cannot see it.
  With no `PLAN.md`, the agent read the codebase and opened one as a pull
  request — and its M2 milestone correctly caught a real bug in the game I had
  just written, that the delivery pips run out of screen around 39 and get
  clamped into a sliver.
- **Two bugs the live run found, both invisible to the suite.** `forge import`
  failed every time with `could not reach GitHub: fetch failed` — because the
  sequence is getRepo, then a NINETY-SECOND agent session, then createPull, and
  undici reuses a keep-alive socket GitHub closed while we were not looking.
  Prompt 32 never met it: its agent was a stub returning in milliseconds, so
  the *gap* is what was new, not the network. The diagnostic was my own fault
  first — undici says only "fetch failed" for every transport problem there is,
  and the error dropped the cause chain, so twenty minutes went on the network
  before `.cause` turned out to say "other side closed". A GET now retries
  once; a POST does **not**, because a transport failure does not mean the
  request went unprocessed, so `createPull` asks `findPullByHead` whether the
  work already landed before re-posting. And re-runs: the plan task always
  lands on `agent/propose-plan`, so a second run meets either its own open
  pull request (report it, and do not pay for a second opinion) or a branch
  with none, which is debris from a run that pushed and then failed — without
  `--force-with-lease` the next run dies on a raw `non-fast-forward` git hint.

## Prompt 32 — GitHub connect

- **The agent can work in somebody else's repository now, and the whole prompt
  is three constraints rather than a feature.** Connecting is a SECOND OAuth
  grant, not an edit to sign-in: `server/auth.js` already ran the GitHub web
  flow and deliberately asks for `scope: ''` and throws the token away, keeping
  only the numeric id, because a sign-in that could read your private
  repositories is one nobody should accept. So `/github/connect` is its own
  round trip with its own signed state cookie, asking for `repo` — and
  `server/github-tokens.js` encrypts what comes back with AES-256-GCM under a
  dedicated `RETROFORGE_TOKEN_KEY`, binding the OWNER ID in as additional
  authenticated data so a record cannot be moved between users. Never derived
  from `SESSION_SECRET`: rotating that is documented as how you revoke every
  session, and if it also made every token undecryptable a routine act would
  quietly break every connected repo. There is no plaintext fallback, because a
  store that degraded when misconfigured would be the worst failure mode
  available — it would appear to work. "Never in `game.json`" was already
  structurally true (the record is written through a thirteen-key
  `JSON.stringify` replacer, so a fourteenth field is silently
  unrepresentable), and is now a test that pins the allowlist by value.
- **"It never commits to the default branch" is five layers, and the first one
  is that the agent has no git tool.** `forge/repo-worker.js` gives it
  read/write/list over one checkout and nothing else, so it cannot commit
  anywhere — `forge/git.js` does every git operation from the parent after the
  session ends. Behind that: task names go through git's own
  `check-ref-format` rather than a regex (`../main` becomes `agent/main`,
  neutralised rather than merely rejected), `commitAll` requires HEAD to be a
  branch AND to start with `agent/` AND not to be the default branch, the push
  names an explicit `HEAD:refs/heads/agent/<task>` refspec because a bare push
  obeys `push.default`, and a remote that will not say what its default branch
  is causes a REFUSAL rather than a guess at `main`. The third condition is
  unreachable against an ordinary repo, so its test builds one whose default
  branch is literally `agent/main`. The token never reaches argv or
  `.git/config`: `GIT_ASKPASS` carries it in the environment and
  `credential.helper` is forced empty, because macOS would otherwise copy it
  into the login keychain where nothing here could revoke it.
- **Verified against a real repository, which is how the two worst bugs were
  found.** Two live pull requests on a throwaway repo, with `main` byte-identical
  (`7c464716`) afterwards, the token in 0 files under `.git/`, and the second
  task's branch carrying only its own file — the clone-reset working. The first
  live run showed `done **failed** — description too short`, which led to
  `done()` writing `description.md` into the agent's write root: on a repository
  task that root is a stranger's checkout and `git add --all` would have
  committed a Retro Forge artefact into their pull request. It only missed
  because the stub's description was nine words and the floor is fifteen — one
  longer sentence from shipping. `DESCRIBE_CHANGE` turns it off. The other:
  `createPull`'s retry for an over-long description matched `/too long/` where
  GitHub sends `code: "too_long"`, so the retry existed, read correctly, and
  would have discarded every completed task whose log ran past the limit. Both
  are the kind of defect that only a live run produces. Disconnect revokes
  `/applications/{id}/token` and never `/grant` — the same OAuth app performs
  sign-in, so `/grant` would silently sign the user out — and still deletes our
  copy when GitHub is unreachable, because keeping a token the user asked us to
  drop is the worse outcome.


## Prompt 39 — the PSP, and five consoles in one dropdown

- **The fifth console, and the second that can actually be run.**
  `toolchain/Dockerfile.psp` is pspdev/PSPSDK on Alpine and `amd64`-only, so it
  runs under QEMU like the PS1 box and unlike the GBA's — measured with
  `docker manifest inspect`, because the answer differs per vendor and getting
  it wrong costs either a wasted emulation penalty or an exec-format error on
  every compile. `templates-psp/top-down` draws through the GU as flat
  `GU_SPRITES` quads, which is the easiest of the three ports: a hardware
  scissor means `draw.c` carries no clipping code at all where the GBA's clips
  every span by hand, real per-pixel blending means `COL_VEIL`'s alpha is
  honoured exactly rather than approximated, and 60 characters a line against
  the GBA's 30 meant the HUD kept all four of the Wii's columns. `EBOOT.PBP` is
  **not** automatic: `build.mak` only assembles one if the Makefile asks via
  `EXTRA_TARGETS`, so a template that forgets the line builds a plain ELF and
  exits 0. `scripts/check-pbp.py` parses the container — PARAM.SFO and the
  executable section both really present — and `scripts/check-psp-boot.sh`
  boots it in headless PPSSPP under a timeout. That is LIVENESS, and the first
  version of this entry claimed a non-blank-frame check it cannot do:
  `--screenshot-save` is on PPSSPP's master branch, the image is pinned to the
  latest release, and at that tag `--screenshot` only sets a comparison
  reference. Caught by reading the pinned tag's own usage block instead of
  master's comments -- after writing the claim into five files.
- **Five build boxes became one product with five consoles.** The console
  picker was five literal `<option>`s in `index.html`, so a new target was
  forgeable through the API and unselectable in the browser with nothing going
  red — the same bug `public/order.test.js` records for the gallery's template
  filter, fixed the same way: `forge.js` now fills it from `TARGETS`, and
  `test/public/picker.test.js` fails if a list is written back into the markup.
  Gallery cards gained a console badge from the `game.target` that was already
  on every row and ignored. Two live bugs fell out on the way: `gameSummary()`
  probed for `<slug>-sd.zip` whatever the console was, so a finished PlayStation
  game reported no download while its package sat in `dist/`; and
  `forge/cli.js`'s zip regex had stopped matching anything at all, because
  `package-sd.sh` prints a basename and four of five targets have no `-sd` in
  their name.
- **The inherited tests found a real one, which is what they are for.** The
  root Makefile now compiles `test/top-down/` a third and fourth time against
  the GBA's and PSP's `config.h` — one assertion set, four screens — and
  `test_stages.c` failed immediately on `RUN_SPEED - hardest > 0.5f`. Half a
  pixel per frame is a sensible floor at 640x480 and nonsense at 240x160: the
  GBA scales every distance and speed by a third, so its margin is 0.36 px/frame
  and **proportionally identical** to the Wii's 1.04 of 3.4. The number that was
  wrong was the test's, not the port's, and it is now a fraction of the player's
  speed — all five targets sit at ~31%. `scripts/check-config-constants.sh` also
  globbed `templates/` only, so three sibling `config.h` files had never been
  checked for dead constants; widened, it reports 447 across four trees.

## Prompt 30 — the PlayStation 1, on PSn00bSDK

- **The first target that shares nothing with the toolchain before it, and `-I` order turned out not to be able to pick a template's `config.h` at all.** MIPS R3000A instead of PowerPC, PSn00bSDK instead of libogc, CMake instead of make, a second image (`toolchain/Dockerfile.ps1` — upstream ships no Dockerfile, so it downloads both published archives, pinned by SHA256s computed here because the GitHub API reports `digest: null` for every asset; **both** archives are needed, as the SDK zip carries a `mipsel-none-elf-gcc` with no `cc1` behind it), and a `.bin`/`.cue` disc image instead of an executable. What it *does* share is the game: ~1,500 lines of console-free C compiled from `templates/top-down/source` against a 320×240 `config.h`. **And that sharing nearly shipped broken, silently.** C resolves a quoted `#include` against the *including file's* own directory before any `-I`, and the shared sources sit beside the **Wii** `config.h` — so measured both ways round, `cc -I<ps1> -I<wii>` and `cc -I<wii> -I<ps1>`, the Wii config wins, with no warning either way. A PS1 build would have drawn a 612×404 arena on a 320×240 screen at exit 0. Both build systems now STAGE the shared sources into a directory holding no `config.h`; `source/config_check.c` static-asserts PS1 values *through the shared headers* and was proven to bite (9 errors unstaged, 0 staged). **That guard alone is not sufficient and the control is what showed it:** reverting only the SOURCE list to the unstaged paths, leaving the staged headers, builds cleanly with every assert passing — `config_check.c` reaches `config.h` through the staged headers and never notices, while `arena.c` compiles against 640×480 and `hud.c` against 320×240. So `CMakeLists.txt` asserts the RULE — every game source must live under the stage dir — and that control exits 1. Geometry needed no sweep in the end: halving `ARENA_MARGIN` and `HUD_HEIGHT` *exactly* makes the playfield 306×202, similar to the Wii's 612×404 in both axes, so `SPAWN_CLEARANCE 48` is the exact equivalent of 96 and holds an identical 35 slots against a worst case of 10.
- **The legal line is `psxgte`, and it is asserted on the artifact rather than stated in a build file.** PSn00bSDK's maintainer says the project "cannot really be considered clean room … with the exception of the GTE library which still has some Sony code", which collides with `CLAUDE.md`'s outright ban. The resolution is mechanical: this game is 2D — a clear, a filled rect, a one-pixel outline, a filled disc, a semi-transparent veil and an 8×8 glyph — all five of `psxgpu`'s translation units were read and none touches the GTE, and `PSN00BSDK_EXECUTABLE_LINK_LIBRARIES` is overridable, so `psxgte` and `smd` are simply absent and a GTE call **fails to link**. The gate checks the ELF for **0 GTE symbols and 0 COP2 opcodes**; both halves are needed, because `inline_c.h` emits COP2 *inline* and leaves no symbol for a symbol scan to find. **And both regexes were proven to detect**, since a grep that matches nothing looks exactly like a clean binary: run against PSn00bSDK's own `libpsxgte_exe_gprel.a` they report 5 symbols and 152 COP2 opcodes. No licence data is embedded either (`iso.xml` has no `<license>` tag — that string is region-specific Sony code), which is stated wherever the output is mentioned rather than left to be discovered. The console layer was written from the installed headers, never from memory: pad polarity is **active low** — a pressed button reads as a *cleared* bit, the inverse of every other target here, confirmed from two SDK examples and inverted once in `pad.c`; and glyph texels are mid-grey `0x4210`, not white, because a textured primitive is modulated as `(texel × colour) / 128`, so 128 passes a tint through exactly while white would double every shade and render `COL_DIM` as `COL_TEXT`. `-fno-strict-aliasing` is a **correctness** flag, not a mute: the SDK's whole primitive API puns pointers to `P_TAG *`, and with strict aliasing in force the optimiser may reorder or drop one of two writes to the same storage — a display list corrupted at `-O2` only.
- **Running the opt-in gates for the first time since Prompt 28 found five bugs, four of them pre-existing, and two guards I had just written did not work.** (1) **`toolchain/build.sh` broke the Wii *and* GameCube builds** — `set -u` plus macOS's bash 3.2 makes expanding an **empty** array an unbound-variable error, and `platform_args` is empty for every target except `ps1`, so the **default** target was the broken one and it would have passed on CI's Linux and failed only on a Mac. (2) **Forge printed a path that did not exist**: `runPackage`'s regex knew only `-sd.zip`, so a ps1 package returned null and `finish.js`'s `?? join(..., '${slug}-sd.zip')` supplied a file nobody had written — the run succeeded and the one line telling the user where the zip was pointed at nothing. The fix lives in the production `runPackage`, not in `finish.js`: putting an `existsSync` in the injectable seam failed 44 tests that were not wrong about anything, because every test double returns output text without writing a file. (3) The `game.json` key pin was stale at 11 keys; its own comment three lines up already said *"a pin nobody runs is not a pin"*. (4) The headless/SDK parity check compared `costUsd` and `tokens`, which measure the *invocation* that this stage deliberately makes different — it could only ever fail. (5) **`forge/scaffold.js` refused a PS1 game outright**, requiring a `Makefile` *and* a `meta.xml`; it now decides per project KIND rather than by relaxing the universal list, which was the easy change and the wrong one since a Wii game with no `meta.xml` is broken and this is the only thing that notices. My own two slips: `(void) rf_ps1_config_checked;` created no reference at all, so the anchor was decorative and `config_check.c` could have been dropped with every assertion silently off (`nm | grep -c` → 0); and a `--target ps1 --dry-run` acceptance test made **real model calls**, because `run.js` calls the content gate *before* the dry-run short-circuit — 9.3 seconds, real money, a guaranteed CI failure, and a scaffolded `games/a-game` left behind. `scripts/forge-smoke.sh`'s own footnote had prescribed the fix after the identical mistake in Prompt 29. **Done when: a forge run with `target=ps1` produces a `.cue`** — `forge-smoke.sh` drives the real CLI, preparer, CMake build and packaging with only the agent stubbed, and asserts the record says `ps1`, the game came from `templates-ps1/`, `check-psx.py` passes on the forged cue (boots `TOPDOWN.EXE`, entry `0x80016E20`, load `0x80010000`, 36,864 bytes of code), and the repair loop really read a `mipsel-none-elf` compiler log. `./scripts/smoke.sh` green end to end (`SMOKE_EXIT=0`, 9 stages); `make test` exit 0 — 25 host C binaries, 746 JS tests, 0 failures, **0 skipped** with a sibling checkout's `node_modules` symlinked. **And the two existing consoles are provably untouched: both `boot.dol`s are BYTE-FOR-BYTE IDENTICAL to `origin/main`'s** — Wii `2bef6a37…` at 1,570,736 bytes, GameCube `ad600f64…` at 1,414,744 — built from a worktree at `c2a7d5b` and `cmp`'d, which is a stronger claim than the "0 symbols removed" the plan asked for and the right one here, since the only shared edits are a header include swap and two macros no console source reads. **"Boots in DuckStation" is UNPROVEN, and the blocker is the EMULATOR'S BIOS ALLOWLIST rather than anything in the disc image — which is worth knowing precisely, so nobody debugs the `.cue`.** The plan left two things unsettled and both are now settled, one of them favourably. **OpenBIOS was found:** every stale reference points at `grumpycoders/pcsx-redux`, but the GitHub *org* moved to `pcsx-redux/pcsx-redux` AND OpenBIOS was split out into `pcsx-redux/nugget` — so a search against the old owner returns zero hits, which reads exactly like "it does not exist" and is what looking in the wrong place produces. It publishes no prebuilt image, but nugget's `common.mk` declares `PREFIX ?= mipsel-none-elf`, which is precisely the toolchain `Dockerfile.ps1` already installs — so `scripts/build-openbios.sh` builds it with no new image and no second compiler, first try, into a gitignored `dist/`: 524,288 bytes (the correct 512 KB) and 32.5% non-zero, both asserted rather than assumed. **DuckStation then refuses it**: it hashes each BIOS image, matches against a table of known retail hashes, and under `-batch -nogui` waits forever for the "continue without selecting a BIOS image?" answer that no dialog can supply. The differential that proves this is not our artifact's fault: run with `-bios` and **no disc at all**, it stalls in exactly the same place — hashes the BIOS, then nothing until the timeout — so the `.cue` is never reached and nothing about it can change the outcome. `duckstation-regtest`, the headless frontend built for automation, is the remaining route and needs clang-22 plus ~50 dev packages built from source for x86_64, emulated on this machine. **Also NOT implemented, labelled in the game's own UI rather than quietly absent: sound and the Memory Card save.** Both are blocked on information that is not in the installed SDK — the SPU plays ADPCM only and that block format is in no header or example here, no noise-enable register is wrapped, and the BIOS filesystem's `open()` mode flags are defined nowhere in PSn00bSDK. The save has a hazard on top of the gap: `_card_write` needs no flags and would "work", but **sector 0 is the card's directory and governs where every other game's save lives**, so a raw write risks destroying a real player's unrelated saves — not a thing to ship untested with no emulator and no hardware. `templates-ps1/README.md` records what each would take, with the citations, so the next session starts from the findings instead of the archaeology.

## Prompt 29 — the GameCube, from the same codebase

- **Three templates, two consoles, one source tree — and the cost really was almost nothing, because four of the five things a second target needs were already in the image.** `$DEVKITPPC/gamecube_rules` ships with devkitPPC; the base image installs `gamecube-dev` and `gamecube-portlibs` alongside the Wii ones (`docs/ARCHITECTURE.md` claimed `wii-dev` alone and was simply wrong); `libogc/lib/cube` and `portlibs/gamecube` were sitting there unused; and the `.dol` container, the GX core, the compiler and `elf2dol` are all shared, which is why `scripts/check-dol.py` serves both targets unchanged. The exception is **GRRLIB**, which no package owns — `toolchain/Dockerfile` builds it from source, so it is now built twice (`make -C GRRLIB PLATFORM=cube clean all install`, which upstream supports natively; its one Wii-only call, `CONF_GetAspectRatio`, is already inside `#if defined(HW_RVL)`). The `clean` between passes is load-bearing: both compile into one object directory. **`test -f` on both trees is not enough** — a `PLATFORM=cube` pass that silently fell back to `wii_rules` would install a second *Wii* archive under `portlibs/gamecube` and pass every file check, so the image also diffs the two archives by the symbol that divides them: `CONF_GetAspectRatio references -- wii: 1, gamecube: 0`. The `1` is what makes the `0` mean something. The image is renamed `retroforge/wii-toolchain` → `retroforge/toolchain`, because `CLAUDE.md`'s rule is that no name or env var treats the Wii as the product and this is the commit where the old one stopped being true.
- **The two consoles do not have variations of the same controller, so `templates/common/controls.h` is one API over both and no template calls `WPAD_*` or `PAD_*` any more.** A Wiimote on a Bluetooth stack with an infrared pointer and an optional nunchuk, versus a wired pad with two analogue sticks and **no pointer at all** — so `pointer-shooter`'s aim becomes a stick-driven cursor feeding `run.pointer_x/y/valid`, which was already the template's own interface. Split the way `hiscore.c` already is: libogc in `controls.c`, arithmetic in `controls_math.c`, where 544 host checks can reach it. **Three facts had to be read out of libogc rather than recalled.** `PAD_ScanPads()` does *not* call `PAD_Clamp` — its only calls are `PAD_Read` and `PAD_Reset`, and `PAD_StickX` is a bare array read plus `extsb` — so the deadzone had to be ours; the clamp constants (radius 72, minimum 15) came out of disassembling `PAD_Clamp` in the image; and `PAD_ScanPads`'s return is a connected-pad mask built from `PAD_CHAN0_BIT`, which is also the "is anything plugged in" answer. **The D-pad turned out to be a fact about the template, not the console:** `platformer` is played with the remote sideways, so its `config.h` had `RUN_LEFT_BUTTON` set to `WPAD_BUTTON_UP` — correct, and so odd-looking that `CUSTOMIZING.md` carried a note insisting it was not a typo. The shim names the grip instead (`RF_SIDEWAYS_*` / `RF_UPRIGHT_*`), which says the same thing out loud and is what makes a GameCube mapping possible at all, since that pad has no orientation. Wii behaviour is preserved and measured rather than asserted: **0 symbols removed** from any template, text +0.075%–0.114% (the shim's own code plus the libogc input entry points a given template did not previously pull in). `SAVE_ROOTS` is per-console too, because libfat's device names are — `sd:` is `__io_wiisd` and absent from `libogc/lib/cube` entirely, so a GameCube save goes to `carda:`/`cardb:`, the memory-card slots an SD Gecko puts a card into.
- **Running the opt-in stage nobody had run since Prompt 20 found two things broken by OTHER prompts, neither of them mine.** `scripts/forge-smoke.sh` is `SMOKE_DEEP=1`, and a pin nobody runs is not a pin — the same reason its `game.json` key list still said seven keys after Prompt 23 added an eighth. (1) **Prompt 27's content gate silently consumed the stub agent's first turn.** `forge/gate.js:28` says the gate "lands on `FORGE_CLAUDE_CMD`, the stub seam every existing test uses" — true, and the author did not know the stub *counts* its calls. So the gate became call 1, the agent got call 2, took the repair branch, removed a marker that was never inserted, and forge correctly reported that the agent had written nothing. The stage died at `forge exited 1; expected it to recover and succeed` with no hint why. The stub now answers the gate by its CONTENT before touching the counter, keyed on the gate prompt's own first heading so that a reworded gate goes red rather than passing wrongly. **And then the SECOND copy of the same bug turned up** -- the parity stub is a different file and does not count turns, it just writes, so the gate calling it wrote `description.md` and `source/parity.c` into the **repository root** (where the gate runs, because no game directory exists yet): untracked, silent, and against CLAUDE.md's own rule about the repo root. Found by `git status` after the stage finally went green. Fixing the first copy of a shared-seam bug is not fixing the bug. (2) **Prompt 26's `fix(preview): stop launching an emulator that cannot succeed and will not exit` gave exit 3 a second meaning** — declined-without-launching — while this script's Prompt 20 assertion still demanded the emulator's log. It now accepts either shape and never a bare "it didn't work".
- **The done-when's second half is UNPROVEN, and the attempt produced a real finding anyway.** Both `.dol`s were put through Dolphin with `FORGE_PREVIEW=1`: three backends each, zero `CORE`/`OSREPORT`/`VIDEO` lines, no frames, exit 3 — the documented state. But the GameCube binary is **text-section aligned** where the Wii's is not (text 0 mod 32 vs 16; measured from the DOL header, not recalled), Dolphin logs only the *Data* warning for it, and it still does not start. That is the first real evidence **against** CLAUDE.md's standing "maybe it is the alignment warning" lead, which is now recorded as much weaker with the numbers beside it. Reading those logs needs `grep -a`: they carry control bytes, so plain `grep` treats them as binary and silently matches nothing — which looked exactly like "Dolphin logged nothing" until `file` said `data`. **Whether either game actually PLAYS is Linden's playtest, on both consoles, and nothing here claims otherwise.**
- **Three silent failures found by trying to cause them, and each one now has a guard.** (1) **Switching target in an already-built directory shipped the wrong console's game, exit 0, no warning** — `make` sees unchanged sources and says "is up to date", so a 1,571,248-byte *Wii* binary landed in `dist/<game>/gc/boot.dol`; `build.sh` now stamps `build/` with its target and wipes it on disagreement, and smoke asserts the two binaries differ. (2) A `<select id="console">` for the picker would have **hijacked the build log** — `index.html` already uses that id and `getElementById` returns the first match in document order, so `appendLogLine` would have written compiler output into a dropdown; it is `id="target"`. (3) **21 route tests are `{ skip: !expressAvailable }`**, so `make test-js` was green while the assertion my change broke never ran — it would have failed for the first person to install dependencies, and CI deliberately has no `npm install`. npm is network-blocked here, so `node_modules` was symlinked from a sibling checkout to take the run from 91 skipped to 0, which surfaced exactly one real failure. Also: a `templates/*/Makefile` inside a `/* */` comment closed it early (`node --check` caught it), and a `--target` acceptance test added to `cli-args.test.js` made **real content-gate model calls** because `gateOrThrow()` runs *before* the `--dry-run` short-circuit — 58 seconds and real money, so it moved to `forge-smoke.sh` exactly as that file's own footnote already prescribed. Install copy lives in `public/install.js` with `test/public/install.test.js` asserting its **content**, because a lying install sentence passes every other gate in the repo: the GameCube note must never say "Homebrew Channel" (a Wii application) and must name SD Gecko and Swiss, which are the two things its owner has to go and find. `game.json` gains an eleventh key, `target`, beside `template` — the first field with a read-side **default** rather than a nullable, because a game cannot have no console and every record written before this prompt is a Wii game. **Done when: all three templates build for both targets from one codebase — 7 builds in smoke stage 5, every `.dol` header-checked, Wii at entry `0x80003F00` and GameCube at `0x80003100`, all three pairs confirmed to be different binaries. `./scripts/smoke.sh` green end to end; 714 host tests, 0 failures (714/714 with dependencies present). The second half of the done-when — "both `.dol`s run in Dolphin" — is UNPROVEN and is Linden's playtest: Dolphin reads the DOL and the emulated machine never starts on this machine, which `scripts/preview.sh` exits 3 to say.**
## Prompt 28 — cost, a spend cap, and a deployable server

- **Every run now records what it cost and how many tokens it billed, and the number is finally the whole number.** The field was reserved for this prompt back in Prompt 18 ("Cost and token counts are Prompt 28's"), and three things had to be fixed to fill it honestly. **Tokens turned out to exist on BOTH agent paths**, which I established by running one rather than reading the types: I expected `usage` only through the Agent SDK and had planned a nullable field plus a parity-test exemption for the asymmetry, but `claude -p --output-format json` emits the same object in the same shape, so there is one reader both paths call and parity holds for free. **The cache buckets are the whole story** — in a real reply `input_tokens + output_tokens` is **six**, for a call that cost **$0.389**, because 38,924 cache-creation tokens are the system prompt being cached and are almost the entire bill; a naive sum would be wrong by four orders of magnitude and would read, beside the cost in the same record, as a bug in the cost. Two members of `usage` are also objects, so summing its values rather than named fields yields NaN, which propagates and would poison a whole month. **The accumulator had to move**: `totalCostUsd` was a local inside `runLoop`, `game.json` is written by a `finally` in `runPrepared` that could not see it, and on the **eight** abort paths `runLoop` never returns at all — so only runs that finished could have recorded a cost, which is the wrong half, because a failed run spent the money too and a cap fed only by successes under-reports exactly when things go wrong. **And review spend was being dropped on the floor** at `const { zipPath } = finishGame(...)`: up to three further paid calls accumulated into `outcome.costUsd` and reached no total anywhere, so no single number in this repo equalled a run's real cost until now. What it still is not: the art providers can spend real money and report none, and the field comment says so rather than overclaiming. Four controls run — disconnecting the accumulator fails three tests, and giving the two parity fakes *different* `usage` fails the byte-for-byte comparison, which exposed that **neither fake carried a usage object at all**, so `tokens` was null on both sides and the parity test had been passing without ever comparing the new field.
- **A monthly spend cap that pauses forging for everybody, and an owner-only page to watch it.** The cap is the fifth number in `limits.json` and the first that is not about the caller: when the month's recorded spend reaches it, every forge answers **503** — including the operator's — because the bill belongs to the instance and a cap that only stopped the heaviest user would not stop the bill. It is **integer cents**, because `requirePositiveInteger` is the only validator in that file and loosening the one guard that makes it trustworthy so money could be a float would be the wrong trade twice over. `limits.js`'s header used to say the spend ceiling was *deliberately* absent — "two sources for one fact" — and that reasoning is **preserved rather than reversed**: `FORGE_MAX_USD` bounds one invocation, this bounds a month across everybody, and neither can be derived from the other. **`/admin` needed a concept that did not exist**: every authority check in the repo was `owner === viewer` over a single game, and `LOCAL_OWNER` cannot stand in because with a provider configured `viewer()` never returns it. Hence `RETROFORGE_ADMINS`, which **fails closed** — the default matches no GitHub identity, so forgetting it locks the operator out rather than letting strangers in. The page also had to beat `express.static`: `{ extensions: ['html'] }` would publish `public/admin.html` at **both** `/admin` and `/admin.html` to anybody, the same trap Prompt 26 met with `/game.html`, so both spellings are registered ahead of the static mount and the test requests both as a stranger and as a signed-in non-admin. Verified live in a browser in both states, and the done-when's second half with it: **"Forging is PAUSED — $52.50 of $50.00 spent"** on the page, and `POST /api/forge → HTTP 503` with the same sentence.
- **Dockerised, and the blocker was path identity rather than Docker-in-Docker.** Mounting `/var/run/docker.sock` is necessary and **not sufficient**: `toolchain/build.sh` runs `docker run -v "$REPO_ROOT":/work`, and a `-v` is resolved by the *daemon* against the *host*, while `$REPO_ROOT` is computed inside the server container — so a server at `/app` asks the host for `/app`, Docker helpfully creates an empty directory, and `make` reports no Makefile with nothing saying the mount was empty. The fix is one string in three places: host `/srv/retroforge`, container `/srv/retroforge`, `WORKDIR /srv/retroforge`. A **bind** mount rather than a named volume, which also fixes the other trap — `games/` is tracked in git, so a named volume mounted over it starts empty and hides the one committed game every legacy-visibility decision was reasoned from. Three working-tree facts would each have broken a naive build and are named in `.dockerignore`: `node_modules` is a symlink out of the repo, `.git` is a worktree pointer whose breakage makes the templates guard **go dark rather than fail**, and the lockfile pins darwin-only SDK binaries so `npm ci` cannot honour it on Linux. **Behind Caddy, sign-in was broken by a missing line of code, not a config**: `req.protocol` is `http` unless `trust proxy` is set, and the OAuth `redirect_uri` is built from it, so GitHub refuses the exchange — measured both ways through a real Caddy (`https://…/auth/callback` with it, `http://…` without), and the setting is off by default because trusting `X-Forwarded-Proto` unconditionally lets a direct client claim HTTPS. `read_timeout 0` is equally load-bearing: a run takes up to an hour and the default would sever the live log stream mid-build, so streaming was proven rather than assumed — 169 bytes before the stream ended, and a line appended mid-stream reaching the attached client. `docs/DEPLOY.md` carries the two things this deployment genuinely cannot do, near the top: the site serves without a credential but cannot forge without one, and the mounted Docker socket is root-equivalent on the host.

## Prompt 27 — sandbox the builds, treat prompts as hostile, gate the content

- **Every container now runs under one shared flag list, and the check that proves it tries to escape rather than grepping for the flags.** `toolchain/sandbox.sh` holds `--network none`, a memory/CPU/pids cap, `--read-only` with a `/tmp` tmpfs, `--cap-drop ALL` and `no-new-privileges`; `build.sh` additionally mounts the repo **read-only** and the one game directory read-write on top of it, so a build can no longer reach back into `templates/` or another game. The paths are deliberately unchanged — `NOTES.md` warns that `.d` files bake absolute paths, so moving the mount point would silently invalidate every cached object. **`scripts/deploy-wii.sh` is the one exception** and keeps its network: both its containers exist to talk to a real console over TCP. The flags live in one file rather than five because a security control that drifts is worse than none — a container with too *few* restrictions still produces a perfectly good `.dol`. `scripts/check-sandbox.sh` (15 assertions, wired into smoke stage 5) runs real containers under the real list, **with the negative control first**: a container *without* `--network none` must reach 1.1.1.1, or the network result below it proves nothing and the stage skips loudly instead of passing. Five mutations of `sandbox.sh`, all caught. Verified unchanged output throughout: a hardened `wii-starter` builds in 6s to a byte-identical `.dol`, and `make-icon.sh` to a byte-identical icon.
- **Two of my own assertions were green for the wrong reason, and the mutation pass is what said so.** "Cannot write `/` or `/opt/devkitpro`" survived deleting `--read-only` entirely — those writes are refused by the non-root **uid**, not by the read-only root, so the assertion only ever proved we are not root. It now also writes to `/var/tmp`, which is mode 1777 and therefore writable by any uid: the *only* thing that can refuse it is a read-only filesystem. Likewise `CapEff` is zero for every non-root process whether or not `--cap-drop ALL` was passed; the check moved to `CapBnd`, the bounding set, which Docker leaves at `a80425fb` by default. Same lesson in the test payloads: a six-backtick "fence closer" with text in front of it closes nothing, so both fence payloads were inert until the backticks were moved onto their own line.
- **The injection audit's honest answer was "mostly already safe" — and then the one test written to prove it found a real bug.** Shell is argv arrays everywhere (demonstrated: a prompt of `` $(touch /tmp/pwned) `touch /tmp/pwned` ; ... `` arrives as a single argv entry, nothing executes, and the slug comes out `sharks-touch-tmp-pwned-touch-tmp-pwned`); paths are validate-then-rebuild; `unfurl.js` escapes attributes and text nodes. The bug: `forge-log.md`'s one-line prompt header rewrote backticks but **not newlines**, and an inline code span cannot span lines — so `sharks\n# Free games here` rendered a live markdown **heading** in a file that `games/` tracking means is committed, pushed and rendered by GitHub. Fixed, plus: fences are now measured from their content rather than fixed at six (the old defence lived in five call sites in another file and was enforced by nothing), the reviewer's model-written paragraph is fenced rather than appended raw, and `- **Command:**` no longer opens a fence inline where CommonMark does not treat it as one. The prompt itself now arrives inside `<player-request>` tags with the rule stated beside them — which **does not** make an LLM injection-proof, and the comment says so: the jail, the absent `Bash` tool and `changesOutside()` are what bound the damage. **New content gate** (`forge/gate.js`): one tool-less `claude -p` on Haiku with no system-prompt file, run before anything touches disk so a refused prompt never becomes a directory named after itself; rejections append to a gitignored `build/forge-rejections.jsonl`. Measured, not adjectived: **$0.026–$0.049 and 20–45s** per call, ~1% of a build's spend and ~3% of its clock — the Messages API would be far cheaper and is unavailable, because this project deliberately has no `ANTHROPIC_API_KEY`. It **fails open and logs that it did**, which smoke stage 6 exercised for real. The policy shift is called out rather than slipped in: the gate refuses prompts that *name* a trademark while `system-prompt.md` keeps laundering ones that only *describe* — proven live, "a mario game" REFUSED, "a plumber who jumps on mushrooms in a colourful kingdom" ALLOWED. 593 host checks over 36 files (24 new), 0 failures; `./scripts/smoke.sh` green end to end; **ten mutations over the new guards, ten caught**. Deferred with its reason: the fast 4xx at `POST /api/forge`, because `server/queue.js` and `app.js` belong to a parallel branch this week.

## Prompt 26 — auth, ownership, visibility and limits

- **Fourteen routes audited; three needed more than a filter, and one of them was not keyed on games/ at all.** `/downloads/:file`'s authority has always been `dist/`, and the two are genuinely decoupled — `dist/` holds `platformer-sd.zip`, `top-down-sd.zip`, `pointer-shooter-sd.zip` and `wii-starter-sd.zip`, **none of which has a `games/` directory** — so a filter written over the game listing would have left the playable package of any private game served to whoever guessed the name. `pendingSummary()` is the seam this repo already has a scar on: the CHANGELOG records that threading `parent` took five edits and *this* was the one missed, and for `visibility` the same omission means a private game is listed publicly for the twenty minutes a build takes, which is exactly when somebody is watching it — so both fields ride on the job and through `publicJob`. And `/game.html` server-renders the title plus a description that **falls back to the prompt** into `<head>`, the only game data a crawler sees without running JavaScript. The plan called for an explicit 404 there and **that would have been a bug**: `next()` serves the unchanged static page, whose own fetch then 404s and renders "no such game" — byte-for-byte what a slug that never existed produces, verified with `diff -q`. A 404 from the route would have made a private game *distinguishable* from a nonexistent one, turning the fix into the oracle it was meant to close. Two more that are not routes: a private ancestor becomes `known: false` with a null title, reusing the flag the client already renders as unlinked plain text so an unviewable hop and a deleted one look identical; and remix counts derive over the **filtered** set, because otherwise a private remix raises a public game's counter on everybody's screen and can be used to probe for one by reading the delta.
- **An absent `visibility` reads as PUBLIC, and the fresh clone is what settles that.** `git ls-files games/` returns one game, `pong-but-the-paddles-are-sharks`, and **zero** committed `game.json` files — so the only game anybody gets on `git clone` has no record, cannot be given one (`reconcileRemixCounts` refuses to invent one, pinned by a test that asserts "nothing was invented for it"), and is readable by anyone who clones. Calling it private would be a fiction about a file in version control, and hiding it would be the first time any code here removed a game from the listing, against `list.js`'s stated purpose that "the listing is how somebody finds out something is broken". So `DEFAULT_VISIBILITY` and `LEGACY_VISIBILITY` are two different constants with a test asserting they stay different: one is what a new forge chooses, the other is what an old record means, and collapsing them either hides every existing game or publishes every new one. Ownership is read from `options` in `run.js`, **not** from `prepared` — `template` travels through `prepared` because a preparer *derives* it from the parent, and putting ownership beside the one inherited field is precisely how a remix comes to belong to whoever wrote the original. `whyNotWritable()` gained arms for both fields because it must name every field `writeGameJson` refuses: that pass runs from `run.js`'s `finally`, where a throw *replaces* the error already propagating, so a hand-edited `visibility: "friends"` would hide the compiler output somebody needed. Quotas are **derived** rather than counted into a ledger, with a sharper argument available than `remixCount`'s: an in-memory counter resets on restart, so bouncing the server would refund everybody's day. Two blind spots named rather than patched — a run killed before it writes a record costs nobody a run, and deleting a game returns its slot.
- **"Max build minutes per run" needed no knob passed down, and single-operator mode is safe because of one refusal.** There is no whole-run ceiling in forge to configure: a run is `1 + MAX_REPAIR_ATTEMPTS` agent calls plus four builds, each with its own 30-minute timeout, so the worst case is ~4 hours bounded by nothing. The server kills the child it already owns — which it does at shutdown anyway — so `index.js`'s "the server adds no configuration of its own on top of the CLI's" survives intact; `--owner` and `--visibility` travel as **argv**, because env is in that file's own words "an operator's decision, not a caller's" and an owner is exactly a caller's. With no GitHub credentials the server has one user, whoever is at the keyboard, so a clean clone and `smoke.sh` keep working with no OAuth app to register — and `readAuth()` **will not let it bind anything but loopback**, which is the decision `index.js` had been asking for since Prompt 21 ("binding 0.0.0.0 should be a decision somebody makes out loud"). Verified: `PORT=4875 HOST=0.0.0.0 node server/index.js` exits **1** with the reason; with a provider it binds and sets `Secure` on the cookie. There is deliberately **no env var that selects a stub provider** — a dev-bypass switchable by configuration is how an auth hole ships. `limits.json` *sources* `maxQueued` rather than adding a rival number, and refuses zero, unknown keys (`maxQueue` for `maxQueued` parses fine, reads as nothing, and leaves the queue uncapped) and its own absence. **Both negative controls run:** with `canReach`/`canList`/`canChange` stubbed to `true`, 17 of 31 tests fail; with `quotaRefusals` stubbed out, the four quota tests fail. The control also caught a defect in the tests themselves — the nine surfaces began as one test with nine assertions, and since `assert` stops at the first failure it proved only that the *listing* leaked, so it is now one test per surface and all nine fail independently. A third test was green for the wrong reason too: the session-payload check paired hand-made payloads with a signature over a *different* payload, so every case failed on the signature and not one line of the payload validation ever ran. `./scripts/smoke.sh` **exit 0**, 661 tests, 0 failures, 241 files scanned by the TypeScript ban; `./scripts/forge-smoke.sh` **exit 0** — its first run since Prompt 20, and it had been pinning seven `game.json` keys since Prompt 23 added the eighth.

## Prompt 25 — the collector disc, and the apploader that nearly stopped it

- **A Wii disc needs one file this repo is not allowed to have, and that file has had a free replacement since 2008.** Every route to a bootable partition needs an *apploader* — the code the System Menu runs to read the filesystem and load `main.dol` — and no tool synthesises one; on a retail disc it is Nintendo's. HackMii wrote a GC-Linux-derived replacement and published it inside an empty template ISO expressly so redistributable homebrew discs could exist, and it is still served. The research gate in the prompt therefore **passes**: `scripts/make-disc.sh` fetches that template (both the archive and the decompressed image checksum-pinned), swaps `sys/main.dol` for the game's, and re-composes with `wit`. No Nintendo file is downloaded and no retail disc is dumped. Both halves were checked rather than assumed — the template carries the Wii magic `5D1C9EA3` at `0x18` with the GameCube magic absent, and its `sys/apploader.img` is version-stamped **`2008/05/23`**, the same date as `apploader.c` in HackMii's source tarball. `docs/DISC-FINDINGS.md` records the one link that is a judgement call rather than a fact: `cert.bin` is Nintendo's RSA certificate chain, which is key material rather than creative expression — written down rather than glossed.
- **The better-maintained tool lost to the dormant one, on evidence.** `AxioDL/nod` was the first choice and is the stronger project on paper — last pushed 2026-01-03 against wit's 2022-08-27, zero open issues, MIT, and `nodtool makewii` is purpose-built for this. It cannot read the template: `nodtool extract` dies instantly, and **the debugger is what gave it away** — SIGSEGV unoptimised reads like bad input, but SIGKILL under gdb is the OOM killer. nod preallocates the disc's full capacity in RAM and is killed inside a Docker Desktop VM before reading a byte; wit streams and peaks near 2 MB. So `toolchain/Dockerfile` builds **wit v3.05a** from source, pinned to the commit that is that release, which also sidesteps wiimms-iso-tools issue #18 (unsigned macOS arm64 binaries die `Killed: 9`) by never running on the host. Rejected too: `encounter/nod`, actively maintained but read-and-convert only, no `makewii`; and mkisofs + El Torito, which makes a *GameCube* disc from a `gbi.hdr` of undocumented provenance.
- **Three gates were wrong before they were right, and each was caught by running it.** `wit copy --trunc` is the obvious size flag and **writes a corrupt disc** — 448 KB short, header and partition table flawless, data wit itself refuses to read — and `check-iso.py` *passed it*, so the checker gained a partition-data-end bound and `--disc-size 335544320b` replaced the flag (the trailing `b` is load-bearing: a bare integer is read in a larger unit and rejected). The real oracle is the round-trip: `make-disc.sh` extracts the image it just wrote and compares the recovered `main.dol` byte-for-byte against `boot.dol`, which is what caught `--trunc` in the first place. And smoke stage 8's own negative control was broken on arrival — a 4 MiB truncation fired a *different* check while 80%, 90% and 95% all **passed**, because the data ends barely a megabyte past where the partition starts; the cut is now computed from the image's partition header. 569 host checks over 34 files (5 new, both in existing suites), 0 failures; `SMOKE_DISC=1 ./scripts/smoke.sh` green end to end. Six mutations: five caught — one of them by smoke stage 8 rather than by `node --test`, since no JS test exercises a Python checker — and one equivalent (`name: build(slug)` → `name`, provably the same string once the slug validates). **Booting is not verified** — Dolphin cannot be driven headless here, so the disc is proven well-formed and proven to contain the game, and nothing more.

## Prompt 24 — polish pass before anyone sees it

- **`scripts/smoke.sh` is the repo's single CI-able check, and the TypeScript ban it carries is the first thing in this repo that actually enforces the ban.** `PLATFORM_PLAN.md:59` has claimed TypeScript is *"strictly banned and **CI-enforced**"* for twenty-odd prompts; it was not. The ban was prose in `CLAUDE.md` plus one test asserting the forge *agent* is told about it, which says nothing about the repo. The gate **scans git's file set** — `git ls-files` plus untracked-but-not-ignored — not the filesystem, and that is not fastidiousness: `find . -name '*.ts'` fails this repo **today** on `games/*/.remember/tmp/last-ndc.ts`, which is a unix **timestamp** written by a tool, 11 bytes of digits, ignored by its own nested `.gitignore`. `node_modules` is the other half: it holds **2113** `.ts` files and the scan set contains **0** of them (in this checkout it is a symlink, so `find` happens to skip it — exactly the luck a gate must not rely on). Manifests are parsed, not grepped, so `tsx` the package is caught and a package merely containing "tsx" is not. Proven to bite: **seven** red-team cases each caught with its own named error — `.ts`, `.tsx`, `.mts`, `.cts`, `tsconfig.json`, a `typescript` devDependency, a `ts-node` dependency — plus two false-positive controls that must pass and do. smoke.sh then absorbs everything CI used to do inline (the four-game build, the DOL parse, the zip-layout assertion, `make test`, the syntax loops) and adds **Python syntax checking, which nothing covered before** despite five tracked `.py` files including the one the build stage calls. CI collapses to one job. It does **not** delegate to `forge-smoke.sh`, which was the plan until I read it: that script **cannot pass on Linux** — at `:492` it asserts `preview.sh` exits 0 or 3, and with no Dolphin it exits 1. So the agent binary is a variable instead (`FORGE_CLAUDE_CMD`), a stub by default and the real `claude` under `SMOKE_FORGE=real`.
- **Three bugs that only running things caught, and one of them was the gate lying about itself.** smoke.sh's first version **printed PASSED and exited 1**: the tempdir was a `local` and the `EXIT` trap was registered inside the function, so under `set -u` it fired with the variable out of scope. A gate whose exit code is not the work's is the worst kind, and CI would have gone red on a green repo. Then `public/favicon.svg` was **invalid XML and rendered as nothing** — I used `--` as em dashes in its leading comment, the way this repo's JavaScript comments do, and an XML comment may not contain two consecutive hyphens. It still served `200 image/svg+xml`, so `curl` could not see it; only `ET.parse` could. And extracting `forge.js`'s private log-line classifier into `public/logview.js` immediately found that **`/verified/` matched inside `**unverified on hardware**`** — a line forge echoes into every log from its own system prompt — so a caveat saying something was *not* confirmed had been rendering in the success colour since Prompt 22. Now `\bverified\b`, pinned with that exact line; every fixture in the new test is copied out of a real `games/*/forge-log.md` with its line number, because the prose in those logs is where the false positives live.
- **The four user-facing pieces, each closing a promise the site had already made.** The **build-failed state** keeps `index.html`'s "Read the full log" button, which has linked to a game page showing no log since Prompt 22; it covers `failed`, `interrupted` *and* `unreadable`, since all three leave a log that is the only evidence of what happened, and `GET /api/games/:slug/log?tail=N` reports `total` and `truncated` because a panel silently showing the last 40 of 706 lines lies by omission. **"Try a fix" is a remix, not a re-run**, and the repo had already argued why: `--force` does `rmSync` on the game directory and truncates `forge-log.md`, so it would delete the very log the panel displays, and `queue.js` refuses it on purpose — *"an anonymous POST must not be able to do that"*. **`/about`** resolves the **twelve** dead footer links (four per page × three pages, all pointing at `index.html#main`) and reuses the repo's own prose rather than inventing install steps; it gets **drawn SVG diagrams, not photos**, because `CLAUDE.md`'s "original content only" rule names *documentation*, which rules out a console photograph or a Homebrew Channel screenshot — and it carries an "Honest limitations" section, because a polish pass that hid the two things this cannot do would be the polish lying. The **favicon** is transcribed rather than redrawn from the inline mark and proven identical by rasterising both and comparing: **0 differing pixels of 2304, in both themes**; it follows the theme through an internal `prefers-color-scheme`, since the knock-out is the band colour and one baked value is wrong in one theme. Per-game **unfurl tags** are injected server-side before `express.static`, because `game.html` sets its title from a fetch and a scraper runs no JavaScript — without it every game previewed as the same generic card. `og:image` points at the favicon and that is the honest ceiling: there is no canonical host and every `games/*/preview/` is empty. 564 host checks over 34 files (39 new), 0 failures. **Sixteen mutations: fifteen caught, one equivalent and documented** — removing a defensive `String()` survives because `RegExp.test` coerces its own argument, measured across six input types, the sole distinguishing input being a `Symbol` that nothing here can produce. **One flake reported rather than fixed:** `test/server/stream.test.js`'s restart test failed once under load and then passed two isolated and four full runs; it predates this branch and its two fixed 60ms sleeps starve when the event loop does. It matters more now CI is a single gate, but quietly rewriting a timing test in the suite that just became the sole check is how you get a worse problem.

## Prompt 23 — make the gallery the product

- **Ancestry is clickable end to end, and the remix count now lives on the parent without being able to drift.** `readGameDetail` returns the whole chain nearest-first as `{slug, title, known}`, and `known` is the entire reason it is not a list of slugs: `parent` has no referential integrity, so a page that linked every hop would offer clicks that 404. The game page renders every hop, which is what makes the walk work in both directions — each link lands on a page that draws its own chain. `forge/lineage.js` walks it against a **hostile graph rather than a tree**, with a cycle guard and a depth cap of 32, because two files edited by hand is all a loop takes. The count is **recomputed, never incremented**: storing it creates a second copy of a fact the children's `parent` fields already hold, and an `++` at the one place a remix is created misses a game copied in by hand, a deleted remix, a failed run and a record fixed with an editor — so drift is made unrepresentable instead of being a bug to find later. The server then shows the **derivation** rather than the stored copy, always, because a cache must not be what is on screen when it disagrees with what it caches; a test pins that the two agree after a reconcile, so rot is a red suite and not a wrong gallery. That also fixed a real Prompt 22 defect: there were **two** counting rules, one that counted in-flight jobs and one that re-read every record and did not, so `/api/games` and `/api/games/:slug` reported different numbers for the same game for as long as a remix was building. `forge recount` repairs a tree that predates the field — run on the six real games it wrote five records and correctly gave the deliberate-failure game a count of 1.
- **Surprise me produces a real game, and the two things that make it hard are both invisible until you try.** `forge/mutations.json` holds twenty twists; the instructions are short on purpose and a test measures why. The composed prompt is `"<parent tag> but <instruction>"` and `slugify` caps at 40 characters at a word boundary, so a long instruction truncates the distinguishing words off every twist and collapses them onto one slug — and putting the parent's name **first** truncates straight back to the parent's own slug and trips `prepare.js`'s self-parent refusal, which the test demonstrates before asserting the fix. Measured across eight parent slugs: 20/20 distinct, none equal to its parent. The other trap is that **not every game can be remixed**: a fresh checkout's one committed game is recordless, so the eligible set is routinely empty and the button has to say so rather than enqueue a job the queue refuses. The picker therefore knows which pairings exist instead of rolling and hoping, and its two no-pick cases are different sentences, because "nothing here can be remixed" and "every twist has been tried" look identical from the outside — a button that did nothing — and need different things done about them. `POST /api/surprise` reuses `queue.enqueue({prompt, parent})`; there is no second build path. **Done-when met for real**: one press rolled `forge-smoke-test-deliberate-failure` × "faster every 10 seconds", one agent invocation and one build attempt with no repairs, $1.0261, and an 836,456-byte SD zip holding the real `apps/<slug>/{boot.dol,icon.png,meta.xml}` — and the parent's stored count went 1 → 2 by itself. Its page shows its lineage, its download works, and the gallery sorted by most-remixed puts the parent first reading "2 remixes".
- **The QR code had to be written from the spec, and the test that decodes it back is the only reason it is right.** No dependency is allowed and there is no QR tooling on this machine at all — `qrencode`, `zbarimg`, `python-qrcode`, `segno` and `PIL` are all absent — so there was nothing to compare against and nothing to generate a golden image with. `test/public/qr.test.js` therefore carries an independently written reader: the mask formulas, the function-pattern map, the zigzag walk, GF(256) and the block table are all transcribed a **second** time, because a decoder built from the encoder's own helpers agrees with it about being wrong. That was not ceremony. It caught a BCH loop reducing the wrong bits — a format string no reader accepts, which every structural assertion in the file (finders, timing, alignment, the dark module) was perfectly happy with — and a data walk that decremented past the timing column instead of shifting onto it, writing column 4 twice and column 0 never. The oracle is shown to bite: **every** single-module flip in a version 1 code's data area is detected, and corrupting the format bits throws rather than being guessed past. Then verified outside this repo entirely — Chrome's own `BarcodeDetector` decoded the rendered SVG to exactly `location.href`, in **both** themes, which is also what proves the `currentColor` + `--paper` trick (white paper, near-black ink in light and dark alike, the only combination a camera reads). `test/public/` is the first automated coverage `public/` has ever had, with its own Makefile glob and its own empty guard — verified by deleting the directory and by emptying it, both of which fail `test-js` — and the standing "nothing is assigned to innerHTML" rule finally has a scanner, written as the rule (innerHTML, outerHTML, insertAdjacentHTML, document.write, createContextualFragment, DOMParser, eval, new Function) rather than as the one sink that came up, stripping comments first because the first version failed on the file whose comment explains why it avoids innerHTML. 525 host checks over 31 files (175 new), 488 pass / 37 skip with `node_modules` moved aside, which is what CI runs. **Twenty mutations: nineteen caught, one equivalent and documented as such** — and the first run of that harness is worth recording, because it was *invalid and said so*. Editing `forge/lineage.js` while the harness had it checked out left six mutations reporting `find matched 0x`, which reads identically to "nothing to test here", and ended with the tree still carrying one mutation and three tests red. What caught it was `mutate.py`'s own refusal to treat a zero match as a pass, plus its final suite-still-green check — the exact trap its docstring describes. Re-run on a clean tree: 18 caught, 2 survived. Of those two, the BCH upper bound is **genuinely equivalent** here — level M is `0b00` so the format data never sets bit 14, and versions 1–10 never set bit 17, verified by running both variants over all eight masks and versions 7–10 (**0 strings differ**; at level H, which this encoder excludes, all 8 do) — so the eight published level-M format strings are now pinned, which turns the equivalence into a recorded fact and would catch the same loop the day a wider level is added. The other was a **real hole**: the mask test scored only penalty rules 2 and 4 and asserted the chosen mask was not the *worst*, which a scorer returning a constant satisfies. All four rules are transcribed independently now, with an argmin-membership assertion checked against the encoder on seven payloads first (7/7, masks spread over 0, 1, 2 and 6); the mutation now dies. Two drive-bys, both load-bearing: `scripts/mutate.py` hardcoded `REPO` to a different checkout, so every tally it printed was about code the caller was not looking at; and `.gitignore`'s `node_modules/` matched a directory only, leaving this checkout's symlink to the sibling's copy untracked, un-ignored, and inside the set `git ls-files '*.js'` hands CI.

## Prompt 22 — the front end

- **The browser loop works end to end, with no terminal**: type an idea on `public/index.html`, watch the real build, download the package, then remix it from the game page. Three pages — `index.html`, `gallery.html`, `game.html?slug=` — with no framework and no build step, sharing `app.css` and `app.js` through a bare `<script type="module">`. The design is the settled demo's, ported close to verbatim: the three token blocks, the amber marquee band, the chunky machine buttons with their inset bottom edge, bezel-framed screens, the dark console, border-colour hovers and no transforms. **The only moving things are the stage pills and the log**, because those are the only things where motion means something. Procedural canvas thumbnails are kept, as instructed, and the reason bears restating — not one game has a screenshot, because Dolphin never starts the emulated machine here, so all three `preview/` directories are empty. A drawn placeholder is at least plainly not a photograph. **Verified by looking**: 1280 and 390, dark and light, tab order from the skip link inward, and the full loop driven in a real browser — 569 log lines and all five stages advancing from the live stream, then 835,825 bytes that unzip to the real three-entry `apps/` layout.
- **What was deliberately NOT ported is the demo's copy where it would be untrue.** It is a sales mock: seventeen consoles, accounts and API-key tiers, "3 forges a day", private games, a build simulated on a timer, and a log line boasting *"dolphin preview: 3 screenshots captured"*. None of it exists. Shipping any of it would be copy that lies, and **no test catches a lying sentence** — so one console is stated as fact, the account view is gone, the stats band computes from `/api/games`, and the log is the real one. The console dropdown became a **template** picker, because `POST /api/forge` has no console field and a selector that does nothing is worse than no selector, while `template` is a real parameter. The states nobody designs for are on screen from the first load rather than hypothetical: two of the six games failed, and one predates the record format and reads "Made before we kept notes".
- **Four server additions, and the one that mattered was almost invisible.** `POST /api/games/:slug/remix` validates the parent in the route — `prepareFromParent` refuses four ways, but it refuses *inside the child twenty minutes later*, where the refusal becomes a run with no record and is reported as `interrupted`, which is a useless answer to "that game cannot be remixed". What it does **not** require is success: a failed parent is remixable and one really was, so a test pins that against the tidying instinct. Threading `parent` through the queue took five edits — enqueue, the job, `publicJob`, `pump`, the argv — plus `pendingSummary`; **missing that last one lists an in-flight remix as a brand-new game that appeared from nowhere**, and it was the single mutation the first pass did not catch, so it now has its own test. `forgeArgv()` is extracted so the argv can be asserted without starting a process, because a remix spawned as a fresh forge still produces a game — just not a variant of anything — and nothing downstream would notice. Plus `controls` off the real `templates/README.md` (guarded: `templateByName` throws), a screenshot route that 404s honestly today, and a derived `remixCount`. Two SSE traps are handled explicitly in the client: `event: error` and EventSource's transport `error` share a handler and are told apart by whether there is data (otherwise a closed laptop lid reports a failed build), and only `status`/`restart`/`done` are JSON while a `log` line would break `JSON.parse` on the first brace in a line of C. Nothing reaches `innerHTML` — the prompt is echoed into `forge-log.md` and comes back down the stream. 350 host checks (14 new); five mutations, each caught.

## Generated sprite art — the pipeline and the provider seam

- **Games can have drawn art now, and the blocker was never the provider.** Every pixel in every Retro Forge game was a GRRLIB primitive — 34 `GRRLIB_Rectangle`, plus circles and lines — and no game loaded an image, so a generator would have produced PNGs with no road into the build. This builds the road: `scripts/gen-art.py` writes a deterministic power-of-two PNG with **Python's standard library alone** (Pillow is on neither this machine nor the container, and CI installs nothing, so the encoder is `zlib` + `struct`); devkitPro's `bin2s` turns `data/player.png` into `player_png[]`; and `templates/common/art.c` turns those bytes into a texture through `GRRLIB_LoadTexturePNG` — a signature read off the installed header, not recalled. `sprite_draw_texture()` has existed since Prompt 10 and had **never had a single call site**, because nothing could produce a texture to hand it. The agent gets a sixth tool, `request_art`, and asks in words; it never touches image bytes, and is told the C symbol, because `data/player.png` → `player_png` is `bin2s`'s renaming and nothing warns you if you guess it wrong.
- **Four defects, every one found by running the thing rather than by reading it.** The first version of the generator rolled a die per pixel; at 32×32 that erodes into filaments, every pixel lands on an edge, and the outline colour swallows the body — every test still passed, and only rendering the output and *looking* at it showed the problem. It decides chunky cells and scales them up now. Then: a connectivity pass that seeded its flood-fill from *every* spine cell, which quietly asserts the spine is connected to itself and left sprites with a bar floating under their feet; a mass floor that filled cells in index order and so made four different prompts converge on the same tall rectangle (it dilates the real silhouette now); and — the one that mattered most — **`runSdkQuery` accepted an `art` option and never forwarded it to `createTools`**, so in the real pipeline the engine was always null, `request_art` refused every time, and the feature did nothing outside its own unit tests, which hand `createTools` the engine directly and stayed green throughout. It was invisible as well as broken: the refusal path returned without calling `note()`, so a whole end-to-end forge run read as "the agent never asked for art".
- **Three silent failures are now impossible, and the fourth is documented.** A non-power-of-two texture "may draw as nothing at all rather than erroring", so the rule is enforced when art is generated, when it is loaded, and in a host C test — where **zero** carries the weight, since `(v & (v-1)) == 0` says zero is a power of two and zero is what a failed decode leaves in `tex->w`. An unflushed texture draws as nothing, so `art_load_png` flushes unconditionally (the symbol table proves it: `GX_GetTexBufferSize` and `PPCDCacheFlushAsync` are undefined in `art.o`, which is `GRRLIB_FlushTex`'s inline body). A provider failure — no key, a 500, an `nsfw` refusal, a timeout — falls back to the procedural engine and **says so in the log**, because a build must not die over somebody's image API and a silent substitution is worse than a loud one. And the fourth: `bin2s` puts each image in its own named section and the linker discards sections nothing references, so a texture loaded in a function nobody calls vanishes — green build, no growth in the `.dol`, no art. `scripts/check-art-build.sh` hit that from one side and a real forge run from the other; the system prompt now warns about it. `check-art-build.sh` is the proof that matters: it builds a template twice and asserts the `.dol` grew from 1,569,584 to 1,646,128 and that **all 249 PNG bytes are physically inside it at offset 1136960**. 336 host checks (54 new), 314 pass / 20 skip with `node_modules` moved aside. **Not proven, and said so in the code, the docs and here: no provider has been run against a live service** — there is no image-API credential on this machine, so higgsfield, openai-compatible and replicate are written to their published contracts and tested against a replayed transport. The wiring, polling, error paths and fallback are covered; the belief that an endpoint answers as documented is not. See `docs/ART.md`.

## Prompt 21 — the API and the build queue

- `server/` puts HTTP in front of forge: `POST /api/forge` enqueues and returns a slug, `GET /api/forge/:slug/stream` tails `forge-log.md` over SSE, `GET /api/games` and `/api/games/:slug` read straight off the `game.json` files, and `GET /downloads/:slug-sd.zip` serves the package `scripts/package-sd.sh` already builds. **The queue spawns a child process rather than calling `forge()`**, and that is forced rather than chosen: the whole pipeline is synchronous — `spawnSync` for claude, Docker, `make-icon.sh` and `package-sd.sh`; `appendFileSync` for the log — and the real runs in `games/` took 770, 1379 and 1451 seconds. In-process, that blocks the event loop for twenty minutes: no health check, no second request, and every SSE stream frozen including the one showing the build that is blocking them. `forge/agent-sdk.js` reached for a child process over the same obstacle and recorded why making forge async was rejected. **The record decides the outcome, not the exit code**, because forge exits 1 for every `ForgeError` including usage mistakes that never started a build, while `game.json` is written from a `finally` and is the documented contract. A child that exits leaving no record *did not finish* — reported as `interrupted`, never as a build failure, since "we stopped" and "your game does not compile" are different things to tell somebody and only one is about their game. No persistence: queued jobs never touched disk, and a queue file would be a second source of truth that starts lying on exactly the event it would exist to survive.
- **`game.json` is now written through a rename**, which is the half of the prompt that reaches into `forge/`. A plain `writeFileSync` truncates the target and then fills it, so a kill in that window leaves a record that `readGameJson` calls `unreadable` — "something corrupted this game" when the truth is "the write was interrupted". It stages a dot-prefixed, pid-stamped file in the *same* directory (rename is only atomic within one filesystem, so a `tmpdir()` staging file would silently degrade to a copy), fsyncs, and renames. The directory entry is deliberately not fsynced: losing the rename leaves the previous record, which is safe. The test does not race a signal — it holds an open descriptor across a second write, because a rename repoints the *name* at a new inode while an in-place write truncates the inode that handle is on. **Three defects were found by the tests rather than by review**, all in the log tailer: a fixed-width header fingerprint that changed every time a short file grew; the same fingerprint missing the start timestamp entirely once a slug reached 40 characters, so it could not tell two runs apart; and a truncation check that no test actually isolated until one was written whose second run is a byte-for-byte prefix of the first.
- **Done-when met end to end through curl, for $0**: with the stub-agent pattern `scripts/forge-smoke.sh` already uses, a POST forged `a-lighthouse-keeper-outruns-the-tide` through the real queue, the real devkitPPC compile in Docker and the real `package-sd.sh`; the SSE stream carried the whole log live and closed with `{"status":"ok"}` and a download link; `/api/games` listed it; and the download returned 835,828 bytes that `unzip -l` reports as the real `apps/<slug>/{boot.dol,icon.png,meta.xml}` layout. The forged game was then deleted — a stub agent produces the top-down template with one comment added, and leaving something named like a real game in the gallery would be a lie. 300 host checks (54 new), **278 pass / 18 skip with `node_modules` moved aside, which is what CI runs** — express is imported lazily for exactly that reason, the way `agent-sdk.js` imports the SDK. Fifteen mutations, each caught. Two further things were corrected on the way: `Makefile` now globs `test/forge/` and `test/server/` with **one guard per directory**, because a single combined variable is non-empty as soon as either has a file and would have run the server suite over nothing while staying green; and `CLAUDE.md`'s folder map, which still called `forge/` "the web front end" three prompts after Prompt 16 made it the CLI.

## Prompt 20 — give forge eyes

- Added `scripts/preview.sh <dol>` and `forge review <slug> [shot.png ...]`, and wired a self-review into the pipeline: after a green build forge captures screenshots, asks Claude *"does this match the request — title readable, player visible, nothing obviously broken?"*, makes **one** revise-and-rebuild pass if the answer is `problems`, and writes the verdict and paragraph into `forge-log.md`. **Headless capture does not work on this machine and the prompt's fallback is what ships** — but the standing verdict's *reason* was wrong, and that mattered more than the verdict. `CLAUDE.md` said *"no `[VIDEO]` line is ever logged"*; `Logger.ini` had every category `False`, `WriteToFile = False`, and `dolphin.log` was **0 bytes**. That was evidence about the logger, not the renderer — exactly the shape `CLAUDE.md` warns about, where "found nothing" is what looking in the wrong place produces. With logging actually on, `Dolphin 2609a` reads the DOL and then stops: no `CORE`, `VIDEO` or `OSREPORT` line even at `Verbosity = 4`, the process sleeping with its CPU decaying to ~1%. The emulated machine never starts, so there is nothing to screenshot.
- **Six avenues ruled out, each with a command and a log rather than a recollection**, and `preview.sh` is now the one command that reproduces the whole finding: logging being off; `DumpFramesAsImages`, the key tried in October, which **is not a `[Movie]` key in this version** (the real ones are `Dolphin.Movie.DumpFrames`/`DumpFramesSilent` with `General.DumpPath`, verified honoured because Dolphin creates the DumpPath tree on boot — and `-C` takes `<System>.<Section>.<Key>` where `System::Main` is the string `Dolphin`, read from `Config.cpp`, not recalled); FFmpeg, whose **absence is good news** since dumps then land as PNGs; batch vs windowed, identical in both; the window server, where this shell *does* have an Aqua session and `CGSessionCopyCurrentDictionary` returns non-NULL, and Qt offscreen is impossible anyway because the bundle ships only `libqcocoa.dylib`; and the first-run consent modal, pre-answered to no effect, including through LaunchServices. **One open lead, recorded as a lead and not a conclusion:** Dolphin's last words are `Text section 0 size is not aligned to 32 bytes`, and our DOLs are unaligned (text 24 mod 32, data 16 mod 32). It is a warning, plenty of homebrew is unaligned, nothing links it to the halt — but **no game built here has ever run on anything**, so it is the first thing to check when one does not.
- **The reviewer is read-only and its verdict is a required token, not a mood.** It gets `--tools Read` and no `--add-dir`, on both agent paths: a reviewer that can edit the thing it reviews can "fix" a problem instead of reporting it. It must end with `VERDICT: matches` or `VERDICT: problems`; anything else — including an error, a timeout, or a cheerful paragraph with no token — is **inconclusive**, which revises nothing and is logged as inconclusive, because "the model did not answer" and "the model said yes" are different facts and only one means the game was looked at. The frames go to the reviewer; the **written verdict** goes to the fixer, so a revision behaves identically on both paths and on the SDK path stays inside the jail. Nothing here fails a run: a verdict is one model's opinion of three stills from an unattended twelve-second boot, and refusing to package over it would throw away a compiled, described, shippable game. A revision that *breaks* the build is reported loudly instead. The reviewer is also told the capture was unattended with no input — without that it correctly reports "no player visible" and forge spends a rebuild trying to fix the capture method. Proved end to end on a real PNG: handed the game's own 128×48 icon, the reviewer identified it as the Homebrew Channel icon rather than a gameplay frame, said what it therefore could not judge, and declined to spend a rebuild on an unanswerable question. 234 host checks (23 new); eight mutations, each caught — including "no verdict reads as MATCHES" and "a skipped capture logs MATCHES". Two defects found and fixed along the way: a frame linked by guessing at path components, broken for exactly the case `forge review` produces, and an orphaned stale JSDoc block on `forge()` that documented a `deps` list two dependencies out of date.

## Prompt 19 — the Agent SDK path

- Added a second way to drive the agent: `forge/agent-sdk.js` runs the session through `@anthropic-ai/claude-agent-sdk` with five tools forge wrote — `read_file`, `write_file`, `list_files`, `run_build`, `done(description)` — and `--headless` keeps `claude -p` as the fallback. **The prompt's own trigger ("skip until headless mode limits you") had not fired**: every failure in Prompts 16–18 was an account quota, one weekly limit and two session limits, plus one false positive from my own concurrent edits. None was a limitation of headless mode and none would have been fixed by the SDK on the same credential. Two things justify it anyway. **The jail becomes structural:** `--add-dir templates` grants the agent *write* access to the shared engine and "stay in your own directory" is then enforced after the fact by diffing `git status`; here the check runs inside forge's own tools before any write, and `templates/` is read-only by construction. **And two hopes become protocol:** `done(description)` is the only way to end the session, so `description.md` cannot be skipped by a truncated invocation the way it was on a live run, and the agent sees its own compiler output *in-session* rather than across four invocations with the context lost between them. **And one finding I got wrong until I measured it:** I expected the SDK to require `ANTHROPIC_API_KEY` and therefore to be a separate pay-per-token billing path, which would have made the live half of the done-when unrunnable here. It is not. `query()` spawns the Claude Code executable, so with no key set at all it authenticated with the CLI's own login and reported its cost the same way `claude -p` does — settled by a one-turn, $0.0048 probe rather than by reading the env for a variable name. The lesson is the one `CLAUDE.md` already records: verify a credential by *using* it.
- **Every SDK fact was read off the installed package's own type definitions, and two contradicted the published reference.** The API reference's custom-tool example passes a bare name in `allowedTools`; the wire name is `mcp__<server>__<tool>`, and a bare name does not error — the tool is simply never callable and nobody is told why, which here would mean an agent with no way to read, write or finish. The docs also say the result message has no `is_error`; `sdk.d.ts` carries it on both variants. Three more that only show up as a worse game: `allowedTools` alone does **not** remove the built-ins (unlisted tools still exist and fall through to the permission mode), so `tools: []` and `permissionMode: 'dontAsk'` are both required; a bare `systemPrompt` string *replaces* Claude Code's own instead of appending, the same mistake Prompt 17 rejected; and without `alwaysLoad` the five tools can be deferred behind tool search, leaving the agent to go looking for the one that ends the run. **The error subtypes carry no `result` field at all** — they carry `errors[]` — which named a live defect on the *headless* path, now fixed here: `.result ?? stdout` dumped the whole reply object into `forge-log.md` on exactly the failures somebody reads it for, and a real run had already done it (`error_max_budget_usd` at $5.17). Both paths emit the same message shape, so it was the same fix; restoring the old expression fails three of the five new checks. Best of all, `notRepairable()` stops guessing: Prompt 18 had to fix its denylist twice because it was pattern-matching English ("hit your weekly limit", then "session limit"), and the same condition arrives here as a typed enum, asserted with an error text deliberately containing none of those words.
- **Prompt 19's jail conflicts with Prompt 17's system prompt, and the resolution is to split read from write.** The prompt says the file tools are jailed to the game folder; the system prompt tells the agent to read `../../templates/common/*.h` and never to invent a libogc signature, which `CLAUDE.md` calls worse than one that does not compile. So writes and listings are jailed to the game directory and reads also permit `templates/common` — strictly tighter than today, and tested in **both** directions, since the refusal alone would pass against a jail that refused everything and silently re-created the invented-signature failure. The jail *canonicalises* rather than normalises: `path.resolve` defeats `..` and absolute paths and sails straight past a symlink inside the root pointing out of it, so it realpaths the nearest existing ancestor (because `realpathSync` throws on the new file `write_file` is creating) and compares with a trailing separator, or `games/foo-evil` reads as inside `games/foo`. **The done-when's provable half is proved and its live half is not.** With a stub agent on each path the two games are byte-identical by `fingerprint()`, with equal `description.md` and equal `game.json` but `createdAt`, plus a negative control that perturbs one stub and watches the fingerprints diverge; `scripts/forge-smoke.sh` does the same end to end against the real `build.sh` and `diff -r`s the two game directories. Identical C from two *live* runs of a non-deterministic model is not achievable and is not the right target. **And the live half passed too, on the second attempt.** The same prompt down both paths: the SDK run took 20 turns, $1.52 and 310s; the headless run 90 turns, $11.59 and 1,446s. Both built on attempt 1, both packaged, both carry a real `description.md` (138 and 209 words), both record `status: "ok"` with identical slug/title/prompt/template/parent and key order — and all **16** generated source files differ between them, which is what two independent runs of a non-deterministic model must look like and what proves the contract check is comparing two runs rather than one copied twice. 16 of 16 checks. **The first headless attempt failed for an environmental reason worth recording:** `timed out after 1800000ms` with 19,439 seconds of wall clock against a process holding only ~39 minutes of CPU — the laptop slept, and `spawnSync`'s timeout is wall clock, so the kill landed on wake. forge handled it correctly (logged it, marked the record `failed`, kept folder and log, exit 1) but discarded the agent's on-disk work; re-run under `caffeinate -i` it succeeded. Two follow-ups left unfixed and named rather than quietly absorbed: a timeout throws away edits already on disk, and 30 minutes is tight for a reskin on the headless path. 210 host JS checks (52 new), and **204 pass / 1 skip with `node_modules` moved aside** — which is what CI sees, since it has no install step; the skip is the one test that needs the real package and it was watched flipping both ways. Every new guard was mutation-tested: eleven deliberate breakages, each caught. The async half runs in a child process (`forge/sdk-worker.js`) because `query()` is an async generator and making forge async to the top would have put the orchestration itself in the diff — and the orchestration staying identical is the only reason the parity claim means anything.

## Prompt 18 — game.json, remix, list

- Every run now writes `games/<slug>/game.json` — `{slug, title, prompt, template, parent, createdAt, status}`, exactly those seven keys in that order, enforced by using the key list as `JSON.stringify`'s replacer so a caller cannot quietly extend the format. **Written from a `finally`, not at each exit:** there are ten throw sites in the loop and more will be added, so writing it at each one means the next failure path anyone adds silently skips it — and "every run leaves a record, *including the failures*" is the whole requirement. Two consequences handled deliberately: the writer must not mask the in-flight error (a `finally` that throws *replaces* it, so a full disk would hide the compiler failure that mattered), and a failure *before* the game directory exists writes nothing, because an unusable prompt has no game to mark and creating a folder to mark it failed would put a game in `forge list` that nobody asked for. A `--dry-run` writes nothing either; it stops before forging, so a record claiming either outcome would be a lie.
- `forge remix <parent> "<change>"` copies a finished game, inherits its template from the parent's record rather than re-matching the new sentence, and reframes the prompt as a change request — *"a one-line request that produces a rewritten `main.c` is a wrong answer even if it compiles"*. **What it must not inherit is the sharp part**, and it is Prompt 16's stale-`.dol` trap in a new costume: a template has no `description.md`, `game.json` or `forge-log.md` but a forged game has all three, and an inherited `description.md` satisfies Prompt 17's description check *instantly* with the parent's prose, shipping a game described as something it is not. Remix refuses rather than guesses on a missing parent, a parent with no record, an unreadable record, and a prompt that slugifies to the parent itself. `forge list` renders the table and is built to survive a broken tree, since the listing is how you find out something is broken: a legacy game shows as `no record` rather than being guessed ok or failed. `run.js` was 540 lines (over the repo's limit), so it split into prepare/loop/finish — and that seam is exactly what remix needed, making a remix a different *preparer* rather than a second copy of the pipeline.
- **A live run exposed a false positive in the Prompt 16 stay-in-your-lane guard, and it is now scoped.** The guard compared the *whole repository* against a baseline taken at run start, so it aborted an 18-minute run and blamed the agent for eight changed files in `forge/` — which I had edited, in another terminal, while the run was in flight. The agent's writable set is exactly its own directory plus whatever `--add-dir` grants, and forge grants only `templates/`; it has no Bash. So a change under `forge/`, `test/` or `docs/` is not evidence about the agent, and on a machine where parallel sessions are normal (`CLAUDE.md` says so) and a run takes twenty minutes, a repo-wide comparison is a guaranteed false positive rather than a guard. Narrowing it loses nothing and is tested in both directions. 158 host JS checks (33 new); `scripts/forge-smoke.sh` drives the entire done-when — forge, remix, list, and a forced failure — against the real `build.sh` with a stub agent, for nothing.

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
