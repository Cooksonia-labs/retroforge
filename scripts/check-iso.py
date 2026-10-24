#!/usr/bin/env python3
"""check-iso.py <file.iso> [...]

Validates a Wii disc image header. `nodtool makewii` exiting 0 is not proof a
usable disc was produced -- it exits 0 just as happily having written a file
whose header says GameCube, or one truncated before its partition table.
This parses the header instead.

    python3 scripts/check-iso.py dist/wii-starter-disc.iso

A header check alone is deliberately NOT the whole gate. It cannot tell you
*which* game is inside, because the disc header and the game's .dol are
different bytes in different places -- swap the .dol for the wrong one and
every check here still passes. scripts/make-disc.sh therefore also extracts
the image it just built and compares the recovered main.dol against the
boot.dol it was given. This file answers "is it a Wii disc"; that comparison
answers "is it the right game".

Layout, offsets as read from a real image (see docs/DISC-FINDINGS.md):

    0x00000  6-byte game ID, ASCII
    0x00018  0x5D1C9EA3, the Wii magic word
    0x0001C  0xC2339F3D on a GameCube disc, zero on a Wii one
    0x00020  64-byte game title, NUL-padded ASCII
    0x40000  four partition groups: (count, table offset >> 2)
"""
import struct
import sys

WII_MAGIC = 0x5D1C9EA3
GCN_MAGIC = 0xC2339F3D

# The partition table lives at a fixed offset, so an image shorter than its
# end is truncated no matter what the rest of the header claims.
PART_TABLE_OFF = 0x40000
PART_TABLE_END = PART_TABLE_OFF + 4 * 8

# Inside a partition header, past the 0x2A4-byte ticket: where the encrypted
# data begins and how long it is, both stored >> 2.
PART_DATA_OFF = 0x2B8
PART_DATA_SIZE = 0x2BC
PART_DATA_END = 0x2C0

# Sanity bounds: smaller than one 2 MB allocation group holds no partition at
# all, and nothing larger than a dual-layer disc can be burned.
MIN_SIZE = 0x200000
MAX_SIZE = 0x1FB4E0000


def _ascii(raw):
    """Decode a header string, stopping at the first NUL."""
    return raw.split(b"\0", 1)[0].decode("ascii", "replace")


def check(path):
    try:
        d = open(path, "rb").read()
    except OSError as e:
        print(f"ISO check FAILED: cannot read {path}: {e}")
        return False

    errs = []
    if len(d) < PART_TABLE_END:
        # Nothing below can be read safely, so this is the one early return.
        errs.append(
            f"file is {len(d)} bytes; the partition table alone ends at 0x{PART_TABLE_END:X}"
        )
        print(f"ISO check FAILED for {path}:")
        for e in errs:
            print(f"  - {e}")
        return False

    u32 = lambda o: struct.unpack_from(">I", d, o)[0]

    if len(d) < MIN_SIZE:
        errs.append(f"file is {len(d)} bytes; too small to hold a partition (0x{MIN_SIZE:X})")
    if len(d) > MAX_SIZE:
        errs.append(f"file is {len(d)} bytes; a dual-layer disc holds 0x{MAX_SIZE:X}")

    magic = u32(0x18)
    if magic != WII_MAGIC:
        errs.append(f"Wii magic word (0x18) is 0x{magic:08X}, expected 0x{WII_MAGIC:08X}")
    # A GameCube image boots nothing on a Wii in Wii mode. Catch the mix-up
    # here rather than on a console.
    gcn = u32(0x1C)
    if gcn == GCN_MAGIC:
        errs.append("GameCube magic word (0x1C) is set; this is a GameCube image")

    game_id = d[0x00:0x06]
    if not game_id.isalnum():
        errs.append(f"game ID (0x00) is not alphanumeric: {game_id!r}")

    title = _ascii(d[0x20:0x60])
    if not title.strip():
        errs.append("game title (0x20) is empty")
    elif not title.isprintable():
        errs.append(f"game title (0x20) is not printable: {title!r}")

    # Four partition groups, each a count and a table offset stored >> 2.
    total_parts = 0
    for g in range(4):
        count = u32(PART_TABLE_OFF + g * 8)
        table = u32(PART_TABLE_OFF + 4 + g * 8) << 2
        if count == 0:
            continue
        total_parts += count
        end = table + count * 8
        if end > len(d):
            errs.append(
                f"partition group {g} table (off 0x{table:X}, {count} entries) runs past EOF"
            )
            continue
        for p in range(count):
            part_off = u32(table + p * 8) << 2
            if part_off >= len(d):
                errs.append(
                    f"partition {g}.{p} starts at 0x{part_off:X}, past EOF (0x{len(d):X})"
                )
                continue
            # The partition says where its own data ends. An image truncated
            # mid-partition still has a flawless disc header and a sane
            # partition table, so without this the check passes and the disc
            # is unreadable -- which is exactly what `wit copy --trunc`
            # produced: 448 KB short, header perfect. See docs/DISC-FINDINGS.md.
            if part_off + PART_DATA_END > len(d):
                errs.append(
                    f"partition {g}.{p} header (off 0x{part_off:X}) runs past EOF"
                )
                continue
            data_off = u32(part_off + PART_DATA_OFF) << 2
            data_size = u32(part_off + PART_DATA_SIZE) << 2
            data_end = part_off + data_off + data_size
            if data_end > len(d):
                errs.append(
                    f"partition {g}.{p} data ends at 0x{data_end:X}, "
                    f"past EOF (0x{len(d):X}) -- the image is truncated"
                )
    if total_parts == 0:
        errs.append("no partitions declared at 0x40000; nothing on this disc can boot")

    if errs:
        print(f"ISO check FAILED for {path}:")
        for e in errs:
            print(f"  - {e}")
        return False

    print(
        f"ISO check OK: {path} - {len(d)} bytes, "
        f"id {game_id.decode('ascii')}, {total_parts} partition(s), title {title!r}"
    )
    return True


def main(argv):
    if len(argv) < 2:
        sys.exit("usage: check-iso.py <file.iso> [...]")

    # Every file is checked before the exit status is decided, so one broken
    # image does not hide the state of the others.
    if not all([check(path) for path in argv[1:]]):
        sys.exit(1)


if __name__ == "__main__":
    main(sys.argv)
