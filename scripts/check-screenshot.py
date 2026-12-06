#!/usr/bin/env python3
"""check-screenshot.py <frame> [...]
       check-screenshot.py --differs <before> <after>

Decides whether a captured emulator frame shows anything, and whether two
frames differ. Prompt 41's second and third checks, arithmetic rather than a
human eyeball.

    python3 scripts/check-screenshot.py build/verify/gba/shot-a.ppm
    python3 scripts/check-screenshot.py --differs shot-a.ppm shot-b.ppm

WHY A FRAME IS NOT ENOUGH ON ITS OWN. `scripts/check-gba-boot.sh` and the four
gates beside it prove an emulator RAN the artifact; none of them can say what
was on screen. An emulator that boots a ROM drawing nothing exits 0 and looks
identical to one running a game. So does a capture taken before the emulator
painted -- which is not hypothetical: the first xclock control written for this
file came back with ONE distinct colour because its settle was two seconds
instead of four, and a too-short settle is indistinguishable from a broken
game. Every threshold below is therefore a measurement, and the controls that
produced it are named.

THE MEASUREMENTS, taken on this machine from real emulator output rather than
chosen. `xclock` under Xvfb is the capture control CLAUDE.md already uses for
the Nintendo DS; the two Game Boy frames are SameBoy's own guard ROM, run as a
DMG and as a CGB:

    frame                        size     colours  coverage  variance
    xclock, painted            512x768       199     7.59%      4461
    xclock, nothing drawn      512x768         1     0.00%         0
    SameBoy probe, DMG         160x144         2     0.13%        85
    SameBoy probe, CGB         160x144         4     6.88%      3398

COVERAGE IS THE LOAD-BEARING STATISTIC, not the colour count. The DMG frame has
TWO distinct colours and is still nothing: thirty pixels of 23,040 differ from
white, because that probe ROM is a `jr $` spin loop and what little is on
screen was left by the boot ROM. A colour-count floor alone passes it. So the
primary test is the share of pixels that differ from the modal colour, and
COVERAGE_FLOOR sits at 1%, in the gap between 0.13% (a ROM that draws nothing)
and 6.88% (the same ROM where the hardware did paint) -- 7.7x clear of the
first and 6.9x clear of the second. check-genesis-boot.sh's event-bytes floor
was picked the same way, out of a 20x gap.

NO COVERAGE CEILING, which the first draft of this file had and was wrong.
Coverage is one minus the modal share, so a tilemap filling the screen scores
close to 100% and is perfectly legitimate -- a ceiling would fail the games
that draw the most. What a ceiling is actually useful against is a DECODER
bug: a wrong stride or an unhonoured channel mask turns a real frame into
noise, and noise has a distinct colour for nearly every pixel. That is what
NOISE_CEILING bounds, and it is a check on this file rather than on the game.

WHAT THIS DOES NOT PROVE. That the game is the game, that the picture is
right, or that anything is in the right place. It proves a frame carries
content and that an injected input changed it. Judging whether a screenshot
looks correct is `node forge/cli.js review <slug> <png>`, which asks a model,
and the playtest is still a person's.

THE EXIT CODES SPLIT TWO FAILURES THAT NEED DIFFERENT PEOPLE.

    0   the frame carries content (or the two frames differ)
    1   the frame is BLANK, or the two frames are the same -- the game or the
        emulator is at fault, and the verdict is about the artifact
    2   I CANNOT ANSWER: wrong arguments, or a file this cannot decode. The
        harness is at fault and nothing has been learned about the artifact

A caller that treated every non-zero as "the game is broken" would report a
failed capture as a blank screen and send somebody looking in the wrong place.
`scripts/verify.sh` keeps them apart for that reason. 2 therefore DOMINATES in
a multi-file sweep: one undecodable frame makes the whole run's evidence
suspect, which is a different conclusion from one blank frame among several.

THE FORMATS ARE THE ONES THIS REPO'S EMULATORS ACTUALLY PRODUCE, and no
others, because a decoder for a format nothing emits is untested code:

    PPM/PGM   `xwd | xwdtopnm`, which is how the DS frame is already captured
              and why toolchain/Dockerfile.desmume installs netpbm -- its own
              comment says it is there "so a Python checker can read it
              without a third-party image library". This is that checker.
    BMP       SameBoy's `tester`, the one frame dump in the repo that works
    PNG       Dolphin's frame dump, which needs no FFmpeg and so writes PNGs
              directly -- for the day scripts/preview.sh exits 0

No third-party library, because there is none to have: this machine has
neither PIL nor numpy, and CI installs nothing.
"""
import collections
import struct
import sys


