#!/usr/bin/env python3
"""check-pbp.py <EBOOT.PBP> [...]

Validates a PSP PBP container. `make` exiting 0 is not proof a bootable EBOOT
was produced: PSPSDK's build.mak only assembles one when the Makefile asks via
`EXTRA_TARGETS = EBOOT.PBP`, and without that line the build writes a plain ELF
and exits 0 happily. This parses the container instead.

    python3 scripts/check-pbp.py dist/top-down/psp/EBOOT.PBP

A PBP is a header and up to eight concatenated sections:

    0x00  "\\0PBP"        magic
    0x04  u32             version
    0x08  u32 x 8         byte offsets of each section, little-endian

and the sections, in that order, are PARAM.SFO, ICON0.PNG, ICON1.PMF,
PIC0.PNG, PIC1.PNG, SND0.AT3, DATA.PSP and DATA.PSAR. A homebrew EBOOT uses
two of them -- the SFO, which is what the PSP's menu reads to get a title, and
DATA.PSP, which is the executable. The other six are legitimately empty, which
is why this checks the two that matter rather than all eight.

THE TWO FAILURES THIS IS FOR. `pack-pbp` is handed a NULL for every section a
project does not supply, so a pipeline that half-ran produces a structurally
valid PBP with an EMPTY executable -- 40 bytes of header and nothing to boot.
And `mksfoex` is a separate binary from `pack-pbp`, so a missing PARAM.SFO
gives the firmware a game with no name, which on the XMB looks like a corrupt
install.

As with check-dol.py, check-iso.py, check-psx.py and check-gba.py: this says a
loadable container was produced, not that the game RUNS. Necessary, not
sufficient -- scripts/check-psp-boot.sh is what actually boots it.
"""
import struct
import sys

PBP_MAGIC = b"\x00PBP"
SFO_MAGIC = b"\x00PSF"

# The header is the magic, a version word, and eight section offsets.
HEADER_SIZE = 4 + 4 + 8 * 4
SECTION_COUNT = 8

# Section names in container order, so a failure can say which one.
SECTIONS = (
    "PARAM.SFO",
    "ICON0.PNG",
    "ICON1.PMF",
    "PIC0.PNG",
    "PIC1.PNG",
    "SND0.AT3",
    "DATA.PSP",
    "DATA.PSAR",
)
SFO_INDEX = 0
EXECUTABLE_INDEX = 6

# An ELF, or an encrypted PRX. devkitPro's equivalent question has one answer;
# here there are two, because a signed EBOOT's executable is wrapped.
ELF_MAGIC = b"\x7fELF"
PRX_MAGIC = b"~PSP"


def check(path):
    try:
        d = open(path, "rb").read()
    except OSError as e:
        print(f"PBP check FAILED: cannot read {path}: {e}")
        return False

    errs = []

    if len(d) < HEADER_SIZE:
        errs.append(f"file is {len(d)} bytes; the PBP header alone is {HEADER_SIZE}")
        # Nothing below can be read, so stop here rather than reporting a
        # cascade of offsets that were never present.
        print(f"PBP check FAILED for {path}:")
        for e in errs:
            print(f"  - {e}")
        return False

    if d[:4] != PBP_MAGIC:
        errs.append(
            f"magic is {d[:4]!r}, not {PBP_MAGIC!r} -- pack-pbp did not write this "
            f"file, so it is probably a bare ELF that was copied into place"
        )

    offsets = list(struct.unpack_from("<8I", d, 8))

    # Monotonic and inside the file. A section's length is the gap to the next
    # offset, so an out-of-order pair does not merely look odd -- it gives a
    # negative length and the firmware reads past the end of whatever it was
    # given.
    for i, off in enumerate(offsets):
        if off > len(d):
            errs.append(
                f"{SECTIONS[i]}'s offset is {off}, past the end of a {len(d)}-byte file"
            )
        if i > 0 and off < offsets[i - 1]:
            errs.append(
                f"{SECTIONS[i]}'s offset ({off}) is before {SECTIONS[i - 1]}'s "
                f"({offsets[i - 1]}); the section table is out of order"
            )

    def section(index):
        start = offsets[index]
        end = offsets[index + 1] if index + 1 < SECTION_COUNT else len(d)
        if start > len(d) or end > len(d) or end < start:
            return b""
        return d[start:end]

    if not errs:
        sfo = section(SFO_INDEX)
        if len(sfo) == 0:
            errs.append(
                "PARAM.SFO is empty -- mksfoex did not run, so the PSP's menu has "
                "no title for this game"
            )
        elif sfo[:4] != SFO_MAGIC:
            errs.append(f"PARAM.SFO starts with {sfo[:4]!r}, not {SFO_MAGIC!r}")

        exe = section(EXECUTABLE_INDEX)
        if len(exe) == 0:
            errs.append(
                "DATA.PSP is empty -- the container was assembled without an "
                "executable, so there is nothing for the PSP to boot"
            )
        elif exe[:4] not in (ELF_MAGIC, PRX_MAGIC):
            errs.append(
                f"DATA.PSP starts with {exe[:4]!r}, which is neither an ELF "
                f"({ELF_MAGIC!r}) nor an encrypted PRX ({PRX_MAGIC!r})"
            )

    if errs:
        print(f"PBP check FAILED for {path}:")
        for e in errs:
            print(f"  - {e}")
        return False

    sfo = section(SFO_INDEX)
    exe = section(EXECUTABLE_INDEX)
    print(
        f"PBP check OK: {path} - {len(d)} bytes, PARAM.SFO {len(sfo)} bytes, "
        f"DATA.PSP {len(exe)} bytes ({exe[:4].decode('latin-1')!r})"
    )
    return True


def main(argv):
    if len(argv) < 2:
        sys.exit("usage: check-pbp.py <EBOOT.PBP> [...]")

    # Every file is checked before the exit status is decided, so one broken
    # EBOOT does not hide the state of the others. An explicit list, not a
    # generator: all() would short-circuit on the first failure.
    try:
        ok = all([check(path) for path in argv[1:]])
    except Exception as e:  # noqa: BLE001 - a crash here is a failed check
        print(f"PBP check FAILED: {e}")
        sys.exit(1)

    if not ok:
        sys.exit(1)


if __name__ == "__main__":
    main(sys.argv)
