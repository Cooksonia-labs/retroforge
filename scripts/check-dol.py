#!/usr/bin/env python3
"""check-dol.py <file.dol> [...]

Validates a Wii DOL header. `make` exiting 0 is not proof a usable game was
produced -- it exits 0 just as happily having written nothing, or a file with
no entry point and no code in it. This parses the header instead. Layout is
documented in docs/ARCHITECTURE.md.

    python3 scripts/check-dol.py wii-starter/wii-starter.dol

Lifted verbatim out of .github/workflows/ci.yml, where it was an inline
heredoc, so that every game is gated by the same bytes rather than by a
second copy that drifts. The checks themselves are unchanged -- a gate that
has been proved to work is transcribed, not re-authored.
"""
import struct
import sys


def check(path):
    try:
        d = open(path, "rb").read()
    except OSError as e:
        print(f"DOL check FAILED: cannot read {path}: {e}")
        return False

    errs = []
    if len(d) < 256:
        errs.append(f"file is {len(d)} bytes; the DOL header alone is 256")
    else:
        u32 = lambda o: struct.unpack_from(">I", d, o)[0]
        entry = u32(0xE0)
        if entry == 0:
            errs.append("entry point (0xE0) is zero")
        elif not 0x80000000 <= entry <= 0x8FFFFFFF:
            errs.append(f"entry point 0x{entry:08X} is outside the 0x8xxxxxxx range")
        if not any(u32(0x90 + 4 * i) for i in range(7)):
            errs.append("no text section has a non-zero size")
        for i in range(18):
            off, size = u32(0x00 + 4 * i), u32(0x90 + 4 * i)
            if size and off + size > len(d):
                errs.append(f"section {i} (off 0x{off:X} size 0x{size:X}) runs past EOF")

    if errs:
        print(f"DOL check FAILED for {path}:")
        for e in errs:
            print(f"  - {e}")
        return False

    entry = struct.unpack_from(">I", d, 0xE0)[0]
    print(f"DOL check OK: {path} - {len(d)} bytes, entry point 0x{entry:08X}")
    return True


def main(argv):
    if len(argv) < 2:
        sys.exit("usage: check-dol.py <file.dol> [...]")

    # Every file is checked before the exit status is decided, so one broken
    # .dol does not hide the state of the others.
    if not all([check(path) for path in argv[1:]]):
        sys.exit(1)


if __name__ == "__main__":
    main(sys.argv)