# A frame must carry at least this share of pixels away from its modal colour.
# Measured: 0.13% for a Game Boy ROM that draws nothing, 6.88% for the same ROM
# with the hardware painting. See the docstring.
COVERAGE_FLOOR = 0.01

# Two distinct colours at the absolute minimum; one is a flat fill.
COLOURS_FLOOR = 2

# A guard on THIS FILE, not on the game: a mis-decoded frame looks like noise,
# and noise has a distinct colour for nearly EVERY pixel. Real frames measure
# 0.05% (xclock, 199 colours over 393,216 pixels) and 0.02% (SameBoy), so the
# bound is nowhere near them -- it is set high on purpose, because the cost of
# getting it wrong is refusing a legitimately detailed frame, and the thing it
# catches scores 100%. Breaching it raises rather than fails: the message
# blames this decoder, so the exit code must say "I cannot answer" rather than
# "the game is blank".
NOISE_CEILING = 0.90

# For --differs: the share of pixels that must change. Measured at 6.95%
# between SameBoy's DMG and CGB frames of the same ROM, and 0% between a frame
# and itself. A handful of pixels is not a visible change.
DIFFERS_FLOOR = 0.001


class Undecodable(Exception):
    """The file cannot be read as a frame, so no verdict is available."""


# ---------------------------------------------------------------------------
# Decoders. Each returns (width, height, pixels), where pixels is a list of
# equal-length bytes objects -- one per pixel, in whatever channel order the
# format uses. Nothing here cares which order: every statistic below counts
# and compares pixels, and none of them interprets a channel.
# ---------------------------------------------------------------------------
def decode_pnm(d):
    """Binary PPM (P6, RGB) or PGM (P5, grey), as xwdtopnm writes them."""
    magic = d[:2]
    if magic not in (b"P5", b"P6"):
        raise Undecodable(
            f"netpbm magic {magic!r} is not P5 or P6; the ASCII variants "
            "P1-P4 are not produced by anything here"
        )
    stride = 1 if magic == b"P5" else 3

    # Header fields are whitespace separated with '#' comments allowed
    # anywhere between them, and EXACTLY ONE whitespace byte follows the last
    # field -- the pixel data begins at the next byte, which may itself be a
    # space and must not be eaten.
    pos = 2
    fields = []
    while len(fields) < 3:
        while pos < len(d) and d[pos:pos + 1].isspace():
            pos += 1
        if d[pos:pos + 1] == b"#":
            while pos < len(d) and d[pos:pos + 1] != b"\n":
                pos += 1
            continue
        start = pos
        while pos < len(d) and not d[pos:pos + 1].isspace():
            pos += 1
        if start == pos:
            raise Undecodable("truncated netpbm header")
        try:
            fields.append(int(d[start:pos]))
        except ValueError:
            raise Undecodable(f"netpbm header field {d[start:pos]!r} is not a number")
    pos += 1

    width, height, maxval = fields

    # SIXTEEN BITS A SAMPLE IS THE COMMON CASE HERE, NOT THE EXOTIC ONE, and
    # that is measured. `xwd | xwdtopnm` over the DS gate's root window emits
    # maxval 255; the same pipeline over mGBA's own window emits maxval 65535
    # and says so on stderr ("Producing maxval 65535 output"). Refusing it
    # would have failed every GBA capture while the netpbm file was perfectly
    # good.
    #
    # Scaled down to 8 bits rather than carried at 16, so one set of
    # thresholds covers every console: the colour count and the variance of a
    # 16-bit frame are not comparable with the measurements COVERAGE_FLOOR was
    # chosen from. The arithmetic is exact for anything that began as 8-bit --
    # netpbm widens v8 to v8 * 257, and v * 255 // 65535 returns v8.
    #
    # DO NOT "SIMPLIFY" THIS TO THE HIGH BYTE EXPECTING A TEST TO OBJECT. The
    # two differ by at most one, and every statistic here -- distinct colours,
    # the modal share, a pixel comparison -- is invariant under adding one to
    # every sample, so no assertion in the suite can tell them apart. A
    # mutation to `p[2 * c]` survives on purpose. The byte ORDER is a
    # different matter and is covered.
    if maxval == 255:
        return width, height, _slice(d, pos, width, height, stride, "netpbm")
    if maxval != 65535:
        raise Undecodable(
            f"netpbm maxval is {maxval}; only 255 and 65535 are handled"
        )

    wide = _slice(d, pos, width, height, stride * 2, "netpbm")
    pixels = [
        bytes(
            ((p[2 * c] << 8 | p[2 * c + 1]) * 255) // 65535
            for c in range(stride)
        )
        for p in wide
    ]
    return width, height, pixels


