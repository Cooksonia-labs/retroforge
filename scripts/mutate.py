#!/usr/bin/env python3
"""Mutation harness: break the code on purpose, prove the tests notice.

    python3 scripts/mutate.py mutations.json

A green suite is not evidence that it guards anything. This applies one
deliberate breakage at a time, runs `make test`, and reports whether the
suite caught it -- then restores the file whatever happened.

The input is a JSON list of
{"label": ..., "file": ..., "find": ..., "replace": ...}. `find` must appear
EXACTLY once in the file or the mutation is reported as SETUP-FAIL: a
find-string that silently matched nothing would be indistinguishable from a
mutation the suite failed to catch, which is the one result that must never
be ambiguous.

NOT forge/mutations.json. That file is the game-twist list the "Surprise me"
button draws from -- a different thing that happens to share the word. Feeding
it here is a SETUP-FAIL on every row, since it has no `file`/`find` keys.

A SURVIVED line is not automatically a bad test. Ask why first -- the
mutation may be semantically equivalent, the guarantee may live at another
layer, or the host may be unable to reach the behaviour at all (a 32-bit
target width, for instance). Record the reason; do not quietly delete the
mutation.
"""
import json
import pathlib
import subprocess
import sys

# Derived, not hardcoded. This was an absolute path to one checkout, which
# meant running it from any other -- a worktree, a second clone -- mutated and
# tested THAT tree and printed a tally about code the caller was not looking
# at. The tally is the evidence a CHANGELOG entry quotes, so a tally about the
# wrong tree is worse than no tally. scripts/config-sweep.py already does it
# this way.
REPO = pathlib.Path(__file__).resolve().parent.parent


def run_tests():
    """Force a full rebuild, then run.

    `make clean` is not paranoia. Apple ships GNU Make 3.81, and a
    mutate -> build -> restore -> build cycle completes inside one mtime
    tick, so the second build can skip recompiling and the suite then runs
    the PREVIOUS mutation's binary. The symptom is a tally that looks
    perfect while every mutation after the first reports the same failing
    assertion -- which is exactly what happened before this was added.
    """
    subprocess.run(["make", "clean"], cwd=REPO, capture_output=True)
    return subprocess.run(
        ["make", "test"], cwd=REPO, capture_output=True, text=True
    )


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: mutate.py <mutations-json>")
    mutations = json.loads(pathlib.Path(sys.argv[1]).read_text())
    caught = survived = setup_fail = 0

    for m in mutations:
        path = REPO / m["file"]
        original = path.read_text()
        count = original.count(m["find"])

        if count != 1:
            print(f"  SETUP-FAIL  {m['label']}  (find matched {count}x)")
            setup_fail += 1
            continue

        path.write_text(original.replace(m["find"], m["replace"]))
        try:
            result = run_tests()
        finally:
            path.write_text(original)

        if result.returncode == 0:
            print(f"  SURVIVED    {m['label']}")
            survived += 1
        else:
            first = next(
                (
                    line.strip()
                    for line in result.stdout.splitlines()
                    if line.strip().startswith("FAIL")
                ),
                "(build failed)",
            )
            print(f"  caught      {m['label']}")
            print(f"              {first[:100]}")
            caught += 1

    print()
    print(
        f"caught: {caught}   survived: {survived}   setup-fail: {setup_fail}"
    )
    green = run_tests().returncode == 0
    print("suite green again after restore" if green else "SUITE STILL RED")
    sys.exit(0 if (survived == 0 and setup_fail == 0 and green) else 1)


if __name__ == "__main__":
    main()
