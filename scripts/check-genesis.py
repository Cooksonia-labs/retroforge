#!/usr/bin/env python3
"""check-genesis.py <file.gen> [...]

Validates a Sega Mega Drive / Genesis cartridge header and vector table. `make`
exiting 0 is not proof a usable ROM was produced -- the build is an objcopy to
raw binary followed by a separate `sizebnd` pass that pads the image and writes
its checksum, and either can be skipped while make still reports success. This
parses the bytes instead.

    python3 scripts/check-genesis.py dist/top-down/genesis/top-down.gen

THE CHECKSUM AT 0x18E IS THE LOAD-BEARING ONE, AND IT IS NOT THE CHECKSUM EVERY
REFERENCE DESCRIBES. Read any Mega Drive header documentation and the field is
the sum of every big-endian 16-bit word from 0x200 to the end of the ROM. That
is not what is in a ROM this repo builds, and the first version of this checker
failed on a perfectly good ROM because of it.

SGDK uses its own format, and says so: `sizebnd.jar`'s usage text reads "set ROM
checksum (SGDK checksum format)", and $GDK/tools/sizebnd/src/sgdk/sizebnd/
Launcher.java is unambiguous -- zero the two bytes at 0x18E, XOR every 32-bit
BIG-ENDIAN word across the WHOLE FILE, then fold the result with
`checksum ^ (checksum >> 16)`. That is what is recomputed below. Do not
"correct" it to the Sega formula; the measured value disagrees (0xB7A7 against
the 0xF202 in the file, on the image this was first checked against).

The accident is a good one. The Sega formula starts at 0x200 and therefore
cannot see a corrupted vector table or a corrupted header; SGDK's covers every
byte including both, which makes this a strictly stronger oracle for the thing a
gate wants to catch. Flipping ANY byte in the ROM breaks it.

WHAT THIS DOES NOT CHECK, DELIBERATELY:

  - The ROM-end longword at 0x1A4 is NOT required to equal the file size. SGDK's
    rom_head.c declares a 1 MiB cartridge and sizebnd does not revisit the field
    when it pads -- measured, by reading it back out of a built ROM. Declaring
    more than you ship is standard practice and harmless, because a real
    cartridge's address decoding is physical and does not consult the header. So
    the file is required to FIT inside what the header declares, not to match
    it.

  - The TMSS string at 0x100 is matched by its "SEGA" prefix only. The rest
    varies by region and by mapper -- "SEGA MEGA DRIVE", "SEGA GENESIS",
    "SEGA SSF" for a bank-switched cartridge -- so asserting the whole field
    would be asserting a region nobody chose.

And, as with check-dol.py, check-psx.py, check-gba.py and check-pbp.py: this
says a loadable ROM was produced, not that the game RUNS. Necessary, not
sufficient -- scripts/check-genesis-boot.sh is what actually boots it.
"""
import struct
import sys

# The cartridge header, from the Mega Drive header layout. Offsets into the ROM
# image, which the console maps at 0x000000 after the 256-byte vector table.
VECTORS_SIZE = 0x100
HEADER_END = 0x200

SSP_OFFSET = 0x000
RESET_OFFSET = 0x004
CONSOLE_OFFSET = 0x100
CONSOLE_PREFIX = b"SEGA"
COPYRIGHT_OFFSET = 0x110
TITLE_LOCAL_OFFSET = 0x120
TITLE_INT_OFFSET = 0x150
TITLE_SIZE = 48
SERIAL_OFFSET = 0x180
CHECKSUM_OFFSET = 0x18E
DEVICES_OFFSET = 0x190
ROM_START_OFFSET = 0x1A0
ROM_END_OFFSET = 0x1A4
REGION_OFFSET = 0x1F0
REGION_SIZE = 3

# sizebnd pads to this boundary, which is what `-sizealign 131072` means in
# makefile.gen's padROM rule.
SIZE_ALIGN = 131072

# A cartridge with no mapper is decoded up to 4 MiB. Beyond that needs bank
# switching, which this template does not enable -- an image that large is a
# build accident rather than a big game.
ROM_MAX = 4 * 1024 * 1024

# Work RAM, as the 68000 sees it through 24 address lines.
RAM_TOP = 0xFFFFFF
RAM_BOTTOM = 0xFF0000

# The region field is drawn from these, old-style. A hex digit is also legal in
# the newer encoding, which nothing here produces.
REGION_CODES = b"JUE"


def sgdk_checksum(d):
    """SGDK's, not Sega's: XOR of every big-endian 32-bit word, high half folded
    into the low half, computed with the checksum field itself zeroed.

    Transcribed from $GDK/tools/sizebnd/src/sgdk/sizebnd/Launcher.java. A file
    whose length is not a multiple of four cannot be checksummed this way, and
    sizebnd always pads to 131072, so the caller checks the alignment first.
    """
    blank = bytearray(d)
    blank[CHECKSUM_OFFSET : CHECKSUM_OFFSET + 2] = b"\x00\x00"

    acc = 0
    for (word,) in struct.iter_unpack(">I", bytes(blank)):
        acc ^= word
    return (acc ^ (acc >> 16)) & 0xFFFF


def printable_field(d, offset, size):
    """A header string, which is space-padded by convention and NUL-padded by a
    C initialiser shorter than its field. Both are accepted; anything else is
    not, because a control byte here is a sign the field was written by
    something other than a header generator."""
    field = d[offset : offset + size]
    bad = [b for b in field if b != 0 and not (0x20 <= b <= 0x7E)]
    return field, bad


