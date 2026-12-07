#!/usr/bin/env python3
"""check-godot-desktop.py -- are these real desktop builds of a Godot game?

    python3 scripts/check-godot-desktop.py dist/<game>/desktop

The desktop twin of check-godot.py. `godot --export-release` writes the
engine for each platform and EMBEDS the game in it; an export whose template
was missing or whose pack failed to embed still produces a file of plausible
size, and the player finds out by double-clicking it. So each file is read:

  linux/<name>.x86_64   an x86-64 ELF executable
  windows/<name>.exe    an x86-64 PE executable
  macos/<name>.zip      a zip holding <App>.app/Contents/{Info.plist,
                        MacOS/<binary>, Resources/<App>.pck}

and for the first two the game itself is found inside: Godot appends the pack
and ends the file with an 8-byte little-endian pack size and the magic GDPC,
and the pack it points at must itself begin with GDPC. For the Mac the pack is
a separate file in the bundle and must begin with GDPC.

A platform directory that is absent is skipped -- a template may export only
some platforms -- but at least one must be present. Exit 0 when every present
build passes, 1 with one line per failure, 2 on bad usage.
"""
import struct
import sys
import zipfile
from pathlib import Path

ELF_MAGIC = b"\x7fELF"
ELF_X86_64 = 0x3E
PE_AMD64 = 0x8664
PACK_MAGIC = b"GDPC"
MIN_ENGINE_BYTES = 1_000_000


def embedded_pack(blob: bytes) -> str:
    """'' when the trailing GDPC footer points at a GDPC pack, else why not."""
    if len(blob) < 16 or blob[-4:] != PACK_MAGIC:
        return "has no embedded game (no GDPC footer at the end)"
    size = struct.unpack("<Q", blob[-12:-4])[0]
    start = len(blob) - 12 - size
    if size <= 0 or start < 0:
        return f"has a GDPC footer whose pack size ({size}) does not fit the file"
    if blob[start:start + 4] != PACK_MAGIC:
        return "has a GDPC footer that does not point at a Godot pack"
    return ""


def check_linux(path: Path) -> list:
    blob = path.read_bytes()
    problems = []
    if blob[:4] != ELF_MAGIC:
        return [f"{path}: not an ELF executable"]
    if blob[4] != 2 or struct.unpack("<H", blob[18:20])[0] != ELF_X86_64:
        problems.append(f"{path}: not a 64-bit x86-64 ELF")
    if len(blob) < MIN_ENGINE_BYTES:
        problems.append(f"{path}: {len(blob)} bytes is too small to be the engine")
    why = embedded_pack(blob)
    if why:
        problems.append(f"{path}: {why}")
    return problems


def check_windows(path: Path) -> list:
    blob = path.read_bytes()
    if blob[:2] != b"MZ" or len(blob) < 0x40:
        return [f"{path}: not a Windows executable (no MZ header)"]
    problems = []
    pe = struct.unpack("<I", blob[0x3C:0x40])[0]
    if blob[pe:pe + 4] != b"PE\0\0":
        problems.append(f"{path}: MZ header does not lead to a PE header")
    elif struct.unpack("<H", blob[pe + 4:pe + 6])[0] != PE_AMD64:
        problems.append(f"{path}: not an x86-64 (AMD64) executable")
    if len(blob) < MIN_ENGINE_BYTES:
        problems.append(f"{path}: {len(blob)} bytes is too small to be the engine")
    why = embedded_pack(blob)
    if why:
        problems.append(f"{path}: {why}")
    return problems


def check_macos(path: Path) -> list:
    try:
        archive = zipfile.ZipFile(path)
    except zipfile.BadZipFile:
        return [f"{path}: not a zip archive"]
    names = archive.namelist()
    apps = sorted({n.split("/")[0] for n in names if n.split("/")[0].endswith(".app")})
    if len(apps) != 1:
        return [f"{path}: expected one .app bundle, found {len(apps)}"]
    app = apps[0]
    problems = []
    if f"{app}/Contents/Info.plist" not in names:
        problems.append(f"{path}: {app} has no Contents/Info.plist")
    binaries = [n for n in names if n.startswith(f"{app}/Contents/MacOS/") and not n.endswith("/")]
    if not binaries:
        problems.append(f"{path}: {app} has no executable in Contents/MacOS")
    packs = [n for n in names if n.startswith(f"{app}/Contents/Resources/") and n.endswith(".pck")]
    if not packs:
        problems.append(f"{path}: {app} has no game pack in Contents/Resources")
    elif archive.read(packs[0])[:4] != PACK_MAGIC:
        problems.append(f"{path}: {packs[0]} is not a Godot pack")
    return problems


CHECKS = (("linux", "*.x86_64", check_linux), ("windows", "*.exe", check_windows), ("macos", "*.zip", check_macos))


def check(directory: Path) -> list:
    problems = []
    found = 0
    for platform, pattern, fn in CHECKS:
        folder = directory / platform
        if not folder.is_dir():
            continue
        files = sorted(folder.glob(pattern))
        if not files:
            problems.append(f"{folder}: no {pattern} build in it")
            continue
        found += 1
        for f in files:
            problems.extend(fn(f))
    if found == 0 and not problems:
        problems.append(f"{directory}: no linux/, windows/ or macos/ build found")
    return problems


def main() -> int:
    if len(sys.argv) != 2:
        print("usage: check-godot-desktop.py <dist/<game>/desktop>", file=sys.stderr)
        return 2
    directory = Path(sys.argv[1])
    problems = check(directory)
    for problem in problems:
        print(f"check-godot-desktop.py: {problem}")
    if problems:
        return 1
    print(f"check-godot-desktop.py: OK -- {directory} holds working desktop builds")
    return 0


if __name__ == "__main__":
    sys.exit(main())
