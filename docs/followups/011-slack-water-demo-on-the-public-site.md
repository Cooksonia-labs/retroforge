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
   **December 2026: one DigitalOcean server** (`docs/DEPLOY.md` §0). There the
   zips go in `/srv/retroforge/dist/` and the screenshots in
   `/srv/retroforge/games/slack-water/preview/` -- for example with `scp` from
   your Mac. (On the Railway fallback, §13, the same paths are under `/data/`.)
2. Merge this branch's chain into `main` (see the PR bodies for the order).
3. Get the three zips. **The easiest route is the `Demo downloads` workflow**
   (`.github/workflows/demo-build.yml`): run it from the Actions tab and
   download the `demo-downloads` artifact. It prints each zip's `sha256` so you
   can tell that what lands on the server is what came out of the run.
   `workflow_dispatch` only lists a workflow once it is on the default branch,
   so this becomes available after the merge in step 2.

   They can also be rebuilt on any machine with Docker and ~10 GB free:

   ```
   python3 games/slack-water/tools/fetch_assets.py        # ~3 GB, once
   ./toolchain/build-godot.sh --desktop --demo games/slack-water
   ./scripts/package-godot.sh games/slack-water
   ```

   No local Godot is needed — the engine and its export templates are inside
   `retroforge/toolchain-godot`. **It will not work on the development Mac**:
   8 GB of RAM with Docker's VM at 3.8 GB, and the self-test is killed at
   exit 137. That is what the workflow exists for.

4. Put the four things at the paths in the table above, on the serving checkout.
5. Check it the same way this branch was checked:

   ```
   curl -s localhost:<port>/api/games/slack-water | python3 -m json.tool
   # platform: "desktop" · builds: [] · download: null · three desktopDownloads
   ```

## What becomes unblocked afterwards

A stranger can play Slack Water's demo. That is the whole point of Prompt 53 —
until the zips are on the serving machine, the game page shows a game with no
way to get it, which is worse than not listing it at all.
