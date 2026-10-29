#!/usr/bin/env python3
"""
check-psx.py <game>.cue [...]

Validates a PlayStation 1 disc image the way scripts/check-dol.py validates a
Wii/GameCube executable: by PARSING it, not by trusting that the build exited 0.

A build exits 0 just as happily having produced a .cue that names a .bin that
is not there, an ISO with no SYSTEM.CNF, a SYSTEM.CNF pointing at a file the
disc does not contain, or a "PS-EXE" that is 2048 bytes of header and nothing
else. Every one of those is a disc an emulator refuses, and none of them is
visible in a build log.

WHAT IS CHECKED, and why each one is here:

  the .cue       parses, has one FILE line, and that file exists beside it.
                 build.sh renames the pair as it copies them out of build/,
                 and a stale FILE reference is exactly the breakage that
                 rename can cause.
  the .bin       is a multiple of its own sector size. MODE2/2352 is what
                 mkpsxiso writes; a truncated image usually still mounts and
                 fails somewhere later.
  ISO 9660       the volume descriptor is at sector 16, and its identifier is
                 the five bytes "CD001". This is the cheapest possible "is
                 this actually a disc".
  SYSTEM.CNF     exists in the root directory, and its BOOT= line names a
                 file that exists on the disc. A PS1 boots what SYSTEM.CNF
                 says and nothing else, so a BOOT= typo is a disc that spins
                 and stops.
  PS-EXE         the booted file starts with the 8-byte magic, and its entry
                 point and load address are inside the console's RAM window.

WHAT IS NOT CHECKED, said plainly: whether the game RUNS. That needs an
emulator and a BIOS -- see the PS1 notes in docs/ARCHITECTURE.md. This script
is the same kind of evidence check-dol.py is: necessary, not sufficient.

THE MAGIC BYTES WERE READ OFF A REAL ARTIFACT, not copied from a reference.
Two sources disagreed -- one gives "PS-X EXE", another "PS-x\\0\\0\\0\\0" -- and
the file PSn00bSDK's own elf2x produces begins:

    50 53 2d 58 20 45 58 45   >PS-X EXE<

so that is what is asserted. If a future SDK writes the other spelling this
check fails loudly, which is the correct outcome for a changed format.
"""

import struct
import sys

# ISO 9660: the primary volume descriptor lives at logical sector 16, and byte
# 1 of it begins the five-character standard identifier.
ISO_SECTOR_SIZE = 2048
PVD_SECTOR = 16
ISO_MAGIC = b"CD001"

# MODE2/2352 is a "raw" CD sector: 2352 bytes on the disc carrying 2048 bytes
# of user data after a 24-byte header. mkpsxiso writes this by default and the
# .cue says so.
RAW_SECTOR_SIZE = 2352
MODE2_DATA_OFFSET = 24

PSEXE_MAGIC = b"PS-X EXE"
PSEXE_HEADER_SIZE = 0x800

# The PS1 has 2 MB of RAM, mirrored into the cached region at 0x80000000. Every
# retail and homebrew executable loads somewhere in 0x80010000..0x801fffff --
# below that is the BIOS's own scratch, above it is nothing.
RAM_LOW = 0x80010000
RAM_HIGH = 0x801FFFFF


def fail(errs, message):
    errs.append(message)


def read_sector(data, sector, raw):
    """One sector's 2048 bytes of user data, from a raw or cooked image."""
    if raw:
        start = sector * RAW_SECTOR_SIZE + MODE2_DATA_OFFSET
    else:
        start = sector * ISO_SECTOR_SIZE
    return data[start:start + ISO_SECTOR_SIZE]


