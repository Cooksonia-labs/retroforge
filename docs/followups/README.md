# Follow-ups — what would come next if Quovel reopened

**Quovel is finished and not actively maintained, as of Prompt 56 in December
2026.** This folder is no longer a work queue. It is the honest list of what
was never done, kept because a closed project that quietly deletes its gaps is
making a claim it cannot support.

Every item here is **blocked on a person**, not on work — that was the rule
while the project was live and it is why these survived to the end. If a
session could have finished it, the session did. The two that matter most are
**016**, the hardware playtest: nothing built here has ever run on a console,
on any of the nine; and **015**, the outside penetration test the December
sweep is not a substitute for.

One file per item, `NNN-short-name.md`, newest number last. Each one says what
is blocked, **why a session cannot do it**, exactly what to do, and what
becomes unblocked afterwards — so each is a starting point rather than a note,
if anyone picks it up. The index below is the whole list.

| # | Item | Blocks | Opened |
|---|---|---|---|
| [001](001-github-connection-for-studio.md) | A GitHub connection for `forge studio` | a studio session against a real repository | 2026-11-07 |
| [002](002-hardware-frame-capture.md) | Run `stealth-3d` on a console, bring back the CSV | Prompt 34's 60fps acceptance bar; `PLAN.md` M3 | 2026-11-07 |
| [003](003-playtest-the-starter.md) | Play the starter and say how it feels | every constant in `stealth-3d/source/config.h`; the README's missing range table | 2026-11-07 |
| [004](004-gamecube-sd-gecko.md) | An SD Gecko, for the GameCube paths | GameCube save/capture, and the `carda:` root generally | 2026-11-07 |
| [005](005-api-keys-for-the-two-byok-modes.md) | An Anthropic key and an OpenAI key | Prompt 44's launch rule: two of the three compute modes have never run against a real vendor | 2026-11-15 |
| [006](006-routes-required-check.md) | Add "server routes with dependencies" to `main`'s required checks | Prompt 52's new CI job has no teeth until then: 302 route tests skip in CI and it stays green | 2026-12-07 |
| [007](007-install-godot-and-ffmpeg.md) | Install Godot 4.7.2 and ffmpeg, and free disk | every Godot self-test and export in Prompts 49/51, the GPU pass, the trailer | 2026-12-07 |
| [008](008-studio-budget-for-slack-water.md) | Approve ~$300 of Studio sessions, and create `Cooksonia-labs/slack-water` | rebuilding Slack Water through Quovel, chapter by chapter | 2026-12-07 |
| [009](009-playtest-slack-water-and-the-voices.md) | Play it on both endings, drive the chase, decide about voices | retuning anything that feels wrong; the voice track | 2026-12-07 |
| [010](010-trademark-search-for-quovel.md) | A trademark search for "Quovel" | the public launch — the name is now in every user-facing string | 2026-12-07 |
| [011](011-slack-water-demo-on-the-public-site.md) | Put Slack Water's demo on the public site | a stranger being able to play it: the three zips and three screenshots are gitignored and the serving machine is his | 2026-12-07 |
| [012](012-wii-and-gamecube-demo-prompt-54.md) | Slack Water: Night Shift, the Wii/GameCube demo (Prompt 54) | ~$100 of Studio sessions and a new repository in your org; deferred 2026-12-07 until 48/51/52/53 land | 2026-12-07 |
| [013](013-a-separate-play-domain.md) | A second domain for games (not a subdomain) | browser play on any signed-in Quovel; Prompt 55 finding 1 | 2026-12-07 |
| [014](014-builds-on-a-separate-machine.md) | Builds off the Docker socket: a second machine, gVisor or rootless | the largest residual risk after Prompt 55 — the socket is root-equivalent | 2026-12-07 |
| [015](015-an-outside-penetration-test.md) | An outside penetration test | honest confidence: the sweep was a read plus tests, not a third party | 2026-12-07 |
| [016](016-the-hardware-playtest-that-never-happened.md) | Run the Wii's three templates on a real Wii and stamp them | Prompt 43's launch gate, and the right to call any console hardware-verified — zero games are stamped | 2026-12-08 |

## What goes in here, and what does not

**In:** a credential or permission only you can grant; a playtest; anything
needing hardware this machine cannot reach; a decision about *your* intent that
no evidence settles; an outward-facing action needing your sign-off.

**Not in:** work that is merely large, work a session found and did not fancy,
or a gap written up instead of built. A gap is a finding that *starts* work.
Phase boundaries mean a new branch, not a new file in here.

## When one is done

Delete the file and its row. The CHANGELOG records what the work unblocked;
this folder only ever holds what is still outstanding, so a stale entry here is
worse than none — it reads as a live request.
