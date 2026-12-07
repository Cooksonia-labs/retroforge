# 011 — Put Slack Water's demo on the public site

## What is blocked

This branch puts the demo on the site **as served from a checkout on this Mac**.
The gallery card, the game page, the three download buttons and the API shape
are all verified there. Nothing has been copied to whatever machine serves the
public site.

Two kinds of file have to reach that machine, and neither is in git — by
design, not by oversight:

| What | Exact path on the serving checkout | Why it is not committed |
|---|---|---|
| `slack-water-windows.zip` | `dist/slack-water-windows.zip` | `dist/` is gitignored; these are ~300 MB each |
| `slack-water-macos.zip` | `dist/slack-water-macos.zip` | same |
| `slack-water-linux.zip` | `dist/slack-water-linux.zip` | same |
| three screenshots | `games/slack-water/preview/` | `games/*/preview/` is gitignored: screenshots are generated, never committed |

Those filenames are load-bearing. `server/games.js`'s `desktopZip()` builds the
path from the slug and the platform, so a file named anything else is simply not
found and the download button does not appear.

## Why a session cannot do it

- **Nobody here knows where the public site runs.** The `Caddyfile` is the only
  clue in the repository, and a clue is not an address. Guessing a host and
  copying 1 GB onto it is exactly the kind of outward-facing action that must
  not be guessed.
- **The access is Linden's.** Whatever key, tunnel or console reaches that
  machine belongs to him, and a session must never handle it.
- Copying files onto a production host is not reversible in the way a branch is.

## Exactly what to do

1. Decide where the public site actually runs, and say so — ideally by adding a
   line to `docs/DEPLOY.md`, so the next session does not have to ask again.
2. Merge this branch's chain into `main` (see the PR bodies for the order).
3. On the serving checkout, pull `main`, then put the four things above at the
   paths in the table. They can be copied from this Mac, or rebuilt there with:

   ```
   python3 games/slack-water/tools/fetch_assets.py        # ~3 GB, once
   ./toolchain/build-godot.sh --desktop --demo games/slack-water
   ./scripts/package-godot.sh games/slack-water
   ```

   The build needs Docker and about 10 GB free. It needs no local Godot: the
   engine and its export templates are inside `retroforge/toolchain-godot`.
4. Check it the same way this branch was checked:

   ```
   curl -s localhost:<port>/api/games/slack-water | python3 -m json.tool
   # platform: "desktop" · builds: [] · download: null · three desktopDownloads
   ```

## What becomes unblocked afterwards

A stranger can play Slack Water's demo. That is the whole point of Prompt 53 —
until the zips are on the serving machine, the game page shows a game with no
way to get it, which is worse than not listing it at all.
