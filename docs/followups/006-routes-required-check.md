# 006 — Add "server routes with dependencies" to `main`'s required checks

**Blocked on:** a GitHub repository setting only the owner can change.

## What is blocked

Prompt 52 adds a CI job that installs from the lockfile and runs the server's
HTTP route tests. Until it is in the branch protection's required checks, **it
can fail and a pull request will still merge** — so the hole it was built to
close stays open in practice.

## Why a session cannot do it

Branch protection is a repository setting. Nothing in this checkout can edit
it, and a token that could would be a token that can also remove protection.

## What to do

GitHub → the `retroforge` repository → **Settings → Branches** → the rule for
`main` → **Require status checks to pass before merging** → add:

```
server routes with dependencies
```

That is the job's `name:` in `.github/workflows/ci.yml`, and the string must
match exactly.

## Why it matters, measured

**The tests no longer skip; the gap is only that the job is not required.**
The December 2026 audit read the last run of this job on `main`: 798 ran,
798 passed, 0 skipped. So the job itself works. But the required checks on
`main` are only `scripts/smoke.sh` and `smoke.sh stages 1-4`, so a red run of
`server routes with dependencies` still lets a pull request merge.

Why the job exists (Prompt 52): every server test that needs `express` skips
itself when the package is absent. On the Prompt 52 branch:

| | tests | pass | skipped |
|---|---|---|---|
| with `node_modules` | 777 | 777 | 0 |
| with `node_modules` moved aside | 771 | 469 | **302** |

Those 302 cover authentication, the device flow, API keys, Studio's file jail
and the downloads. This job installs the packages so they run; this setting
is what makes a failure block the merge.

## What becomes unblocked

A red route test blocks a merge, which is the only state in which the job is
worth running.