def decode_bmp(d):
    """BMP, 24-bit BI_RGB or 32-bit BI_BITFIELDS, bottom-up or top-down.

    THE SIZE FIELDS ARE NOT TRUSTED, and that is measured rather than
    defensive: SameBoy writes 92,232 into the file-size field and 92,162 into
    the image-size field of a frame that is 92,230 bytes long holding 92,160
    of pixels. Both are two bytes over. A decoder that believed either would
    read past the end of a file that is perfectly good.
    """
    if len(d) < 54:
        raise Undecodable(f"file is {len(d)} bytes; a BMP header alone is 54")
    offset = struct.unpack_from("<I", d, 10)[0]
    header = struct.unpack_from("<I", d, 14)[0]
    if header < 40:
        raise Undecodable(f"BITMAPINFOHEADER is {header} bytes; 40 is the minimum handled")
    width, height, _planes, bpp, compression = struct.unpack_from("<iiHHI", d, 18)

    # A NEGATIVE HEIGHT MEANS TOP-DOWN ROWS, AND THIS DELIBERATELY DOES NOT
    # REORDER THEM -- only the magnitude is taken. SameBoy writes -144, so
    # top-down is the common case here rather than the exotic one, and the
    # first version of this function did reverse bottom-up rows to match.
    #
    # It was removed because no test could defend it: every statistic below --
    # a distinct-colour count, a modal share, a pixel-for-pixel comparison --
    # is independent of the order the pixels arrive in, so a mutation that
    # read every BMP bottom-up SURVIVED the whole suite. A branch a gate
    # cannot observe is a branch that will be wrong silently one day, and this
    # file's job is a multiset of pixels, not a picture.
    #
    # BRING IT BACK THE MOMENT ANY STATISTIC HERE BECOMES POSITIONAL -- where
    # the content sits, a row profile, a region comparison, anything that
    # distinguishes the top of the frame from the bottom. Until then there is
    # nothing for an orientation to be wrong about.
    width, height = abs(width), abs(height)

    if bpp == 24 and compression == 0:
        stride = 3
    elif bpp == 32 and compression in (0, 3):
        stride = 4
    else:
        raise Undecodable(
            f"BMP is {bpp}-bit compression {compression}; only 24-bit BI_RGB "
            "and 32-bit BI_RGB/BI_BITFIELDS are handled"
        )

    # Rows are padded to a 4-byte boundary. At 32bpp that is always a no-op
    # and at 24bpp it is not, so it is computed rather than assumed.
    row_bytes = (width * stride + 3) & ~3
    need = row_bytes * height
    if offset + need > len(d):
        raise Undecodable(
            f"BMP says {width}x{height} at {bpp}bpp from offset {offset}, "
            f"which needs {offset + need} bytes; the file is {len(d)}"
        )

    # A BYTE THIS FORMAT DOES NOT USE MUST BE ZEROED, AND IT IS THE ONE
    # CORRECTION THAT MATTERS IN THE DANGEROUS DIRECTION.
    #
    # None of the statistics below interprets a channel -- a colour count, a
    # modal share and a pixel comparison all give the same answer whatever
    # order the channels arrive in, so the masks do not need honouring to
    # read R from G. But a byte NO channel covers is padding, and if an
    # emulator leaves it uninitialised then a flat blank frame acquires a
    # distinct "colour" per pixel and PASSES. Measured: SameBoy's 32-bit
    # frames carry masks 0xff000000/0x00ff0000/0x0000ff00 and an alpha mask
    # of zero, so byte 0 of every pixel is unused -- and it happens to be
    # 0x00 throughout, which is exactly the luck this must not depend on.
    keep = bytes([0xFF]) * stride
    if stride == 4:
        if header >= 56 and compression == 3:
            rm, gm, bm, am = struct.unpack_from("<IIII", d, 18 + 36)
            union = rm | gm | bm | am
        else:
            # 32-bit BI_RGB is BGRX: the top byte belongs to no channel.
            union = 0x00FFFFFF
        keep = bytes((union >> (8 * i)) & 0xFF for i in range(4))

    pixels = []
    masked = keep != bytes([0xFF]) * stride
    for y in range(height):
        base = offset + y * row_bytes
        for x in range(width):
            i = base + x * stride
            px = d[i:i + stride]
            pixels.append(bytes(b & k for b, k in zip(px, keep)) if masked else px)
    return width, height, pixels


