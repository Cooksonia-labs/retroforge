#!/usr/bin/env python3
"""demo_filter.py -- keep a demo build to the people its chapters use.

    python3 tools/demo_filter.py          # rewrite the "... Demo" presets
    python3 tools/demo_filter.py --check  # exit 1 if they are out of date

A demo build plays only the first N missions (missions/campaign.json's "demo"
block), but an export packs every downloaded person -- 31 of them, about 20 MB
each once imported. This works out which people the demo can show and writes
every OTHER avatar folder into the exclude_filter of each "... Demo" export
preset, so the demo download carries only those.

Who the demo can show, all read from the game's own files, nothing guessed:
  * every catalogue look named anywhere in the prologue and the first N
    missions' scenes (story.json) and mission files;
  * the look, and the civilian look, of every person those scenes name;
  * every look guard.gd can give a guard with no look of its own.
A look the demo did not keep still draws: Characters.make() falls back when an
avatar is missing, so a miss here costs a stand-in, never a crash.
"""
import json
import re
import sys
from pathlib import Path

GAME = Path(__file__).resolve().parent.parent
MARK = "assets/rocketbox/avatars/"


def strings(o):
    if isinstance(o, str):
        yield o
    elif isinstance(o, dict):
        for v in o.values():
            yield from strings(v)
    elif isinstance(o, list):
        for v in o:
            yield from strings(v)


def demo_looks():
    manifest = json.loads((GAME / "assets/rocketbox-manifest.json").read_text())
    looks = set(manifest["avatars"])
    campaign = json.loads((GAME / "missions/campaign.json").read_text())
    demo = campaign.get("demo")
    if not isinstance(demo, dict):
        sys.exit("demo_filter.py: missions/campaign.json has no \"demo\" block")
    keep_n = int(demo.get("missions", 1))
    story = json.loads((GAME / "story.json").read_text())
    people = {}
    for key in ("protagonist", "handler", "antagonist"):
        p = story.get(key)
        if isinstance(p, dict) and "name" in p:
            people[p["name"]] = p
    for p in story.get("cast", []):
        if isinstance(p, dict) and "name" in p:
            people[p["name"]] = p
    blobs = [story.get("prologue", [])] + story.get("missions", [])[:keep_n]
    for name in campaign["missions"][:keep_n]:
        blobs.append(json.loads((GAME / "missions" / name).read_text()))
    used = set()
    for blob in blobs:
        for s in strings(blob):
            if s in looks:
                used.add(s)
            if s in people:
                used.update(x for x in strings(people[s]) if x in looks)
    guard_src = (GAME / "scripts/guard.gd").read_text()
    m = re.search(r"const GUARD_LOOKS := \[([^\]]*)\]", guard_src)
    if not m:
        sys.exit("demo_filter.py: guard.gd has no GUARD_LOOKS")
    used.update(re.findall(r'"([a-z_]+)"', m.group(1)))
    keep = {manifest["avatars"][look]["name"] for look in used if look in looks}
    drop = sorted({a["name"] for a in manifest["avatars"].values()} - keep)
    return sorted(keep), drop


def rewrite(text, drop):
    out = []
    in_demo = False
    for line in text.split("\n"):
        if line.startswith("[preset."):
            in_demo = False
        if re.match(r'^name="[^"]* Demo"$', line):
            in_demo = True
        if in_demo and line.startswith("exclude_filter="):
            base = [f for f in line[len('exclude_filter="'):-1].split(",") if f and not f.startswith(MARK)]
            line = 'exclude_filter="' + ",".join(base + [f"{MARK}{d}/*" for d in drop]) + '"'
        out.append(line)
    return "\n".join(out)


def main():
    keep, drop = demo_looks()
    path = GAME / "export_presets.cfg"
    text = path.read_text()
    new = rewrite(text, drop)
    if "--check" in sys.argv:
        if new != text:
            sys.exit("demo_filter.py: the Demo presets are out of date -- run python3 tools/demo_filter.py")
        print(f"demo_filter.py: OK -- the demo keeps {len(keep)} people, leaves out {len(drop)}")
        return
    path.write_text(new)
    print(f"demo_filter.py: the demo keeps {len(keep)} people ({', '.join(keep)}), leaves out {len(drop)}")


if __name__ == "__main__":
    main()
