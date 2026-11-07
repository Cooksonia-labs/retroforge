#!/usr/bin/env python3
"""check-n64.py <file.z64> [...]

Validates a Nintendo 64 cartridge image. `make` exiting 0 is not proof a usable
ROM was produced: libdragon's build is a link, then `n64elfcompress`, then
`n64tool`, which prepends a 64-byte header and a 4-KiB boot block and appends
the program -- and a ROM missing any of those three still arrives as a file of
plausible size. This parses the bytes instead.

    python3 scripts/check-n64.py dist/top-down/n64/top-down.z64

THE LOAD-BEARING CHECK IS A CROSS-CHECK, NOT A CHECKSUM, and that is forced by
this console rather than chosen.

Every other target here has one field that proves its final build step ran: the
Mega Drive's SGDK checksum at 0x18E, the GBA's header complement, the Game
Boy's header checksum at 0x14D. A .z64 has the equivalent -- CRC1 and CRC2 at
0x10 and 0x14, over the first mebibyte of the boot segment -- AND LIBDRAGON
LEAVES THEM ZERO. Measured on a built ROM, both words are 0x00000000.

That is correct, not a bug, and the reason is the reason libdragon exists. The
CRC is verified by IPL3, the boot code in the cartridge's first 4 KiB, which on
a retail game is Nintendo's. libdragon ships its OWN IPL3 -- open source, which
is the only way a toolchain in this repository can write a bootable cartridge
at all under CLAUDE.md's original-content-only rule -- and it does not perform
the check, so there is nothing to satisfy. A checker that recomputed the CIC
CRC would fail every good ROM this repo builds.

SO THE ORACLE IS THE ENTRYPOINT AGREEMENT INSTEAD. Two different tools write
the entrypoint into two different places:

  - `n64tool` writes the boot address into the header at offset 0x08
  - the LINKER writes e_entry into the ELF that `n64elfcompress` embeds

They must be the same address, and nothing in the build would notice if they
were not. A stale ELF, an empty payload, a header built against a different
link, an objcopy that produced nothing -- each shows up here and in no other
check. Measured on a good ROM: both read 0x80000400.

WHAT THIS DOES NOT CHECK, DELIBERATELY:

  - CRC1/CRC2, for the paragraph above. They are read and REPORTED so a human
    can see they are zero, and never asserted.

  - The region code at 0x3E, which is zero on a ROM built here. n64.mk sets
    `N64_ROM_REGIONFREE ?= 1`, so `ed64romconfig` deliberately leaves the field
    unset and a flashcart boots the cartridge on a console of any region.
    Asserting a region would assert a choice nobody made -- the same call
    check-genesis.py makes about the TMSS string.

  - The 4032 bytes of IPL3 are checked for PRESENCE and never compared against
    a known copy. Pinning its bytes would pin a libdragon version, and the
    boot block is the toolchain's business; this repository does not carry a
    copy. The same call check-gb.py makes about the Game Boy logo, for a
    different reason -- there the bytes are copyrighted, here they are merely
    not ours to version.

And, as with check-dol.py, check-psx.py, check-gba.py, check-pbp.py and
check-genesis.py: this says a loadable ROM was produced, not that the game
RUNS. Necessary, not sufficient -- scripts/check-n64-boot.sh is what actually
boots it.
"""
import struct
import sys

# The cartridge header, from the N64 ROM layout. A .z64 is the big-endian
# ordering the console itself reads; .n64 and .v64 are the same data byte- and
# word-swapped for old PC utilities, and the magic at offset 0 is what tells
# them apart.
MAGIC_OFFSET = 0x00
MAGIC_Z64 = 0x80371240

# The other two orderings, named so a swapped image gets a useful message
# instead of "not 0x80371240".
MAGIC_ALIASES = {
    0x37804012: "a byte-swapped .v64 (Doctor V64)",
    0x40123780: "a little-endian .n64 (Mr. Backup Z64)",
    0x12408037: "word-swapped",
}

CLOCK_OFFSET = 0x04
BOOT_OFFSET = 0x08
RELEASE_OFFSET = 0x0C
CRC1_OFFSET = 0x10
CRC2_OFFSET = 0x14
TITLE_OFFSET = 0x20
TITLE_SIZE = 20
CATEGORY_OFFSET = 0x3B
ED64_OFFSET = 0x3C
REGION_OFFSET = 0x3E

# The boot block. The PI copies 0x40..0x1000 into RSP IMEM/DMEM and runs it;
# it is what loads the rest of the cartridge into RDRAM and jumps to the
# program.
IPL3_OFFSET = 0x40
IPL3_END = 0x1000

# A floor rather than a size, because the IPL3's length is libdragon's business
# and will change. A good ROM measured 1997 non-zero bytes out of 4032; an
# absent boot block is zero. Anything under this is a build that forgot to
# prepend one.
IPL3_NONZERO_MIN = 512

