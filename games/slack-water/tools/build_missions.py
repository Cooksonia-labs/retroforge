#!/usr/bin/env python3
"""Slack Water -- the fifteen missions, drawn as plans and compiled to
Quovel's mission format (templates-godot/cinematic-stealth/README.md).

    python3 -I tools/build_missions.py <story.json> <missions dir>

Each map is drawn with the template's legend plus marks that this script
turns into data and replaces with floor:

    L lamp  (sodium outdoors, warm white indoors)   Q cold downlight (spot)
    K security camera     H terminal to hack        O something to take
    a pellets   n noise makers   m medkit
    Greek letters: waypoints. A guard's route is a string of them.

The cutscenes are copied from story.json unchanged (PLAN.md asks exactly
that), so the story stays the one Quovel's story mode checked.
"""
import json
import os
import sys

GREEK = "αβγδεζηθικλμνξοπρστυφχψω"
OUTDOOR = ",pXT"


def parse(plan, n=0):
    rows = [r for r in plan.strip("\n").split("\n")]
    width = max(len(r) for r in rows)
    # A row drawn one cell short is widened at its east edge with whatever
    # its last inner cell is (wall for a wall row, ground for a yard row).
    rows = [r if len(r) == width else r[:-1] + r[-2] * (width - len(r)) + r[-1] for r in rows]
    grid = [list(r) for r in rows]
    marks = {"L": [], "Q": [], "K": [], "H": [], "O": [], "a": [], "n": [], "m": [], "W": []}
    points = {}
    for y, row in enumerate(grid):
        for x, ch in enumerate(row):
            if ch in marks:
                marks[ch].append([x, y])
            elif ch in GREEK:
                points[ch] = [x, y]
            else:
                continue
            outdoor = any(0 <= y + dy < len(grid) and 0 <= x + dx < width and grid[y + dy][x + dx] in OUTDOOR
                          for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)))
            grid[y][x] = "," if outdoor else "."
    return ["".join(r) for r in grid], marks, points


def outdoor_at(rows, c):
    x, y = c
    return rows[y][x] in OUTDOOR


# The fifteen chapters as first written, and where each sits in the twenty-one.
RENUMBER = {1: 1, 2: 2, 3: 3, 4: 4, 5: 6, 6: 7, 7: 8, 8: 9, 9: 10, 10: 11, 11: 12, 12: 13, 13: 14, 14: 20, 15: 21}
KIND_RULES = {"hub": {"hub": True, "max_alarms": 99}, "combat": {"combat": True}, "chase": {"max_alarms": 2},
              "set-piece": {"combat": True}}


def mission(n, story, plan, *, id_, codename_of, atmosphere, ambient, moonlight, gear, rules,
            guards, cameras=(), objectives, light_overrides=None, briefing, outro, radio, start_facing=0, chapter=None):
    chapter = chapter or RENUMBER[n]
    rows, marks, points = parse(plan, n)
    lights = []
    for i, c in enumerate(marks["L"]):
        out = outdoor_at(rows, c)
        l = {"cell": c, "range": 7.5 if out else 6.5, "strength": 0.95 if out else 0.9,
             "color": "#ffb46b" if out else "#ffe2bf"}
        lights.append(l)
    for c in marks["Q"]:
        lights.append({"cell": c, "range": 5.5, "strength": 1.0, "color": "#d8ecff", "type": "spot"})
    for i, o in (light_overrides or {}).items():
        lights[i].update(o)
    gs = []
    for g in guards:
        route = [points[p] for p in g.pop("route")]
        gs.append({"name": g.pop("name"), "route": route, **g})
    cams = []
    for c, spec in zip(marks["K"], cameras):
        cams.append({"cell": c, "facing": spec[0], "sweep": spec[1]})
    if len(cams) != len(marks["K"]):
        raise SystemExit(f"m{n}: {len(marks['K'])} cameras drawn, {len(cameras)} specified")
    told = next(m for m in story["missions"] if m["n"] == chapter)
    objs = []
    hack = iter(marks["H"])
    take = iter(marks["O"])
    talk = iter(marks["W"])
    for o in objectives:
        o = dict(o)
        if o["type"] == "hack":
            o["cell"] = next(hack)
        elif o["type"] == "collect":
            o["cell"] = next(take)
        elif o["type"] == "talk":
            o["cell"] = next(talk)
            o["scenes"] = told["talks"][o["id"]]
        elif o["type"] == "drive":
            # the scene between the lanes and the road: who is driving what
            o["scenes"] = told.get("talks", {}).get("car", [])
        elif o["type"] == "extract":
            for y, r in enumerate(rows):
                if "X" in r:
                    o["cell"] = [r.index("X"), y]
        objs.append(o)
    pickups = [{"cell": c, "type": "pellets", "amount": 3} for c in marks["a"]]
    pickups += [{"cell": c, "type": "noisemakers", "amount": 1} for c in marks["n"]]
    pickups += [{"cell": c, "type": "medkit", "amount": 1} for c in marks["m"]]
    rules = dict(KIND_RULES.get(told.get("kind", "stealth"), {}), **rules)
    slug = id_.split("-", 1)[1]
    return {
        "id": f"m{chapter:02d}-{slug}", "chapter": chapter, "kind": told.get("kind", "stealth"),
        "title": told["title"], "codename": codename_of(chapter), "setting": told["setting"],
        "briefing": briefing, "outro": outro, "start_facing": start_facing,
        "ambient": ambient, "moonlight": moonlight, "atmosphere": atmosphere,
        "gear": gear, "rules": rules, "map": rows, "lights": lights, "guards": gs, "cameras": cams,
        "objectives": objs, "pickups": pickups, "radio": radio, "cutscenes": told["cutscenes"],
    }


