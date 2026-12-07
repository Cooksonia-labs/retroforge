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

Every server test that needs `express` skips itself when the package is
absent, and CI installs nothing. The same suite, on the Prompt 52 branch:

| | tests | pass | skipped |
|---|---|---|---|
| with `node_modules` | 777 | 777 | 0 |
| with `node_modules` moved aside | 771 | 469 | **302** |

Those 302 cover authentication, the device flow, API keys, Studio's file jail
and the downloads. CI has been green that whole time. `AUDIT.md` #1 is the
finding; the job is the fix; this setting is what gives the job teeth.

## What becomes unblocked

A red route test blocks a merge, which is the only state in which the job is
worth running.
