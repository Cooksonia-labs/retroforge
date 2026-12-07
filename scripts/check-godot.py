#!/usr/bin/env python3
"""check-godot.py -- is this directory a playable Godot web export?

    python3 scripts/check-godot.py dist/<game>/godot

A byte oracle in the spirit of check-dol.py and check-gba.py: `godot
--export-release` can exit 0 having written an index.html whose engine or game
data is missing or truncated, and a browser then shows a blank canvas with the
error only in its console. So the files are read, not trusted:

  - index.html exists and names the engine loader (index.js);
  - index.js exists and is non-trivial;
  - index.wasm starts with the WebAssembly magic \\0asm and version 1;
  - index.pck starts with Godot's pack magic GDPC;
  - the page was exported with threads OFF (Godot's shell writes
    `GODOT_THREADS_ENABLED = true` for a threaded build, which would need
    cross-origin isolation headers the server does not send).

Exit 0 when every check passes, 1 with one line per failure otherwise.
"""
import re
import sys
from pathlib import Path


def check(directory: Path) -> list:
    problems = []
    html = directory / "index.html"
    if not html.is_file():
        return [f"{html}: missing -- the export wrote no page"]
    page = html.read_text(encoding="utf-8", errors="replace")
    if "index.js" not in page:
        problems.append(f"{html}: does not load index.js -- not a Godot web shell")
    if "$GODOT_" in page:
        problems.append(f"{html}: still holds a $GODOT_ placeholder -- the shell was never filled in")

    loader = directory / "index.js"
    if not loader.is_file() or loader.stat().st_size < 10_000:
        problems.append(f"{loader}: missing or too small to be the engine loader")

    wasm = directory / "index.wasm"
    if not wasm.is_file():
        problems.append(f"{wasm}: missing -- there is no engine")
    else:
        head = wasm.read_bytes()[:8]
        if head[:4] != b"\0asm" or head[4:8] != b"\x01\x00\x00\x00":
            problems.append(f"{wasm}: not a WebAssembly module (magic {head[:8]!r})")

    pck = directory / "index.pck"
    if not pck.is_file():
        problems.append(f"{pck}: missing -- there is no game data")
    elif pck.read_bytes()[:4] != b"GDPC":
        problems.append(f"{pck}: not a Godot pack (expected GDPC magic)")

    if re.search(r"GODOT_THREADS_ENABLED\s*=\s*true", page):
        problems.append(f"{html}: is a threaded export -- export with thread support off")
    return problems


def main() -> int:
    if len(sys.argv) != 2:
        print("usage: check-godot.py <dist/<game>/godot>", file=sys.stderr)
        return 2
    directory = Path(sys.argv[1])
    problems = check(directory)
    for problem in problems:
        print(f"check-godot.py: {problem}")
    if problems:
        return 1
    print(f"check-godot.py: OK -- {directory} is a playable web export")
    return 0


if __name__ == "__main__":
    sys.exit(main())
