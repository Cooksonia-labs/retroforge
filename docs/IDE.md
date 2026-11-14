# The IDE — your code, visible and editable

Retro Forge's mission line has said since Prompt 1 that "the generated source is
ALWAYS visible, editable and rebuildable by the user; never a black box." Until
Prompt 47 it was a black box: a game page showed a title, a log and a download,
and the C it compiled was reachable nowhere.

Four surfaces close that. This file is what each one is, and — more usefully —
the handful of things about them that are not obvious and cost real time to
establish.

---

## 1. The Source tab

Every game page has one. It lists the game's source, opens a file highlighted,
and offers the whole tree as a zip.

| route | answers |
|---|---|
| `GET /api/v1/games/:slug/source` | the listing: `{path, shared, bytes}` |
| `GET /api/v1/games/:slug/source/<path>` | one file, `text/plain` + `nosniff` |
| `GET /api/v1/games/:slug/source.zip` | the whole tree, buildable |

**Readable for any game you can open, including a gallery game you do not own
— that is the view-and-remix licence.** A private game answers the same 404 a
nonexistent one does, because a distinguishable refusal is an existence oracle
and a slug is derived from the prompt, so guessing is cheap.

### The listing carries the ENGINE as well as the game

A walk of `games/<slug>/` alone describes a tree that **does not compile**. The
game directory holds around twenty files; its `main.c` calls functions declared
in `templates/common`, which is twenty-six more and is not inside it. Nothing
about that listing looks incomplete, which is what makes it dangerous.

So the engine ships too, and the listing marks it `shared: true`. The UI labels
those rows `ENGINE` and says both counts above the tree — not for decoration:
those twenty-six files are identical in every game on the site, so somebody
reading `sprite.c` looking for "what makes THIS game different" is reading the
wrong file.

### The layout is flattened, and the obvious alternative is wrong

The engine is written **into `source/`**, not beside the game as a sibling
`common/`.

The sibling version is tempting: it is the game Makefile's own first
alternative (`$(wildcard ../common ../../templates/common)`) and it works
perfectly in a checkout. It breaks the moment `forge build` uploads the tree,
because the server hands the uploaded directory to `import <dir>` **as the game
directory itself** — so nothing above it exists on the far side. That would
have made the prompt's "`forge build` round-trips it" false while looking fine
in every local test.

Flattened, `SOURCES := source $(COMMON)` already compiles the engine and
`INCLUDES := $(COMMON) source` already finds its headers, with `COMMON`
correctly empty.

### Which required changing a guard in the Makefile

The templates' shared-layer check tested whether `COMMON` happened to be **set**
— a proxy — rather than whether the engine **can be compiled**, which is the
rule. A legitimately self-contained tree tripped a guard written for a game
that had been moved out of its checkout, with a message telling the user to put
it back in a checkout they may not have.

It is nested now: `COMMON` empty **and** no `source/game_state.h`. Same refusal
for the case it was written for, quiet for an export. `game_state.h` is the
marker because it is the shared layer's and no game's own `source/` declares
it.

This is testable without Docker: give GNU Make a stub `wii_rules` and it parses
past the devkitPPC check to the guard. `test/server/source.test.js` does that
three ways — fires with no engine anywhere, quiet for an engine in `source/`,
quiet for a sibling `common/` — and the first case is the control without which
the other two would pass a guard that had been deleted.

### Highlighting, and the escaping that makes it safe

highlight.js 11.12.0 from cdnjs, pinned by version and by SHA-512, with
`crossorigin="anonymous"` — **an `integrity` without that is silently not
enforced** on a cross-origin fetch, which is the worst of both worlds.

The only form used is `hljs.highlightElement(el)` on an element whose text was
set with `textContent`. highlight.js escapes the text it is handed, and that
escaping is the whole safety argument: a gallery game's source is a stranger's
bytes, some of it written by a model from a stranger's prompt. The
string-returning `highlight(code).value` assigned anywhere would be both the
sink and a `no-html-sinks` failure.

Four grammars are pinned (`c`, `makefile`, `xml`, `markdown`) and they cover
every file a reader can open — counted across every template tree and the
committed game: 101 `.c`, 94 `.h`, 20 `.md`, 12 `Makefile`, 7 `.xml`. They are
**redundant today**: cdnjs's default `highlight.min.js` is upstream's *common*
build and already registers 36 languages. They are loaded anyway, because
"common" is upstream's editorial choice rather than a contract, and a release
that drops `makefile` from it would turn every Makefile on the site grey with
nothing failing and no network in CI to notice.

---

## 2. Studio as an editor

The workspace panel has listed a connected repository's files since Prompt 35
and could open none of them. Now:

| route | answers |
|---|---|
| `GET /api/v1/studio/file?repo=&path=` | one file's text |
| `PUT /api/v1/studio/file` | write it, and commit |

### Save COMMITS; it does not merely write

`prepareClone` hard-resets a reused clone — `reset --hard`, `clean -fdx` — so
an edit written to disk and left uncommitted is **gone** the next time any
session starts, silently and with nothing to recover. A "draft" state on the
server would be a promise that cannot be kept, so there is not one.

The commit goes through `forge/git.js`'s `commitAll` and inherits every refusal
it already has rather than restating a subset: HEAD must be a branch, must
start with `agent/`, must not be the default branch, and an undeterminable
default branch is a refusal rather than a guess at `main`.

A refused commit is **409 `branch_refused`**, not 400: the request was fine and
the repository's state forbids it. The file is still written and the answer
says `written: true, committed: false` — the edit is where the next Build reads
it, and discarding somebody's typing to make an error message tidier is the
wrong trade.