def decode_png(d):
    """PNG, 8-bit non-palette, every filter type, any number of IDATs.

    The chunk walk and the scanline arithmetic are the ones already proved in
    test/forge/gen-art.test.js, which is the repo's only complete pixel
    decoder and is written in JavaScript. scripts/gen-art.py reads the IHDR
    and stops, and is deliberately not imported: its check_texture refuses
    anything but a power-of-two colour-type-6 sprite, which is correct policy
    for a texture and wrong for a screenshot.
    """
    import zlib

    if d[:8] != b"\x89PNG\r\n\x1a\n":
        raise Undecodable("not a PNG (bad signature)")
    if len(d) < 33 or d[12:16] != b"IHDR":
        raise Undecodable("malformed PNG (no IHDR where one is required)")
    width, height, depth, colour, _comp, _filt, interlace = struct.unpack_from(
        ">IIBBBBB", d, 16
    )
    if depth != 8:
        raise Undecodable(f"PNG bit depth is {depth}; only 8 is handled")
    if interlace:
        raise Undecodable("PNG is interlaced; nothing here writes one")

    # EVERY NON-PALETTE 8-BIT TYPE, because a real writer picks the narrowest
    # one it can and the first version of this file guessed too few. Written
    # for colour types 2 and 6 on the grounds that Dolphin's frame dump is
    # RGB; then `pnmtopng` -- the tool beside xwdtopnm in the box that already
    # captures frames -- turned a grey xclock capture into colour type 0 and
    # this refused its own fixture. Palette (3) is still refused by name: no
    # tool in this pipeline emits one for a screenshot, and an untested PLTE
    # path is worth less than a clear message.
    strides = {0: 1, 2: 3, 4: 2, 6: 4}
    if colour == 3:
        raise Undecodable(
            "PNG is palette-indexed (colour type 3); nothing here writes one, "
            "so the PLTE path is deliberately unimplemented rather than untested"
        )
    if colour not in strides:
        raise Undecodable(
            f"PNG colour type is {colour}; 0 (grey), 2 (RGB), 4 (grey+alpha) "
            "and 6 (RGBA) are handled"
        )
    stride = strides[colour]

    idat = bytearray()
    pos = 8
    while pos + 8 <= len(d):
        length, tag = struct.unpack_from(">I4s", d, pos)
        if pos + 12 + length > len(d):
            raise Undecodable(f"PNG chunk {tag!r} runs past EOF")
        if tag == b"IDAT":
            idat += d[pos + 8:pos + 8 + length]
        pos += 12 + length
        if tag == b"IEND":
            break
    if not idat:
        raise Undecodable("PNG carries no IDAT")
    try:
        raw = zlib.decompress(bytes(idat))
    except zlib.error as e:
        raise Undecodable(f"PNG IDAT will not inflate: {e}")

    line_bytes = width * stride
    if len(raw) < height * (line_bytes + 1):
        raise Undecodable(
            f"PNG inflated to {len(raw)} bytes; {width}x{height} at {stride} "
            f"bytes a pixel needs {height * (line_bytes + 1)}"
        )

    pixels = []
    prev = bytearray(line_bytes)
    for y in range(height):
        base = y * (line_bytes + 1)
        ftype = raw[base]
        line = bytearray(raw[base + 1:base + 1 + line_bytes])
        if ftype:
            if ftype > 4:
                raise Undecodable(f"PNG row {y} uses filter type {ftype}")
            for i in range(line_bytes):
                a = line[i - stride] if i >= stride else 0
                b = prev[i]
                c = prev[i - stride] if i >= stride else 0
                if ftype == 1:
                    line[i] = (line[i] + a) & 0xFF
                elif ftype == 2:
                    line[i] = (line[i] + b) & 0xFF
                elif ftype == 3:
                    line[i] = (line[i] + ((a + b) >> 1)) & 0xFF
                else:
                    p = a + b - c
                    pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                    pred = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                    line[i] = (line[i] + pred) & 0xFF
        row = bytes(line)
        pixels.extend(row[x * stride:x * stride + stride] for x in range(width))
        prev = line
    return width, height, pixels


