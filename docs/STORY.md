# Story mode

Story mode makes a **long** game: you describe a story and pick how long it
should play, and Quovel plans it as a campaign of missions, then builds it one
mission at a time. It makes third-person 3D stealth games in one of two looks:

| `--template` | | |
|---|---|---|
| `cinematic` (the default) | `templates-godot/cinematic-stealth` | Realistic motion-captured people, wet streets and volumetric light, and the story told in **cutscenes** with real dialogue — a prologue, an intro and an outro for every mission, an epilogue. Windows, Mac and Linux. |
| `stealth` | `templates-godot/stealth` | Stylised, radio lines instead of cutscenes, plays in the browser too. |

`games/slack-water` is a cinematic story made this way: drafted at fifteen
chapters, then expanded to twenty-one that leave home and come back.

## How long becomes how big

A stealth mission is about 20 minutes on a first playthrough, so (the hours are
PLAY time; a cinematic story adds about three minutes of cutscenes a mission on
top — a five-hour cinematic story is about 5 h 50 min in all):

| You pick | You get |
|---|---|
| 30 min | 2 missions, 2 acts |
| 1 hour | 3 missions, 3 acts |
| 2 hours | 6 missions, 3 acts |
| 5 hours | 15 missions, 3 acts |
| 7 hours | 21 missions, 4 acts |
| 10 hours | 30 missions, 4 acts |

A story of sixteen missions or more gets a **fourth act**: between the turn and
the reckoning, a journey -- the story leaves home and comes back.

Early missions each **introduce one new idea** — light and shadow, crossing
patrols, cameras, locked doors, a target to take down, bodies, shooting out
lamps, darkness and night vision, noise makers, flashlights outdoors, and in
the cinematic template tailing someone and escaping on a clock — so the game
teaches itself. Later missions combine them and allow fewer alarms; the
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

## What a cinematic story contains

Everything in a plain story, plus: an **arc** (the bond, the wound, the turn,
the cost — one sentence each), a **look** for every person from the
template's catalogue (`story/catalogue.json`), and **scenes** — each a stage,
an on-screen time, weather, a cast and beats of who says what and does what.
Story mode refuses a story that names a stage the engine cannot build, a look
it cannot dress, an action it cannot play, or a speaker who is not in the
scene. The template's README has the format.

A cinematic story can also have:

- **a voice for every person** -- one sentence to cast from -- which the
  template's `tools/make_voices.py` turns into a performance of every line;
- **choices**: a beat that stops the film and offers two to four answers, each
  setting a flag; any later scene or beat can play only on one path (`"if"`).
  Story mode refuses a condition no choice can ever set;
- **kinds of chapter**: stealth, a place to walk and talk (with conversations
  in `"talks"`), a chase on foot that can turn into a car chase (a `drive`
  objective), a fight, a set-piece on a clock.

## The rules the planner follows

- **Original only.** A story is refused if it names another franchise's
  characters, organisations or titles; "like Splinter Cell" means its feel.
- **Non-lethal by default.** The operative knocks people out. A combat
  chapter gives him a sidearm; the game says "down", not "dead". Killing is a
  choice a story can offer once, and must answer for.
- **Objectives the game can do:** copy data from a terminal, take an item,
  take down a named person, leave by an exit.

## What is not there yet

- **Planning from the website.** The make-a-game page previews the campaign
  and hands over the command; queueing the planning run on the server is the
  next step.
- **Story mode for other templates.** Only the two stealth templates have a mission format.
- **Voices made on the server.** Voices are generated on the machine that runs
  `make_voices.py` (a Mac with Apple Silicon, or any CUDA machine); the server
  does not yet queue them.
- **Mouths that shape words.** Jaws follow a line's loudness, not its phonemes.
