#!/usr/bin/env python3
"""Generate templates/SUPPORT.md -- which template builds for which console.

    python3 scripts/gen-support.py            # write the file
    python3 scripts/gen-support.py --check    # fail if the committed file drifted

WHY THIS IS GENERATED AND NOT WRITTEN BY HAND
---------------------------------------------
Prompt 46's picker greys unsupported template x console combinations with a
reason, "never fails late" -- so a creator learns before the twenty-minute
wait rather than after it. That means something has to hold the matrix, and a
hand-maintained matrix is a matrix that lies: templates/README.md already
carries build-derived prose (the config ranges, found by running
scripts/config-sweep.py) that nothing re-checks, and this file is the first
one in the repo that is gated against the tree it describes.

WHERE THE FACTS COME FROM, AND WHY THE SIGNAL IS LABELLED
---------------------------------------------------------
Two signals, and the file says which produced it:

  structural   a template is available on a console when that console's
               template TREE holds a directory of that name. Cheap, needs no
               Docker, and true by construction -- forge/prepare.js scaffolds
               a game by copying exactly that directory, so if it is absent
               there is nothing to copy and the forge cannot proceed.

  built        smoke.sh stage 5 compiles the matrix for real. That is the
               expensive confirmation, and it is what "CI keeps it true"
               means -- stage 4 runs --check on every push, and stage 5
               proves the structural claim by building it.

Generating from build results alone would make this file unproducible on a
machine without Docker, which is most machines most of the time. So the
structural signal writes it and the builds confirm it, the same split the
repo already uses between check-genesis.py and check-genesis-boot.sh.

THE LISTS ARE READ OUT OF forge/game-json.js RATHER THAN COPIED
---------------------------------------------------------------
TARGETS and TEMPLATE_ROOTS live there. This script extracts them from the
source instead of restating them, because a tenth console added to that file
and not to this one would produce a matrix missing a column with nothing
going red. The extraction FAILS LOUDLY if it finds nothing, which is the
silent-zero floor every guard in this repo carries -- an empty list would
otherwise render an empty table and report success.

AND IT MUST NOT LOOK LIKE THE CATALOG
-------------------------------------
forge/catalog.js finds the template catalog by SHAPE: the first table whose
header's first cell is EMPTY and whose remaining cells are all bold
lowercase slugs. `| | **wii** | **gc** |` matches that exactly. This table's
first header cell is therefore deliberately non-empty, so it can never be
parsed as a catalog even if somebody pastes it into a README.
"""

import argparse
import pathlib
import re
import sys

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
GAME_JSON = REPO_ROOT / "forge" / "game-json.js"
CATALOG_JS = REPO_ROOT / "forge" / "catalog.js"
OUT = REPO_ROOT / "templates" / "SUPPORT.md"

GENERATED_BY = "scripts/gen-support.py"


def fail(message):
    print(f"gen-support.py: {message}", file=sys.stderr)
    sys.exit(1)


def read_targets(source):
    """The nine consoles, in order, from game-json.js's TARGETS."""
    match = re.search(
        r"export const TARGETS\s*=\s*\[(.*?)\]", source, re.S)
    if not match:
        fail("could not find TARGETS in forge/game-json.js -- the extraction "
             "is broken, and an empty list would render an empty table")
    targets = re.findall(r"'([a-z0-9]+)'", match.group(1))
    if not targets:
        fail("TARGETS parsed to nothing in forge/game-json.js")
    return targets


def read_template_roots(source):
    """console -> template tree, from game-json.js's TEMPLATE_ROOTS."""
    match = re.search(
        r"const TEMPLATE_ROOTS\s*=\s*\{(.*?)\n\};", source, re.S)
    if not match:
        fail("could not find TEMPLATE_ROOTS in forge/game-json.js")
    roots = dict(re.findall(r"([a-z0-9]+)\s*:\s*'([a-z0-9-]+)'", match.group(1)))
    if not roots:
        fail("TEMPLATE_ROOTS parsed to nothing in forge/game-json.js")
    return roots


def read_studio_starters(source):
    """Directories under templates/ that are NOT forge templates."""
    match = re.search(
        r"export const STUDIO_STARTERS\s*=\s*\[(.*?)\]", source, re.S)
    if not match:
        fail("could not find STUDIO_STARTERS in forge/catalog.js")
    return re.findall(r"'([a-z0-9-]+)'", match.group(1))


def forgeable_templates(roots, starters):
    """Every template name that is a forge template somewhere.

    The DEFAULT tree is the authority on what templates exist at all --
    templates/ is where the catalog lives and where the three complete games
    are. Studio starters are excluded by name: `stealth-3d` is a directory
    there and deliberately not a forge template, because the matcher scores
    catalog prose against a prompt and "a stealth game about my cat" must not
    land a months-long 3D project.
    """
    default_tree = REPO_ROOT / roots["wii"]
    names = sorted(
        p.name for p in default_tree.iterdir()
        if p.is_dir() and p.name != "common" and p.name not in starters
    )
    if not names:
        fail(f"no template directories under {default_tree} -- the scan is broken")
    return names