def check(path):
    try:
        d = open(path, "rb").read()
    except OSError as e:
        print(f"Genesis check FAILED: cannot read {path}: {e}")
        return False

    errs = []
    if len(d) < HEADER_END:
        errs.append(
            f"file is {len(d)} bytes; the vector table and header alone are {HEADER_END}"
        )
    else:
        # The 68000 fetches its initial supervisor stack pointer from 0x000 and
        # its first instruction address from 0x004. Only 24 address lines exist,
        # so the top byte of each is ignored by the hardware -- SGDK's md.ld
        # puts work RAM at 0xE0FF0000 and __stack at 0xE1000000, which mask to
        # 0xFF0000 and to 0x000000, the latter being the correct TOP of the
        # stack because the first push pre-decrements into 0xFFFFFE.
        ssp = struct.unpack_from(">I", d, SSP_OFFSET)[0] & 0xFFFFFF
        if ssp != 0 and not (RAM_BOTTOM <= ssp <= RAM_TOP):
            errs.append(
                f"the initial stack pointer masks to 0x{ssp:06X}, which is neither "
                f"work RAM (0x{RAM_BOTTOM:06X}..0x{RAM_TOP:06X}) nor its wrap at 0"
            )

        reset = struct.unpack_from(">I", d, RESET_OFFSET)[0] & 0xFFFFFF
        if reset < HEADER_END:
            errs.append(
                f"the reset vector is 0x{reset:06X}, which points into the header "
                f"rather than at code"
            )
        elif reset >= len(d):
            errs.append(
                f"the reset vector is 0x{reset:06X}, past the end of a {len(d)}-byte ROM"
            )

        console = d[CONSOLE_OFFSET : CONSOLE_OFFSET + len(CONSOLE_PREFIX)]
        if console != CONSOLE_PREFIX:
            errs.append(
                f"bytes at 0x{CONSOLE_OFFSET:03X} are {console!r}, not "
                f"{CONSOLE_PREFIX!r}; the console will not recognise this as a cartridge"
            )

        for name, offset in (
            ("domestic title", TITLE_LOCAL_OFFSET),
            ("overseas title", TITLE_INT_OFFSET),
        ):
            field, bad = printable_field(d, offset, TITLE_SIZE)
            if field.strip(b"\x00 ") == b"":
                errs.append(
                    f"the {name} at 0x{offset:03X} is empty, so a flashcart menu "
                    f"has nothing to list"
                )
            elif bad:
                errs.append(
                    f"the {name} at 0x{offset:03X} holds bytes that are neither "
                    f"printable ASCII nor padding: {field!r}"
                )

        region = d[REGION_OFFSET : REGION_OFFSET + REGION_SIZE]
        if not any(c in REGION_CODES for c in region):
            errs.append(
                f"the region field at 0x{REGION_OFFSET:03X} is {region!r}, which "
                f"names none of {REGION_CODES!r}"
            )

        rom_end = struct.unpack_from(">I", d, ROM_END_OFFSET)[0] & 0xFFFFFF
        if len(d) - 1 > rom_end:
            errs.append(
                f"the ROM-end longword at 0x{ROM_END_OFFSET:03X} declares "
                f"0x{rom_end:06X} but the file runs to 0x{len(d) - 1:06X}; the "
                f"cartridge declares less than it ships"
            )

    if len(d) % SIZE_ALIGN != 0:
        errs.append(
            f"file is {len(d)} bytes, not a multiple of {SIZE_ALIGN}; sizebnd did "
            f"not pad it, so `release` did not finish"
        )
    elif len(d) > ROM_MAX:
        errs.append(
            f"file is {len(d)} bytes; a cartridge with no mapper is decoded to "
            f"{ROM_MAX}"
        )
    else:
        want = sgdk_checksum(d)
        got = struct.unpack_from(">H", d, CHECKSUM_OFFSET)[0]
        if got != want:
            errs.append(
                f"the checksum at 0x{CHECKSUM_OFFSET:03X} is 0x{got:04X}, computed "
                f"0x{want:04X} -- sizebnd did not run, or a byte changed after it "
                f"did. See this file's docstring: the formula is SGDK's, not Sega's."
            )

    if errs:
        print(f"Genesis check FAILED for {path}:")
        for e in errs:
            print(f"  - {e}")
        return False

    title = d[TITLE_INT_OFFSET : TITLE_INT_OFFSET + TITLE_SIZE]
    title = title.rstrip(b"\x00 ").decode("ascii")
    reset = struct.unpack_from(">I", d, RESET_OFFSET)[0] & 0xFFFFFF
    checksum = struct.unpack_from(">H", d, CHECKSUM_OFFSET)[0]
    region = d[REGION_OFFSET : REGION_OFFSET + REGION_SIZE].decode("ascii", "replace")
    print(
        f"Genesis check OK: {path} - {len(d)} bytes, title {title!r}, "
        f"region {region!r}, reset 0x{reset:06X}, checksum 0x{checksum:04X}"
    )
    return True


def main(argv):
    if len(argv) < 2:
        sys.exit("usage: check-genesis.py <file.gen> [...]")

    # Every file is checked before the exit status is decided, so one broken
    # ROM does not hide the state of the others. An explicit list, not a
    # generator: all() would short-circuit on the first failure.
    try:
        ok = all([check(path) for path in argv[1:]])
    except Exception as e:  # noqa: BLE001 - a crash here is a failed check
        print(f"Genesis check FAILED: {e}")
        sys.exit(1)

    if not ok:
        sys.exit(1)


if __name__ == "__main__":
    main(sys.argv)
