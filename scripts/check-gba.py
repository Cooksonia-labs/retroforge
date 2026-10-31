#!/usr/bin/env python3
"""check-gba.py <file.gba> [...]

Validates a Game Boy Advance cartridge header. `make` exiting 0 is not proof a
usable ROM was produced -- the build is an objcopy to raw binary followed by a
separate `gbafix` pass, and either can be skipped while make still reports
success. This parses the header instead.

    python3 scripts/check-gba.py dist/top-down/gba/top-down.gba

THE COMPLEMENT CHECK AT 0xBD IS THE LOAD-BEARING ONE. devkitARM's crt0 supplies
the rest of the header, so the entry branch and the 0x96 at 0xB2 are present in
an unfixed ROM too -- but the complement is computed over 0xA0..0xBC by gbafix
and by nothing else. The real BIOS refuses to boot a cartridge whose complement
is wrong, so a ROM that fails this check does not run on hardware no matter
what an emulator does with it. Verifying it here is how the repo knows gbafix
ran at all.

WHAT THIS DOES NOT CHECK, DELIBERATELY: the 156-byte Nintendo logo at 0x04.
The BIOS validates it, and a cartridge whose logo is wrong will not boot -- but
it is Nintendo's copyrighted bitmap, and CLAUDE.md's original-content-only rule
is a legal boundary rather than a style preference. Transcribing those 156 bytes
into this repository to compare against would be shipping the asset. devkitARM's
crt0 writes it, as every GBA homebrew toolchain does; this file does not carry a
copy of it. The same call templates-ps1/top-down/iso.xml makes about the PS1
licence sector: omit the vendor bytes and state the consequence.

And, as with check-dol.py and check-psx.py: this says a loadable ROM was
produced, not that the game RUNS. Necessary, not sufficient --
scripts/check-gba-boot.sh is what actually boots it.
"""
import struct
import sys

# The cartridge header, from GBATEK. Offsets into the ROM image, which the GBA
# maps at 0x08000000.
HEADER_SIZE = 192
ENTRY_OFFSET = 0x00
LOGO_OFFSET = 0x04
LOGO_SIZE = 156
TITLE_OFFSET = 0xA0
TITLE_SIZE = 12
FIXED_OFFSET = 0xB2
FIXED_VALUE = 0x96
COMPLEMENT_OFFSET = 0xBD

# The complement is computed over this span, which is the title, the game and
# maker codes, the fixed byte, and the unit/device/version bytes -- everything
# from 0xA0 up to and including 0xBC. It does NOT include the logo.
CHECKSUM_FIRST = 0xA0
CHECKSUM_LAST = 0xBC
CHECKSUM_MAGIC = 0x19

# A cartridge is mapped at 0x08000000 and the largest is 32 MiB.
ROM_BASE = 0x08000000
ROM_MAX = 32 * 1024 * 1024


def header_complement(d):
    """GBATEK's formula: the low byte of -(sum(0xA0..0xBC) + 0x19)."""
    total = sum(d[CHECKSUM_FIRST : CHECKSUM_LAST + 1])
    return (-(total + CHECKSUM_MAGIC)) & 0xFF


def check(path):
    try:
        d = open(path, "rb").read()
    except OSError as e:
        print(f"GBA check FAILED: cannot read {path}: {e}")
        return False

    errs = []
    if len(d) < HEADER_SIZE:
        errs.append(f"file is {len(d)} bytes; the cartridge header alone is {HEADER_SIZE}")
    else:
        # The entry point is an ARM branch, which is what the BIOS jumps to.
        # Its top byte is the condition and opcode: 0xEA is "B" taken always.
        # A zeroed first word means objcopy produced a binary with no crt0 in
        # front of it, which links and runs nowhere.
        entry = struct.unpack_from("<I", d, ENTRY_OFFSET)[0]
        if entry == 0:
            errs.append("the entry point word (0x00) is zero; there is no branch to jump to")
        elif (entry >> 24) != 0xEA:
            errs.append(
                f"the entry point word 0x{entry:08X} is not an unconditional ARM branch "
                f"(top byte 0x{entry >> 24:02X}, expected 0xEA)"
            )

        # The logo is not compared -- see the module docstring -- but an
        # all-zero logo area means no crt0 header was linked in at all, which
        # is worth catching and needs none of Nintendo's bytes to detect.
        if d[LOGO_OFFSET : LOGO_OFFSET + LOGO_SIZE] == b"\x00" * LOGO_SIZE:
            errs.append(
                "the 156-byte logo area (0x04) is entirely zero, so no cartridge "
                "header was linked in; the BIOS will refuse this ROM"
            )

        if d[FIXED_OFFSET] != FIXED_VALUE:
            errs.append(
                f"the fixed byte at 0x{FIXED_OFFSET:02X} is 0x{d[FIXED_OFFSET]:02X}, "
                f"not 0x{FIXED_VALUE:02X}"
            )

        # gbafix pads a short title with NULs, so a title that is entirely NUL
        # means it never ran -- or ran with an empty name, which is the same
        # problem from the player's side.
        title = d[TITLE_OFFSET : TITLE_OFFSET + TITLE_SIZE]
        if title.strip(b"\x00") == b"":
            errs.append(f"the title field at 0x{TITLE_OFFSET:02X} is empty")
        elif any(b != 0 and not (0x20 <= b <= 0x7E) for b in title):
            errs.append(
                f"the title field at 0x{TITLE_OFFSET:02X} contains bytes that are "
                f"neither printable ASCII nor NUL: {title!r}"
            )

        want = header_complement(d)
        got = d[COMPLEMENT_OFFSET]
        if got != want:
            errs.append(
                f"the header complement at 0x{COMPLEMENT_OFFSET:02X} is 0x{got:02X}, "
                f"computed 0x{want:02X} -- gbafix did not run, or the header was "
                f"edited after it did. The BIOS will refuse this ROM."
            )

    # A ROM has to be a whole number of halfwords: the cartridge bus is 16 bits
    # wide and the final byte of an odd-sized image is not addressable.
    if len(d) % 2 != 0:
        errs.append(f"file is {len(d)} bytes, which is not a whole number of 16-bit words")
    if len(d) > ROM_MAX:
        errs.append(f"file is {len(d)} bytes; the largest cartridge is {ROM_MAX}")

    if errs:
        print(f"GBA check FAILED for {path}:")
        for e in errs:
            print(f"  - {e}")
        return False

    title = d[TITLE_OFFSET : TITLE_OFFSET + TITLE_SIZE].rstrip(b"\x00").decode("ascii")
    entry = struct.unpack_from("<I", d, ENTRY_OFFSET)[0]
    print(
        f"GBA check OK: {path} - {len(d)} bytes, title {title!r}, "
        f"entry 0x{entry:08X}, complement 0x{d[COMPLEMENT_OFFSET]:02X}"
    )
    return True


def main(argv):
    if len(argv) < 2:
        sys.exit("usage: check-gba.py <file.gba> [...]")

    # Every file is checked before the exit status is decided, so one broken
    # ROM does not hide the state of the others. An explicit list, not a
    # generator: all() would short-circuit on the first failure.
    try:
        ok = all([check(path) for path in argv[1:]])
    except Exception as e:  # noqa: BLE001 - a crash here is a failed check
        print(f"GBA check FAILED: {e}")
        sys.exit(1)

    if not ok:
        sys.exit(1)


if __name__ == "__main__":
    main(sys.argv)
