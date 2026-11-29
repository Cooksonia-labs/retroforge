#!/usr/bin/env python3
"""Build a Dreamcast CD image from an already-built game.

    ./scripts/make-dreamcast-iso.py dist/demo-game [-o dist/demo-game.iso]

WHAT THIS PRODUCES, AND WHAT IT DOES NOT.

It writes a real ISO9660 filesystem holding `1ST_READ.BIN` and the game's
other files at the root -- the layout a Dreamcast expects. It does **not**
make the disc self-booting, because that needs an `IP.BIN` bootstrap carrying
Sega's licence text, and this repo does not generate Sega material. That rule
is stated on five surfaces and enforced by scripts/smoke.sh, which greps the
packaged README for `NOT INCLUDED: IP.BIN`; nothing here weakens it.

So: supply your own IP.BIN and the disc boots on a stock, unmodified console.
Without one the image is a data CD that a Dreamcast will not start from. That
is said plainly here, in the CLI, and on the page, rather than left for
somebody to discover with a coaster in their hand.

WHY THIS IS PYTHON AND NOT xorriso.

`xorriso`, `mkisofs` and `genisoimage` are all absent from this machine, and
adding one to toolchain/Dockerfile.dreamcast means another pass over an image
that takes an hour to build. ISO9660 for a handful of files at the root is a
few hundred lines of byte layout -- smaller than the diff that would add a
dependency -- and this repo already does exactly this kind of work in Python:
scripts/check-dreamcast.py descrambles a Dreamcast binary with the algorithm
transcribed from KallistiOS's scramble.c and verified against that C.

AND IT IS CHECKED AGAINST AN INDEPENDENT ORACLE rather than against itself.
test/scripts/dreamcast-iso.test.js mounts the result with the operating
system's own ISO9660 driver (`hdiutil attach`) and compares every file byte
for byte. A reader written by the same author as the writer proves only that
they agree; the OS's driver has never heard of this script.

LEVEL 1, DELIBERATELY. Eight-character names, a three-character extension,
uppercase, `;1` versions, no Joliet and no Rock Ridge. A Dreamcast's firmware
reads plain ISO9660 and nothing else, and every name a game here produces --
`1ST_READ.BIN`, `DEMO.ELF`, `README.TXT` -- already fits. A name that does not
fit is REFUSED by name rather than silently mangled, because a truncated
`1ST_READ.BIN` is a disc that does nothing.
"""

from __future__ import annotations

import argparse
import os
import re
import struct
import sys
from pathlib import Path

SECTOR = 2048

# Sector 16 is where the volume descriptors start; the 16 before it are the
# system area, which ISO9660 leaves to the platform and we leave as zeros.
SYSTEM_AREA_SECTORS = 16

# A fixed timestamp, so the same inputs produce the same bytes.
#
# A reproducible image is worth more here than an accurate clock: it means a
# rebuild can be compared against a previous one, and that `make-dreamcast-iso`
# cannot be the reason two otherwise identical builds differ. 2000-01-01 is
# arbitrary and recorded in the image rather than hidden.
FIXED_DATE = (2000, 1, 1, 0, 0, 0)

# ISO9660 d-characters: the only bytes allowed in a Level 1 file name.
D_CHARS = re.compile(rb"^[A-Z0-9_]+$")


class IsoError(Exception):
    """Something about the input cannot be put on a Dreamcast CD."""


def both_endian_16(value: int) -> bytes:
    """A 16-bit field, little-endian then big-endian, as ISO9660 stores them."""
    return struct.pack("<H", value) + struct.pack(">H", value)


def both_endian_32(value: int) -> bytes:
    return struct.pack("<I", value) + struct.pack(">I", value)


def directory_timestamp() -> bytes:
    """The 7-byte form used inside a directory record."""
    year, month, day, hour, minute, second = FIXED_DATE
    return struct.pack("BBBBBBb", year - 1900, month, day, hour, minute, second, 0)