def build(story):
    T = "Operation Slack Water — {} of 21".format
    I = story["handler"]["name"]
    rain = {"sky": "night", "rain": 0.8}
    storm = {"sky": "storm", "rain": 1.0}
    dry = {"sky": "night", "rain": 0.0}
    out = []

    # ---------------------------------------------------------------- 1
    out.append(mission(1, story, r"""
########################################
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,p,,,,,,,,L,,,,,,,,,,,,,,,,,,,,,L,,,,,#
#,,,,,,,,,,,,,,,ccc,,,,,,ccc,,,,,,,,,,,#
#,,TT,,,,,,α,,,,ccc,,,,,,ccc,,,,,,β,,,,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,,,,=====,,,,,,,,,,,,,,,,,,,,,,====,,,#
#,,,,,,,,,,,,,,,,,,,,L,,,,,,,,,,,,,,,,,#
#,,,ccc,,,,,,,,,,,,,,,,,,,,,,,,,,,ccc,,#
#,,,ccc,,,,γ,,,,,,,,,,,,,,,,,,δ,,,ccc,,#
#,,,,,,,,,,,,,,,,,,,##########d###,,,,,#
#,,,,,,,,T,,,,,,,,,,#.........L..#,,,,,#
#,,L,,,,,,,,,,,,,,,,d..ε...k...H.#,,,,,#
#,,,,,,,,,,,,,,,,,,,#............#,,,,,#
#,,,ccc,,,,,,,,,,,,,######d#######,,,,,#
#,,,ccc,,,,,,,,ζ,,,,,,,,,,,,,,,,,,,,η,,#
#,,,,,,,,,,,,,,,,,,,,,,,,L,,,,,,,,,,,,,#
#,,,,,TT,,,,,,,,,,,,,,,,,,,,,,,,,,ccc,,#
#,,,,,,,,,,,a,,,,,cc,,,,,,,,,,,,,,ccc,,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,X,#
########################################
""", id_="m01-night-shift", codename_of=T, atmosphere=rain, ambient=0.05, moonlight=0.1,
        gear={"pellets": 6, "noisemakers": 2}, rules={"max_alarms": 3},
        guards=[
            {"name": "Pike", "route": "αβ", "wait": 3.0, "flashlight": True},
            {"name": "Dorran", "route": "γδ", "wait": 2.5},
            {"name": "Sefton", "route": "ε", "facing": 90},
            {"name": "Hollis", "route": "ζη", "wait": 3.0, "flashlight": True},
        ],
        objectives=[
            {"id": "log", "type": "hack", "text": "Copy the gate log from the dispatcher's terminal", "verb": "Copy the gate log"},
            {"id": "exit", "type": "extract", "requires": ["log"], "text": "Leave by the rail gate (south-east)"},
        ],
        briefing=["The dispatcher's hut keeps a gate log of every container that leaves gate 4. Some left without a scan.",
                  "Cross the yard in the dark, copy the log, and leave by the rail gate. Lamps are your enemy: go round them, or put them out."],
        outro="Thirty-eight releases without a scan, every one signed S-one.",
        radio=[{"at": "start", "from": I, "text": "Dispatcher's hut is in the middle of the yard. Four guards. Keep to the dark."},
               {"at": "log", "from": I, "text": "Got it. Rail gate is south-east. Don't run."},
               {"at": "alarm", "from": I, "text": "They're looking. Get out of the light and let them settle."}]))

    # ---------------------------------------------------------------- 2
    out.append(mission(2, story, r"""
##########################################
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,p,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,,,,,,TT,,,,,,,,L,,,,,,,,,,,,,L,,,,,,,,,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,,====,,,,α,,,,,,,,,,,,,,,,,,,,,,,β,,,,,#
#,,,,,,,,,,,,,,,,,===========,,,,,,,,,,,,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,,,,,,γ,,,,,,,,,,,,,,L,,,,,,,,,,,,δ,,,,,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,,ccc,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,ccc,#
#,,ccc,,,,,,,,,,,ε,,,,,,,,,,,ζ,,,,,,,ccc,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,,,,,,,,,,########d#####,,,,,,,,,,,,,,,,#
#,,,,L,,,,,,#..........L#,,,,,,TT,,,,,,,,#
#,,,,,,,,,,,#..k.....O..#,,,,,,,,,,,,,,,,#
#,,,,,,,,,,,#..k........d,,η,,,,,,,,,,,,,#
#,,,,,,,,,,,#...........#,,,,,,,,,,,,,,,,#
#,,TT,,,,,,,#######d#####,,,,,,,,,,ccc,,,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,ccc,,,#
#,,,,,,,,,,θ,,,,,,,,ι,,,,,,,,,n,,,,,,,,,,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,X,#
##########################################
""", id_="m02-weighbridge", codename_of=T, atmosphere=rain, ambient=0.05, moonlight=0.1,
        gear={"pellets": 6, "noisemakers": 2}, rules={"max_alarms": 3},
        guards=[
            {"name": "Mallory", "route": "αεζβ", "wait": 2.0},
            {"name": "Crane", "route": "γδ", "wait": 2.0, "flashlight": True},
            {"name": "Ostrow", "route": "η", "facing": -90},
            {"name": "Teague", "route": "θι", "wait": 3.0},
        ],
        objectives=[
            {"id": "chip", "type": "collect", "text": "Take the calibration chip from the weighbridge office", "verb": "Pull the chip"},
            {"id": "exit", "type": "extract", "requires": ["chip"], "text": "Leave by the culvert (south-east)"},
        ],
        briefing=["The scale reads twenty-two tonnes for every truck. Somebody fitted a chip to make it lie.",
                  "Two patrols cross in the middle of the yard: learn the gap. The gatehouse guard watches the road, not the side door behind him."],
        outro="A calibration chip, a contractor that does not exist, and a payment the harbour board signed.",
        radio=[{"at": "start", "from": I, "text": "Watch the two patrols cross. There's a gap every time they pass. Use it."},
               {"at": "chip", "from": I, "text": "That's it. Culvert's south-east, past the stacks."}]))

    # ---------------------------------------------------------------- 3
    out.append(mission(3, story, r"""
######################################
#P.......Q..........##.....Q.......s.#
#........k.k........##.............s.#
#..α.............β..##..γ.......δ..s.#
#........k.k........d..............s.#
#K..................##.k..k..k..k....#
#######d##########d###...............#
#....Q.....|.....|...#.ε.........ζ..K#
#..k.k.....|..η..|...d...............#
#..k.k.....|.....|...#####d###########
#....................#..........L....#
#####d########...θ...#..s.s.s.s..H...#
#......L.....#.......#..s.s.s.s......#
#..ι......κ..d.......d.............m.#
#...k........#.......#.....λ.........#
#######X######################d#######
""", id_="m03-glass-floor", codename_of=T,
        atmosphere={"sky": "storm", "rain": 0.0, "wall": "plaster", "floor": "lino"},
        ambient=0.06, moonlight=0.0, gear={"pellets": 7, "noisemakers": 2}, rules={"max_alarms": 3},
        guards=[
            {"name": "Varga", "route": "αβ", "wait": 2.5},
            {"name": "Lisle", "route": "γδ", "wait": 2.0},
            {"name": "Okonjo", "route": "εζ", "wait": 2.5},
            {"name": "Brennan", "route": "ηθ", "wait": 3.0},
            {"name": "Quist", "route": "ικ", "wait": 2.0},
            {"name": "Ferris", "route": "λ", "facing": 0},
        ],
        cameras=[(-90, 70), (90, 60)],
        objectives=[
            {"id": "diary", "type": "hack", "text": "Copy Sallow's diary from the records-room server", "verb": "Copy the diary"},
            {"id": "exit", "type": "extract", "requires": ["diary"], "text": "Leave by the service lift (south-west)"},
        ],
        briefing=["Sallow's floor is open-plan glass and the cameras sweep it. Time them, or put a pellet through the lens.",
                  "The records room is in the south-east corner. The service lift is on the west side."],
        outro="Every Thursday, the same entry: D.R. -- slack water.",
        radio=[{"at": "start", "from": I, "text": "Cameras sweep. Count the sweep, then move, or shoot the lens."},
               {"at": "diary", "from": I, "text": "Diary's copied. Service lift, south-west. Quietly."}]))

    # ---------------------------------------------------------------- 4
    out.append(mission(4, story, r"""
##########################################
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,p,,,,,L,,,,,,,,,,,,,,,,,,,,,,,L,,,,,,,,#
#,,,,,,,,,,,,,,α,,,,,,,,,,,,,,,,,,,,β,,,,#
#,,#########D#####,,,,,,,,#######D######,#
#,,#.....L.......#,,,,,,,,#........L...#,#
#,,#..s.s....γ...#,,,TT,,,#..δ.........#,#
#,,#..s.s........D,,,,,,,,D........k...#,#
#,,#.............#,,,,,,,,#.....k......#,#
#,,#######d#######,,,,,,,,#####d########,#
#,,,,,,,,,,,,,,,,,,,,,L,,,,,,,,,,,,,,,,,,#
#,,,,,ε,,,,,,,,,,,,,,,,,,,,,,,,,,,,ζ,,,,,#
#,,ccc,,,,,,,,,,===========,,,,,,,,,,ccc,#
#,,ccc,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,ccc,#
#,,,,,,,,,,,#######D###########,,,,,,,,,,#
#,,,,L,,,,,,#.........L.......#,,,,,,,,,,#
#,,,,,,,,,,,#..k..η.......O...#,,,,,,,,a,#
#,,,,,,,,,,,#.........k.......D,,,θ,,,,,,#
#,,TT,,,,,,,#.................#,,,,,,,,,,#
#,,,,,,,,,,,###################,,,,,,,,,,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,X,#
##########################################
""", id_="m04-dry-dock-nine", codename_of=T, atmosphere=rain, ambient=0.05, moonlight=0.1,
        gear={"pellets": 6, "noisemakers": 2}, rules={"max_alarms": 3},
        guards=[
            {"name": "Rourke", "route": "αβ", "wait": 2.5, "flashlight": True},
            {"name": "Imrie", "route": "γ", "facing": 180},
            {"name": "Pask", "route": "δ", "facing": 90},
            {"name": "Lund", "route": "εζ", "wait": 2.0},
            {"name": "Cottar", "route": "η", "facing": -90},
            {"name": "Vane", "route": "θ", "facing": 90},
        ],
        objectives=[
            {"id": "log", "type": "collect", "text": "Take the crane loading log from the dock office", "verb": "Take the log"},
            {"id": "exit", "type": "extract", "requires": ["log"], "text": "Leave by the slipway (south-east)"},
        ],
        briefing=["Every door in dry dock nine is locked: Rusk doesn't trust the people he pays. Pick them.",
                  "The crane log is kept on paper in the dock office, south of the yard. Paper can't be wiped."],
        outro="The log names the operator who loaded every unscanned container.",
        radio=[{"at": "start", "from": I, "text": "Locked doors everywhere. A lock takes time -- pick it where nobody's looking."},
               {"at": "log", "from": I, "text": "You have the book. Slipway's south-east."}]))

    # ---------------------------------------------------------------- 5
    out.append(mission(5, story, r"""
############################################
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,p,,,,,,,,,,,L,,,,,,,,,,,,,,,,,L,,,,,,,,,,#
#,,,,,TT,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,,,,,,,,,,α,,,,,,,,,,,,,,,,,,,,,,,,,β,,,,,#
#,,############d############d###########,,,#
#,,#.......L.........#.........L.......#,,,#
#,,#..s..s..s..s.....#..k..k......γ....#,,,#
#,,#.................d.................#,,,#
#,,#..s..s..s..s.....#..k..k...........#,,,#
#,,#........δ........#.........ε.......#,,,#
#,,#######d###########################d#,,,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,,,ccc,,,,,,ζ,,,,,,,,,L,,,,,,,,,η,,,,ccc,,#
#,,,ccc,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,ccc,,#
#,,,,,,,,,,#######D#########,,,,,,,,,,,,,,,#
#,,,,,,,,,,#....L..........#,,,,,,,,,,,,,,,#
#,,,,L,,,,,#..k...θ....O...D,,,,ι,,,,,,m,,,#
#,,,,,,,,,,#...............#,,,,,,,,,,,,,,,#
#,,TT,,,,,,#################,,,,,,,,,,,,,,,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,X,#
############################################
""", id_="m05-the-paymaster", codename_of=T, atmosphere=rain, ambient=0.05, moonlight=0.1,
        gear={"pellets": 6, "noisemakers": 2}, rules={"max_alarms": 2},
        guards=[
            {"name": "Sorel", "route": "αβ", "wait": 2.5, "flashlight": True},
            {"name": "Brigg", "route": "γ", "facing": 90},
            {"name": "Tallis", "route": "δε", "wait": 2.0},
            {"name": "Hask", "route": "ζη", "wait": 2.5},
            {"name": "Dima Rusk", "route": "θ", "facing": 180, "look": "man_tweed"},
            {"name": "Moss", "route": "ι", "facing": 90},
        ],
        objectives=[
            {"id": "rusk", "type": "knockout", "target": "Dima Rusk", "text": "Knock out Dima Rusk, quietly"},
            {"id": "ledger", "type": "collect", "requires": ["rusk"], "blocked_text": "Rusk is watching his desk",
             "text": "Take Rusk's ledger from his desk", "verb": "Take the ledger"},
            {"id": "exit", "type": "extract", "requires": ["ledger"], "text": "Leave by the quay (south-east)"},
        ],
        briefing=["Dima Rusk counts the Marrow Line's money in the back office of the cold store before the traders arrive.",
                  "Put him down quietly -- from behind, or before he sees you -- then take the ledger from his desk."],
        outro="Payments to Luca Hale. And one more line: 'insurance -- the engineer'.",
        radio=[{"at": "start", "from": I, "text": "Rusk is in the back office, south. Grey hair, tweed. Don't let him see you coming."},
               {"at": "rusk", "from": I, "text": "He's down. The ledger's on the desk."},
               {"at": "ledger", "from": I, "text": "Out by the quay. Don't stop to read it."}]))

    # ---------------------------------------------------------------- 6
    out.append(mission(6, story, r"""
############################################
#P.....Q.........#..........Q.............s#
#.......s.s.s....#...s.s.s.s.s......α.....s#
#.......s.s.s....d...s.s.s.s.s............s#
#..β.............#.................γ......s#
#.......s.s.s....#...s.s.s.s.s............s#
#..Q....s.s.s....#...s.s.s.s.s....Q.......s#
#.........δ......#.........ε..............s#
#####d############d##########d##############
#.........L.........|...........|....L.....#
#..ζ................|....η......|..........#
#.........ccc.......|...........|......θ...#
#.........ccc.............................#
#####d####################d#################
#......#...............#..........#........#
#..L...d.......ι.......d....κ.....d...L....#
#......#....k......H...#..........#........#
#..a...#....k..........#.....n....#.....m..#
#..X...#########################d#####.....#
############################################
""", id_="m06-cold-chain", codename_of=T,
        atmosphere={"sky": "night", "rain": 0.0, "wall": "concrete", "floor": "concrete", "fog": 0.03},
        ambient=0.05, moonlight=0.0, gear={"pellets": 6, "noisemakers": 2}, rules={"max_alarms": 2},
        guards=[
            {"name": "Rusk's man Haig", "route": "αγ", "wait": 1.5, "flashlight": True},
            {"name": "Dunmore", "route": "βδ", "wait": 2.0},
            {"name": "Petrak", "route": "ε", "facing": 90},
            {"name": "Lowry", "route": "ζη", "wait": 2.0, "flashlight": True},
            {"name": "Ansel", "route": "θ", "facing": 0},
            {"name": "Corbin", "route": "ικ", "wait": 2.5},
        ],
        objectives=[
            {"id": "records", "type": "hack", "text": "Copy Polar Freight's shipping records from the office terminal", "verb": "Copy the records"},
            {"id": "exit", "type": "extract", "requires": ["records"], "text": "Leave by the loading bay (south-west)"},
        ],
        briefing=["Rusk's people know their paymaster was robbed. The warehouse is full of searchers.",
                  "Anyone you put down, carry out of the light. A body in the light is an alarm."],
        outro="Sallow's security keeps a list of 'risks'. Nadia's name is at the top of it.",
        radio=[{"at": "start", "from": I, "text": "Searchers everywhere. If you take one down, hide him. Every time."},
               {"at": "records", "from": I, "text": "Records copied. Loading bay, south-west."}]))

    # ---------------------------------------------------------------- 7
    out.append(mission(7, story, r"""
############################################
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,p,,,L,,,,,,,,L,,,,,,,,,,,L,,,,,,,,,,L,,,,#
#,,,,,,,,,,,α,,,,,,,,,,,,,,,,,,,,,,,β,,,,,,#
#,,====================,,,,,==============,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,,,,,,,L,,,,,,,,,L,,,,,,,,,,,L,,,,,,,,,,,,#
#,,,γ,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,δ,,,,,#
#,,,,=========,,,,,,,,,,,,,,,,,,=========,,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,,,L,,,,,,,,,,,L,,,,,,,,,,,,L,,,,,,,,,,L,,#
#,,,,,,,,,ε,,,,,,,,,,,,,,,,,,,,,,,ζ,,,,,,,,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,,========,,,,,,,ccc,,,,,,ccc,,,,,=======,#
#,,,,,,,,,,,,,,,,,ccc,,,O,,ccc,,,,,,,,,,,,,#
#,,,,,,,L,,,,,,,,,,,,,,η,,,,,,,,,,,L,,,,,,,#
#,,TT,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,TT,,#
#,,,,,,,θ,,,,,,,,,,a,,,,,,,,,,,,,,,ι,,,,,,,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,X,,#
############################################
""", id_="m07-lamplighters", codename_of=T, atmosphere=rain, ambient=0.04, moonlight=0.06,
        gear={"pellets": 12, "noisemakers": 2}, rules={"max_alarms": 2},
        guards=[
            {"name": "Ewart", "route": "αβ", "wait": 2.5},
            {"name": "Gorse", "route": "γδ", "wait": 2.5, "flashlight": True},
            {"name": "Rhind", "route": "εζ", "wait": 2.0},
            {"name": "Taff", "route": "η", "facing": 0},
            {"name": "Wyle", "route": "θι", "wait": 3.0, "flashlight": True},
        ],
        objectives=[
            {"id": "seal", "type": "collect", "text": "Take the seal from the Marrow Line container on siding three", "verb": "Cut the seal"},
            {"id": "exit", "type": "extract", "requires": ["seal"], "text": "Leave by the culvert (south-east)"},
        ],
        briefing=["The sidings are lit like a stage. There is no dark way to siding three -- so make one.",
                  "You have more pellets tonight. Every lamp you break makes a noise and brings someone to look. Break the right ones."],
        outro="Rifles, crated as pump housings, waiting for a night train.",
        radio=[{"at": "start", "from": I, "text": "No dark route. Shoot your way to one -- lamps, not people."},
               {"at": "seal", "from": I, "text": "Got the seal. Culvert, south-east."}]))

    # ---------------------------------------------------------------- 8
    out.append(mission(8, story, r"""
##########################################
#P......#.............#.................s#
#.......#..s.s.s.s....#..α...........β..s#
#..γ....d..s.s.s.s....d..................#
#.......#.............#....k..k..k.......#
#.......#..s.s.s.s....#..................#
#####d###......δ......#####d##############
#.......#.............#..................#
#..ε....###d######d####..ζ.........η.....#
#.......#.............#..................#
#.......d.....θ.......d.......s.s.s......#
#.......#.............#.......s.s.s..H...#
#####d###.....s.s.s...######d#############
#.......#.............#..................#
#..a....#.....s.s.s...#..ι...........κ...#
#.......#.....λ.......#..................#
#..X....#######d#######..............m...#
##########################################
""", id_="m08-blackout", codename_of=T,
        atmosphere={"sky": "storm", "rain": 0.0, "wall": "concrete", "floor": "concrete", "fog": 0.035},
        ambient=0.015, moonlight=0.0, gear={"pellets": 6, "noisemakers": 2}, rules={"max_alarms": 2},
        guards=[
            {"name": "Stroud", "route": "αβ", "wait": 2.0, "flashlight": True},
            {"name": "Kell", "route": "γε", "wait": 2.5},
            {"name": "Mairs", "route": "δ", "facing": 0},
            {"name": "Ruddock", "route": "ζη", "wait": 2.0, "flashlight": True},
            {"name": "Fane", "route": "θλ", "wait": 2.5},
            {"name": "Glenn", "route": "ικ", "wait": 2.0, "flashlight": True},
        ],
        objectives=[
            {"id": "switching", "type": "hack", "text": "Copy the switching log from the control room", "verb": "Copy the switching log"},
            {"id": "exit", "type": "extract", "requires": ["switching"], "text": "Leave by the cable trench (south-west)"},
        ],
        briefing=["East Calder is dark and so is the substation: no lamps at all. Night vision shows you the room; its battery decides how long.",
                  "The guards carry torches. In this dark, a torch is the only light there is -- stay out of the beams."],
        outro="The breakers were thrown by hand at eleven fifty-eight.",
        radio=[{"at": "start", "from": I, "text": "No light in there at all. Night vision on N. Mind the battery."},
               {"at": "switching", "from": I, "text": "Got it? Good. Get out -- the trench, south-west."}]))

    # ---------------------------------------------------------------- 9
    out.append(mission(9, story, r"""
##########################################
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,p,,,,,L,,,,,,,,,,,,,,,,,,,,,,L,,,,,,,,,#
#,,,,,,,,,,,,α,,,,,,,,,,,,,,,β,,,,,,,,,,,#
#,,#######d######################d####,,,#
#,,#.......L..........#...............#,,,#
#,,#..k..k.....γ......d......δ........#,,,#
#,,#..k..k............#..........K....#,,,#
#,,#######d###########################,,,,#
#,,#......Q.......#..................#,,,,#
#,,#..ε...........D....s.s.s.s...O...#,,,,#
#,,#.....ζ...η....#....s.s.s.s.......#,,,,#
#,,#..............#..................#,,,,#
#,,####d###########################d##,,,,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,,,ccc,,,,,,L,,,,,,,,θ,,,,,,,,,,,ccc,,,,,#
#,,,ccc,,,,,,,,,,,,,,,,,,,,,,,,,,,ccc,,,,,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,X,,#
##########################################
""", id_="m09-evidence", codename_of=T,
        atmosphere={"sky": "night", "rain": 0.8, "wall": "plaster", "floor": "lino"},
        ambient=0.05, moonlight=0.08, gear={"pellets": 5, "noisemakers": 3}, rules={"max_alarms": 2},
        guards=[
            {"name": "Sgt. Healy", "route": "αβ", "wait": 2.5, "flashlight": True, "look": "guard_black"},
            {"name": "PC Doyle", "route": "γδ", "wait": 2.0, "look": "guard_blue"},
            {"name": "PC Amis", "route": "ζ", "facing": -90, "look": "guard_blue"},
            {"name": "PC Rook", "route": "η", "facing": -90, "look": "guard_black"},
            {"name": "PC Wren", "route": "ε", "facing": 0, "look": "guard_woman"},
            {"name": "PC Lacey", "route": "θ", "facing": 180, "look": "guard_blue"},
        ],
        cameras=[(135, 60)],
        objectives=[
            {"id": "phone", "type": "collect", "text": "Take Nadia's phone from the evidence store", "verb": "Take her phone"},
            {"id": "exit", "type": "extract", "requires": ["phone"], "text": "Leave through the car park (south-east)"},
        ],
        briefing=["Two officers stand at the evidence-store door and will not move for anything quiet.",
                  "Give them something loud to look at -- a noise maker (G) thrown where you want them to go -- and slip in behind."],
        outro="Her phone. Her voicemail. And a photograph taken from a car.",
        radio=[{"at": "start", "from": I, "text": "Two at the evidence door. A noise maker will pull them. Throw it far from where you want to be."},
               {"at": "phone", "from": I, "text": "You have it. Car park. Please, Tomas, carefully."}]))

    # ---------------------------------------------------------------- 10
    out.append(mission(10, story, r"""
############################################
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,p,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,,,TT,,,,,,,,,,α,,,,,,,,,,,,,,,,,β,,,,,,,,#
#,,,,,,,,===========,,,,,,,,===========,,,,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,,γ,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,δ,,,#
#,,,,,,,ccc,,,,,,TT,,,,,,,,,TT,,,,,,ccc,,,,#
#,,,,,,,ccc,,,,,,,,,,,,,,,,,,,,,,,,,ccc,,,,#
#,,,,,,,,,,,,,,,,,,ε,,,,,,,,,,,,,,,,,,,,,,,#
#,,====,,,,,,,,,,,,,,,,,,,,,,,ζ,,,,,,,====,#
#,,,,,,,,,,,,,,,,,#####d######,,,,,,,,,,,,,#
#,,,,,,,,,,,,,,,,,#....L.....#,,,,,,,,,,,,,#
#,,,TT,,,,η,,,,,,,d..k...H...#,,,,θ,,,,,,,,#
#,,,,,,,,,,,,,,,,,#..........#,,,,,,,,,,,,,#
#,,,,,,,,,,,,,,,,,############,,,,,,,,,,,,,#
#,,,ccc,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,ccc,,#
#,,,,,,,,ι,,,,,,,,,,,,,,,,,,,,,,,κ,,,,,,,,,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,X,,#
############################################
""", id_="m10-searchlights", codename_of=T, atmosphere=rain, ambient=0.035, moonlight=0.07,
        gear={"pellets": 6, "noisemakers": 2}, rules={"max_alarms": 2},
        guards=[
            {"name": "Brask's man Ulric", "route": "αβ", "wait": 2.0, "flashlight": True, "look": "security_beret"},
            {"name": "Cade", "route": "γδ", "wait": 2.5, "flashlight": True, "look": "security_beret"},
            {"name": "Noyes", "route": "εζ", "wait": 2.0, "flashlight": True},
            {"name": "Tolan", "route": "η", "facing": -90, "flashlight": True},
            {"name": "Pryce", "route": "θ", "facing": 90, "flashlight": True},
            {"name": "Ingram", "route": "ικ", "wait": 2.5, "flashlight": True, "look": "security_beret"},
        ],
        objectives=[
            {"id": "phone_log", "type": "hack", "text": "Copy Brask's phone records from the yard office", "verb": "Copy the records"},
            {"id": "exit", "type": "extract", "requires": ["phone_log"], "text": "Leave by the beach (south-east)"},
        ],
        briefing=["No lamps in the shipbreakers' yard -- every guard carries a torch instead, and a torch moves.",
                  "Watch the beams, not the men. The yard office is in the middle."],
        outro="23:41. From: Lantern Office. To: A. Brask. '14 Lisle Row, second floor.'",
        radio=[]))

    # ---------------------------------------------------------------- 11
    out.append(mission(11, story, r"""
##############################################
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,p,,,,,,,,,,L,,,,,,,,,,,,,L,,,,,,,,,,,,L,,,,#
#,,,,α,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,,#####,,,ccc,,,#####,,,ccc,,,#####,,ccc,,,,#
#,,#...#,,,,,,,,,#...#,,,,,,,,,#...#,,,,,,,,,#
#,,#####,,β,,,,,,#####,,,,γ,,,,#####,,,δ,,,,,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,,,,,,,,,,,,L,,,,,,,,,,,,,,,L,,,,,,,,,,,,,,,#
#,,ccc,,,#####,,,ccc,,,#####,,,ccc,,,#####,,,#
#,,,,,,,,#...#,,,,,,,,,#...#,,,,,,,,,#...#,,,#
#,,,,ε,,,#####,,,,ζ,,,,#####,,,,η,,,,#####,,,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,,,,,,,,L,,,,,,,,,,,,,,,,,L,,,,,,,,,,,,,L,,,#
#,,,,,,θ,,,,,,,,,,,,,,ι,,,,,,,,,,,,,,κ,,,,,,,#
#,,TT,,,,,,,,,,,TT,,,,,,,,,,,,,TT,,,,,,,,,,,,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,λ,X#
##############################################
""", id_="m11-the-tail", codename_of=T,
        atmosphere={"sky": "night", "rain": 0.0, "fog": 0.02},
        ambient=0.07, moonlight=0.1, gear={"pellets": 4, "noisemakers": 2}, rules={"max_alarms": 2},
        guards=[
            {"name": "Iris Okafor", "route": "αβγδηζελ", "wait": 3.5, "tail": True, "look": "woman_dark_suit"},
            {"name": "PC Marr", "route": "εθ", "wait": 3.0, "look": "guard_blue"},
            {"name": "Brask's man Sted", "route": "ικ", "wait": 2.5, "look": "security_beret"},
            {"name": "Brask's man Holm", "route": "γ", "facing": 180, "look": "security_beret"},
        ],
        objectives=[
            {"id": "tail", "type": "tail", "target": "Iris Okafor", "lose_distance": 22, "lose_seconds": 8,
             "text": "Follow Iris through the market without losing her or being seen"},
            {"id": "exit", "type": "extract", "requires": ["tail"], "text": "Meet her at the ferry steps (south-east)"},
        ],
        briefing=["Iris has a meeting tonight she hasn't told you about. Follow her through the night market and see who she meets.",
                  "Stay within sight of her and out of hers. She trained you; she knows every trick you do."],
        outro="She met no one. She came to the ferry steps to be found.",
        radio=[]))

    # ---------------------------------------------------------------- 12
    out.append(mission(12, story, r"""
############################################
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,p,,,,,,,,,L,,,,,,,,,,,,,,,L,,,,,,,,,,,,,,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,,,ccc,,,,α,,,,,ccc,,,,,,β,,,,,,,ccc,,,,,,#
#,,,ccc,,,,,,,,,,ccc,,,,,,,,,,,,,,ccc,,,,,,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,,,,,,,,γ,,,,,,,,,,,,L,,,,,,,,,,,,δ,,,,,,,#
#,,,|,,,,,,,,,|,,,,,,,,,,,,,,|,,,,,,,,,,|,,#
#,,,|,,,,,,,,,|,,,,,,,,,,,,,,|,,,,,,,,,,|,,#
#,,,,,,,,,,,,,,,,,ε,,,,,,,,,,,,,,,,,,,,,,,,#
#,,,ccc,,,,,,,,,,,,,,,,,,,,ccc,,,,,,,ccc,,,#
#,,,ccc,,,,,,,,,,,,,,,O,,,,ccc,,,,,,,ccc,,,#
#,,,,,,,,L,,,,,,,,,,,,,,,,,,,,,,,,,L,,,,,,,#
#,,,,,,,,,,ζ,,,,,,,,,,,,,,,,,,,η,,,,,,,,,,,#
#,,,|,,,,,,,,,|,,,,,,,,,,,,,,|,,,,,,,,,,|,,#
#,,,|,,,,,,,,,|,,,,,,,θ,,,,,,|,,,,,,,,,,|,,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,X,,#
############################################
""", id_="m12-crane-forty", codename_of=T, atmosphere=storm, ambient=0.05, moonlight=0.08,
        gear={"pellets": 6, "noisemakers": 3, "rounds": 14}, rules={"max_alarms": 3, "escape_seconds": 330,
                                                       "escape_fail": "Brask closed the terminal. You and Luca are inside it."},
        guards=[
            {"name": "Brask's man Ord", "route": "αβ", "wait": 1.5, "flashlight": True, "look": "security_beret"},
            {"name": "Brask's man Fenn", "route": "γδ", "wait": 1.5, "flashlight": True, "look": "security_beret"},
            {"name": "Brask's man Sayer", "route": "ε", "facing": 180, "look": "security_beret"},
            {"name": "Brask's man Kitto", "route": "ζη", "wait": 1.5, "flashlight": True, "look": "security_beret"},
            {"name": "Brask's man Dale", "route": "θ", "facing": 0, "look": "security_beret"},
        ],
        objectives=[
            {"id": "luca", "type": "collect", "text": "Reach Luca at the foot of crane forty", "verb": "Get Luca down"},
            {"id": "exit", "type": "extract", "requires": ["luca"], "text": "Get out by the water stairs (south-east) before the terminal closes"},
        ],
        briefing=["Brask's men are already on the terminal and already looking. There is no quiet way to do this -- only a fast one.",
                  "Get to Luca at the foot of crane forty, then get both of you to the water stairs before Brask closes the gates."],
        outro="Luca will testify: what he loaded, and on whose orders.",
        radio=[{"at": "start", "from": I, "text": "The terminal's on alert. You've got minutes. Go."},
               {"at": "luca", "from": I, "text": "You've got him? Water stairs. Now."}]))

    # ---------------------------------------------------------------- 13
    out.append(mission(13, story, r"""

   ######################################
  ##.....L......d........#......Q......##
 ##..α......β...#..ccc...#..γ.......k...##
 #p.............#..ccc...d.....H..k.....X#
 ##.............d........#..δ...........##
  ##.....L......#........#.......m.....##
   ####d################d####d#########
   #.......#.............#.........#
   #...ε...D......ζ......D....η....#
   #...O...#.....s.s.....#.........#
   #########################L#######

""", id_="m13-the-marrow-line", codename_of=T,
        atmosphere={"sky": "night", "rain": 0.7, "wall": "concrete", "floor": "concrete", "water": True},
        ambient=0.05, moonlight=0.08, gear={"pellets": 6, "noisemakers": 2}, rules={"max_alarms": 1},
        guards=[
            {"name": "Deckhand Ravn", "route": "αβ", "wait": 2.5, "flashlight": True},
            {"name": "Mate Szabo", "route": "γδ", "wait": 2.0},
            {"name": "Guard Ilves", "route": "ε", "facing": 90},
            {"name": "Guard Kirsch", "route": "ζ", "facing": 0},
            {"name": "Guard Tamm", "route": "η", "facing": 90, "flashlight": True},
        ],
        objectives=[
            {"id": "daniel", "type": "collect", "text": "Find where they are keeping Daniel Okafor", "verb": "Search the cell",
             "note": "The cell is empty. A customs ID badge on the floor: D. OKAFOR. They've moved him aft.", "note_from": "Forward hold"},
            {"id": "manifest", "type": "hack", "text": "Copy the Corvina's cargo manifest on the bridge", "verb": "Copy the manifest"},
            {"id": "exit", "type": "extract", "requires": ["daniel", "manifest"], "text": "Get below by the stern hatch before she sails"},
        ],
        briefing=["The Corvina rides at anchor with the rifles aboard and Daniel Okafor somewhere below deck.",
                  "Copy the manifest from the bridge, find Daniel, and get below by the stern hatch. She sails at 00:40 -- with you, or without you."],
        outro="Daniel isn't where they said. The Corvina sails with Tomas hidden in her hold.",
        radio=[{"at": "start", "from": I, "text": "Daniel's below, in the forward hold. Please."},
               {"at": "daniel", "from": I, "text": "Moved? Then -- Tomas, no. Tomas, she sails in twenty minutes.", "mood": "afraid"}]))

    # ---------------------------------------------------------------- 14
    out.append(mission(14, story, r"""
##########################################
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,p,,,,,,,,L,,,,,,,,,,,,,,,,,,L,,,,,,,,,,#
#,,,,,,,,,,,,,,α,,,,,,,,,,,,,,,,,,,β,,,,,#
#,,==========,,,,,,,,,,,,,,,,,==========,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,,,,γ,,,#########D##########,,,,,,δ,,,,#
#,,,,,,,,#......Q...........#,,,,,,,,,,,,#
#,,,,,,,,#..s.s.s....ε......d,,,,,,,,,,,,#
#,,ccc,,,#..s.s.s...........#,,,,,,,ccc,,#
#,,ccc,,,#######d############,,,,,,,ccc,,#
#,,,,,,,,#...........#.......#,,,,,,,,,,,#
#,,,,,,,,#..k..ζ.....D...η...d,,,θ,,,,,,,#
#,,,,L,,,#..k.....H..#.......#,,,,,,,,L,,#
#,,,,,,,,#...........#....K..#,,,,,,,,,,,#
#,,,,,,,,#####################,,,,,,,,,,,#
#,,,ι,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,κ,,,,,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,X,,#
##########################################
""", id_="m14-storm-wall", codename_of=T, atmosphere=storm, ambient=0.045, moonlight=0.08,
        gear={"pellets": 6, "noisemakers": 2, "rounds": 18}, rules={"max_alarms": 1},
        guards=[
            {"name": "Wardle", "route": "αβ", "wait": 2.0, "flashlight": True, "look": "security_beret"},
            {"name": "Iles", "route": "γδ", "wait": 2.5, "look": "security_beret"},
            {"name": "Moyle", "route": "ε", "facing": 90, "look": "guard_grey"},
            {"name": "Anton Brask", "route": "ζ", "facing": 180, "look": "security_beret"},
            {"name": "Prendergast", "route": "η", "facing": 90, "look": "security_beret"},
            {"name": "Cullen", "route": "θ", "facing": 90, "flashlight": True},
            {"name": "Rusby", "route": "ικ", "wait": 2.5, "flashlight": True, "look": "security_beret"},
        ],
        cameras=[(45, 70)],
        objectives=[
            {"id": "brask", "type": "knockout", "target": "Anton Brask", "text": "Take down Anton Brask"},
            {"id": "barrier", "type": "hack", "text": "Lock the storm barrier closed from the control terminal", "verb": "Lock the barrier"},
            {"id": "exit", "type": "extract", "requires": ["brask", "barrier"], "text": "Leave by the sea wall (south-east)"},
        ],
        briefing=["Sallow means to open the storm barrier tonight and sail the Corvina out with the rifles aboard.",
                  "Brask holds the control station himself. Calloway wants him alive and talking -- and the barrier locked shut."],
        outro="The barrier holds. The Corvina stays in Calder. Brask is in cuffs.",
        radio=[{"at": "start", "from": story["cast"][4]["name"], "text": "Brask is in the control room. Alive, Mr Hale, if it's all the same to you."},
               {"at": "brask", "from": story["cast"][4]["name"], "text": "That's Brask down. Now the barrier."},
               {"at": "barrier", "from": story["cast"][4]["name"], "text": "Barrier's locked. We have the ship. Get out of there."}]))

    # ---------------------------------------------------------------- 15
    out.append(mission(15, story, r"""
############################################
#P.....Q......##.......Q........##..s.s.s..#
#.k.k.........##..k.k.......k...##........α#
#.k.k....β....d...k.k....γ..k...d....δ.....#
#.............##................##..s.s.s..#
#K......k.....##..k.k.......k...##........K#
####d############d################d#########
#........|.........|.........|.........|...#
#..ε.....|....ζ....|....η....|....θ....|...#
#........|.........|.........|.........|...#
#K.........................................#
####d#######################d###########d###
#.........#..........s.s.s...#.............#
#..ι......D....κ.....s.s.s...D.....λ...H...#
#......Q..#...........m.......#.......Q.....#
#.........#.....K............#.............#
###########d####################d########X##
""", id_="m15-slack-water", codename_of=T,
        atmosphere={"sky": "storm", "rain": 0.0, "wall": "plaster", "floor": "boards"},
        ambient=0.05, moonlight=0.0, gear={"pellets": 7, "noisemakers": 3}, rules={"max_alarms": 1},
        guards=[
            {"name": "Ashby", "route": "βγ", "wait": 2.0, "look": "security_beret"},
            {"name": "Varley", "route": "αδ", "wait": 2.0, "look": "security_beret"},
            {"name": "Rennick", "route": "εζ", "wait": 2.0, "flashlight": True, "look": "security_beret"},
            {"name": "Tull", "route": "ηθ", "wait": 2.5, "look": "guard_black"},
            {"name": "Dacre", "route": "ικ", "wait": 2.0, "look": "security_beret"},
            {"name": "Victor Sallow", "route": "λ", "facing": 0, "look": "man_grey_vest"},
        ],
        cameras=[(-45, 60), (45, 60), (-90, 70), (0, 70), (0, 60)],
        objectives=[
            {"id": "sallow", "type": "knockout", "target": "Victor Sallow", "text": "Take down Victor Sallow in his office"},
            {"id": "archive", "type": "hack", "text": "Copy the harbour archive before it burns", "verb": "Copy the archive"},
            {"id": "exit", "type": "extract", "requires": ["sallow", "archive"], "text": "Leave by the roof stairs"},
        ],
        briefing=["Sallow is alone at the top of his tower with the archive and a can of petrol. Every guard he has left is on these floors.",
                  "One alarm and he lights it. Take him down, copy the archive, and leave by the roof."],
        outro="04:50. Slack water.",
        radio=[{"at": "start", "from": I, "text": "One alarm, Tomas. That's all you have."},
               {"at": "sallow", "from": I, "text": "He's down. The archive. Then come home."}]))
    return out


