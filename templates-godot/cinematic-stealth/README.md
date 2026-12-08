# Cinematic stealth — a realistic third-person stealth template with a story (Godot 4.7)

Real-proportioned, motion-captured people; wet streets, sodium lamps and
volumetric light; and a story told in **cutscenes** between and around the
missions — all of it **data**. A story is one `story.json` (the people, the
prologue, every mission's intro and outro, the epilogue); a mission is one JSON
file in `missions/`. The scripts change only when a rule does.

This is the template Quovel's story mode uses by default (`--template
cinematic`). Its plainer sibling, `templates-godot/stealth`, plays in a browser;
this one is **desktop only** (Windows, Mac, Linux), on purpose: 2K-textured
motion-captured avatars, volumetric fog and screen-space reflections are a
Forward+ game, not a web page.

| | |
|---|---|
| Engine | Godot 4.7.2 (MIT), Forward+ |
| People | 15 Microsoft Rocketbox avatars and 56 motion-capture clips (MIT) — **downloaded, not committed**: `python3 tools/fetch_assets.py` |
| Places | Built in code from physically based shaders: wet asphalt with rain rings, brick, poured concrete, painted steel, plaster, floorboards, harbour water |
| Sound | An original score, weather and effects, synthesised by `templates-godot/cinematic-stealth/tools/make_audio.py` (committed as `assets/audio/*.ogg`) |
| Proof | `tests/selftest.gd` validates every mission, plays every rule, and plays every beat of every cutscene |

## First run

```bash
python3 tools/fetch_assets.py              # the people: ~1.7 GB, resumable
godot --path . --import                    # first import of the people takes a while
godot --path .                             # play
godot --headless --path . --script res://tests/selftest.gd   # the self-test
```

Without the people every character is a plain grey stand-in of the right size,
so the self-test and a fresh checkout still run.

## Controls

WASD move · mouse look (arrows turn) · **Shift** sprint · **C** crouch ·
**E** interact (hold to pick a lock or hack; talk to people) · **left click / F**
fire · **Q** switch to the sidearm (when a chapter gives you one) · **V / right
click** strike · **G** noise maker · **N** night vision · **P / Esc** pause.
In a cutscene: **Space** next line · **Esc** skip (it stops at the next choice) ·
**1-4** answer a choice.

## How a campaign plays

Title screen → prologue → for each chapter: intro cutscenes → chapter card →
the mission → result → outro cutscenes → … → epilogue → credits. Progress, best
ratings and settings (mouse, brightness, subtitle size, volume, music,
difficulty) are saved. A **checkpoint** is taken at every objective; a failed
mission can be retried from it. Difficulty: Story (two more alarms, slower
eyes), Normal, Hard (one fewer alarm, sharper eyes).

**A demo build** plays only the first chapters. Add a `"demo"` block to
`missions/campaign.json` — `{"missions": 3, "end_card": ["…", "…"]}` — and
build with `./toolchain/build-godot.sh --desktop --demo <game>`, which exports
the "… Demo" presets (the same platforms, tagged `demo`). A normal build ignores
the block. The demo saves apart from the full game, refuses anything past its
last chapter, and ends on the end card instead of the epilogue. Run its
self-test with `-- --demo`. A game cast with downloaded people can keep the demo
to the people its chapters use with
`python3 games/slack-water/tools/demo_filter.py`; Slack Water has one.

## The story file — `story.json`

Written by Quovel's story mode (`forge/story.js` checks it against
`story/catalogue.json`, which the self-test proves matches this engine).

```json
{
  "title": "…", "logline": "…",
  "protagonist": {"name": "…", "role": "…", "want": "…", "look": "operative", "civilian": "man_dark_jacket"},
  "handler":     {"name": "…", "role": "…", "look": "woman_dark_suit"},
  "antagonist":  {"name": "…", "role": "…", "motive": "…", "look": "man_grey_vest"},
  "cast": [{"name": "…", "role": "…", "look": "…"}],
  "arc": {"bond": "…", "wound": "…", "turn": "…", "cost": "…"},
  "acts": [{"name": "…", "summary": "…"}],
  "prologue": [scene, …],  "epilogue": [scene, …],
  "missions": [{"n": 1, "title": "…", "setting": "…", "synopsis": "…", "objective": "…", "twist": "…",
                "cutscenes": {"intro": [scene, …], "outro": [scene, …]}}]
}
```

A **scene**: `{"stage", "time", "weather", "cast", "beats", "outfit"?}`.

- `stage` — `mission` (the mission's own level) or one of the built sets:
  `dock`, `apartment`, `safehouse`, `office`, `rooftop`, `cemetery`, `pier`,
  `corridor`, `crane` -- and, away from the harbour city, `oldtown`, `market`,
  `cafe`, `ship_deck`, `ship_hold`, `train`, `mountain`, `villa`, `visiting`,
  `ferry`.
- `weather` — `rain`, `storm`, `clear`, `dawn`, `dusk` or `snow` (a southern
  stage under `clear` is a warm night; a ship under `rain` is a gale).
- `if` — optional: a flag, `"!flag"`, or a list; the scene plays only on that path.
- `beats` — in order, each `{"who", "line", "do", "shot", "radio"?, "hold"?}`.
  `who` is a name in `cast`, or `caption` for on-screen text; `radio: true` is a
  voice heard but not seen. `do` is an action (`talk`, `talk_sad`, `listen`,
  `grieve`, `phone`, `umbrella`, `sit_talk`, `crouch`, … — see
  `story/catalogue.json`). `shot` is `auto`, `wide`, `medium`, `close`, `over`
  or `two`.

- A beat may also carry `if` (as on a scene) and `mood` (`neutral`, `sad`,
  `angry`, `afraid`, `warm`, `whisper`, `shout`) -- how it is performed when
  the action alone does not say.
- **A choice** is a beat `{"who": "choice", "line": "<what the player sees>",
  "options": [{"text": "…", "set": "<flag>"}, …]}`. The film waits; the answer
  sets its flag, which is saved, and every later `if` reads it.
- Every person has a `voice`: one sentence to cast from ("a man in his
  forties, a low tired northern voice"). `templates-godot/cinematic-stealth/tools/make_voices.py` performs every
  line from it.

Nobody places a camera: `templates-godot/cinematic-stealth/scripts/cutscene.gd` stages any scene. It opens wide,
plays an exchange over the shoulder, holds close on long or quiet lines,
watches the listener's face during a voice on the radio, racks focus, and
letterboxes the frame to 2.39:1 with the subtitles in the bars.

## Voices

`templates-godot/cinematic-stealth/tools/make_voices.py` voices every line with Qwen3-TTS (Apache-2.0), on the
machine it runs on: it designs each character's voice from their description,
one reference take per mood, then clones every line from the take of its mood
so a character stays one person. Each line is checked -- a speech recogniser
must hear the script's words, a speaker check must hear the same person -- and
redone up to three times; what never passes is listed in
`assets/voice/REVIEW.md`. `--plan` lists the script, `--check` says what is
missing, `--fake` writes placeholder tones to test the wiring (never ship them).
The game times each line to its recording, puts radio calls through a handset
filter, and moves the speaker's jaw with the recording's loudness
(`templates-godot/cinematic-stealth/scripts/face_rig.gd`, which also blinks and carries a mood in the brows and
mouth).

## The screen

`templates-godot/cinematic-stealth/scripts/ui_kit.gd` is the whole look: system fonts (a modern sans for play, a
high-contrast serif for titles), words on the picture rather than in boxes,
white with a soft shadow. Menus are a column at the left over a gradient over a
live picture (the title's pier, the chapter's own level behind its briefing).
Subtitles are solid white over the picture; cinema bars are a setting, off by
default. Graphics has two settings: High (occlusion, reflections, volumetric
fog) and Ultra (adds bounce light and global illumination outdoors).

## Writing a mission

The mission format is the stealth template's (see its README) plus:

| Field | |
|---|---|
| `atmosphere` | `{"sky": "night" \| "storm" \| "dawn" \| "day", "rain": 0..1, "fog": 0..0.05, "wall": "brick" \| "concrete" \| "plaster", "floor": "concrete" \| "lino" \| "boards", "water": true}` |
| `cutscenes` | `{"intro": [scene…], "outro": [scene…]}` — optional; otherwise the story's |
| guard `look` | a catalogue look for that person (`man_tweed` for a named target, …) |
| guard `tail: true` | a civilian to follow: never hunts, never shoots, cannot be taken down; with `one_way` they walk their route once |
| objective `tail` | `{"type": "tail", "target": "<name>", "lose_distance": 22, "lose_seconds": 8}` — done when the target arrives, failed if they see you or you lose them |
| `rules.escape_seconds` | the alarm is already up: every guard starts searching, and the clock fails the mission at zero (`rules.escape_fail` says how) |
| `rules.escape_after` | the clock starts only when that objective is done (`rules.escape_text` is shouted) |
| `rules.sinking` | degrees the floor lists by the end of the clock; water rises through the level |
| `rules.combat` | a fight is allowed: alarms never end the chapter, health does. Gear `rounds` gives a sidearm (two in the body or one in the head puts a man down; a second blow while he reels does too; crouched behind low cover, most fire misses) |
| `rules.start_alert` | everyone is hunting from the first second |
| `kind` | `stealth`, `hub` (walk and talk), `chase`, `combat`, `set-piece` -- sets the music and, through the planner, the rules |
| objective `talk` | `{"type": "talk", "who": "<person>", "scenes": [scene…], "after": "stay" \| "leave"}` -- the person waits at the cell; E plays the conversation where you stand, choices and all |
| objective `chase` | `{"type": "chase", "target": "<runner>", "catch": 1.8, "lose_distance": 32}` -- the target (a guard with `runner: true`) runs his route; reach him first. With `"until": "arrive"` there is no catching him on foot: stay within `lose_distance` until he reaches the end of his route |
| objective `drive` | `{"type": "drive", "target": "<who>", "requires": [...], "hits": 3, "lose_distance": 90, "speed": 21, "road_length": 1500, "scenes": [...]}` -- once everything else is done, its scenes play and the chapter moves to a night coast road built in code (`templates-godot/cinematic-stealth/scripts/drive_set.gd`): you drive (W/S, A/D, Space handbrake), the other car runs down the road and eases off when you fall back; three hard hits put it into a spin. Falling more than `lose_distance` behind for five seconds, or letting it reach the end of the road, fails it. Cars are Godot vehicle physics under a lofted model built in `templates-godot/cinematic-stealth/scripts/car_model.gd` -- no third-party model, no brand |
| map tile `w` | a freight wagon: a block of `w` cells is drawn as a rake of wagons on rails along its long side; solid, full height |
| objective `note` | any `collect` may carry `note` (and `note_from`): what the clue says, on screen |
| atmosphere | also `"sky": "dusk" \| "warm_night" \| "snow" \| "sea_storm"`, `"ground": "cobble" \| "snow" \| "deck"`, `"wall": "whitewash" \| "stone" \| "steel"`, `"floor": "tile" \| "deck"`, `"horizon": "city" \| "town" \| "mountains" \| "sea"`, `"snow": 0..1`, `"moving": m/s` (a train) |
| guard `civilian: true` | someone going about their day: walks their loop, never hunts, never shoots |

Two more map tiles: `k` desk (low cover, indoors) and `s` steel shelving
(full cover). `T` outdoors is a stack of steel drums.

## What has and has not been checked (2026-12-06)

Checked in the cloud with the official Godot 4.7.2 x86-64 binary: the
self-test passes; cutscenes and missions render in Forward+ on a software
Vulkan renderer (stills and video). **Not checked:** nobody has played it with
a real GPU, mouse and speakers; the exported Windows, Mac and Linux builds have
not been launched; mission lengths are a design estimate, not a measurement.