def commas(items):
    """`a`, `b` and `c` -- an Oxford-free list, because this is prose."""
    quoted = [f"`{i}`" for i in items]
    if len(quoted) <= 1:
        return "".join(quoted)
    return f"{', '.join(quoted[:-1])} and {quoted[-1]}"


def matrix(templates, targets, roots):
    """(template, target) -> bool, from what is on disk."""
    cells = {}
    for template in templates:
        for target in targets:
            tree = roots.get(target)
            if tree is None:
                fail(f"console {target!r} has no entry in TEMPLATE_ROOTS")
            cells[(template, target)] = (REPO_ROOT / tree / template).is_dir()
    return cells


def render(templates, targets, roots, cells):
    everywhere = [t for t in templates
                  if all(cells[(t, c)] for c in targets)]
    partial = [t for t in templates if t not in everywhere]

    lines = [
        "# Which template builds for which console",
        "",
        f"**Generated by `{GENERATED_BY}` -- do not edit by hand.**",
        "`scripts/smoke.sh` stage 4 runs `--check` on every push, so an edit here",
        "is a failing gate rather than a document that quietly disagrees with the",
        "repository.",
        "",
        "A cell is `yes` when that console's template tree holds a directory of",
        "that name -- which is exactly what `forge/prepare.js` copies to scaffold a",
        "game, so an absent directory means there is nothing to copy and the forge",
        "cannot proceed. Signal: **structural**. `smoke.sh` stage 5 compiles this",
        "same matrix for real, which is the expensive confirmation of it.",
        "",
        "The picker reads this to grey unbuildable combinations *before* a forge",
        "starts, rather than failing twenty minutes in.",
        "",
    ]

    # The leading cell is non-empty on purpose -- see the module docstring.
    header = "| Template | " + " | ".join(f"`{t}`" for t in targets) + " |"
    rule = "|---" * (len(targets) + 1) + "|"
    lines += [header, rule]
    for template in templates:
        row = [f"`{template}`"]
        row += ["yes" if cells[(template, t)] else "--" for t in targets]
        lines.append("| " + " | ".join(row) + " |")
    lines.append("")

    if partial:
        lines += [
            "## Why some combinations are not available",
            "",
            "Each line below is the reason the picker shows, and it is a fact about",
            "the repository rather than a judgement: the template tree for that",
            "console holds no directory of that name, so there is nothing for",
            "`forge/prepare.js` to copy. `smoke.sh` states the background --",
            "the un-ported genre templates either need an aiming device those pads",
            "do not have, or simply have not been ported yet.",
            "",
        ]
        for template in partial:
            have = [t for t in targets if cells[(template, t)]]
            missing = [t for t in targets if not cells[(template, t)]]
            trees = sorted({roots[t] for t in missing})
            lines += [
                f"- **`{template}`** builds for {commas(have)}, and not for "
                f"{commas(missing)} -- {commas([f'{d}/' for d in trees])} "
                f"{'holds' if len(trees) == 1 else 'hold'} no `{template}/`.",
            ]
        lines.append("")

    if everywhere:
        lines += [
            f"**{commas(everywhere)}** "
            f"{'builds' if len(everywhere) == 1 else 'build'} for every console.",
            "",
        ]

    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true",
                        help="fail if the committed file differs from a regeneration")
    args = parser.parse_args()

    game_json = GAME_JSON.read_text()
    targets = read_targets(game_json)
    roots = read_template_roots(game_json)
    starters = read_studio_starters(CATALOG_JS.read_text())
    templates = forgeable_templates(roots, starters)
    cells = matrix(templates, targets, roots)
    rendered = render(templates, targets, roots, cells)

    if args.check:
        if not OUT.exists():
            fail(f"{OUT.relative_to(REPO_ROOT)} does not exist -- run "
                 f"`python3 {GENERATED_BY}` and commit it")
        current = OUT.read_text()
        if current != rendered:
            print(f"gen-support.py: {OUT.relative_to(REPO_ROOT)} is out of date.",
                  file=sys.stderr)
            print("The template trees and the committed matrix disagree. Run:",
                  file=sys.stderr)
            print(f"    python3 {GENERATED_BY}", file=sys.stderr)
            sys.exit(1)
        print(f"gen-support.py: {OUT.relative_to(REPO_ROOT)} matches the "
              f"{len(templates)} templates x {len(targets)} consoles on disk")
        return

    OUT.write_text(rendered)
    print(f"gen-support.py: wrote {OUT.relative_to(REPO_ROOT)} "
          f"({len(templates)} templates x {len(targets)} consoles)")


if __name__ == "__main__":
    main()
