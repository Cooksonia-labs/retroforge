# 008 — Approve the Studio budget before Slack Water is rebuilt through Quovel

**Blocked on:** money, a repository in your organisation, and three sign-ins.

## What is blocked

Rebuilding Slack Water **through Quovel** — Studio writing each chapter's
mission as a pull request, fixes going through the IDE, nobody editing a
mission file by hand. The hand-made missions are on the Prompt 51 branch at
`games/slack-water/missions/`; the point of the rebuild is to see what Quovel
itself produces, and then to list the differences.

## Why a session cannot do it

Four of the five preconditions are yours alone:

1. **The spend.** `docs/STUDIO.md` puts a session at around **$14** and up to
   90 minutes. Twenty-one chapters is **roughly $300**. Nothing here may spend
   that without you saying so.
2. **A new repository in your organisation.**
   `gh repo create Cooksonia-labs/slack-water --private` creates something
   outward-facing under your name.
3. **A GitHub connection inside the running Quovel**, which is a button you
   click and a sign-in you complete. Followup 001 is the same blocker.
4. **`RETROFORGE_TOKEN_KEY` in the shell**, which you create and no session
   prints, and **`claude` signed in** (`claude`, then `/status`).

## What to do

With the Prompt 52 branch checked out and `npm start` running, the first
chapter is one command:

```
node forge/cli.js studio Cooksonia-labs/slack-water --milestone M1
```

Then check out its pull request branch, run the self-test, and read the cost
off the session ledger. **Decide after M1, not before** — one measured session
is a far better basis for a $300 decision than an estimate.

## What becomes unblocked

M2–M21, and then the comparison the whole exercise is for: every real
difference between what Quovel wrote and `games/slack-water/missions/` — a
guard missing, an objective changed, a map that is not the same place.
