# Stealth — a third-person 3D stealth template (Godot 4.7)

Light and shadow, guards who see and hear, takedowns, bodies, gadgets — and a
campaign of missions written as **data**. A new mission, or a whole new story,
is a new JSON file in `missions/`; the scripts change only when a rule does.

| | |
|---|---|
| Engine | Godot 4.7.2 (MIT). Desktop builds use Forward+ (real-time shadows, volumetric light); the browser build uses the Compatibility renderer. |
| Builds | Web (plays on the game's page), Linux x86-64, Windows x86-64, macOS universal |
| Art | Kenney's *Mini Arena* and *Starter Kit FPS*, both CC0 — see `assets/` |
| Code | `scripts/` — about 2,700 lines of GDScript |
| Proof | `tests/selftest.gd` plays every rule and validates every mission before each export |

## Controls

WASD move · mouse look (arrow keys also turn) · **Shift** sprint · **C** crouch ·
**E** interact (hold to pick a lock or hack) · **left click / F** pellet gun —
shoot out lamps and cameras · **G** noise maker · **N** night vision · **P** pause.

## The rules, in one place

| System | What it does | Where |
|---|---|---|
| Visibility | 0–1 at any point: ambient + moonlight outdoors + every lamp and flashlight that reaches it with nothing in the way. Computed in code, never read off the picture, so desktop and browser agree. | `game.gd` `visibility_at`, `stealth_light.gd` `contribution` |
| Sight | A cone (55°, 75° once alerted). How far it reaches scales with how lit you are; crouching shrinks it. Seeing you fills an awareness meter: a glimpse makes a guard suspicious, a stare alerts him. | `guard.gd` `sight_of_player` |
| Hearing | Sprinting carries ~9 m, walking ~4 m, crouching ~1 m; grass softens it; a body on your shoulder makes it worse. Noise makers, shattered lamps and shots are loud. | `player.gd`, `game.gd` `make_noise` |
| Guard states | PATROL → SUSPICIOUS → INVESTIGATE → SEARCH → back; ALERT raises the alarm, closes in and shoots. | `guard.gd` |
| Takedowns | Non-lethal, from behind or on an unaware guard; never on an alert one. | `guard.gd` `can_be_taken_down` |
| Bodies | Carry and drop them. A guard who sees a body in the light raises the alarm. | `guard.gd`, `game.gd` `body_found` |
| Gadgets | Pellet gun (lamps, cameras), noise makers, night vision (drains a battery), lockpicking. | `game.gd` |
| Cameras | Sweep, see like a guard, call every guard to where they saw you. | `sec_camera.gd` |
| Failing | Too many alarms (`rules.max_alarms`) or no health left. | `game.gd` |
| Rating | GHOST (unseen, untouched) · SHADOW (no alarms) · OPERATIVE (≤1) · COMPROMISED. Best rating and time are saved per mission; finishing one unlocks the next. | `game.gd` `rating` |

## Writing a mission

Add `missions/<id>.json` and list it in `missions/campaign.json`. The self-test
refuses a mission that cannot be finished, so run it after every change:

```bash
godot --headless --path templates-godot/stealth --import
godot --headless --path templates-godot/stealth --script res://tests/selftest.gd
```

### The map

One string per row, every row the same length, one character per 2 m cell.

| | | | |
|---|---|---|---|
| `#` wall | `=` low wall — cover when crouched | `.` indoor floor | `,` outdoor ground (moonlit) |
| `d` door | `D` locked door (lockpick) | `c` crate (low cover) | `\|` column (full cover) |
| `T` tree (outdoors) | `P` / `p` player start (indoors / outdoors) | `X` extraction point | ` ` nothing |

Cells are `[column, row]` from the top-left, both starting at 0.
`facing` is in degrees: **0 = up the map (north), 90 = west, 180 = south, −90 = east.**

### Every field

```json
{
  "id": "m03-example",                    // unique; used for the save
  "title": "Example",
  "codename": "Operation Quiet Hours — 3 of 8",
  "setting": "Where and when, in one line",
  "briefing": ["Paragraph one.", "Paragraph two."],
  "outro": "Shown on the result screen when it is done.",
  "start_facing": 0,
  "ambient": 0.05,                        // 0.03 (pitch dark) .. 0.12 (dim)
  "moonlight": 0.12,                      // extra on outdoor cells; 0 indoors
  "gear": {"pellets": 6, "noisemakers": 2},
  "rules": {"max_alarms": 3},             // fewer makes it harder
  "map": ["#####", "#P.X#", "#####"],
  "lights": [{"cell": [2, 1], "range": 7, "strength": 0.9, "color": "#ffb86b",
              "type": "lamp", "shootable": true}],          // "spot" points down
  "guards": [{"name": "Brandt", "route": [[1, 1], [3, 1]], "wait": 2.5,
              "flashlight": true}],                         // one point = a post;
                                                            // add "facing" for it
  "cameras": [{"cell": [3, 1], "facing": 135, "sweep": 70}],
  "objectives": [
    {"id": "intel", "type": "hack", "cell": [2, 1], "text": "…", "verb": "Copy it"},
    {"id": "photo", "type": "collect", "cell": [2, 1], "optional": true, "text": "…"},
    {"id": "target", "type": "knockout", "target": "Brandt", "text": "…"},
    {"id": "exit", "type": "extract", "cell": [3, 1], "requires": ["intel"], "text": "…"}
  ],
  "pickups": [{"cell": [2, 1], "type": "pellets", "amount": 3}],   // or noisemakers, medkit
  "radio": [{"at": "start", "from": "Halden", "text": "…"}]       // at: start, alarm,
                                                                    // complete, or an objective id
}
```

What the self-test checks on every mission: rows the same width, exactly one
start, exactly one extraction, known objective types, `requires` naming real
objectives, every objective and every guard route point reachable on foot from
the start, unique guard names, every lamp/camera/pickup inside the map, a
knockout target that exists — and that the mission runs for half a second
without ending.

### Making it play well

- **Give every lit area a dark way round it** — or a lamp that can be shot.
- **One new idea per mission** in a campaign: cameras, then locked doors, then a
  target to take down, then fewer alarms allowed.
- **Patrols that cross**, not patrols that wait in a row: a player times gaps.
- **Posts with their backs to an entrance** make the first takedown teachable.
- A mission is ~15–25 minutes on a first playthrough.

## Looking at it without playing

```bash
xvfb-run godot --path templates-godot/stealth --script res://tests/shots.gd -- --out /tmp/shots
```

renders six stills of mission 1 (needs a real renderer, not `--headless`).

## What has and has not been checked (2026-12-06)

Checked with the official Godot 4.7.2 x86-64 binary: the self-test passes
(both missions, every rule), and was shown to fail on three deliberate breaks;
the web build plays in headless Chromium on WebGL 2; stills render in both
Forward+ (Vulkan, software) and Compatibility; Linux, Windows and macOS builds
export and pass `scripts/check-godot-desktop.py`, and the Linux build boots.
**Not checked:** the Windows and macOS builds have not been launched on those
systems, and nobody has played it with a real GPU, mouse and speakers yet.
There is no sound yet.
