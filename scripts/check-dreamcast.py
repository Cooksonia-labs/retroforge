#!/usr/bin/env python3
"""check-dreamcast.py <file.elf> <1ST_READ.BIN>

Validates a Sega Dreamcast build: the SH-4 ELF an emulator loads, and the
scrambled binary a real console executes from a disc. `make` exiting 0 is not
proof either is usable -- the build links an ELF, flattens it with objcopy and
then runs it through `scramble`, and any of those three can be skipped while
make still reports success.

    python3 scripts/check-dreamcast.py \\
        dist/top-down/dreamcast/top-down.elf \\
        dist/top-down/dreamcast/1ST_READ.BIN

THE LOAD-BEARING CHECK IS THAT THE TWO FILES AGREE, and it is done by
DESCRAMBLING the binary in this script and comparing it to the ELF.

That matters because the scrambled file has no header, no magic and no
checksum -- there is nothing in it to parse. A broken build produces a file of
plausible size either way:

  - if `scramble` never ran, 1ST_READ.BIN is the flat image under the right
    name, which a console will not boot;
  - if `objcopy` never ran, it is a scrambled ELF, which a console will not
    boot either;
  - if the ELF was rebuilt and the BIN was not, both files are individually
    perfect and the disc runs yesterday's game.

None of the three is visible by inspecting one file. All three are caught by
unscrambling and comparing.

THE SCRAMBLE IS A PERMUTATION OF 32-BYTE SLICES SEEDED BY THE FILE SIZE, and
it is reimplemented below rather than shelled out to. `scramble` lives inside
the build box and this checker runs on the host -- the same reason
scripts/check-genesis.py recomputes SGDK's checksum in Python instead of
calling sizebnd. The algorithm is transcribed from
$KOS_BASE/utils/scramble/scramble.c: a 16-bit LCG with multiplier 2109 and
addend 9273, descending chunk sizes from 2 MiB down to 32 bytes, and a
Fisher-Yates shuffle of slice indices per chunk. Do not "simplify" the loop
bounds; the order the slices are visited in IS the format.

WHAT THIS DOES NOT CHECK, DELIBERATELY:

  - IP.BIN, the disc's bootstrap, is not produced by this build and is not
    looked for. It is a separate 32 KiB file written by KallistiOS's `makeip`
    and it carries a licence string belonging to Sega, so this repository does
    not generate one -- scripts/package-sd.sh's README says what a person
    needs to burn a disc. The same call templates-ps1 makes about the
    PlayStation's licence sector.

  - The ELF's symbol table, which `kos-cc` fills with KallistiOS's own
    symbols. scripts/smoke.sh greps it for rf_dreamcast_config_checked
    instead, which is the one symbol this repo put there.

And, as with every other check-*.py here: this says a loadable binary was
produced, not that the game RUNS. Necessary, not sufficient.
"""
import struct
import sys

# ELF, 32-bit little-endian. The SH-4 is little-endian, which is worth saying
# because the other two big consoles in this repo with a cross ELF -- the N64
# and the Wii -- are both big-endian, and a checker copied from either would
# read every field backwards.
ELF_MAGIC = b"\x7fELF"
ELFCLASS32 = 1
ELFDATA2LSB = 1
ET_EXEC = 2
EM_SH = 42
PT_LOAD = 1

# Main RAM, as the SH-4 sees it through its cached window. 16 MiB at
# 0x8c000000, and KallistiOS links a program at 0x8c010000 -- the first 64 KiB
# are reserved for the boot ROM's own use, which is why a binary linked at
# 0x8c000000 builds perfectly and does not run.
RAM_BASE = 0x8C000000
RAM_TOP = RAM_BASE + 16 * 1024 * 1024
LOAD_ADDRESS = 0x8C010000

# scramble.c's constants, named rather than inlined so the transcription can
# be checked against the source line by line.
SCRAMBLE_MAXCHUNK = 2048 * 1024
SCRAMBLE_SLICE = 32
SCRAMBLE_MUL = 2109
SCRAMBLE_ADD = 9273

# How many bytes of the descrambled image are compared against the ELF. The
# whole first loadable segment, capped: a mismatch shows up in the first few
# instructions, and reading a 1.5 MB game twice to prove it is already proven
# buys nothing.
COMPARE_LIMIT = 64 * 1024


