#!/usr/bin/env python3
"""check-nds.py <file.nds> [...]

Validates a Nintendo DS cartridge image. `make` exiting 0 is not proof a usable
ROM was produced: a .nds is a CONTAINER rather than a raw image -- `ndstool`
packs an ARM9 binary, a prebuilt ARM7 core and a banner behind a 16 KiB header
that points at all three -- and a header whose offsets point nowhere still
arrives as a file of plausible size.

    python3 scripts/check-nds.py dist/top-down/nds/top-down.nds

THIS CONSOLE HAS THREE REAL CHECKSUMS, WHICH IS MORE THAN ANY OTHER TARGET
HERE, and all three are recomputed below:

    0x15E   header CRC16 over bytes 0x000..0x15D
    0x15C   logo CRC16 over the 156 bytes at 0xC0
    banner+2  banner CRC16 over banner+0x20..banner+0x840

THE FIRST TWO ARE THE REVERSE OF THE OBVIOUS GUESS, and the first version of
this checker had them swapped. "Header checksum" sounds like it belongs at the
lower address, and it does not: 0x15C holds the LOGO's CRC and 0x15E holds the
header's. Measured on a built ROM -- the value at 0x15C (0xCF56) matches a CRC
of the logo area, and the value at 0x15E (0xBB1C) matches a CRC of
0x000..0x15D. Do not "correct" them.

AND THE LOGO CHECK IS THE ONE THIS REPO HAS NOT BEEN ABLE TO MAKE BEFORE.

The Game Boy's boot ROM and the DS's firmware both refuse a cartridge whose
copy of Nintendo's logo is wrong, so verifying it matters -- and
scripts/check-gb.py says plainly that it can only check the logo area is
non-zero, because comparing it would mean carrying Nintendo's copyrighted
bitmap in this repository. CLAUDE.md's original-content-only rule is a legal
boundary.

A CRC IS NOT THE WORK. 0xCF56 is a sixteen-bit checksum of the real logo: it
is a fact ABOUT the bitmap, it cannot be used to reconstruct it, and asserting
it is the same kind of statement as asserting a file's SHA256. So this is the
one console here where the logo is genuinely VERIFIED rather than merely
present -- a flipped bit anywhere in those 156 bytes fails this, and would
also have stopped the console booting.

WHAT THIS DOES NOT CHECK, DELIBERATELY:

  - The 12-byte title at 0x000, which reads "HOMEBREW" on every ROM built
    here. That is ndstool's default and ds_rules does not pass `-t` to change
    it. The title a player actually SEES is in the banner, which is checked.

  - The 4-byte game code at 0x00C and the maker code at 0x010, which are
    "####" and zero for the same reason: they are registry entries Nintendo
    issued to licensees, and inventing one would be worse than leaving
    ndstool's placeholder.

And, as with every other check-*.py here: this says a loadable ROM was
produced, not that the game RUNS. Necessary, not sufficient --
scripts/check-nds-boot.sh is what actually boots it.
"""
import struct
import sys

# The cartridge header. Offsets from the DS ROM header layout; every one of
# them was read back out of a built ROM before being relied on here.
TITLE_OFFSET = 0x00
TITLE_SIZE = 12
GAMECODE_OFFSET = 0x0C
MAKER_OFFSET = 0x10
UNIT_OFFSET = 0x12
CAPACITY_OFFSET = 0x14

ARM9_ROM_OFFSET = 0x20
ARM9_ENTRY = 0x24
ARM9_RAM = 0x28
ARM9_SIZE = 0x2C
ARM7_ROM_OFFSET = 0x30
ARM7_ENTRY = 0x34
ARM7_RAM = 0x38
ARM7_SIZE = 0x3C

BANNER_OFFSET = 0x68
USED_ROM_SIZE = 0x80
HEADER_SIZE_OFFSET = 0x84

LOGO_OFFSET = 0xC0
LOGO_SIZE = 156
LOGO_CRC_OFFSET = 0x15C
HEADER_CRC_OFFSET = 0x15E
HEADER_CRC_END = 0x15E  # the CRC covers 0x000..0x15D, i.e. up to this offset

# The CRC16 of Nintendo's logo, which every working DS cartridge carries. A
# checksum of the bitmap rather than the bitmap -- see this file's docstring
# for why that distinction is the whole reason this check can exist here.
LOGO_CRC_EXPECTED = 0xCF56

# The banner, whose own layout is relative to BANNER_OFFSET.
BANNER_CRC_OFFSET = 0x02
BANNER_CRC_START = 0x20
BANNER_CRC_END = 0x840
BANNER_TITLE_OFFSET = 0x240
BANNER_TITLE_SIZE = 0x100
BANNER_LANGUAGES = (
    "Japanese",
    "English",
    "French",
    "German",
    "Italian",
    "Spanish",
)
# English, which is the one this repo writes and the one asserted below.
BANNER_TITLE_ENGLISH = 1

# ndstool writes a 16 KiB header; the ARM9 binary starts straight after it.
HEADER_SIZE_EXPECTED = 0x4000