def main():
    story = json.load(open(sys.argv[1], encoding="utf8"))
    out_dir = sys.argv[2]
    os.makedirs(out_dir, exist_ok=True)
    files = []
    for m in sorted(build(story) + build_more(story), key=lambda m: m["chapter"]):
        name = m["id"] + ".json"
        with open(os.path.join(out_dir, name), "w", encoding="utf8") as f:
            json.dump(m, f, ensure_ascii=False, indent=1)
        files.append(name)
    campaign = {"title": story["title"], "tagline": story["logline"], "missions": files}
    with open(os.path.join(out_dir, "campaign.json"), "w", encoding="utf8") as f:
        json.dump(campaign, f, ensure_ascii=False, indent=1)
    print(f"wrote {len(files)} missions")



# ====================================================================== the six new chapters
CIVILIANS = ["woman_pink_blouse", "man_white_tee", "woman_brown_jacket", "man_blue_tee", "man_hoodie",
             "man_striped_polo", "woman_hoodie", "dock_worker", "man_fishing_vest", "man_grey_shirt"]


def walkers(routes, names, start=0):
    """People going about their day: civilians on loops, never hunting anyone."""
    out = []
    for i, (route, name) in enumerate(zip(routes, names)):
        out.append({"name": name, "route": route, "wait": 3.0 + (i % 3), "civilian": True,
                    "look": CIVILIANS[(i + start) % len(CIVILIANS)]})
    return out