> One thing the code will tell you that the docs would not: a save on `main` is
> reported as *"not an agent branch"*, because `assertAgentBranch` runs before
> the head-vs-base check. That makes the second check very nearly unreachable —
> it needs a repository whose default branch is itself called
> `agent/something`.

### Build compiles a DIRECTORY, not a branch

`POST /api/v1/build/project` takes `{slug}` or `{repo}` and compiles the tree
as it sits, through the `import <dir>` leg the upload path has always used.

**Not `POST /api/build/repo`, and finding out why is the most valuable thing in
this prompt's exploration, because that route would have *looked* like it
worked.** It takes the `owner/repo` leg, which runs `prepareClone`: on an
existing clone that is `checkout --detach origin/<default>`, `reset --hard`,
`clean -fdx`, and `forge/import.js` passes it no ref and no branch option. A
Build button wired there would, in one request, **destroy the uncommitted
edit** and **compile `origin/<default>` rather than the user's unpushed
`agent/*` work** — reporting success the whole way. The user watches a green
build and plays the version they did not write.

**Ownership, not reachability.** A game's source is readable for anything you
can open; building writes `dist/<slug>/`, which *is* the owner's download, so a
stranger rebuilding your game would replace the artefact people are fetching.
Reading is a licence question; writing over somebody's package is not.

### The editor

CodeMirror 6.65.7 from cdnjs, pinned the same way. It is UMD — confirmed by
reading the first bytes, which test for `module.exports` and then `define.amd`
— so it is two script tags, no bundler, every byte SRI-pinnable.

Monaco was rejected on a measurement, not a preference: `monaco-editor` on
cdnjs is 289 files behind an AMD loader that fetches hash-named workers at
runtime whose URLs never appear in our HTML, so SRI could pin `loader.js` **and
nothing it loads**. "Pinned" would have been a half-truth.

If any of it fails to load — a blocked CDN, an SRI mismatch, a proxy — the
editor degrades to a plain `<textarea>` **and says so on the page**. A blank
panel is the worst outcome available.

---

## 3. The Problems panel

`public/problems.js` parses a build log into `{file, line, col, severity,
message}`, and three things about the real format are load-bearing:

1. **The paths are absolute CONTAINER paths, and there are two prefixes.**
   `build.sh` mounts the repository at `/work` for a game inside it and uses a
   single `/game` mount for a game outside it. The second is the one the
   done-when meets, because an extracted source download *is* out-of-repo. A
   parser that only knew `/work/` would leave an absolute path nothing in the
   tree matches.
2. **Errors cascade and the first one is the real one.** `build.sh:45` says it
   in its own comment: it keeps the LAST n lines, so a long cascade pushes the
   first error off the top. The panel parses the whole log, never a tail, and
   `first` names the earliest **error** — a warning above it is not what broke
   the build.
3. **`warning:` and `note:` share the shape.** The committed forge log has a
   `note:` on the line after an error at the same file and column; listing it
   as an error makes the count wrong and sends somebody to a line that is fine.

Diagnostics are deduplicated, because a forge log holds several build attempts
— the committed one contains the same eight errors twice — and gcc repeats a
diagnostic once per translation unit that includes the header.

A row is a **button** when its file is in the listing, because it opens that
file in the editor at that line; it is flat text when the file is a toolchain
header that is in nobody's listing, because there is nowhere to go.

> The panel points where the compiler points. Removing a semicolon from
> `static Run run;` at line 47 produces a first error at line **124** — gcc
> reports the *uses* of the now-undeclared symbol, not the broken declaration.
> That is the honest result; the panel does not claim to find root causes.

---

## 4. Both loops, and the CLI

### Ask the agent

`POST /api/v1/studio/ask` takes `{repo, path, prompt, selection?, from?, to?}`,
runs one small session in the clone, and commits through the **same**
`commitAll` a hand Save uses — so a hand commit and an agent commit are the
same kind of object in the same history, which is all "side by side" means.

Neither existing route would do. `POST /api/github/task` runs a full
`repoTask` — clone reset, mandatory commit, push and pull request — held open
on one synchronous HTTP request for up to thirty minutes. `forge studio` is a
milestone runner that requires a `PLAN.md` and refuses without one. So this
uses the primitive underneath both, `runClaudeViaSdk` with
`forge/repo-worker.js`, and stops there.

**The agent has no git tool**, which is why no new guard is needed: it cannot
commit, branch, push or reach a remote, because none of those are among the
tools it is given. The parent commits afterwards.

**What bounds it** is a small per-ask ceiling the SDK enforces by *stopping*
the session, plus a ledger row so the month's editor spending has an answer.
The monthly spend cap deliberately does **not** apply: it sums game records,
and `forge/ledger.js` states the decoupling as a product decision — that cap
pauses the whole instance, and one operator's long project should not pause
forging for strangers. Capping here would be that backwards, with strangers'
game forging pausing the operator's own editor.

### `forge open <slug> [<dir>]`

Pulls the source into a local folder ready for any editor, writing the same
tree the website's "Download source" writes. `--browser` keeps what the command
used to do.

The client does not trust the server: `forge` talks to whatever `--server`
says, so every listed path goes through the same segment rule an upload gets,
and a listing offering `../../escape.c` is refused with nothing written
anywhere.

---

## What is NOT here

- **Nothing can run a Wii binary.** The done-when's last step — *play the
  rebuilt game* — is Linden's, every time. CLAUDE.md is explicit about it and
  the gates stop at the artefact.
- No LSP, autocomplete, formatting or diff review in the browser.
- No editing a game you do not own. Gallery games stay **view + remix**, which
  is the licence the prompt states.
- The agent panel does one small change, not a multi-file refactor. That is
  what `forge studio` is for.
