#!/usr/bin/env bash
#
# check-cdn-pins.sh -- no third-party asset loads unpinned.
#
# WHY A NEW GATE RATHER THAN AN EXISTING ONE. Until Prompt 47 this repo loaded
# exactly one external asset -- the Google Fonts stylesheet -- and nothing in
# public/ carried an `integrity` attribute at all. Prompt 47 adds five
# highlight.js scripts from cdnjs, which is a real supply-chain surface: a
# compromised or silently-updated bundle executes on a page that shows
# somebody else's source code.
#
# Nothing already here could see them. test/public/no-html-sinks.test.js scans
# public/*.js and STRIPS STRING LITERALS before it looks, so a URL is invisible
# to it by design; it also never opens an .html file. check-doc-references.sh
# resolves repo paths, not remote ones. So an unpinned cdnjs tag would have
# passed every check in the repository.
#
# THE RULE, NOT THE DEFECT:
#
#   1. Any external src/href on a KNOWN CDN HOST must carry `integrity=`.
#   2. It must also carry `crossorigin=`. An `integrity` without it is
#      SILENTLY NOT ENFORCED on a cross-origin fetch -- the attribute is
#      present, the reviewer is satisfied, and nothing is checked. This is the
#      failure worth having a script for, because it is invisible by
#      inspection.
#   3. The URL must name an exact version, never `latest` or a bare major.
#
# WHAT IT DELIBERATELY DOES NOT DO: ban external assets outright, or demand a
# pin on the Google Fonts stylesheet. Fonts are a `<link rel=stylesheet>` whose
# URL is a CSS file generated per user-agent -- its bytes legitimately differ
# between browsers, so a hash cannot be computed for it. Pretending otherwise
# would mean a gate that must be disabled, and a disabled gate is worse than a
# narrow one. The host allowlist is what keeps that exemption honest: adding a
# new CDN is a deliberate edit to this file.
#
# IT PRINTS THE COUNT IT CHECKED, because a version of this whose regex matched
# nothing would otherwise exit 0 and read as "everything is pinned" -- so the
# tally is what a reader checks the gate itself against.
#
# BUT THE COUNT IS REPORTED, NOT ENFORCED, and the distinction is written here
# because the first draft of this comment claimed otherwise: it said a tally of
# zero "is the failure this reports", which it is not. A page that LOST its
# script tags scans clean here, because nothing unpinned is loading. That
# direction -- the grammars must be present at all -- is asserted in
# test/public/source-view.test.js, which reads game.html and fails if any of
# the five is missing. Two checks, one each way; neither pretends to be both.
#
# Shown to bite, by mutation, rather than assumed: dropping `crossorigin`,
# dropping `integrity`, swapping the version for `latest` and replacing the
# digest with `md5-` each exit 1 and name the asset.
#
# Comments are stripped before scanning. The first thing this script's own
# subject matter does is appear inside an HTML comment explaining it:
# game.html's header discusses `crossorigin="anonymous"` in prose, and a
# scanner that cannot tell markup from a comment would count that paragraph as
# a tag -- the mistake no-html-sinks.test.js already made once and wrote down.

set -euo pipefail

cd "$(dirname "$0")/.."

# THE WHOLE SCAN IS ONE PYTHON PROGRAM, driven from here rather than written in
# bash, and that is a measured choice: the first version put a `python3 -
# <<PY` heredoc inside a `$( ... )` command substitution to collect the tags,
# and macOS's bash 3.2 cannot parse that -- "unexpected EOF while looking for
# matching `)'", with the error reported at a line the problem is not on.
# Parsing multi-line HTML tags with grep and `while read` was the thing that
# wanted the substitution; doing it where the parsing happens removes the
# need. The heredoc below is at the top level, which bash 3.2 handles fine.
python3 - <<'PY'
import re
import sys
from pathlib import Path

# Hosts whose bytes are fixed for a given URL, so a hash is meaningful.
# fonts.googleapis.com is NOT here, and the header says why.
PINNABLE = re.compile(
    r"https?://(?:cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net|unpkg\.com"
    r"|code\.jquery\.com|ajax\.googleapis\.com)[^\"']*"
)
TAG = re.compile(r"<(?:script|link)\b[^>]*>", re.I)
DIGEST = re.compile(r"integrity=\"sha(?:256|384|512)-[A-Za-z0-9+/=]+\"")
EXACT_VERSION = re.compile(r"/[0-9]+\.[0-9]+\.[0-9]+/")
MOVING = re.compile(r"/(?:latest|master|main)/")