def build_more(story):
    T = "Operation Slack Water — {} of 21".format
    I = story["handler"]["name"]
    out = []

    # ---------------------------------------------------------------- 5 Harrow Market (walk and talk)
    out.append(mission(5, story, r"""
########################################
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,p,,,,,L,,,,,,,,,,,,,L,,,,,,,,,,,,L,,,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,,cc,,cc,,cc,,,,α,,,,,cc,,cc,,cc,,,,,,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,,,,,,,,,,,β,,,,,,,,,,,,,,,,,γ,,,,,,,,#
#,,cc,,cc,,cc,,,,,,,,,,cc,,cc,,cc,,,,,,#
#,,,,,,,,,,,,,,,,,W,,,,,,,,,,,,,,,,,,,,#
#,,,,,,,δ,,,,,,,,,,,,,,,,,,,,,,ε,,,,,,,#
#,,TT,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,TT,,#
#,,,,,,,,,,,,===,,,,,,,,,,,,,,,,,,,,,,,#
#,,,,,,,,,,,,===W,,,,,,,,######d######,#
#,,,ζ,,,,,,,,,,,,,,,,,η,,,#.....O....#,#
#,,,,,,,,,,,,,,,,,,,,,,,,,#..L.......#,#
#,,,cc,,,cc,,,,,,,,,,,,,,,#..........#,#
#,,,,,,,,,,,,,,,,,,,,,,,,,############,#
#,,,,,,,,θ,,,,,,,,,,,,,,,,,,,,,,ι,,W,,X#
########################################
""", start_facing=-90, chapter=5, id_="m05-harrow-market", codename_of=T,
        atmosphere={"sky": "dawn", "rain": 0.35, "fog": 0.012}, ambient=0.12, moonlight=0.3,
        gear={"pellets": 0, "noisemakers": 0}, rules={},
        guards=walkers(["αβ", "γε", "δζ", "ηθ", "ιε", "βγ", "ζθ", "αγ"],
                       ["A fishwife", "A trader", "A porter", "A buyer", "A driver", "A cook", "A gutter", "A fishmonger"]),
        objectives=[
            {"id": "fen", "type": "talk", "who": "Old Fen", "text": "Ask Old Fen about the man in the tweed coat", "verb": "Talk to Old Fen", "facing": 180},
            {"id": "luca", "type": "talk", "who": "Luca Hale", "text": "Find Luca at the coffee van", "verb": "Talk to Luca", "facing": 270},
            {"id": "board", "type": "collect", "text": "Read the cold store's delivery board", "verb": "Read the board",
             "note": "COLD STORE 2 -- THURS 04:00 -- D.R. -- NO TRADERS BEFORE 05:00", "note_from": "Delivery board"},
            {"id": "ruth", "type": "talk", "who": "Ruth Calloway", "text": "Someone by the ice house wants a word", "verb": "Talk to the inspector", "facing": 270},
            {"id": "exit", "type": "extract", "requires": ["fen", "luca", "board", "ruth"], "text": "Leave by the quay steps (south-east)"},
        ],
        briefing=["Morning at Harrow fish market: traders, ice and gulls, and nobody looking for a burglar in daylight.",
                  "Find out when the Marrow Line's paymaster counts his money -- and talk to your brother. Walk. Nobody here is your enemy. Yet."],
        outro="Thursday, four o'clock, the cold store. And a policewoman who knows your face.",
        radio=[{"at": "start", "from": I, "text": "It's daylight. Walk like a man buying fish.", "mood": "neutral"},
               {"at": "board", "from": I, "text": "Thursday. Good. That gives us two days.", "mood": "neutral"}]))

    # ---------------------------------------------------------------- 15 Open Water (the ship goes down)
    out.append(mission(15, story, r"""
==============================================
=p,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,=
=,,cc,,cc,,cc,,,,α,,,,cc,,cc,,cc,,,,,β,,,,,,,=
=,,cc,,cc,,cc,,,,,,,,,cc,,cc,,cc,,,,,,,,,,,,,=
=,,,,,,,,,,,,,,,L,,,,,,,,,,,,,,,,,,L,,,,,,,,X=
=,,cc,,cc,,cc,,,,,,,,,cc,,cc,,cc,,,,,,,,,,,,,=
=,,,,,,,,,γ,,,,,,,,,,,,,,,,,,,,,,δ,,,,,,,,,,,=
#####d########################d###############
#.........#..........Q.........#............#
#...ε.....d....s.s.s.s.........D......O.....#
#.........#....s.s.s.s....ζ....#............#
#....m....#..........a.........#.....Q......#
##############################################
""", start_facing=-90, chapter=15, id_="m15-open-water", codename_of=T,
        atmosphere={"sky": "sea_storm", "rain": 1.0, "ground": "deck", "wall": "steel", "floor": "deck",
                    "water": True, "horizon": "sea", "fog": 0.02},
        ambient=0.04, moonlight=0.06, gear={"pellets": 6, "noisemakers": 2, "rounds": 12},
        rules={"max_alarms": 2, "escape_seconds": 150, "escape_after": "daniel", "sinking": 9.0,
               "escape_text": "SHE'S GOING DOWN -- GET TO THE LIFEBOAT",
               "escape_fail": "The Corvina went under with you inside her."},
        guards=[
            {"name": "Deckhand Ravn", "route": "αβ", "wait": 2.0, "flashlight": True, "look": "deckhand"},
            {"name": "Deckhand Pell", "route": "γδ", "wait": 2.0, "look": "deckhand"},
            {"name": "Voss's man Kade", "route": "ε", "facing": 90, "look": "mercenary"},
            {"name": "Voss's man Brin", "route": "ζ", "facing": 270, "flashlight": True, "look": "mercenary"},
        ],
        objectives=[
            {"id": "daniel", "type": "collect", "text": "Get Daniel out of the aft hold", "verb": "Cut Daniel loose"},
            {"id": "exit", "type": "extract", "requires": ["daniel"], "text": "Get to lifeboat two (starboard, aft) before she goes under"},
        ],
        briefing=["The gale has the Corvina by the throat. Daniel is locked in the aft hold behind two of Voss's men.",
                  "Get him out. The moment you do, the forward hatch goes: you will have about two minutes to reach the lifeboat. Fight if you have to."],
        outro="Lifeboat two, a black sea, and the Corvina's lights going under.",
        radio=[{"at": "daniel", "from": I, "text": "Tomas -- Tomas, is that you -- the signal --", "mood": "afraid"}]))

    # ---------------------------------------------------------------- 16 Salvadra (walk and talk)
    out.append(mission(16, story, r"""
##############################################
#p,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,,,,L,,,,,,,,,,,,,,,,L,,,,,,,,,,,,,,,,L,,,,,#
#,,#######,,,,,,α,,,,,,,,,,,,,,β,,,,#######,,#
#,,#..L..#,,,,,,,,,,,,,,,,,,,,,,,,,,#.....#,,#
#,,#..W..d,,,,,,,,,,cc,,,,,,,,,,,,,,d..O..#,,#
#,,#.....#,,,,,,,,,,cc,,,,,,,,,,,,,,#..L..#,,#
#,,#######,,,,,,,,,,,,,,,,,,,,,,,,,,#######,,#
#,,,,,,,,,,,γ,,,,,,,,|,,,,,,,,δ,,,,,,,,,,,,,,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,,cc,,,,,,,,,,,,,,W,,,,,,,,,,,,,,,,,,,cc,,,,#
#,,,,,,,,ε,,,,,,,,,,,,,,,,,,,,,,,,ζ,,,,,,,,,,#
#,,,,L,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,L,,,,,,#
#==========,,,,,,,,,,,,,,,,,,,,,,,,==========#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,W,,,,,,,,,,,X#
##############################################
""", start_facing=-90, chapter=16, id_="m16-salvadra", codename_of=T,
        atmosphere={"sky": "warm_night", "rain": 0.0, "fog": 0.004, "ground": "cobble", "wall": "whitewash",
                    "floor": "tile", "horizon": "town"},
        ambient=0.1, moonlight=0.22, gear={"pellets": 0, "noisemakers": 0}, rules={},
        guards=walkers(["αβ", "γδ", "εζ", "βδ", "γε", "αζ", "δε", "βγ", "εα", "ζγ"],
                       ["A waiter", "A couple", "A grandmother", "A boy", "A guitarist", "A tourist",
                        "A fisherman", "A girl", "A street cleaner", "A priest"], start=3),
        objectives=[
            {"id": "daniel", "type": "talk", "who": "Daniel Okafor", "text": "Daniel is upstairs at Café Arros", "verb": "Talk to Daniel", "facing": 180},
            {"id": "mira", "type": "talk", "who": "Mira Castell", "text": "Meet Mira Castell in the plaza", "verb": "Talk to Mira", "facing": 0},
            {"id": "register", "type": "collect", "text": "Check the Hotel Miramar's register", "verb": "Read the register",
             "note": "Room 9 -- D. Rusk -- arrived Tuesday -- 'a quiet room, away from the stairs'", "note_from": "Hotel Miramar"},
            {"id": "tome", "type": "talk", "who": "Tome Ruas", "text": "Find the fisherman who counts the trucks, on the harbour wall", "verb": "Talk to Tome", "facing": 0},
            {"id": "exit", "type": "extract", "requires": ["daniel", "mira", "register", "tome"], "text": "Back to Café Arros by the harbour steps (east)"},
        ],
        briefing=["Salvadra: lime-washed lanes, music from the cafés, and the Marrow Line's money in every one of them.",
                  "Walk the old town. Talk to the people who know where the rifles go, and find which room Dima Rusk sleeps in."],
        outro="Rusk is two streets away. Tomorrow night he pays Voss's man at the night market.",
        radio=[]))

    # ---------------------------------------------------------------- 17 The White City (the chase)
    out.append(mission(17, story, r"""
##############################################
#,,,,,,,,,,,,,,,,,,,,,,########,,,,,,,,,,,,,,#
#,p,,,α,,,,,,,,,,,,,β,,########,,,,ζ,,,,,,,,,#
#,,,,,,,,,,,,,,,,,,,,,,########,,,,,,,,,,,,,,#
#######,,,,,########,,,########,,,,######,,,,#
#######,,,,,########,,,########,,,,######,,,,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,######,,,,#
#,,,,,,L,,,,,,,,,γ,,,,,,,,,ε,,,,,,######,,,,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,######,,,,#
#,,,,########,,,,,,,,######,,,,,,,######,,,,#
#,,,,########,,,,,,,,######,,,,,,,,,,,,,,,,,#
#,,,,########,,δ,,,,,######,,,,,,,,,η,,,,,,,#
#,,,,########,,,,,,,,######,,,,,,,,,,,,L,,,,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,θX#
##############################################
""", start_facing=-90, chapter=17, id_="m17-the-white-city", codename_of=T,
        atmosphere={"sky": "warm_night", "rain": 0.0, "fog": 0.004, "ground": "cobble", "wall": "whitewash", "horizon": "town"},
        ambient=0.1, moonlight=0.24, gear={"pellets": 0, "noisemakers": 0}, rules={},
        guards=[{"name": "Dima Rusk", "route": "αβγδεζηθ", "runner": True, "look": "man_tweed"}]
               + walkers(["γε", "δη"], ["A waiter", "A couple"], start=5),
        objectives=[
            {"id": "rusk", "type": "chase", "target": "Dima Rusk", "until": "arrive", "lose_distance": 34,
             "text": "Keep Dima Rusk in sight all the way to his car",
             "lost": "You lost Rusk in the lanes. He'll be on a plane by morning."},
            {"id": "coast", "type": "drive", "target": "Dima Rusk", "requires": ["rusk"], "hits": 3,
             "lose_distance": 90, "speed": 21, "road_length": 1500,
             "car_colour": "#8fb3c4", "target_colour": "#1c1d20",
             "text": "Run Rusk's car off the coast road: three hard hits",
             "start_text": "AFTER HIM", "done_text": "HE'S IN THE WALL",
             "fail": "Rusk reached the harbour road and was gone.",
             "lost": "Rusk's tail lights went round the headland and didn't come back."},
        ],
        briefing=["He's seen you. Dima Rusk is sixty, wears tweed in the heat, and knows every lane in this town.",
                  "Stay on him through the lanes to the car he has waiting at the cathedral steps. Sprint (Shift).",
                  "Then the coast road: W and S to drive and brake, A and D to steer, Space for the handbrake. Hit his car three times."],
        outro="Dima Rusk, out of breath, in Benny's back room.",
        radio=[]))

    # ---------------------------------------------------------------- 18 Varga Pass (snow, a rifle train)
    out.append(mission(18, story, r"""
##############################################
#p,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,,,,,,,L,,,,,,,,,,,,,L,,,,,,,,,,,,,,L,,,,,,,#
#,,,wwwwwwwwww,,,wwwwwwwwww,,,wwwwwwwwww,,,,,#
#,,,wwwwwwwwww,,,wwwwwwwwww,,,wwwwwwwwww,,,,,#
#,,,,,,O,,,,,,,,α,,,,,,O,,,,,,,,,,,,O,,β,,,,,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,,,wwwwwwwwww,,,wwwwwwwwww,,,wwwwwwwwww,,,,,#
#,,,wwwwwwwwww,,,wwwwwwwwww,,,wwwwwwwwww,,,,,#
#,,,,,,,,,γ,,,,,,,,,,,,,,,,,,,,,δ,,,,,,,,,,,,#
#,,TT,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,TT,,,,,#
#,,,,,,,,,,,,,,,,,,########d######,,,,,,,,,,,#
#,,,ε,,,,L,,,,,,,,,#.....Q.......#,,,,,,ζ,,,,#
#,,,,,,,,,,,,,,,,,,#...k...H.....#,,,,,,,,,,,#
#,,cc,,,,,,,,,,,,,,#.........η...#,,,,,,,,,,,#
#,,,,,,,,,,,,,,,,,,###############,,,,,,,,,,X#
##############################################
""", start_facing=-90, chapter=18, id_="m18-varga-pass", codename_of=T,
        atmosphere={"sky": "snow", "rain": 0.0, "snow": 0.8, "fog": 0.02, "ground": "snow", "wall": "steel",
                    "floor": "boards", "horizon": "mountains"},
        ambient=0.08, moonlight=0.2, gear={"pellets": 6, "noisemakers": 3, "rounds": 18},
        rules={"max_alarms": 2},
        guards=[
            {"name": "Voss's man Hollen", "route": "αβ", "wait": 2.0, "flashlight": True, "look": "mercenary"},
            {"name": "Voss's man Ritter", "route": "γδ", "wait": 2.5, "flashlight": True, "look": "mercenary"},
            {"name": "Voss's man Szep", "route": "εγ", "wait": 2.0, "look": "mercenary"},
            {"name": "Voss's man Darro", "route": "ζδ", "wait": 2.0, "look": "mercenary"},
            {"name": "Signalman", "route": "η", "facing": 270, "look": "man_hoodie"},
        ],
        objectives=[
            {"id": "plate1", "type": "collect", "text": "Photograph the serial plate on the first rifle wagon", "verb": "Photograph the plate",
             "note": "MRL 4471 -- 'AGRICULTURAL EQUIPMENT' -- 2,200 kg", "note_from": "Wagon plate"},
            {"id": "plate2", "type": "collect", "text": "Photograph the second wagon's plate", "verb": "Photograph the plate",
             "note": "MRL 4472 -- 'AGRICULTURAL EQUIPMENT' -- 2,240 kg", "note_from": "Wagon plate"},
            {"id": "plate3", "type": "collect", "text": "Photograph the third wagon's plate", "verb": "Photograph the plate",
             "note": "MRL 4473 -- 'SPARE PARTS' -- 2,310 kg", "note_from": "Wagon plate"},
            {"id": "points", "type": "hack", "text": "Throw the points from the signal box", "verb": "Throw the points"},
            {"id": "exit", "type": "extract", "requires": ["plate1", "plate2", "plate3", "points"], "text": "Get clear to the police siding (south-east)"},
        ],
        briefing=["The top of the Varga pass, two in the morning, ten below. The rifle train changes engines here.",
                  "Photograph three wagon plates for Mira's story, throw the points from the signal box so the train rolls into the police siding, and get clear. They are armed: so are you."],
        outro="Forty wagons in the police siding, and every serial plate on Mira's camera.",
        radio=[]))

    # ---------------------------------------------------------------- 19 Isla Morrow (the island)
    out.append(mission(19, story, r"""
##############################################
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,,,,L,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,L,,,,,#
#,,,,,,,,############d#########d##########,,,#
#,,,,,,,,#.....Q.....#.........#.........#,,,#
#,,,α,,,,#..k..H.....D....ε....d....ζ....#,β,#
#,,,,,,,,#.....W.....#.........#.........#,,,#
#,,,,,,,,#..L........#....L....#....L....#,,,#
#,,,,,,,,######d###########d#######d######,,,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,,,,γ,,,,,,,,,cc,,,,,,|,,,,,,,cc,,,,,δ,,,,,,#
#,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,#
#,,,,,,L,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,L,,,,#
#=============,,,,,,,,,,,,,,,,,,,============#
#,,,,,,,,,,,,,,,,,,,η,,,,,,,,,,,,,,,,,,,,,,,,#
#p,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,X#
##############################################
""", start_facing=-45, chapter=19, id_="m19-isla-morrow", codename_of=T,
        atmosphere={"sky": "dusk", "rain": 0.0, "fog": 0.006, "ground": "cobble", "wall": "whitewash",
                    "floor": "tile", "horizon": "sea"},
        ambient=0.12, moonlight=0.3, gear={"pellets": 8, "noisemakers": 3, "rounds": 8},
        rules={"max_alarms": 1},
        guards=[
            {"name": "Bodyguard Lisle", "route": "αγ", "wait": 2.5, "look": "bodyguard_suit"},
            {"name": "Bodyguard Marek", "route": "βδ", "wait": 2.5, "look": "bodyguard_suit"},
            {"name": "Bodyguard Coyne", "route": "ε", "facing": 270, "look": "bodyguard_suit"},
            {"name": "Bodyguard Hart", "route": "ζ", "facing": 90, "look": "bodyguard_suit", "flashlight": True},
            {"name": "Bodyguard Ames", "route": "ηγ", "wait": 3.0, "look": "bodyguard_suit"},
        ],
        objectives=[
            {"id": "ledger", "type": "hack", "text": "Copy the Marrow Line's ledger in Voss's study", "verb": "Copy the ledger"},
            {"id": "voss", "type": "talk", "who": "Halden Voss", "text": "Face Halden Voss", "verb": "Face Voss",
             "requires": ["ledger"], "blocked_text": "Copy the ledger first", "after": "leave", "facing": 0},
            {"id": "exit", "type": "extract", "requires": ["ledger", "voss"], "text": "Back to Tome's boat at the jetty (south-east)"},
        ],
        briefing=["Isla Morrow at dusk: a white villa, a terrace over the sea, and men in suits who don't talk.",
                  "Voss's study keeps the only honest books the Marrow Line has. Copy them. Then face the man who owns the line."],
        outro="The ledger, and whatever is left of Halden Voss.",
        radio=[]))
    return out


if __name__ == "__main__":
    main()