def _slice(d, pos, width, height, stride, what):
    """Cut raw top-down rows into one bytes object per pixel."""
    need = width * height * stride
    if pos + need > len(d):
        raise Undecodable(
            f"{what} says {width}x{height} at {stride} bytes a pixel, which "
            f"needs {pos + need} bytes; the file is {len(d)}"
        )
    return [d[i:i + stride] for i in range(pos, pos + need, stride)]


def decode(path):
    """Dispatch on the file's own magic, not on its extension.

    The opposite of cli/disc-verify.js, which dispatches on the TARGET because
    its failure messages differ per console. Here they do not: there is one
    question and three containers for the answer, and a capture helper that
    changed format would silently stop being checked if the extension decided.
    """
    try:
        d = open(path, "rb").read()
    except OSError as e:
        raise Undecodable(f"cannot read {path}: {e}")
    if not d:
        raise Undecodable("file is empty")
    if d[:2] in (b"P5", b"P6"):
        return decode_pnm(d)
    if d[:2] == b"BM":
        return decode_bmp(d)
    if d[:8] == b"\x89PNG\r\n\x1a\n":
        return decode_png(d)
    raise Undecodable(
        f"first bytes {d[:8]!r} are none of P5/P6 (netpbm), BM (BMP) or a PNG "
        "signature"
    )


# ---------------------------------------------------------------------------
# The statistics.
# ---------------------------------------------------------------------------
def measure(pixels):
    """(distinct colours, coverage, peak per-channel variance)."""
    counts = collections.Counter(pixels)
    total = len(pixels)
    _modal, modal_count = counts.most_common(1)[0]
    coverage = 1.0 - modal_count / total

    # Per channel, over the distinct colours weighted by their counts, which
    # is the same number as over every pixel and costs a great deal less on a
    # 393,216-pixel capture.
    channels = len(pixels[0])
    peak = 0.0
    for ch in range(channels):
        mean = sum(c[ch] * n for c, n in counts.items()) / total
        var = sum(n * (c[ch] - mean) ** 2 for c, n in counts.items()) / total
        peak = max(peak, var)
    return len(counts), coverage, peak