# Main RAM through the ARM9's view, which is where every libnds program is
# linked. 4 MiB on a DS.
MAIN_RAM_BASE = 0x02000000
MAIN_RAM_TOP = MAIN_RAM_BASE + 4 * 1024 * 1024

# The ARM7 runs from main RAM or from its own 64 KiB WRAM, depending on how
# the core was built. calico's prebuilt core is linked into main RAM; both are
# accepted because which one is used is the ARM7 core's business.
ARM7_WRAM_BASE = 0x03800000
ARM7_WRAM_TOP = ARM7_WRAM_BASE + 64 * 1024

# Device capacity is a shift: the cartridge is (128 KiB << n). 15 is a 4 GiB
# cartridge, well past anything that exists.
CAPACITY_MAX = 15

# Unit code: 0 is a DS cartridge, 2 is DS+DSi, 3 is DSi only. A ROM built here
# is 2, which is what ndstool writes.
UNIT_CODES = {0: "Nintendo DS", 2: "Nintendo DS and DSi", 3: "DSi only"}


def crc16(data):
    """The CRC-16 the DS uses: reflected, polynomial 0xA001, initial 0xFFFF.

    Written out rather than taken from a library because no module in the
    standard library computes this variant, and because the three fields in a
    .nds that use it would otherwise each need their own explanation.
    """
    crc = 0xFFFF
    for b in data:
        crc ^= b
        for _ in range(8):
            crc = (crc >> 1) ^ 0xA001 if crc & 1 else crc >> 1
    return crc


def u32(d, offset):
    return struct.unpack_from("<I", d, offset)[0]


def u16(d, offset):
    return struct.unpack_from("<H", d, offset)[0]


def banner_title(d, banner, index):
    """One of the banner's six UTF-16LE titles, NUL-terminated.

    Decoded with errors replaced rather than strictly: a mangled banner should
    be REPORTED by the assertions below, not crash the checker before it gets
    there.
    """
    off = banner + BANNER_TITLE_OFFSET + index * BANNER_TITLE_SIZE
    raw = d[off : off + BANNER_TITLE_SIZE]
    return raw.decode("utf-16-le", "replace").split("\x00")[0]