problems = []
checked = 0

# A FLOOR PER PAGE, NOT A ZERO CHECK, and the difference is the whole reason
# this exists. The tally below was printed and not enforced -- the closing
# comment said so outright -- and that is weaker than it reads.
#
# Measured, not argued: deleting studio.html's three CodeMirror tags takes the
# tally from 8 to 5 and still exits 0 with "all version- and hash-pinned". So
# a bare `checked == 0` guard is no use either; five is not zero. The Studio
# can lose its editor entirely, fall through to the plain <textarea> in
# public/studio-editor.js, and every check in this repo stays green.
#
# What makes that invisible rather than merely untested: `git grep -i
# codemirror -- test/` returns NOTHING, so studio.html's tags are asserted
# nowhere else, and the editor's absence is a deliberate graceful degradation
# rather than an error. game.html's five are at least also covered by
# test/public/source-view.test.js.
#
# Hard-coded counts, the same shape as check-build-mounts.sh's
# `if [[ "$checks" -lt 12 ]]`: losing an asset fails, and adding one is a
# deliberate edit to this line rather than a silent drift.
EXPECTED = {
    "public/game.html": 5,    # highlight.js core + c, makefile, xml, markdown
    "public/studio.html": 3,  # CodeMirror css + core + mode/clike
}
found = {}

pages = sorted(Path("public").glob("*.html"))

for page in pages:
    source = page.read_text(encoding="utf-8")
    # HTML comments first. game.html's own header discusses integrity and
    # crossorigin in prose, and that paragraph is not a tag -- the mistake
    # no-html-sinks.test.js already made once and wrote down.
    source = re.sub(r"<!--.*?-->", " ", source, flags=re.S)

    for match in TAG.finditer(source):
        tag = " ".join(match.group(0).split())
        url = PINNABLE.search(tag)
        if not url:
            continue
        checked += 1
        found[str(page)] = found.get(str(page), 0) + 1
        where = f"{page}: {url.group(0)}"

        if "integrity=" not in tag:
            problems.append(f"{where} has NO integrity= -- a CDN bundle executes unverified")
        elif "crossorigin=" not in tag:
            # The failure worth having a script for, because it is invisible
            # by inspection: SRI is silently NOT enforced without it.
            problems.append(
                f"{where} has integrity= but NO crossorigin= -- SRI is silently not enforced"
            )
        elif not DIGEST.search(tag):
            problems.append(f"{where} has an integrity= that is not a sha256/384/512 digest")
        elif not EXACT_VERSION.search(url.group(0)):
            problems.append(f"{where} is not pinned to an exact version (no /N.N.N/ in the path)")
        elif MOVING.search(url.group(0)):
            problems.append(f"{where} uses a moving tag")

if not pages:
    sys.stderr.write("check-cdn-pins.sh: scanned NO html files -- the glob matched nothing\n")
    raise SystemExit(1)

# A tally that FELL is how you learn a page stopped loading what it was pinned
# for, and it is invisible to every check above: when nothing unpinned is
# loading, the scan is clean by construction.
for page, expected in sorted(EXPECTED.items()):
    if not Path(page).exists():
        problems.append(f"{page} is gone -- it carried {expected} pinned asset(s)")
    elif found.get(page, 0) < expected:
        problems.append(
            f"{page} carries {found.get(page, 0)} pinnable asset(s), expected at "
            f"least {expected} -- a tag was dropped, or its host left PINNABLE"
        )

if checked == 0:
    problems.append(
        f"scanned {len(pages)} page(s) and matched NO pinnable asset at all "
        "-- the tag regex or the host allowlist stopped matching"
    )

for problem in problems:
    sys.stderr.write(f"check-cdn-pins.sh: {problem}\n")

if problems:
    sys.stderr.write(
        f"check-cdn-pins.sh: {len(problems)} problem(s) across {checked} "
        f"pinnable asset(s) in {len(pages)} page(s)\n"
    )
    raise SystemExit(1)

# The tally is printed because a scan whose regex matched nothing would
# otherwise exit 0 and read as "everything is pinned".
print(
    f"check-cdn-pins.sh: {len(pages)} page(s), {checked} pinnable asset(s) "
    f"-- all version- and hash-pinned"
)
PY
