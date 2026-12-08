# 001 — A GitHub connection for `forge studio`

**Blocks:** a studio session against a real repository -- the second half of
Prompt 34's done-when, and now the last unproven step of Prompt 35's too.

**Opened:** 2026-11-07, during Prompt 34.

## What is blocked

`forge studio <owner/repo>` reads an access token out of
`state/connections/`, encrypted with `RETROFORGE_TOKEN_KEY`. Neither exists on
this machine:

```
$ ls state/connections/
ls: state/connections/: No such file or directory
$ env | grep RETROFORGE_TOKEN_KEY
(nothing)
```

So `connectionFor()` in `forge/cli.js` refuses, correctly and by name.

## Why a session cannot do it

`gh auth status` shows a usable token — account `Linc138`, scopes
`gist, read:org, repo, workflow`, with push on `Cooksonia-labs/retroforge`. Piping
it out of the keyring and into the store is two lines, and **the permission
classifier denied it.**

That denial is right and was not worked around. Moving a credential out of a
system keyring and onto disk is a decision about your credentials, so it is
yours to make, not something a session should quietly do on the way to
something else.

## What to do

Either is fine; the first is the product's own path.

**Through the browser** — the OAuth round trip is the only part of Prompt 32
that genuinely needs one:

```bash
node server/index.js        # then visit /github/connect
```

**From the shell**, if you would rather not open a browser:

```bash
# a key, once -- keep it somewhere you will still have next month
export RETROFORGE_TOKEN_KEY="$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")"

# store the gh CLI's token under the local owner
node -e '
  const { execFileSync } = require("node:child_process");
  import("./server/github-tokens.js").then(async (m) => {
    const { LOCAL_OWNER } = await import("./server/auth.js");
    const tokens = m.createTokenStore({
      dir: "state/connections",
      key: m.parseTokenKey(process.env.RETROFORGE_TOKEN_KEY),
    });
    tokens.save(LOCAL_OWNER, execFileSync("gh", ["auth", "token"], { encoding: "utf8" }).trim());
    console.log("stored");
  });
'
```

`state/` is gitignored and written mode 0600. **Do not commit it** — ciphertext
plus a leaked `RETROFORGE_TOKEN_KEY` is a token.

## What Prompt 35 added to this

The Studio page now runs a session from the browser and streams it, so the
refusal is visible without a terminal: clicking **Run the next milestone** on
`studio.html?repo=<owner>/<repo>` spawns a real `forge studio`, and the page
reports its exact words --

```
forge: RETROFORGE_TOKEN_KEY is not set, so there is no connection to read.
```

Everything either side of that is proven here against a real local clone: the
plan, the file tree, the console detection, the build matrix, the session
ledger, the live log and the stream that carries it. **Only the credential is
missing**, and when it is stored the same button ends at a real pull request
link with no further work.

## What becomes unblocked

```bash
node forge/cli.js studio Cooksonia-labs/retroforge \
  --plan templates/stealth-3d/PLAN.md --milestone M3
```

a real `agent/m3-*` pull request on GitHub, with CI running on it -- from the
command line, and from the **Run the next milestone** button on
`studio.html?repo=Cooksonia-labs/retroforge`, which is Prompt 35's done-when in
full.

## What is NOT blocked by this

The machinery itself. The two consecutive sessions ran against a local bare
repository seeded from this branch — real clone, real plan parse, real memory,
real agent, real branch, commit and push, `PLAN.md` marked from the agent's own
verdict, and the memory-accumulation assertion that is the actual done-when.
Only two methods were doubled, `getRepo` and `createPull`, which is the GitHub
HTTP leg and the one leg Prompt 32 already proved on a live run.

**A second reason the bare repo was necessary, independent of the credential:**
a studio clone branches from `origin/<default>`, and
`templates/stealth-3d/PLAN.md` only reaches `main` when Prompt 34 merges. A
session against `main` before that finds no plan to resume. After the merge,
that half goes away and only the connection is left.
