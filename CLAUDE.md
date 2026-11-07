# CLAUDE.md — Retro Forge

**Mission:** an IDE for classic consoles with an AI pair — prompt in, a
playable game out, and the generated source is ALWAYS visible, editable and
rebuildable by the user; never a black box.

The product is **console-neutral**. Wii, GameCube, PS1, GBA and PSP all ship
eventually; the Wii target is built FIRST because its toolchain is the
easiest, not because the product is about the Wii. **Name nothing "Wii
Forge."** No name, directory, class, package, env var, UI string or commit
message treats the Wii as the product.

**Five consoles ship as of Prompt 39**: Wii, GameCube, PlayStation 1, Game Boy
Advance and PSP. `toolchain/build.sh --target wii|gc|ps1|gba|psp`, selected per
game and recorded as `target` in its `game.json`. The Wii is the default, so
every path that existed before is unchanged. That rule above is why the build
image is `retroforge/toolchain` and not `retroforge/wii-toolchain` any more.

**The first two share everything; the other three share the GAME and nothing
else.** Wii and GameCube are one devkitPPC image, one libogc, one `.dol`. Each
of the others has its own image, its own SDK, its own template tree and its own
container format — and compiles the same 1,500-odd lines of console-free game
logic out of `templates/top-down/source` against its own `config.h`.

| target | SDK | image | tree | artifact | emulator gate |
|---|---|---|---|---|---|
| `wii` | devkitPPC + libogc | `retroforge/toolchain` | `templates/` | `boot.dol` | none — Dolphin cannot be driven here |
| `gc` | the same | the same | the same | `boot.dol` | none |
| `ps1` | PSn00bSDK (CMake) | `retroforge/toolchain-ps1` | `templates-ps1/` | `.bin`/`.cue` | DuckStation, not yet wired |
| `gba` | devkitARM + libtonc | `retroforge/toolchain-gba` | `templates-gba/` | `.gba` | **mGBA, headless — liveness** |
| `psp` | pspdev/PSPSDK | `retroforge/toolchain-psp` | `templates-psp/` | `EBOOT.PBP` | **PPSSPP, headless — liveness** |

Five rules that are not guesses:

- **`-I` order cannot select a template's `config.h`.** C resolves a quoted
  include against the including file's own directory first, and the shared
  sources sit beside the *Wii* `config.h`. Every non-Wii build therefore
  STAGES the shared sources into a directory holding no `config.h`, and each
  tree's `source/config_check.c` static-asserts that it worked. Measured all
  three ways round — the Wii config wins every time, silently.
- **No gate here sees the PICTURE, on any console.** Two of the five can be
  RUN -- mGBA boots a `.gba` for 600 frames, PPSSPP boots an `EBOOT.PBP` under
  a timeout -- and that is liveness, not output. PPSSPP's `--screenshot-save`
  exists only on its master branch; the pinned release's `--screenshot` sets a
  comparison reference and cannot write a frame out. A screenshot harness is
  Prompt 41's.
- **Only two of the five images are multi-arch.** devkitPPC and devkitARM
  publish `arm64`, so the Wii/GC and GBA boxes run natively here. PSn00bSDK
  and pspdev are `amd64`-only and run under QEMU. Check with
  `docker manifest inspect` before assuming; a silently emulated build is slow
  enough to look broken.
- **Say where the output runs, every time it is mentioned.** A stock
  PlayStation cannot boot a burned disc; a Game Boy Advance cannot be
  softmodded at all and needs a flashcart; a stock PSP will not list homebrew.
  That is in `public/install.js` (the one copy the whole front end reads), the
  console picker, `about.html`, and the `README.txt` inside each zip.
- **The picker is data-driven.** `public/index.html` holds one no-script
  `<option>`; `forge.js` fills the rest from `TARGETS`. A sixth console is one
  entry in `install.js` and `game-json.js`, and
  `test/public/picker.test.js` fails if the list is written back into the
  markup.
