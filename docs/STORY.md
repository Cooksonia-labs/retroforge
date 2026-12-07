# Story mode

Story mode makes a **long** game: you describe a story and pick how long it
should play, and Quovel plans it as a campaign of missions, then builds it one
mission at a time. Today it makes third-person 3D stealth games
(`templates-godot/stealth`), which play in the browser and download for
Windows, Mac and Linux.

## How long becomes how big

A stealth mission is about 20 minutes on a first playthrough, so:

| You pick | You get |
|---|---|
| 30 min | 2 missions, 2 acts |
| 1 hour | 3 missions, 3 acts |
| 2 hours | 6 missions, 3 acts |
| 5 hours | 15 missions, 3 acts |
| 10 hours | 30 missions, 3 acts |

Early missions each **introduce one new idea** — light and shadow, crossing
patrols, cameras, locked doors, a target to take down, bodies, shooting out
lamps, darkness and night vision, noise makers, flashlights outdoors — so the
game teaches itself. Later missions combine them and allow fewer alarms; the
finale allows one. See it for any length with
`GET /api/story/shape?hours=5` or `node forge/story-cli.js shape --hours 5`.

## Planning and building one

```bash
# 1. Plan it: copies the template, writes STORY.md (the people, the acts, every
#    mission) and PLAN.md (one milestone per mission). One agent session, ≤ $3.
node forge/story-cli.js plan --hours 5 \
  --premise 'a harbour pilot turned spy exposes the man selling the port' \
  --out games/low-tide

# 2. Put it on GitHub (Studio works on repositories).
cd games/low-tide && git init && git add -A && git commit -m "Plan: Low Tide"
gh repo create low-tide --private --source . --push

# 3. Build it a mission per session. Each one ends in a pull request you review.
node forge/cli.js studio <you>/low-tide --milestone M1
node forge/cli.js studio <you>/low-tide --milestone M2
```

Each milestone's acceptance is the template's own self-test, which refuses a
mission whose objectives or patrols cannot be reached — so a mission that
merges is one that can be finished.

## The rules the planner follows

- **Original only.** A story is refused if it names another franchise's
  characters, organisations or titles; "like Splinter Cell" means its feel.
- **Non-lethal.** The operative knocks people out.
- **Objectives the game can do:** copy data from a terminal, take an item,
  take down a named person, leave by an exit.

## What is not there yet

- **Planning from the website.** The make-a-game page previews the campaign
  and hands over the command; queueing the planning run on the server is the
  next step.
- **Story mode for other templates.** Only `stealth` has a mission format.
- **Sound.** The stealth template is silent so far.