def volume_timestamp() -> bytes:
    """The 17-byte decimal form used in the volume descriptor."""
    year, month, day, hour, minute, second = FIXED_DATE
    return (
        f"{year:04d}{month:02d}{day:02d}{hour:02d}{minute:02d}{second:02d}00".encode()
        + b"\x00"
    )


def iso_name(name: str) -> bytes:
    """`NAME.EXT;1`, or a refusal.

    Refused rather than mangled. ISO9660 Level 1 allows eight d-characters, a
    dot, three more, and a version -- and a Dreamcast reads nothing richer. A
    writer that quietly truncated would turn `1ST_READ.BIN` into something the
    console cannot find, which looks exactly like a game that does not work.
    """
    upper = name.upper()
    stem, dot, extension = upper.partition(".")
    if dot and "." in extension:
        raise IsoError(f'"{name}" has more than one dot, which ISO9660 Level 1 forbids')
    if not 1 <= len(stem) <= 8:
        raise IsoError(f'"{name}" has a {len(stem)}-character name; Level 1 allows 1 to 8')
    if dot and not 1 <= len(extension) <= 3:
        raise IsoError(
            f'"{name}" has a {len(extension)}-character extension; Level 1 allows 1 to 3'
        )
    for part, label in ((stem, "name"), (extension, "extension")):
        if part and not D_CHARS.match(part.encode("ascii", "replace")):
            raise IsoError(
                f'"{name}" has a {label} outside ISO9660\'s A-Z 0-9 _ -- rename it'
            )
    identifier = f"{stem}.{extension}" if dot else stem
    return f"{identifier};1".encode("ascii")


def directory_record(identifier: bytes, extent: int, length: int, *, is_dir: bool) -> bytes:
    """One directory record, padded to an even length as the spec requires."""
    record = bytearray()
    record.append(0)  # length, filled in below
    record.append(0)  # extended attribute record length
    record += both_endian_32(extent)
    record += both_endian_32(length)
    record += directory_timestamp()
    record.append(0x02 if is_dir else 0x00)  # file flags
    record.append(0)  # file unit size (not interleaved)
    record.append(0)  # interleave gap
    record += both_endian_16(1)  # volume sequence number
    record.append(len(identifier))
    record += identifier
    if len(record) % 2:
        record.append(0)
    record[0] = len(record)
    return bytes(record)


def path_table(root_extent: int) -> tuple[bytes, bytes]:
    """The L and M path tables for a volume with only a root directory."""
    # Identifier is a single zero byte for the root, parent is itself (1).
    little = bytearray()
    little.append(1)  # length of directory identifier
    little.append(0)  # extended attribute record length
    little += struct.pack("<I", root_extent)
    little += struct.pack("<H", 1)  # parent directory number
    little += b"\x00"
    little.append(0)  # pad to even

    big = bytearray()
    big.append(1)
    big.append(0)
    big += struct.pack(">I", root_extent)
    big += struct.pack(">H", 1)
    big += b"\x00"
    big.append(0)

    return bytes(little), bytes(big)


def primary_volume_descriptor(
    *,
    volume_id: str,
    total_sectors: int,
    path_table_size: int,
    l_path_extent: int,
    m_path_extent: int,
    root_extent: int,
    root_length: int,
) -> bytes:
    pvd = bytearray(b"\x00" * SECTOR)
    pvd[0] = 1  # volume descriptor type: primary
    pvd[1:6] = b"CD001"
    pvd[6] = 1  # version
    # 8..39 system identifier, 40..71 volume identifier. A-characters, space
    # padded. The volume id is what a desktop shows when the disc is mounted.
    pvd[8:40] = b" " * 32
    pvd[40:72] = volume_id.upper().ljust(32)[:32].encode("ascii", "replace")
    pvd[80:88] = both_endian_32(total_sectors)
    pvd[120:124] = both_endian_16(1)  # volume set size
    pvd[124:128] = both_endian_16(1)  # volume sequence number
    pvd[128:132] = both_endian_16(SECTOR)  # logical block size
    pvd[132:140] = both_endian_32(path_table_size)
    pvd[140:144] = struct.pack("<I", l_path_extent)
    pvd[148:152] = struct.pack(">I", m_path_extent)
    pvd[156:190] = directory_record(b"\x00", root_extent, root_length, is_dir=True)
    for start, end in ((190, 318), (318, 446), (446, 574), (574, 702)):
        pvd[start:end] = b" " * (end - start)
    for start in (702, 739, 776):
        pvd[start : start + 37] = b" " * 37
    pvd[813:830] = volume_timestamp()
    pvd[830:847] = volume_timestamp()
    pvd[847:864] = b"0" * 16 + b"\x00"  # expiration: none
    pvd[864:881] = volume_timestamp()
    pvd[881] = 1  # file structure version
    return bytes(pvd)