- **`psxgte` and `smd` are never linked.** PSn00bSDK's maintainer states the
  GTE library still contains Sony code, and `CLAUDE.md`'s ban is a legal
  boundary. The gate asserts 0 GTE symbols *and* 0 COP2 opcodes on the built
  ELF — the second because `inline_c.h` emits COP2 inline and leaves no symbol.

**No PS1 game here has been run, and the blocker is the EMULATOR's BIOS
allowlist rather than anything in the disc image.** `scripts/build-openbios.sh`
builds OpenBIOS — open source, no Sony code, 512 KB, reproducible in the
existing PS1 image — and DuckStation hashes it and then refuses to proceed,
because it matches BIOS images against known retail hashes and `-batch -nogui`
has no dialog to answer. Proven not to be our artifact's fault: with `-bios`
and **no disc at all** it stalls in exactly the same place. So don't debug the
`.cue` on the strength of a DuckStation that won't start, and **don't re-launch
a GUI emulator to check** — see `memory/feedback_never_repeatedly_launch_a_gui_emulator.md`.


Read this file before touching anything. It is the memory every session
starts from.

---

## Folder map

| Path | What lives there |
|---|---|
| `toolchain/` | The Docker build box and the scripts that drive it (`Dockerfile`, `build.sh`, `NOTES.md`). The only thing that compiles console code. |
| `templates/` | Game templates for the **devkitPPC** consoles (Wii, GameCube) — the shared engine and the genre templates. Also holds the console-free game logic the other three trees compile. |
| `templates-ps1/`, `templates-gba/`, `templates-psp/` | One tree per non-devkitPPC console. Siblings, not columns in `templates/README.md`: `forge/catalog.js` identifies the template table by its SHAPE, so a PS1 row in that file would offer a PS1 game to a Wii forge. |
| `forge/` | The forge CLI and the agent pipeline. Node.js. |
| `server/` | The API and build queue. Node.js. |
| `public/` | The web front end. Plain HTML/CSS/JS, no build step. |
| `games/` | Game projects, generated or authored. |
| `scripts/` | Repo-level bash scripts, and the Python asset generators. |
| `docs/followups/` | **Everything blocked on Linden**, one doc per item, indexed by its own README. A session that cannot finish something because it needs a credential, a playtest, hardware or a decision about intent writes it here and says so in its report. See the rule below. |
| `dist/` | Build output. Gitignored, never committed. |
| `workspace/` | Clones of users' own GitHub repositories, one subtree per account (Prompt 32). Gitignored. The agent's write root for a repository task; **never** a place forge keeps its own files, because `git add --all` would commit them into somebody else's pull request. Forge's own per-project files are SIBLINGS of a clone, not inside it -- `<repo>.task-log.md` and, since Prompt 34, `<repo>.memory.md`. |
| `state/` | Encrypted GitHub connection records (Prompt 32), mode 0600, and the session spend ledger (Prompt 34) in `state/sessions/<yyyy-mm>.jsonl`. Gitignored, and still never committed: ciphertext plus a leaked `RETROFORGE_TOKEN_KEY` is a token. |

Directories appear when the prompt that needs them arrives. The map is fixed
in advance so nothing lands somewhere improvised.

**Two rows corrected in Prompt 21**, because the map had drifted from the
repo and a map nobody can trust is worse than no map. `forge/` was written
down as "the web front end"; Prompt 16 made it the CLI and agent pipeline
and it has been that ever since. The front end is `public/`, which is where
Prompt 21 serves it from and where Prompt 22 builds it.

## Conventions

- **Every game builds via `toolchain/build.sh`.** Not a bare `make`, not a
  host compiler, not an IDE — one entry point, so a build is identical on a
  laptop and in CI.
- **`dist/` and `build/` are gitignored.** Nothing generated is ever
  committed: no `.dol`, no `.elf`, no `.map`, no object files.
- **One feature per commit.**

## Language rules

| Area | Language | Build |
|---|---|---|
| Console game code | **C (C99)** | GNU Make |
| Build & packaging scripts | **bash** | — |
| Asset generators | **Python 3** | — |
| `forge/`, `server/`, `cli/`, `mcp/` | **Node.js 20+, plain JavaScript, ES modules** | none |
| Front end | plain **HTML/CSS/JS** | none |
| API spec | **YAML** | — |

