# 009 — Play Slack Water, drive the chase, and decide about voices

**Blocked on:** judgement about how something feels, and one decision of taste.

## What is blocked

### The playtest

The whole game on **both paths of the last choice**, plus the car chase by
hand. Nothing here can say whether it plays well.

Four limits that are design intent or unmeasured rather than defects, stated
so the playtest is not spent rediscovering them:

- there are **no voices**, so subtitles are the only way dialogue lands;
- chapter lengths are **design targets**, not measurements;
- the car chase has been driven by the self-test and by an autopilot, **never
  by a person** — so its handling, its difficulty and whether three hits reads
  as fair are all unknown;
- no scene has been rendered on a real GPU here at all (followup 007).

### The voices

Deliberately not done, by your own instruction. `templates-godot/cinematic-stealth/tools/make_voices.py` ships
and **has not been run**; no voice model was downloaded. When voices do exist,
mouths will follow **loudness, not phonemes** — the rig in
`templates-godot/cinematic-stealth/scripts/face_rig.gd` drives a jaw from an
amplitude envelope. If that is not good enough, the fix is a phoneme track,
which is a different piece of work and should be its own prompt.

## Why a session cannot do it

The playtest is a judgement about feel, which is the clearest case this folder
exists for. The voices are a decision about what you want, and no evidence
settles it.

## What to do

Play it once the engine is installed (followup 007). For the chase
specifically: W/S, A/D, Space handbrake; falling more than `lose_distance`
behind for five seconds fails it, as does letting the other car reach the end
of the road.

## What becomes unblocked

Retuning anything that feels wrong, and the voice track.