# The program follows the boot block. The embedded ELF is not at a fixed
# offset -- libdragon puts a small loader stub at 0x1000 and the ELF after it,
# at 0x1E00 on the ROM this was written against -- so it is SEARCHED FOR
# within this window rather than read from a constant that a libdragon bump
# would silently invalidate.
PAYLOAD_OFFSET = IPL3_END
ELF_SEARCH_END = 64 * 1024

ELF_MAGIC = b"\x7fELF"
ELFDATA2MSB = 2
ET_EXEC = 2
EM_MIPS = 8

# n64tool pads the image to this, and n64metadata pads to the same boundary
# when metadata is in use. An unpadded tail means one of them did not finish.
PAD_ALIGN = 16 * 1024

# The PI decodes this much cartridge space. Larger is a build accident.
ROM_MAX = 64 * 1024 * 1024

# RDRAM through KSEG0, which is where every libdragon program is linked and
# the only sane place for a boot address. 8 MiB is RDRAM with the Expansion
# Pak; a program linked above that would not load on a stock console either.
KSEG0_BASE = 0x80000000
KSEG0_TOP = KSEG0_BASE + 8 * 1024 * 1024

# Media category codes. 'N' is a cartridge, which is what this repo builds;
# the rest are listed so a 64DD image reports as the wrong medium rather than
# as a corrupt one.
CATEGORIES = {
    ord("N"): "cartridge",
    ord("D"): "64DD disk",
    ord("C"): "cartridge with a 64DD disk",
    ord("E"): "64DD expansion",
    ord("Z"): "Aleck64",
}

# The EverDrive configuration block. `ed64romconfig` writes this magic and then
# the save type and region-free flag beside it, from n64.mk's own defaults --
# which is what lets a flashcart pick the right save hardware instead of
# guessing, and what makes the cartridge region-free.
#
# Asserted rather than tolerated: the step is silent, a ROM without it boots
# perfectly well in an emulator, and the failure would appear only on the one
# platform that cannot be tested here. If a future libdragon stops writing it,
# this fails loudly and whoever reads the message reads this comment.
ED64_MAGIC = b"ED"


def printable_field(d, offset, size):
    """A header string, space-padded by convention and NUL-padded by a C
    initialiser shorter than its field. Both are accepted; a control byte is
    not, because it means the field was written by something other than a
    header generator."""
    field = d[offset : offset + size]
    bad = [b for b in field if b != 0 and not (0x20 <= b <= 0x7E)]
    return field, bad


def find_elf(d):
    """The offset of the embedded program ELF, or None.

    Searched rather than assumed; see ELF_SEARCH_END's comment. The first
    match wins: n64elfcompress emits one ELF per program and libdragon's
    loader stub carries no ELF header of its own.
    """
    i = d.find(ELF_MAGIC, PAYLOAD_OFFSET, ELF_SEARCH_END)
    return None if i < 0 else i