**Never introduce another language, framework or build step without asking.**

### TypeScript is STRICTLY BANNED

- No `.ts`, `.tsx` or `.mts` files.
- No `tsconfig.json`.
- No `typescript`, `ts-node` or `tsx` package in any `package.json`.
- No transpile or build step of any kind.

JSDoc comments for editor hints are fine — that is the supported way to get
type checking in an editor here. Third-party packages that happen to be
written in TypeScript are used through their published JavaScript; the ban is
on **code in this repo**, not on dependencies.

## Hard rules

- **The SD package is the default output on every console that loads from a
  card, which is not all of them any more.** An SD card is the medium a
  softmodded Wii already reads, and the medium a GameCube reads through an SD
  Gecko — so the zip is the main path for both. What differs is the shape
  inside it and the loader: `apps/<game>/` for the Homebrew Channel on a Wii,
  `<game>/boot.dol` for Swiss on a GameCube, which has no Homebrew Channel and
  therefore gets no `meta.xml` and no icon. For those two, disc images are a
  collector's edition for drive-modded consoles, never the main path.
  - **The PlayStation inverts that and the naming has to follow.** It has no
    card slot and no loader: the disc image IS the deliverable, so the package
    is `dist/<slug>-ps1.zip` holding `<slug>.bin` + `<slug>.cue`, the download
    button says "Download disc image", and nothing in that path says "SD". A
    filename that contradicts the button in front of it is the same class of
    error as a wrong install sentence — see `public/install.js`.
