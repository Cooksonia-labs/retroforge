# Slack Water

*A night-shift operative exposing the harbour commissioner who is selling his
port to arms smugglers follows the guns across the sea -- and learns the truth
will cost him everyone he loves.*

A cinematic third-person stealth game in twenty-one chapters and four acts:
about seven hours of play, plus the story told around it -- a prologue, scenes
before and after every chapter, conversations in the places you walk, four
choices that change what follows, and two endings. Made with Quovel's story
mode on the [`cinematic-stealth`](../../templates-godot/cinematic-stealth/README.md)
template, in Godot 4.7.

| | |
|---|---|
| The story | [`STORY.md`](STORY.md) — people, arc, every chapter. The full script, both paths of every choice: [`SCREENPLAY.md`](SCREENPLAY.md) |
| How it was written | By Claude in a cloud session, not by Quovel's own agent. [`tools/write_story.py`](tools/write_story.py) is the fifteen-chapter first draft ([`tools/story_base.json`](tools/story_base.json)), passed through story mode's `planStory` with the agent step replaced by that file, so Quovel checked it and wrote `STORY.md` and `PLAN.md` but did not write it. [`tools/expand_story.py`](tools/expand_story.py) expands it to twenty-one chapters in [`story.json`](story.json) (393 spoken lines), which story mode's checks pass. Quovel's IDE was not used. |
| The plan | [`PLAN.md`](PLAN.md) — one milestone per chapter |
| The missions | [`missions/`](missions) — compiled from the plans in [`tools/build_missions.py`](tools/build_missions.py) |
| The people | 31 Microsoft Rocketbox avatars and their motion capture (MIT), downloaded by `tools/fetch_assets.py` |
| The voices | every line, performed by Qwen3-TTS (Apache-2.0) from each character's voice description -- **generated on your machine** by `tools/make_voices.py` |

## Play it

```bash
cd games/slack-water
python3 tools/fetch_assets.py      # the cast: ~3 GB, once, resumable
python3 tools/make_voices.py --setup && python3 tools/make_voices.py   # the voices: a few hours, once (see below)
godot --path . --import            # the first import of the cast takes several minutes
godot --path .
```

Desktop builds: `./toolchain/build-godot.sh --desktop games/slack-water` from
the repository root (fetch the cast and make the voices first; the build box
has no network).

**Voices.** `tools/make_voices.py --plan` lists every line by speaker (450
lines, about 25 minutes of performance). Without the voices the game still
plays: every line is subtitled and timed to be read. With them, each line lasts
as long as it is spoken, radio calls go through a handset filter, and the
speaker's jaw follows the recording. Lines the automatic checks are unsure of
are listed in `assets/voice/REVIEW.md` for a human ear.

## The chapters

| # | Chapter | Where | Kind | New in it |
|---|---|---|---|---|
| 1 | Night Shift | Calder terminal | stealth | light and shadow |
| 2 | Weighbridge | Calder | stealth | crossing patrols |
| 3 | Glass Floor | harbour tower | stealth | security cameras |
| 4 | Dry Dock Nine | old shipyard | stealth | locked doors |
| 5 | Harrow Market | fish market, dawn | **walk and talk** | conversations, a clue, the first choice |
| 6 | The Paymaster | fish market cold store | stealth | a named target |
| 7 | Cold Chain | refrigerated warehouse | stealth | carrying bodies |
| 8 | Lamplighters | rail sidings | stealth | shooting out lamps |
| 9 | Blackout | substation | stealth | total darkness, night vision |
| 10 | Evidence | police evidence store | stealth | noise makers |
| 11 | Searchlights | shipbreakers' yard | stealth | torches |
| 12 | The Tail | night market | stealth | following someone; a choice about Iris |
| 13 | Crane Forty | container terminal | **combat** | a sidearm, close-quarters blows, cover; the clock |
| 14 | The Marrow Line | the freighter at anchor | stealth | one alarm; she sails with you aboard |
| 15 | Open Water | the freighter in a gale | **set-piece** | the ship lists and floods as the clock runs out |
| 16 | Salvadra | a southern old town | **walk and talk** | three conversations, a register, a choice about Daniel |
| 17 | The White City | its lanes, then the coast road | **chase**, then a **car chase** | stay on him to his car; then drive, and put his car into the wall |
| 18 | Varga Pass | a rail yard in the snow | **combat** | mercenaries, a rifle train, the points |
| 19 | Isla Morrow | an island villa at dusk | stealth | the man who owns the line, and a gun in your hand |
| 20 | Storm Wall | the flood barrier, home | **combat** | everything |
| 21 | Slack Water | the harbour tower | stealth | the last choice |

## Honest status (2026-12-07)

- **Checked:** the self-test passes on all twenty-one chapters. It plays the
  whole story twice -- every first answer, then every second -- and proves every
  beat of every scene plays on one path or the other; it holds every
  conversation, catches and loses the runner, wins and loses a fight, sinks the
  ship, reloads a saved choice, and checks every cutscene shot has a clear line
  to a face. Every place was rendered and looked at; the trailer is the game's
  own cutscenes and live levels.
- **Not checked:** nobody has played it start to finish with a mouse and
  speakers on a real GPU, so pacing, difficulty and "about twenty minutes a
  chapter" are design targets, not measurements. **The voices have not been
  generated yet** -- the voice model cannot be downloaded in the cloud machine
  this was built on, so they are made on your Mac (above); until then the game
  is subtitled. Mouths follow the loudness of a line, not its sounds. The car chase
  has been driven by the self-test and an autopilot, not by a person. A knocked-out guard folds to the
  floor rather than ragdolling.