def parse_cue(path, errs):
    """The FILE the cue names, and the sector size its TRACK implies."""
    try:
        text = path.read_text(errors="replace") if hasattr(path, "read_text") else None
    except OSError as cause:
        fail(errs, f"cannot read {path}: {cause}")
        return None, None
    if text is None:
        return None, None

    name = None
    raw = None
    for line in text.splitlines():
        stripped = line.strip()
        if stripped.upper().startswith("FILE "):
            # FILE "whatever.bin" BINARY -- the quoted form is what mkpsxiso
            # writes. Parsed rather than split on spaces, because a filename
            # may contain them.
            if '"' in stripped:
                name = stripped.split('"')[1]
            else:
                parts = stripped.split()
                name = parts[1] if len(parts) > 1 else None
        elif stripped.upper().startswith("TRACK "):
            upper = stripped.upper()
            if "MODE2/2352" in upper or "MODE1/2352" in upper or "AUDIO" in upper:
                raw = True
            elif "MODE1/2048" in upper or "MODE2/2336" in upper:
                raw = False

    if name is None:
        fail(errs, "the cue sheet has no FILE line, so it names no disc image")
    if raw is None:
        fail(errs, "the cue sheet has no recognised TRACK mode")
    return name, raw


def find_in_root(data, raw, wanted, errs):
    """
    Look up one name in the root directory.

    Deliberately a flat root-only search rather than a general ISO 9660 walk:
    SYSTEM.CNF and the boot executable are both required to be in the root, so
    a recursive reader would be code with no caller. Returns (extent, size) in
    sectors/bytes, or None.
    """
    pvd = read_sector(data, PVD_SECTOR, raw)
    if len(pvd) < ISO_SECTOR_SIZE:
        fail(errs, "the image is too short to hold a volume descriptor at sector 16")
        return None
    if pvd[1:6] != ISO_MAGIC:
        fail(errs, f"sector 16 is not an ISO 9660 descriptor "
                   f"(identifier is {pvd[1:6]!r}, expected {ISO_MAGIC!r})")
        return None

    # The root directory record sits at offset 156 of the PVD; its extent and
    # data length are little-endian at +2 and +10 within the record.
    root = pvd[156:156 + 34]
    extent = struct.unpack_from("<I", root, 2)[0]
    length = struct.unpack_from("<I", root, 10)[0]

    sectors = max(1, (length + ISO_SECTOR_SIZE - 1) // ISO_SECTOR_SIZE)
    entries = b"".join(read_sector(data, extent + i, raw) for i in range(sectors))

    pos = 0
    while pos < len(entries):
        rec_len = entries[pos]
        if rec_len == 0:
            # Padding to the end of the sector; skip to the next one.
            pos = ((pos // ISO_SECTOR_SIZE) + 1) * ISO_SECTOR_SIZE
            continue
        rec = entries[pos:pos + rec_len]
        if len(rec) < 33:
            break
        name_len = rec[32]
        name = rec[33:33 + name_len].decode("ascii", "replace")
        # Names carry a ";1" version suffix on a PS1 disc.
        bare = name.split(";")[0].upper()
        if bare == wanted.upper():
            return (struct.unpack_from("<I", rec, 2)[0],
                    struct.unpack_from("<I", rec, 10)[0])
        pos += rec_len
    return None


def check_image(cue_path, errs):
    from pathlib import Path

    cue = Path(cue_path)
    if not cue.is_file():
        fail(errs, f"no such cue sheet: {cue_path}")
        return

    bin_name, raw = parse_cue(cue, errs)
    if bin_name is None or raw is None:
        return

    image = cue.parent / bin_name
    if not image.is_file():
        fail(errs, f"the cue names {bin_name!r}, which is not beside it "
                   f"-- a rename that did not rewrite the FILE line looks exactly like this")
        return

    data = image.read_bytes()
    sector_size = RAW_SECTOR_SIZE if raw else ISO_SECTOR_SIZE
    if len(data) == 0:
        fail(errs, f"{bin_name} is empty")
        return
    if len(data) % sector_size != 0:
        fail(errs, f"{bin_name} is {len(data)} bytes, not a whole number of "
                   f"{sector_size}-byte sectors -- the image is truncated")

    found = find_in_root(data, raw, "SYSTEM.CNF", errs)
    if found is None:
        if not errs:
            fail(errs, "there is no SYSTEM.CNF in the disc root, so the console "
                       "has nothing telling it what to boot")
        return

    extent, length = found
    sectors = max(1, (length + ISO_SECTOR_SIZE - 1) // ISO_SECTOR_SIZE)
    cnf = b"".join(read_sector(data, extent + i, raw)
                   for i in range(sectors))[:length]
    cnf_text = cnf.decode("ascii", "replace")

    boot = None
    for line in cnf_text.replace("\r", "\n").splitlines():
        if line.strip().upper().startswith("BOOT"):
            # BOOT=cdrom:\FOO.EXE;1 -- take the last path component.
            value = line.split("=", 1)[1].strip() if "=" in line else ""
            boot = value.replace("/", "\\").split("\\")[-1].split(";")[0]
    if not boot:
        fail(errs, f"SYSTEM.CNF has no BOOT= line; it reads: {cnf_text.strip()!r}")
        return

    exe = find_in_root(data, raw, boot, errs)
    if exe is None:
        fail(errs, f"SYSTEM.CNF boots {boot!r}, which is not in the disc root")
        return

    exe_extent, exe_len = exe
    if exe_len < PSEXE_HEADER_SIZE:
        fail(errs, f"{boot} is {exe_len} bytes; the PS-EXE header alone is "
                   f"{PSEXE_HEADER_SIZE}")
        return

    header = read_sector(data, exe_extent, raw)
    if header[0:8] != PSEXE_MAGIC:
        fail(errs, f"{boot} does not start with {PSEXE_MAGIC!r} "
                   f"(it starts with {header[0:8]!r})")
        return

    pc = struct.unpack_from("<I", header, 0x10)[0]
    load = struct.unpack_from("<I", header, 0x18)[0]
    text_size = struct.unpack_from("<I", header, 0x1C)[0]

    if not RAM_LOW <= pc <= RAM_HIGH:
        fail(errs, f"{boot} entry point 0x{pc:08X} is outside the console's "
                   f"RAM window 0x{RAM_LOW:08X}..0x{RAM_HIGH:08X}")
    if not RAM_LOW <= load <= RAM_HIGH:
        fail(errs, f"{boot} load address 0x{load:08X} is outside the console's "
                   f"RAM window 0x{RAM_LOW:08X}..0x{RAM_HIGH:08X}")
    if text_size == 0:
        fail(errs, f"{boot} declares a text size of zero -- it contains no code")
    if text_size + PSEXE_HEADER_SIZE > exe_len:
        fail(errs, f"{boot} declares {text_size} bytes of code but the file "
                   f"holds only {exe_len - PSEXE_HEADER_SIZE}")

    if not errs:
        print(f"PSX check OK: {cue.name} -> {bin_name} "
              f"({len(data)} bytes, {len(data) // sector_size} sectors), "
              f"boots {boot}, entry 0x{pc:08X}, load 0x{load:08X}, "
              f"{text_size} bytes of code")


def main(argv):
    if len(argv) < 2:
        print("usage: check-psx.py <game>.cue [...]", file=sys.stderr)
        return 2

    status = 0
    for path in argv[1:]:
        errs = []
        try:
            check_image(path, errs)
        except Exception as cause:  # noqa: BLE001 - a crash here is a failure too
            errs.append(f"could not read {path}: {cause!r}")
        if errs:
            # Every path is checked before the status is decided, so one bad
            # image does not hide the next one's problems.
            print(f"PSX check FAILED: {path}", file=sys.stderr)
            for err in errs:
                print(f"  - {err}", file=sys.stderr)
            status = 1
    return status


if __name__ == "__main__":
    sys.exit(main(sys.argv))