- **Original content only.** No Nintendo (or Sony, Sega, anyone's) characters,
  names, assets or SDK files, ever. Open-source toolchains only. This is a
  legal boundary, not a style preference — it holds in generated games, in
  prompts, in test fixtures and in documentation. **It also governs what goes
  INTO an image generator**, not just what comes out: the prompt
  `forge/art-providers.js` sends asks for original work in those words, and
  the default art engine synthesises everything locally so there is no
  third-party model in the loop at all. See `docs/ART.md`.
- **Never let a session end with a broken build.**
- **Never code against a libogc/GRRLIB/SDK API from memory.** Read the
  installed headers (`$DEVKITPRO/libogc/include`, the container's copy) or the
  official docs first. An invented function signature that happens to compile
  is worse than one that does not.
- **Never assume a C type's width: the host is not the target.** `long` is 32
  bits on `powerpc-eabi` and 64 bits on the dev machine, so arithmetic that
  leans on a "wider" type is broken *only on the console* — where `make test`
  cannot reach it and `-Wall -Wextra -Werror` says nothing, because the code is
  legal at every width. Prefer forms that are correct at any width (compare
  against the headroom rather than adding into a bigger type); when a width
  genuinely matters, prove it through the cross compiler rather than recalling
  it — `typedef char a[(sizeof(long) == 4) ? 1 : -1];` needs no emulator. This
  cost a real bug in Prompt 12: a score clamp overflowed negative and the
  player's score went backwards.

---

## Working in somebody else's repository (Prompts 32-33)

**BELOW the first `---` on purpose.** `forge/instructions.js` sends every forge
agent the lead paragraphs above that rule plus the *Language rules* and *Hard
rules* sections -- and nothing else, because, as its own comment puts it,
"padding the prompt with rules that cannot apply makes the ones that do easier
to miss". An agent writing a Wii game has no use for a PSn00bSDK marker table
or a token-encryption rule, and it is charged for every byte of it. Both of
these blocks started life in the lead; a test now asserts they are not there.

**Since Prompt 32 the agent can also work in somebody ELSE'S repository**, and
that is the only place in this project where a credential is stored and a
third party's code is written to. Four rules, none of them guesses:

- **The agent has no git tool, and that is the enforcement.** It cannot commit
  to the default branch because it cannot commit at all: `forge/repo-worker.js`
  gives it read/write/list over one checkout, and `forge/git.js` does every git
  operation from the parent after the session ends. Behind that, `commitAll`
  requires HEAD to be a branch, to start with `agent/`, **and** not to be the
  default branch -- and refuses outright when it cannot determine the default
  branch, rather than guessing `main`.
- **`done()` must not write into a clone.** The game contract writes
  `description.md` into the agent's write root; on a repository task that root
  is a stranger's checkout and `git add --all` would commit it. `DESCRIBE_CHANGE`
  in `forge/tools.js` turns that off. Found on a live run, and only because the
  stub's description was too short to pass the word count.
- **The token never reaches argv or `.git/config`.** `GIT_ASKPASS` with the
  token in the environment, `credential.helper` forced empty (macOS would
  otherwise copy it into the login keychain), and a credential-free remote URL.
  Verified on a real clone: the token appears in 0 files under `.git/`.
- **Disconnect revokes `/applications/{id}/token`, never `/grant`.** The same
  OAuth app performs sign-in, so `/grant` would revoke the whole authorization
  and silently sign the user out of the product.

**Since Prompt 33 an imported project is BUILT, not just edited.**
`forge/toolchain-detect.js` reads the repository and produces the one argument
`build.sh` cannot guess. Four things about it that cost time to establish:

| Target | Marker, as it really appears | Read from |
|---|---|---|
| `wii` | `include $(DEVKITPPC)/wii_rules` | `wii-starter/Makefile:11` |
| `gc` | `include $(DEVKITPPC)/gamecube_rules` | `templates/top-down/Makefile:45` |
| `gba` | `include $(DEVKITARM)/gba_rules` | `templates-gba/top-down/Makefile:18` |
| `psp` | `include $(PSPSDK)/lib/build.mak` | `templates-psp/top-down/Makefile:181` |
| `ps1` | `psn00bsdk_add_executable(` in CMakeLists | `templates-ps1/.../CMakeLists.txt:250` |

- **Comments are stripped before the scan.** The PS1 CMakeLists names
  `psn00bsdk_add_executable` in a COMMENT on line 224 as well as calling it on
  250, so a raw-text match would route any project whose comments merely
  *mention* a toolchain — "ported from PSn00bSDK", "we used to use gba_rules" —
  to that toolchain.
- **A declared `RETROFORGE_TARGET ?= x` is read BEFORE the markers.** Our own
  templates include `wii_rules` *and* `gamecube_rules` and pick with `ifeq`, so
  on markers alone they are two targets at once.
- **Two consoles and no declaration is REFUSED, not guessed.** The only
  projects carrying two rules files are ones that also declare a default, so a
  guess would never serve a real repository and would quietly mis-build an
  unusual one. Unknown/ambiguous exits **2**; a failed compile exits 1.
- **`wii-starter` is imported BY PATH and cannot be cloned standalone.** Its
  Makefile says `SOURCES := source ../templates/common` and its `main.c`
  includes `game_state.h`, `sound.h` and `text.h` from there. `build.sh`'s
  in-repo mount is what resolves them; a standalone clone does not compile.

## Long projects: `forge studio` (Prompt 34)

**BELOW the first `---`, like the two blocks above it, and the reason is the
same.** `forge/instructions.js` sends every forge agent only the lead and the
*Language rules* / *Hard rules* sections, and
`test/forge/instructions.test.js` fails if the lead passes 6,000 bytes. An
agent reskinning a template has no use for the mechanics of a resumable
session and is charged for every byte of them.

`node forge/cli.js studio <owner/repo> --milestone M3` resumes one `PLAN.md`
milestone with the project's own memory and ends in a pull request. Read
**`docs/STUDIO.md`** before touching any of it. Five things from it that cost
real time to establish:

- **The project memory is a SIBLING of the clone, never inside it**, at
  `workspace/<user>/<org>/<repo>.memory.md`. Three separate reasons:
  `prepareClone` hard-resets a reused clone (`reset --hard`, `clean -fdx`), so
  an uncommitted file there does not survive to the next session; `commitAll`
  runs `git add --all`, which is the `description.md` bug one file over; and
  committing it deliberately fails too, because session 2 branches from
  `origin/<default>` and would read a memory missing session 1's unmerged pull
  request. One memory per *(repository, plan)*.
- **The agent does not write the memory, the parent does**, from `record_note`
  calls — the same arrangement as git, and `record_note` exists on the studio
  tool set *only*. Absent rather than present-and-refusing, which is the
  opposite of `request_art`: an agent that can SEE the tool has been promised
  its notes reach the next session.
- **`done()` requires an acceptance VERDICT here**, and it is the one tool
  argument whose absence is a refusal rather than a default. `forge` writes it
  into `PLAN.md` and the next session believes that file, so defaulting true
  marks unfinished work done and defaulting false throws away a finished
  milestone whenever a model omits the field. `in progress` is the honest
  middle; never *nothing*, since absent means untouched.
- **The milestone separator in the plan contract is an em dash (U+2014)**,
  which nobody types — so `forge/plan.js` requires the **id** and accepts any
  separator or none. And nothing enforces the plan's shape: it lives in a
  prompt and is asserted nowhere against real output, so every `PLAN.md` the
  parser meets is model output.
- **A studio session gets `forge/studio-prompt.md`, and the wiring is what is
  gated.** It had none at first and silently took `runClaudeViaSdk`'s default --
  21,772 bytes of *game-writing* instruction, including a `request_art`
  contract and an order to write `description.md`, which `DESCRIBE_MILESTONE`
  refuses because that root is a stranger's checkout. (`request_art` *is* on
  the studio set — `STUDIO_TOOL_NAMES` derives from `TOOL_NAMES` — and is left
  unwired so it refuses. That makes sending its contract worse rather than
  better: a contract reads as a promise.) A wrong-but-plausible system prompt
  fails nothing, so
  `test/forge/studio-prompt.test.js` asserts `studio.js` passes THAT constant
  and names the game prompt nowhere -- and refuses the lazy fix of pointing it
  at `system-prompt.md`.
- **A studio agent has NO SHELL, so for most projects it cannot run the tests
  at all.** Its tools are `read_file`, `write_file`, `list_files`, `run_build`,
  `record_note`, `done` — and `run_build` detects a toolchain, so it *refuses*
  on a repository whose root makefile is a host test harness, which is exactly
  what this one is. `forge` does not run the tests either: it commits what the
  agent leaves and opens the pull request. So until CI runs, the agent's report
  is the only thing between an untested change and a reviewer who assumes
  otherwise, and the prompt's job is to make it say what it did **not** verify,
  by name. The first draft told it to run `make test` and not to read a
  pipeline's exit code — advice it has no tool to follow, which is the same
  error the game prompt was replaced for. Found by session 1 of the real run
  reporting it.
- **A studio pull request is never hardware-verified when it opens**, because
  nothing here can run a Wii or GameCube binary. Every body therefore carries
  a `### Hardware` section saying so in those words — a body that omitted the
  subject would be indistinguishable from one that passed.

The session spend ledger (`state/sessions/<yyyy-mm>.jsonl`) is **deliberately
not wired into `monthlySpendCapUsdCents`**: that cap pauses the whole
instance, and one operator's long project should not pause forging for
strangers. A test asserts `server/queue.js` and `server/admin.js` do not
import it.

## Anything blocked on Linden goes in `docs/followups/` as a doc

**If a session ends with something outstanding that only Linden can do, it is a
file in `docs/followups/`, not a paragraph in a report that scrolls away.**
One doc per item, `NNN-short-name.md`, with a row added to that folder's
README. The report then points at it.

What qualifies is narrow and it is worth being strict, because the folder stops
being read the moment it fills with things that are merely hard:

- a credential, a permission or an account only Linden can grant;
- a playtest, or any judgement about how something *feels*;
- anything needing hardware this machine cannot reach (a console, an SD Gecko);
- a decision about Linden's own intent that no evidence settles;
- an outward-facing action that needs his sign-off.

**What does NOT qualify: work.** Not work that is large, not work a session
found late, not a gap written up instead of built. A gap is a finding that
*starts* work, and a doc in here describing unbuilt code is the same refusal
wearing a hat. Size means sequencing it into commits; a phase boundary means a
new branch and saying so. If a session could have finished it, the session
should have.

Each doc says four things: what is blocked, **why a session cannot do it**,
exactly what to do, and what becomes unblocked afterwards. Delete the file and
its row when it is done — the CHANGELOG records what the work unblocked, and a
stale entry here reads as a live request.

## REPO DISCIPLINE — APPLIES TO EVERY PROMPT

*Transcribed verbatim from page 1 of `retro-forge-prompts.pdf`.*

> This is a real repository, not a one-shot generation. These rules bind
> every session; Prompt 1 writes them into CLAUDE.md so no session forgets:
>
> - One prompt = one branch = one merge. Work on prompt-NN-short-name;
>   merge to main only after the done-when passes, with the evidence
>   (command + output) pasted into the merge commit message.
> - Small, reviewable increments — never a feature dump. Edit a few files,
>   build, commit; repeat. Conventional Commits (feat:, fix:, test:,
>   docs:, chore:). A single commit that "implements the whole prompt" is
>   forbidden.
> - Self-review before merge: run `git diff main` and read it as a
>   reviewer — delete dead code, debug prints, commented-out blocks and
>   stray TODOs BEFORE merging. Append a 3-line CHANGELOG.md entry per
>   prompt.
> - CI from Prompt 3 onward: .github/workflows/ci.yml runs the build on
>   every push (later smoke.sh and `make verify`). Red CI never merges —
>   no exceptions, including for you.
> - Style by config, not vibes: .editorconfig + .clang-format committed in
>   Prompt 1 and applied to all C; `node --check` on every JS file in CI.
> - Tests ride with the code: where a prompt builds logic (collision math,
>   slug/parse code, the queue, limits), its unit test lands in the same
>   branch, host-runnable, wired into `make test` / smoke.sh.

---

## Environment (verified 2026-10-11, this machine)

| Tool | Version | Note |
|---|---|---|
| Docker | 29.4.3, Docker Desktop | `hello-world` runs; host is `aarch64` |
| git | 2.50.1 (Apple Git-155) | |
| Node.js | v24.16.0 | satisfies the 20+ rule |
| Python | 3.13.13 | |
| GNU Make | 3.81 (Apple's) | ancient, but console builds run in Docker |
| clang-format | 21.0.0 | **not on `PATH`** — invoke as `xcrun clang-format` |
| Dolphin | 2609a, `/Applications/Dolphin.app` | installed 2026-10-11; **GUI only** — see below |
| devkitPro | not installed on the host | correct: it lives in the container |

- **`devkitpro/devkitppc` publishes a native `arm64` image**, so the build box
  runs natively on Apple Silicon with no QEMU emulation penalty. Verify with
  `docker manifest inspect devkitpro/devkitppc:latest` before assuming an
  image is multi-arch — most retro toolchain images are amd64-only, and a
  silently emulated build is slow enough to look broken.
- Apply the C style with `xcrun clang-format -i <files>`; check it with
  `xcrun clang-format --dry-run -Werror <files>`.
- **Dolphin cannot be driven from a shell session here — the playtest is
  Linden's, every time.** The verdict stands; **re-diagnosed 2026-10-18 and the
  old reason was wrong**, so this is the version to trust. `Dolphin 2609a` reads
  the DOL and then stops: its last log line is a complaint about the DOL's
  section alignment, the process stays alive and sleeping with its CPU decaying
  to ~1% and its RSS falling, and **no `CORE`, `VIDEO` or `OSREPORT` line is
  ever written even with every category at `Verbosity = 4`.** The emulated
  machine never starts, so there is nothing to screenshot.

  **The old note's evidence did not support its claim.** It said *"no `[VIDEO]`
  line is ever logged"* — but `Config/Logger.ini` had every category `False`,
  `WriteToFile = False`, and `Logs/dolphin.log` was **0 bytes**. That was
  evidence about the logger, not the renderer. It also blamed
  `DumpFramesAsImages`, which **is not a `[Movie]` key in this version**.

  Run **`./scripts/preview.sh <dol>`** rather than re-deriving any of this: it
  turns logging on, uses the real keys, tries three backends, and **exits 3**
  with the emulator's own log. Its header lists the six avenues ruled out —
  logging, the wrong frame-dump key, FFmpeg (absent, so dumps are PNGs
  already), batch vs windowed (identical), the window server (this shell *does*
  have an Aqua session and `CGSessionCopyCurrentDictionary` returns non-NULL),
  and the first-run consent modal. `QT_QPA_PLATFORM=offscreen` is not available
  either: the bundle ships only `libqcocoa.dylib`.

  The verified config form, since it cost real time to find: `-C` takes
  `<System>.<Section>.<Key>`, where `System::Main` is the string **`Dolphin`**
  and `System::GFX` is **`Graphics`**. Frame dumping is
  `Dolphin.Movie.DumpFrames` + `Dolphin.Movie.DumpFramesSilent` +
  `Dolphin.General.DumpPath` — confirmed honoured, because Dolphin creates the
  DumpPath tree on boot. Always pass `-u <dir>`: `-C` writes into whichever user
  folder is active, so without it a script rewrites your own settings.

  **The alignment lead is now much WEAKER, and Prompt 29 is what weakened it.**
  The standing hypothesis was that the halt might be explained by the last thing
  Dolphin says before it stops — `DolReader: Text section 0 size is not aligned
  to 32 bytes and can cause issues when loaded`. The GameCube target produced a
  binary that is **text-aligned**, measured from the DOL header rather than
  assumed:

  | | text section 0 | data section 0 |
  |---|---|---|
  | Wii `boot.dol` | 1073168 (**16** mod 32) | 497776 (16 mod 32) |
  | GameCube `boot.dol` | 946528 (**0** mod 32) | 468904 (8 mod 32) |

  Dolphin logs only the *Data* warning for the GameCube binary, exactly as that
  table predicts — and then **behaves identically**: three backends tried, zero
  `CORE`, `OSREPORT` or `VIDEO` lines, no frames, exit 3. So a 32-byte-aligned
  text section does not make the emulated machine start, which is the first
  real evidence against text alignment being the blocker. Data alignment
  remains untested. It is still a *warning*, plenty of homebrew is unaligned,
  and **no game built here has ever run on anything** — but this is no longer
  the first thing to check. `scripts/check-dol.py` still does not look at
  alignment.

  (Reading those logs needs `grep -a`. They contain control bytes, so plain
  `grep` treats them as binary and silently matches nothing — which looked
  exactly like "Dolphin logged nothing" until `file` reported `data`.)

  What a session CAN check without the GUI: that the DOL loads, anything
  `scripts/check-dol.py` covers, and — on a screenshot a human captured —
  `node forge/cli.js review <slug> <png>`. Everything about how a game looks,
  feels or saves needs a human at the keyboard.

  The two OS permissions, re-probed **2026-10-16** (one line each, not a
  re-derivation — the answer changed once and may change again):

  | Permission | Probe | State |
  |---|---|---|
  | Accessibility | `osascript -e 'tell application "System Events" to return name of first process'` | **GRANTED** — returns `loginwindow`. Input injection is available. |
  | Screen Recording | `screencapture -x out.png` | **DENIED** — "could not create image from display". No screenshots. |

  So the picture is no longer "both denied". Input injection now works, which
  matters for Prompt 41's third check. Screenshots still do not — and **neither
  permission is the blocker.** Frame dumping is Dolphin's own and needs no
  Screen Recording at all; it produces nothing because the core never starts.
  Granting Screen Recording would buy only a windowed screenshot of a window
  that never shows a game.

## Reference

- `PLATFORM_PLAN.md` — what the product is and why.
- `retro-forge-prompts.pdf` — all 47 prompts, the build order, and the
  discipline rules quoted above.
- `retro-forge-plan-analysis.pdf` — the analysis behind the plan.

No PDF tooling is installed here. To read the prompt pack, decode it with
Python's stdlib: the streams are ASCII85 then Flate
(`zlib.decompress(base64.a85decode(raw, adobe=True))`), and non-ASCII is
octal-escaped cp1252.