def descramble(data):
    """The inverse of KallistiOS's `scramble`, transcribed from its load_file().

    scramble.c reads a SCRAMBLED file and writes memory in the descrambled
    order, which is exactly this direction. The seed is the file's own length,
    so a file of a different size descrambles to noise -- which is one of the
    ways a stale BIN gets caught.
    """
    size = len(data)
    out = bytearray(size)

    seed = size & 0xFFFF

    def rand():
        nonlocal seed
        seed = (seed * SCRAMBLE_MUL + SCRAMBLE_ADD) & 0x7FFF
        return (seed + 0xC000) & 0xFFFF

    src = 0
    dst = 0
    remaining = size
    chunk = SCRAMBLE_MAXCHUNK

    while chunk >= SCRAMBLE_SLICE:
        while remaining >= chunk:
            slices = chunk // SCRAMBLE_SLICE
            idx = list(range(slices))

            for i in range(slices - 1, -1, -1):
                x = (rand() * i) >> 16
                idx[i], idx[x] = idx[x], idx[i]
                at = dst + SCRAMBLE_SLICE * idx[i]
                out[at : at + SCRAMBLE_SLICE] = data[src : src + SCRAMBLE_SLICE]
                src += SCRAMBLE_SLICE

            remaining -= chunk
            dst += chunk
        chunk >>= 1

    # The trailing partial slice is copied straight through, as scramble.c's
    # final `load()` does.
    if remaining:
        out[dst : dst + remaining] = data[src : src + remaining]

    return bytes(out)


def elf_load_image(d):
    """The ELF's loadable bytes, flattened the way `objcopy -O binary` would.

    Returns (entry, lowest_address, image) or raises ValueError. Segments are
    placed at their offset from the lowest load address and the gaps are
    zero-filled, which is what objcopy does; .bss contributes memsz but no
    file bytes, so it is deliberately not written.
    """
    if len(d) < 52 or d[:4] != ELF_MAGIC:
        raise ValueError("not an ELF")
    if d[4] != ELFCLASS32:
        raise ValueError(f"ELF class is {d[4]}, not 32-bit")
    if d[5] != ELFDATA2LSB:
        raise ValueError(
            f"ELF data encoding is {d[5]}, not little-endian -- an SH-4 is "
            f"little-endian, unlike this repo's other cross targets"
        )

    etype, machine = struct.unpack_from("<HH", d, 0x10)
    if etype != ET_EXEC:
        raise ValueError(f"e_type is {etype}, not {ET_EXEC} (ET_EXEC)")
    if machine != EM_SH:
        raise ValueError(f"e_machine is {machine}, not {EM_SH} (EM_SH)")

    entry = struct.unpack_from("<I", d, 0x18)[0]
    phoff = struct.unpack_from("<I", d, 0x1C)[0]
    phentsize = struct.unpack_from("<H", d, 0x2A)[0]
    phnum = struct.unpack_from("<H", d, 0x2C)[0]

    segs = []
    for i in range(phnum):
        off = phoff + i * phentsize
        if off + 32 > len(d):
            raise ValueError("the program header table runs past the file")
        p_type, p_offset, p_vaddr, _p_paddr, p_filesz = struct.unpack_from(
            "<IIIII", d, off
        )
        if p_type == PT_LOAD and p_filesz > 0:
            segs.append((p_vaddr, p_offset, p_filesz))

    if not segs:
        raise ValueError("no loadable segment with file content")

    lowest = min(v for v, _o, _s in segs)
    highest = max(v + s for v, _o, s in segs)
    image = bytearray(highest - lowest)
    for vaddr, offset, filesz in segs:
        image[vaddr - lowest : vaddr - lowest + filesz] = d[offset : offset + filesz]

    return entry, lowest, bytes(image)