def check(path):
    try:
        d = open(path, "rb").read()
    except OSError as e:
        print(f"NDS check FAILED: cannot read {path}: {e}")
        return False

    errs = []

    if len(d) < HEADER_SIZE_EXPECTED:
        print(f"NDS check FAILED for {path}:")
        print(
            f"  - file is {len(d)} bytes; the header alone is "
            f"{HEADER_SIZE_EXPECTED}"
        )
        return False

    # ---------------------------------------------------------------- header
    header_size = u32(d, HEADER_SIZE_OFFSET)
    if header_size != HEADER_SIZE_EXPECTED:
        errs.append(
            f"the header size at 0x{HEADER_SIZE_OFFSET:02X} is "
            f"0x{header_size:X}, not 0x{HEADER_SIZE_EXPECTED:X}"
        )

    unit = d[UNIT_OFFSET]
    if unit not in UNIT_CODES:
        errs.append(
            f"the unit code at 0x{UNIT_OFFSET:02X} is {unit}, which names none "
            f"of {sorted(UNIT_CODES)}"
        )

    capacity = d[CAPACITY_OFFSET]
    if capacity > CAPACITY_MAX:
        errs.append(
            f"the device capacity at 0x{CAPACITY_OFFSET:02X} is {capacity}, "
            f"which declares a cartridge of {(128 << capacity)} KiB"
        )
    else:
        declared = (128 * 1024) << capacity
        if len(d) > declared:
            errs.append(
                f"the device capacity at 0x{CAPACITY_OFFSET:02X} declares "
                f"{declared} bytes but the file is {len(d)}; the cartridge "
                f"declares less than it ships"
            )

    used = u32(d, USED_ROM_SIZE)
    if used > len(d):
        errs.append(
            f"the used-ROM size at 0x{USED_ROM_SIZE:02X} is {used}, past the "
            f"end of a {len(d)}-byte file"
        )

    # ------------------------------------------------- the two binaries
    #
    # Each is a (ROM offset, size, RAM address, entry) quadruple, and all four
    # have to agree with each other and with the file. A header whose ARM9
    # offset pointed past the end of the image is exactly what a half-finished
    # ndstool run produces, and nothing else here would notice.
    for name, off_at, size_at, ram_at, entry_at, ram_ok in (
        (
            "ARM9",
            ARM9_ROM_OFFSET,
            ARM9_SIZE,
            ARM9_RAM,
            ARM9_ENTRY,
            lambda a: MAIN_RAM_BASE <= a < MAIN_RAM_TOP,
        ),
        (
            "ARM7",
            ARM7_ROM_OFFSET,
            ARM7_SIZE,
            ARM7_RAM,
            ARM7_ENTRY,
            lambda a: (MAIN_RAM_BASE <= a < MAIN_RAM_TOP)
            or (ARM7_WRAM_BASE <= a < ARM7_WRAM_TOP),
        ),
    ):
        rom_off = u32(d, off_at)
        size = u32(d, size_at)
        ram = u32(d, ram_at)
        entry = u32(d, entry_at)

        if size == 0:
            errs.append(
                f"the {name} binary has size 0, so the header points at no code"
            )
            continue
        if rom_off < HEADER_SIZE_EXPECTED:
            errs.append(
                f"the {name} binary starts at 0x{rom_off:X}, inside the header"
            )
        if rom_off + size > len(d):
            errs.append(
                f"the {name} binary runs from 0x{rom_off:X} for {size} bytes, "
                f"past the end of a {len(d)}-byte file"
            )
        if not ram_ok(ram):
            errs.append(
                f"the {name} load address is 0x{ram:08X}, which is not RAM this "
                f"console maps"
            )
        if not ram_ok(entry):
            errs.append(
                f"the {name} entry point is 0x{entry:08X}, which is not RAM this "
                f"console maps"
            )
        elif not (ram <= entry < ram + size):
            errs.append(
                f"the {name} entry point is 0x{entry:08X}, outside the "
                f"0x{ram:08X}..0x{ram + size:08X} the binary is loaded into"
            )

    # ----------------------------------------------------- the three CRC16s
    logo_crc = u16(d, LOGO_CRC_OFFSET)
    logo_computed = crc16(d[LOGO_OFFSET : LOGO_OFFSET + LOGO_SIZE])

    if logo_computed != logo_crc:
        errs.append(
            f"the logo CRC at 0x{LOGO_CRC_OFFSET:03X} is 0x{logo_crc:04X} but "
            f"the 156 bytes at 0x{LOGO_OFFSET:02X} compute 0x{logo_computed:04X}"
        )
    if logo_crc != LOGO_CRC_EXPECTED:
        errs.append(
            f"the logo CRC at 0x{LOGO_CRC_OFFSET:03X} is 0x{logo_crc:04X}, not "
            f"the 0x{LOGO_CRC_EXPECTED:04X} every working cartridge carries -- "
            f"the console's firmware checks this logo and will refuse the ROM"
        )

    header_crc = u16(d, HEADER_CRC_OFFSET)
    header_computed = crc16(d[0:HEADER_CRC_END])
    if header_computed != header_crc:
        errs.append(
            f"the header CRC at 0x{HEADER_CRC_OFFSET:03X} is 0x{header_crc:04X}, "
            f"computed 0x{header_computed:04X} -- ndstool did not finish, or a "
            f"byte changed after it did. See this file's docstring: 0x15C is the "
            f"LOGO's CRC and 0x15E is the header's, not the other way round."
        )

    # ---------------------------------------------------------- the banner
    banner = u32(d, BANNER_OFFSET)
    title = None

    if banner == 0:
        errs.append(
            f"the banner offset at 0x{BANNER_OFFSET:02X} is zero, so the ROM "
            f"carries no title or icon for a menu to show"
        )
    elif banner + BANNER_CRC_END > len(d):
        errs.append(
            f"the banner at 0x{banner:X} runs past the end of a {len(d)}-byte file"
        )
    else:
        banner_crc = u16(d, banner + BANNER_CRC_OFFSET)
        banner_computed = crc16(d[banner + BANNER_CRC_START : banner + BANNER_CRC_END])
        if banner_computed != banner_crc:
            errs.append(
                f"the banner CRC is 0x{banner_crc:04X}, computed "
                f"0x{banner_computed:04X}; the banner is corrupt"
            )

        title = banner_title(d, banner, BANNER_TITLE_ENGLISH)
        if title.strip() == "":
            errs.append(
                "the banner's English title is empty, so a DS menu has nothing "
                "to list"
            )
        else:
            bad = [c for c in title if c not in "\n" and not (0x20 <= ord(c) <= 0x7E)]
            if bad:
                errs.append(
                    f"the banner's English title holds characters that are "
                    f"neither printable ASCII nor a newline: {title!r}"
                )

    if errs:
        print(f"NDS check FAILED for {path}:")
        for e in errs:
            print(f"  - {e}")
        return False

    shown = (title or "").split("\n")[0]
    print(
        f"NDS check OK: {path} - {len(d)} bytes, banner title {shown!r}, "
        f"{UNIT_CODES[d[UNIT_OFFSET]]}, ARM9 {u32(d, ARM9_SIZE)} bytes + ARM7 "
        f"{u32(d, ARM7_SIZE)} bytes, header CRC 0x{u16(d, HEADER_CRC_OFFSET):04X} "
        f"and logo CRC 0x{u16(d, LOGO_CRC_OFFSET):04X} both recomputed"
    )
    return True


def main(argv):
    if len(argv) < 2:
        sys.exit("usage: check-nds.py <file.nds> [...]")

    # Every file is checked before the exit status is decided, so one broken
    # ROM does not hide the state of the others. An explicit list, not a
    # generator: all() would short-circuit on the first failure.
    try:
        ok = all([check(path) for path in argv[1:]])
    except Exception as e:  # noqa: BLE001 - a crash here is a failed check
        print(f"NDS check FAILED: {e}")
        sys.exit(1)

    if not ok:
        sys.exit(1)


if __name__ == "__main__":
    main(sys.argv)
