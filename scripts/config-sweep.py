#!/usr/bin/env python3
"""Find where each feel constant stops working, by trying it.

    python3 scripts/config-sweep.py                 # every constant
    python3 scripts/config-sweep.py platformer      # one template

For each value in a ladder, this rewrites the constant in that template's
config.h, rebuilds the host suite from clean, and records what happened:
the suite passed, or the exact assertion that failed, or the build broke.
The file is restored whatever the outcome.

WHAT THIS CAN AND CANNOT TELL YOU. The host suites encode the invariants
that decide whether a configuration is COHERENT -- nothing outruns the
player, every level's exit stays reachable, the jump still clears the climb
the level art asks for, every stage stays clearable, the fifteen-minute
bar, nothing spawns on the player. So a failure here names the exact thing
a value breaks, which is sharper than "it felt wrong".

It says nothing about FUN. Where inside the coherent range a value is
enjoyable needs a human with a controller, and nothing in this repo can
answer it. templates/README.md says so in as many words.

`make clean` is not optional. Apple ships GNU Make 3.81, which compares
mtimes in whole seconds, so an edit-build-restore-build cycle inside one
tick can skip the rebuild and run a stale binary -- the same trap
scripts/mutate.py documents at length.
"""
import pathlib
import re
import subprocess
import sys

REPO = pathlib.Path(__file__).resolve().parent.parent

# (template, constant, [values]). The ladders deliberately run past both
# edges of what works, because a sweep that only tries sensible values
# finds no edges at all.
SWEEPS = [
    ("pointer-shooter", "TARGET_SPEED_BASE",
     ["0.0f", "0.2f", "1.1f", "4.0f", "12.0f"]),
    ("pointer-shooter", "SHOT_COOLDOWN_FRAMES", ["0", "1", "8", "30", "120"]),
    ("pointer-shooter", "TARGET_SIZE_BASE",
     ["8.0f", "26.0f", "64.0f", "120.0f", "300.0f"]),
    ("pointer-shooter", "SPAWN_FRAMES_BASE", ["1", "22", "75", "200", "600"]),
    ("pointer-shooter", "WAVE_COUNT", ["1", "5", "20", "25", "40"]),

    # These three are coupled to the hand-authored geometry in levels.h
    # through MAX_CLIMB_TILES and MAX_GAP_TILES, so the ladders sit on the
    # computed edges of the two-tile / three-tile contract rather than
    # wandering -- the point is to confirm where it actually breaks.
    ("platformer", "GRAVITY",
     ["0.46f", "0.48f", "0.55f", "0.63f", "0.65f", "1.6f"]),
    ("platformer", "JUMP_VELOCITY",
     ["8.4f", "8.8f", "9.0f", "9.5f", "10.2f", "10.3f"]),
    ("platformer", "RUN_SPEED",
     ["2.7f", "2.8f", "3.2f", "3.7f", "3.8f", "20.0f"]),
    ("platformer", "AIR_CONTROL", ["0.0f", "0.3f", "0.85f", "1.0f", "2.0f"]),
    ("platformer", "COYOTE_FRAMES", ["0", "3", "6", "30", "120"]),

    ("top-down", "RUN_SPEED", ["0.5f", "1.2f", "3.4f", "8.0f", "20.0f"]),
    ("top-down", "ENEMY_SPEED_PER_STAGE",
     ["0.0f", "0.05f", "0.11f", "0.2f", "0.4f"]),
    ("top-down", "SPAWN_CLEARANCE",
     ["0.0f", "40.0f", "96.0f", "200.0f", "400.0f"]),
    ("top-down", "PICKUP_SPAWN_FRAMES", ["1", "30", "70", "200", "600"]),
    ("top-down", "STICK_DEADZONE",
     ["0.0f", "0.1f", "0.25f", "0.55f", "0.95f"]),
]