def check(elf_path, bin_path):
    errs = []

    try:
        elf = open(elf_path, "rb").read()
    except OSError as e:
        print(f"Dreamcast check FAILED: cannot read {elf_path}: {e}")
        return False
    scrambled = None
    if bin_path is not None:
        try:
            scrambled = open(bin_path, "rb").read()
        except OSError as e:
            print(f"Dreamcast check FAILED: cannot read {bin_path}: {e}")
            return False

    try:
        entry, lowest, image = elf_load_image(elf)
    except ValueError as e:
        print(f"Dreamcast check FAILED for {elf_path}:")
        print(f"  - {e}")
        return False

    if not (RAM_BASE <= entry < RAM_TOP):
        errs.append(
            f"the entry point is 0x{entry:08X}, outside main RAM "
            f"(0x{RAM_BASE:08X}..0x{RAM_TOP:08X})"
        )
    if lowest != LOAD_ADDRESS:
        errs.append(
            f"the lowest load address is 0x{lowest:08X}, not 0x{LOAD_ADDRESS:08X} "
            f"-- the first 64 KiB of RAM belong to the boot ROM, so a binary "
            f"linked lower builds perfectly and does not run"
        )

    if scrambled is None:
        # Reduced mode -- see main(). The ELF checks above have all run; there
        # is simply no second file to agree with.
        pass
    elif len(scrambled) == 0:
        errs.append(f"{bin_path} is empty; objcopy or scramble did not run")
    elif len(scrambled) > len(image):
        errs.append(
            f"{bin_path} is {len(scrambled)} bytes but the ELF's loadable image "
            f"is only {len(image)}; that file did not come from this ELF"
        )
    else:
        #
        # THE CROSS-CHECK. See this file's docstring for why nothing else can
        # substitute for it.
        #
        flat = descramble(scrambled)
        n = min(len(flat), len(image), COMPARE_LIMIT)

        if n == 0:
            errs.append("nothing to compare; both files are shorter than a slice")
        elif flat[:n] != image[:n]:
            # Which of the three failures it is, named rather than left to the
            # reader -- the raw file is the most useful discriminator.
            if scrambled[:n] == image[:n]:
                detail = (
                    "the file matches the ELF WITHOUT descrambling, so "
                    "`scramble` never ran and a console will not boot it"
                )
            elif scrambled[:4] == ELF_MAGIC or flat[:4] == ELF_MAGIC:
                detail = (
                    "an ELF header appears in the payload, so `objcopy` never "
                    "flattened it"
                )
            else:
                detail = (
                    "it descrambles to neither this ELF nor itself, so it was "
                    "built from a DIFFERENT ELF -- most likely the ELF was "
                    "rebuilt and the binary was not"
                )
            first = next(
                (i for i in range(n) if flat[i] != image[i]), 0
            )
            errs.append(
                f"{bin_path} does not descramble to {elf_path}: first difference "
                f"at byte {first}. {detail}"
            )

    if errs:
        print(f"Dreamcast check FAILED:")
        for e in errs:
            print(f"  - {e}")
        return False

    if scrambled is None:
        print(
            f"Dreamcast check OK (ELF ONLY): {elf_path} - SH-4 ELF, entry "
            f"0x{entry:08X}, loaded at 0x{lowest:08X}, {len(image)} bytes of "
            f"image. NO 1ST_READ.BIN was given, so the scramble cross-check -- "
            f"the part of this checker that matters -- did NOT run."
        )
        return True

    print(
        f"Dreamcast check OK: {elf_path} - SH-4 ELF, entry 0x{entry:08X}, "
        f"loaded at 0x{lowest:08X}, {len(image)} bytes of image; "
        f"{bin_path} - {len(scrambled)} bytes that descramble to match it"
    )
    return True


def main(argv):
    #
    # TWO ARGUMENTS IS THE REAL MODE; ONE IS A REDUCED ONE, AND IT SAYS SO.
    #
    # smoke.sh always passes both, because the cross-check between them is the
    # whole point of this file. forge/import.js's ORACLES table cannot: it
    # calls every console's oracle with the single artefact path build.sh
    # reported, and this console reports two. Rather than leave the Dreamcast
    # out of that table -- which would mean an imported project got no
    # byte-level check at all -- one argument validates the ELF alone and the
    # OK line states that the agreement was not checked.
    #
    if len(argv) == 2:
        ok = check(argv[1], None)
        sys.exit(0 if ok else 1)

    if len(argv) != 3:
        sys.exit("usage: check-dreamcast.py <file.elf> [1ST_READ.BIN]")

    try:
        ok = check(argv[1], argv[2])
    except Exception as e:  # noqa: BLE001 - a crash here is a failed check
        print(f"Dreamcast check FAILED: {e}")
        sys.exit(1)

    if not ok:
        sys.exit(1)


if __name__ == "__main__":
    main(sys.argv)