def check(path):
    try:
        d = open(path, "rb").read()
    except OSError as e:
        print(f"N64 check FAILED: cannot read {path}: {e}")
        return False

    errs = []
    boot = None

    if len(d) < IPL3_END:
        errs.append(
            f"file is {len(d)} bytes; the header and boot block alone are {IPL3_END}"
        )
    else:
        magic = struct.unpack_from(">I", d, MAGIC_OFFSET)[0]
        if magic != MAGIC_Z64:
            alias = MAGIC_ALIASES.get(magic)
            detail = (
                f" -- that is {alias}, which holds the same data in an order the "
                f"console does not read"
                if alias
                else ""
            )
            errs.append(
                f"the image starts 0x{magic:08X}, not 0x{MAGIC_Z64:08X}{detail}"
            )

        boot = struct.unpack_from(">I", d, BOOT_OFFSET)[0]
        if not (KSEG0_BASE <= boot < KSEG0_TOP):
            errs.append(
                f"the boot address at 0x{BOOT_OFFSET:02X} is 0x{boot:08X}, which is "
                f"outside RDRAM through KSEG0 "
                f"(0x{KSEG0_BASE:08X}..0x{KSEG0_TOP:08X})"
            )
        elif boot % 4 != 0:
            errs.append(
                f"the boot address at 0x{BOOT_OFFSET:02X} is 0x{boot:08X}, which is "
                f"not 4-byte aligned; the MIPS core cannot fetch from it"
            )

        field, bad = printable_field(d, TITLE_OFFSET, TITLE_SIZE)
        if field.strip(b"\x00 ") == b"":
            errs.append(
                f"the title at 0x{TITLE_OFFSET:02X} is empty, so a flashcart menu "
                f"has nothing to list"
            )
        elif bad:
            errs.append(
                f"the title at 0x{TITLE_OFFSET:02X} holds bytes that are neither "
                f"printable ASCII nor padding: {field!r}"
            )

        category = d[CATEGORY_OFFSET]
        if category not in CATEGORIES:
            errs.append(
                f"the media category at 0x{CATEGORY_OFFSET:02X} is {category!r}, "
                f"which names none of {sorted(chr(c) for c in CATEGORIES)}"
            )
        elif category != ord("N"):
            errs.append(
                f"the media category at 0x{CATEGORY_OFFSET:02X} says "
                f"{CATEGORIES[category]}; this target builds a cartridge"
            )

        ed64 = d[ED64_OFFSET : ED64_OFFSET + len(ED64_MAGIC)]
        if ed64 != ED64_MAGIC:
            errs.append(
                f"the EverDrive configuration magic at 0x{ED64_OFFSET:02X} is "
                f"{ed64!r}, not {ED64_MAGIC!r}; ed64romconfig did not run, so a "
                f"flashcart will guess the save type and the region"
            )

        nonzero = sum(1 for b in d[IPL3_OFFSET:IPL3_END] if b)
        if nonzero < IPL3_NONZERO_MIN:
            errs.append(
                f"the boot block at 0x{IPL3_OFFSET:02X}..0x{IPL3_END:04X} holds "
                f"{nonzero} non-zero bytes, under a floor of {IPL3_NONZERO_MIN}; "
                f"n64tool did not prepend an IPL3 and nothing will start this ROM"
            )

    if len(d) % PAD_ALIGN != 0:
        errs.append(
            f"file is {len(d)} bytes, not a multiple of {PAD_ALIGN}; the image was "
            f"not padded, so the build's last step did not finish"
        )
    if len(d) > ROM_MAX:
        errs.append(
            f"file is {len(d)} bytes; the PI decodes {ROM_MAX} of cartridge space"
        )

    # The cross-check this file exists for. Skipped only if the header could
    # not be read at all, so a truncated file reports the truncation rather
    # than a confusing mismatch.
    elf_at = find_elf(d) if len(d) >= IPL3_END else None
    if len(d) >= IPL3_END:
        if elf_at is None:
            errs.append(
                f"no ELF payload in 0x{PAYLOAD_OFFSET:04X}..0x{ELF_SEARCH_END:04X}; "
                f"n64tool wrote a header and a boot block over an empty program"
            )
        else:
            ident = d[elf_at : elf_at + 16]
            if ident[5] != ELFDATA2MSB:
                errs.append(
                    f"the embedded ELF at 0x{elf_at:04X} is little-endian; the "
                    f"N64's MIPS core is big-endian"
                )
            etype, machine = struct.unpack_from(">HH", d, elf_at + 0x10)
            if etype != ET_EXEC:
                errs.append(
                    f"the embedded ELF at 0x{elf_at:04X} has e_type {etype}, not "
                    f"{ET_EXEC} (ET_EXEC); that is an object file, not a program"
                )
            if machine != EM_MIPS:
                errs.append(
                    f"the embedded ELF at 0x{elf_at:04X} has e_machine {machine}, "
                    f"not {EM_MIPS} (EM_MIPS)"
                )
            entry = struct.unpack_from(">I", d, elf_at + 0x18)[0]
            if boot is not None and entry != boot:
                errs.append(
                    f"THE ENTRYPOINTS DISAGREE: the header at 0x{BOOT_OFFSET:02X} "
                    f"boots 0x{boot:08X} and the embedded ELF's e_entry is "
                    f"0x{entry:08X}. One of the two was written against a different "
                    f"link; see this file's docstring for why this is the check "
                    f"that matters on this console"
                )

    if errs:
        print(f"N64 check FAILED for {path}:")
        for e in errs:
            print(f"  - {e}")
        return False

    title = d[TITLE_OFFSET : TITLE_OFFSET + TITLE_SIZE].rstrip(b"\x00 ").decode("ascii")
    crc1 = struct.unpack_from(">I", d, CRC1_OFFSET)[0]
    crc2 = struct.unpack_from(">I", d, CRC2_OFFSET)[0]
    nonzero = sum(1 for b in d[IPL3_OFFSET:IPL3_END] if b)
    print(
        f"N64 check OK: {path} - {len(d)} bytes, title {title!r}, "
        f"entry 0x{boot:08X} agreed by the ELF at 0x{elf_at:04X}, "
        f"{nonzero} bytes of IPL3, CRC1 0x{crc1:08X} CRC2 0x{crc2:08X} (not checked)"
    )
    return True


def main(argv):
    if len(argv) < 2:
        sys.exit("usage: check-n64.py <file.z64> [...]")

    # Every file is checked before the exit status is decided, so one broken
    # ROM does not hide the state of the others. An explicit list, not a
    # generator: all() would short-circuit on the first failure.
    try:
        ok = all([check(path) for path in argv[1:]])
    except Exception as e:  # noqa: BLE001 - a crash here is a failed check
        print(f"N64 check FAILED: {e}")
        sys.exit(1)

    if not ok:
        sys.exit(1)


if __name__ == "__main__":
    main(sys.argv)