def config_path(template, name):
    """Whichever header actually defines `name` for this template.

    Prompt 46 split templates/<t>/source/config.h in two: the constants that
    change when the screen does stayed, and the 56 that do not -- the title,
    the counts, the ratios, the scores and every colour -- moved to a
    theme.h the console trees share. Two of the five top-down sweeps went
    with them, PICKUP_SPAWN_FRAMES and STICK_DEADZONE.

    Resolved per CONSTANT rather than per template, so adding a sweep does
    not require knowing which half its constant lives in. A name in neither
    file is a hard stop: set_constant would otherwise raise "matched 0
    definitions", which is the same outcome with a worse explanation.
    """
    source = REPO / "templates" / template / "source"
    for header in ("config.h", "theme.h"):
        path = source / header
        if path.exists() and re.search(
                r"^#define[ \t]+" + re.escape(name) + r"[ \t]", path.read_text(), re.M):
            return path
    raise SystemExit(
        f"{name}: not defined in {source}/config.h or {source}/theme.h -- "
        "nothing to sweep")


def set_constant(text, name, value):
    """Rewrites `#define NAME <anything>` and returns the new text.

    Anchored to the line start and the exact name, so SPAWN_FRAMES_BASE
    cannot be hit when SPAWN_FRAMES_MIN was asked for.
    """
    pattern = re.compile(r"^(#define[ \t]+" + re.escape(name) + r"[ \t]+).*$",
                         re.M)
    new_text, count = pattern.subn(lambda m: m.group(1) + value, text)
    if count != 1:
        raise SystemExit(
            f"{name}: matched {count} definitions, need exactly 1")
    return new_text


def run_suite():
    subprocess.run(["make", "clean"], cwd=REPO, capture_output=True)
    return subprocess.run(["make", "test"], cwd=REPO, capture_output=True,
                          text=True)


def first_failure(result):
    """The first failing assertion, as the suite printed it."""
    lines = result.stdout.splitlines()
    for i, line in enumerate(lines):
        if line.strip().startswith("FAIL "):
            where = line.strip()[5:].strip()
            # CHECK_MSG puts its explanation on the following line.
            note = ""
            if i + 1 < len(lines) and lines[i + 1].strip().startswith("("):
                note = " " + lines[i + 1].strip()
            return where + note
        if "error:" in line:
            return "BUILD FAILED: " + line.strip()
    for line in result.stderr.splitlines():
        if "error:" in line or "Error" in line:
            return "BUILD FAILED: " + line.strip()
    return "failed with no assertion named"


def main():
    only = sys.argv[1] if len(sys.argv) > 1 else None
    sweeps = [s for s in SWEEPS if only is None or s[0] == only]

    if not sweeps:
        sys.exit(f"no sweeps for {only!r}; "
                 f"templates: {sorted({s[0] for s in SWEEPS})}")

    broke = 0
    for template, name, values in sweeps:
        path = config_path(template, name)
        original = path.read_text()
        default = re.search(r"^#define[ \t]+" + re.escape(name) + r"[ \t]+(.*)$",
                            original, re.M)
        print(f"\n{template} / {name}   (default {default.group(1).strip()})")

        for value in values:
            path.write_text(set_constant(original, name, value))
            try:
                result = run_suite()
            finally:
                path.write_text(original)

            if result.returncode == 0:
                print(f"  {value:>10}  coherent")
            else:
                broke += 1
                print(f"  {value:>10}  BREAKS: {first_failure(result)[:120]}")

    print(f"\n{len(sweeps)} constants swept, {broke} values broke something")

    # A sweep where nothing ever breaks has found no edges, which means the
    # ladders are too timid to be evidence for anything.
    if broke == 0:
        sys.exit("no value broke anything -- the ladders are not reaching "
                 "the edges, so this run is not evidence")

    final = run_suite()
    print("suite green again after restore" if final.returncode == 0
          else "SUITE STILL RED AFTER RESTORE")
    return 0 if final.returncode == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