def terminator() -> bytes:
    sector = bytearray(b"\x00" * SECTOR)
    sector[0] = 0xFF
    sector[1:6] = b"CD001"
    sector[6] = 1
    return bytes(sector)


def pad_to_sector(data: bytes) -> bytes:
    remainder = len(data) % SECTOR
    return data if remainder == 0 else data + b"\x00" * (SECTOR - remainder)


def build_iso(files: list[tuple[str, bytes]], *, volume_id: str) -> bytes:
    """An ISO9660 image holding `files` at the root.

    Laid out in the fixed order ISO9660 expects: the system area, the primary
    volume descriptor, the terminator, both path tables, the root directory,
    and then the file data.
    """
    if not files:
        raise IsoError("there are no files to put on the disc")

    names = [iso_name(name) for name, _ in files]
    duplicates = {n for n in names if names.count(n) > 1}
    if duplicates:
        joined = ", ".join(sorted(d.decode() for d in duplicates))
        raise IsoError(f"two files would have the same ISO9660 name: {joined}")

    pvd_extent = SYSTEM_AREA_SECTORS
    terminator_extent = pvd_extent + 1
    l_path_extent = terminator_extent + 1
    m_path_extent = l_path_extent + 1
    root_extent = m_path_extent + 1

    # The root directory holds `.` and `..` plus one record per file. Its size
    # has to be known before the file extents can be placed, so it is built
    # first with placeholder extents and rebuilt once they are known.
    def root_directory(file_extents: list[int]) -> bytes:
        records = bytearray()
        records += directory_record(b"\x00", root_extent, 0, is_dir=True)
        records += directory_record(b"\x01", root_extent, 0, is_dir=True)
        for (identifier, (_, body), extent) in zip(names, files, file_extents):
            records += directory_record(identifier, extent, len(body), is_dir=False)
        return pad_to_sector(bytes(records))

    root_sectors = len(root_directory([0] * len(files))) // SECTOR
    extent = root_extent + root_sectors
    file_extents = []
    for _, body in files:
        file_extents.append(extent)
        extent += max(1, (len(body) + SECTOR - 1) // SECTOR)
    total_sectors = extent

    # TWO PASSES, AND THE SECOND ONE IS NOT OPTIONAL.
    #
    # The root's own `.` and `..` records have to state the root directory's
    # length, which is not known until the directory has been built -- so it
    # is built once with zeros there, its length measured, and built again
    # with the real value.
    #
    # Both passes must occupy the same number of SECTORS, because
    # `root_sectors` above was taken from the first one and every file extent
    # is placed after it. Sectors and not bytes: both are padded, so a
    # difference smaller than a sector genuinely does not matter and the
    # assertion deliberately does not complain about one. A record's length
    # field is fixed-width, so writing a real length where a zero was cannot
    # change anything -- which is the kind of reasoning that stays true until
    # somebody edits directory_record, hence checking it rather than trusting
    # it.
    draft = root_directory(file_extents)
    records = bytearray()
    records += directory_record(b"\x00", root_extent, len(draft), is_dir=True)
    records += directory_record(b"\x01", root_extent, len(draft), is_dir=True)
    for (identifier, (_, body), file_extent) in zip(names, files, file_extents):
        records += directory_record(identifier, file_extent, len(body), is_dir=False)
    root = pad_to_sector(bytes(records))
    assert len(root) == len(draft), (
        f"the root directory measured {len(draft)} bytes and then wrote "
        f"{len(root)} -- both are sector-padded, so this is a whole sector of "
        "difference and every file extent after it is now wrong"
    )

    l_table, m_table = path_table(root_extent)

    image = bytearray()
    image += b"\x00" * (SECTOR * SYSTEM_AREA_SECTORS)
    image += primary_volume_descriptor(
        volume_id=volume_id,
        total_sectors=total_sectors,
        path_table_size=len(l_table),
        l_path_extent=l_path_extent,
        m_path_extent=m_path_extent,
        root_extent=root_extent,
        root_length=len(root),
    )
    image += terminator()
    image += pad_to_sector(l_table)
    image += pad_to_sector(m_table)
    image += root
    for _, body in files:
        image += pad_to_sector(body) if body else b"\x00" * SECTOR

    assert len(image) == total_sectors * SECTOR, (
        f"laid out {len(image)} bytes for {total_sectors} sectors -- "
        "the extent arithmetic and the writing disagree"
    )
    return bytes(image)


def collect(game_dir: Path) -> list[tuple[str, bytes]]:
    """The files to burn, with 1ST_READ.BIN first.

    FIRST ON PURPOSE. A Dreamcast's bootstrap reads the binary by name, but
    putting it at the lowest extent is what every real disc does and costs
    nothing; the order is also what makes the image reproducible.
    """
    binary = game_dir / "1ST_READ.BIN"
    if not binary.is_file():
        raise IsoError(
            f"{binary} is missing. Build the game for the Dreamcast first:\n"
            "       ./toolchain/build.sh --target dreamcast <game-dir>"
        )
    if binary.stat().st_size == 0:
        raise IsoError(f"{binary} is empty, so there is nothing to boot")

    chosen = [("1ST_READ.BIN", binary.read_bytes())]
    for entry in sorted(game_dir.iterdir()):
        if entry.name == "1ST_READ.BIN" or not entry.is_file():
            continue
        if entry.name.startswith("."):
            continue
        chosen.append((entry.name, entry.read_bytes()))
    return chosen


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(
        description="Build a Dreamcast CD image (ISO9660) from a built game.",
    )
    parser.add_argument("game_dir", type=Path, help="a directory holding 1ST_READ.BIN")
    parser.add_argument("-o", "--output", type=Path, default=None)
    parser.add_argument(
        "--volume-id",
        default=None,
        help="the volume name; defaults to the game directory's name",
    )
    args = parser.parse_args(argv)

    if not args.game_dir.is_dir():
        print(f"make-dreamcast-iso.py: no such directory: {args.game_dir}", file=sys.stderr)
        return 2

    name = args.game_dir.name
    # `<slug>-dreamcast.iso`, and the suffix is NOT cosmetic: server/games.js
    # looks for exactly this name to decide whether a Dreamcast game has a
    # disc to offer, and `forge burn` refuses when it is not there. The two
    # are cross-checked by test/scripts/dreamcast-iso.test.js against the
    # server's own DREAMCAST_ISO_SUFFIX, because a name written in one place
    # and looked for in another has no gate between them.
    output = args.output or args.game_dir.parent / f"{name}-dreamcast.iso"
    volume_id = args.volume_id or name

    try:
        files = collect(args.game_dir)
        image = build_iso(files, volume_id=volume_id)
    except IsoError as error:
        print(f"make-dreamcast-iso.py: {error}", file=sys.stderr)
        return 1

    output.parent.mkdir(parents=True, exist_ok=True)
    tmp = output.with_suffix(output.suffix + ".tmp")
    tmp.write_bytes(image)
    os.replace(tmp, output)

    print(f"wrote {output} -- {len(image)} bytes, {len(image) // SECTOR} sectors")
    for original, _ in files:
        print(f"  {original} -> {iso_name(original).decode()}")
    print(
        "\nThis is a DATA disc. A Dreamcast will not boot it until you supply your\n"
        "own IP.BIN bootstrap -- that file carries Sega's licence text, which this\n"
        "project does not generate. With one, a stock unmodified console boots a\n"
        "burned CD-R: no modchip, no softmod, nothing installed."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