def check(path):
    """True when the frame carries content. Raises Undecodable if unreadable."""
    width, height, pixels = decode(path)
    if not pixels:
        raise Undecodable("decoded to zero pixels")

    colours, coverage, variance = measure(pixels)
    shape = (
        f"{width}x{height}, {colours} colours, {coverage * 100:.2f}% coverage, "
        f"peak channel variance {variance:.1f}"
    )

    # Raised, not failed, and the exit code is the whole point: this says the
    # DECODER is suspect, so it must not come back as "the game drew nothing".
    if colours > len(pixels) * NOISE_CEILING:
        raise Undecodable(
            f"{colours} distinct colours over {len(pixels)} pixels is noise "
            f"rather than a frame ({shape}). Suspect this script -- a wrong "
            "stride or an unhonoured channel mask looks exactly like this"
        )

    errs = []
    if colours < COLOURS_FLOOR:
        errs.append(
            f"{colours} distinct colour(s) -- the frame is a flat fill, so "
            "either nothing was drawn or the capture was taken too early"
        )
    elif coverage < COVERAGE_FLOOR:
        errs.append(
            f"{coverage * 100:.2f}% of pixels differ from the modal colour, "
            f"below the {COVERAGE_FLOOR * 100:.2f}% floor -- that is a few "
            "stray pixels, not a picture"
        )
    if errs:
        print(f"Screenshot check FAILED for {path}:")
        for e in errs:
            print(f"  - {e}")
        print(f"  ({shape})")
        return False

    print(f"Screenshot check OK: {path} - {shape}")
    return True


def differs(before, after):
    """True when the two frames differ enough to call it a visible change."""
    bw, bh, bpx = decode(before)
    aw, ah, apx = decode(after)
    if (bw, bh) != (aw, ah):
        # Not a pass. Two captures of one emulator must be the same size, and
        # a size change means the harness changed something it should not
        # have -- which is not evidence that an input did anything.
        raise Undecodable(
            f"{before} is {bw}x{bh} and {after} is {aw}x{ah}; two captures of "
            "the same run must be the same size"
        )
    if len(bpx[0]) != len(apx[0]):
        raise Undecodable(
            f"{before} has {len(bpx[0])} bytes a pixel and {after} has "
            f"{len(apx[0])}; compare captures in one format"
        )

    changed = sum(1 for b, a in zip(bpx, apx) if b != a)
    share = changed / len(bpx)
    shape = f"{changed}/{len(bpx)} pixels changed ({share * 100:.2f}%)"

    if share < DIFFERS_FLOOR:
        print("Screenshot check FAILED: the injected input changed nothing visible")
        print(f"  - {shape}, below the {DIFFERS_FLOOR * 100:.2f}% floor")
        print(f"  - before: {before}")
        print(f"  - after:  {after}")
        return False

    print(f"Screenshot check OK: the frame changed - {shape}")
    return True


def main(argv):
    if len(argv) < 2:
        print(
            "usage: check-screenshot.py <frame> [...]\n"
            "       check-screenshot.py --differs <before> <after>",
            file=sys.stderr,
        )
        return 2

    if argv[1] == "--differs":
        if len(argv) != 4:
            print(
                "usage: check-screenshot.py --differs <before> <after>",
                file=sys.stderr,
            )
            return 2
        try:
            return 0 if differs(argv[2], argv[3]) else 1
        except Undecodable as e:
            print(f"Screenshot check CANNOT ANSWER: {e}", file=sys.stderr)
            return 2

    if any(a.startswith("--") for a in argv[1:]):
        bad = [a for a in argv[1:] if a.startswith("--")]
        print(
            f"check-screenshot.py: unknown option(s) {' '.join(bad)}; the only "
            "one is --differs",
            file=sys.stderr,
        )
        return 2

    # Every frame is checked before the exit status is decided, so one blank
    # capture does not hide the state of the others. An explicit list, not a
    # generator: all() would short-circuit on the first failure.
    #
    # 2 DOMINATES 1. A file that could not be decoded means the harness is
    # broken and the whole sweep's evidence is suspect, which needs a
    # different person than a game that drew nothing.
    blank = False
    undecodable = False
    for path in argv[1:]:
        try:
            if not check(path):
                blank = True
        except Undecodable as e:
            print(f"Screenshot check CANNOT ANSWER for {path}: {e}", file=sys.stderr)
            undecodable = True
    if undecodable:
        return 2
    return 1 if blank else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
