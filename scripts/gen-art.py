#!/usr/bin/env python3
"""Generate sprite art for a game, as a power-of-two PNG.

    python3 scripts/gen-art.py games/<slug>/data/player.png --name player \\
            --kind creature --width 32 --height 32 --description "a lone diver"

    python3 scripts/gen-art.py --check games/<slug>/data/player.png

WHY THIS EXISTS AT ALL. Until now every pixel in every RetroForge game was a
GRRLIB primitive -- a rectangle, a circle, a line. There was nowhere for an
image to come from and nowhere for one to go. This is the "come from" half:
it writes a real PNG that `bin2s` embeds and `GRRLIB_LoadTexturePNG` loads.

STDLIB ONLY, AND THAT IS A REQUIREMENT RATHER THAN A FLOURISH. Pillow is
installed on neither this machine nor the toolchain container, CI installs
nothing, and `CLAUDE.md` forbids introducing a dependency without asking. So
the PNG is written here with `zlib` and `struct`, which is about forty lines
and removes the question entirely. It follows scripts/gen-sfx.py, which
synthesises all the audio for exactly the same reasons: nothing third-party
ships in the repo, and there is no licence question about any byte of it.

DETERMINISTIC, BYTE FOR BYTE. The same name and description always produce
the same image, so re-running the generator never creates a spurious diff and
a game can be rebuilt from its prompt alone. The randomness is a xorshift32
seeded from sha256(name|description|kind|size) -- written out here rather
than taken from `random`, because the contract is "the same bytes on any
machine and any Python", and the standard library's generator has only ever
promised to be reproducible for a given implementation.

POWER-OF-TWO, ALWAYS. forge/system-prompt.md:328 states the rule and the
consequence of breaking it: "A non-power-of-two texture may draw as nothing
at all rather than erroring." A silent blank is the worst possible failure on
a console nobody here can watch, so the size is checked on the way in AND the
written file is re-read and re-checked on the way out, the way
scripts/make-icon.sh verifies its own IHDR rather than trusting ImageMagick.
"""

from __future__ import annotations

import argparse
import colorsys
import hashlib
import struct
import sys
import zlib
from pathlib import Path

PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"

# 64x64 of RGBA is 16 KB before compression, and every byte of a texture ends
# up in the .dol, which is loaded whole into the Wii's ~88 MB. Sprites this
# size are also simply what the era looked like.
DEFAULT_SIZE = 32
MAX_SIZE = 64

KINDS = ("creature", "ship", "hazard", "prop", "tile")


# ---------------------------------------------------------------------------
# A PNG writer, because there is no library here to do it.
# ---------------------------------------------------------------------------

def _chunk(tag: bytes, payload: bytes) -> bytes:
    """One PNG chunk: length, type, payload, CRC over type+payload."""
    return (
        struct.pack(">I", len(payload))
        + tag
        + payload
        + struct.pack(">I", zlib.crc32(tag + payload) & 0xFFFFFFFF)
    )


def encode_png(pixels: list[list[tuple[int, int, int, int]]]) -> bytes:
    """RGBA8 rows -> PNG bytes.

    Filter type 0 (None) on every scanline. A smarter filter would compress
    better, but these images are two kilobytes and predictability is worth
    more here than bytes: the same input must give the same output forever.
    """
    height = len(pixels)
    width = len(pixels[0])

    raw = bytearray()
    for row in pixels:
        raw.append(0)
        for red, green, blue, alpha in row:
            raw += bytes((red, green, blue, alpha))

    ihdr = struct.pack(
        ">IIBBBBB",
        width, height,
        8,   # bit depth
        6,   # colour type 6 = RGBA
        0,   # compression: deflate
        0,   # filter method 0
        0,   # not interlaced
    )

    return (
        PNG_SIGNATURE
        + _chunk(b"IHDR", ihdr)
        # Fixed level, so the compressed bytes are reproducible.
        + _chunk(b"IDAT", zlib.compress(bytes(raw), 9))
        + _chunk(b"IEND", b"")
    )


def read_png_header(data: bytes) -> tuple[int, int, int, int]:
    """(width, height, bit_depth, colour_type) from a PNG's IHDR.

    Deliberately strict and hand-rolled: this is the check that stands between
    a malformed texture and a game that boots to a blank screen, so it must
    not depend on anything being installed.
    """
    if not data.startswith(PNG_SIGNATURE):
        raise ValueError("not a PNG (bad signature)")
    if len(data) < 33:
        raise ValueError("truncated PNG (no room for IHDR)")
    if data[12:16] != b"IHDR":
        raise ValueError("malformed PNG (first chunk is not IHDR)")
    width, height, depth, colour = struct.unpack(">IIBB", data[16:26])
    return width, height, depth, colour


# ---------------------------------------------------------------------------
# Deterministic randomness.
# ---------------------------------------------------------------------------

class Rng:
    """xorshift32, seeded from a digest.

    Eleven lines, no imports, identical on every machine and every Python.
    That is the whole reason it is here instead of `random`.
    """

    def __init__(self, seed: int) -> None:
        # xorshift has one forbidden state and it is zero.
        self.state = (seed & 0xFFFFFFFF) or 0x1D872B41

    def next(self) -> int:
        x = self.state
        x ^= (x << 13) & 0xFFFFFFFF
        x ^= x >> 17
        x ^= (x << 5) & 0xFFFFFFFF
        self.state = x & 0xFFFFFFFF
        return self.state

    def below(self, bound: int) -> int:
        return self.next() % bound

    def chance(self, numerator: int, denominator: int) -> bool:
        return self.below(denominator) < numerator


def seed_for(name: str, description: str, kind: str, width: int, height: int) -> int:
    digest = hashlib.sha256(
        f"{name}|{description}|{kind}|{width}x{height}".encode("utf-8")
    ).digest()
    return int.from_bytes(digest[:4], "big")


# ---------------------------------------------------------------------------
# Palette.
# ---------------------------------------------------------------------------

def build_palette(rng: Rng) -> dict[str, tuple[int, int, int]]:
    """A base hue, a complement for the accent, and a ramp for shading.

    The hue comes from the seed, so two different sprites in one game do not
    come out the same colour, and the same sprite is the same colour forever
    -- the trick scripts/make-icon.sh already uses for its icon background.
    """
    hue = rng.below(360) / 360.0
    accent_hue = (hue + 0.45) % 1.0
    saturation = 0.55 + rng.below(30) / 100.0

    def rgb(h: float, lightness: float) -> tuple[int, int, int]:
        red, green, blue = colorsys.hls_to_rgb(h, lightness, saturation)
        return (int(red * 255), int(green * 255), int(blue * 255))

    return {
        "outline": rgb(hue, 0.12),
        "dark": rgb(hue, 0.30),
        "body": rgb(hue, 0.50),
        "light": rgb(hue, 0.68),
        "accent": rgb(accent_hue, 0.62),
    }


# ---------------------------------------------------------------------------
# Shape. A mask of 0/1 is grown first, then coloured.
# ---------------------------------------------------------------------------

# THE SHAPE IS DECIDED ON A COARSE GRID AND THEN SCALED UP, which is the
# single thing that makes this read as pixel art rather than as noise. The
# first version of this file rolled a die per PIXEL and then ran a smoothing
# pass; at 32x32 that erodes into filaments, every pixel ends up on an edge,
# and the outline colour swallows the body. Deciding ~5x8 chunky cells and
# blowing them up guarantees the blobs are big enough to have an inside.
CELL_GRID = {
    "creature": (5, 8),
    "ship": (4, 9),
    "hazard": (5, 7),
    "prop": (4, 5),
}


def _cell_grid(rng: Rng, kind: str) -> tuple[list[list[int]], int, int]:
    """A half-width grid of solid/empty cells, column 0 being the centre line.

    Solidity falls off away from the centre column and away from the vertical
    middle, which is what gives a thing a head, a body and feet rather than a
    rectangle.
    """
    cols, rows = CELL_GRID[kind]
    grid = [[0] * cols for _ in range(rows)]

    for y in range(rows):
        # 1.0 at the vertical middle, 0.0 at top and bottom.
        vertical = 1.0 - abs((y / max(rows - 1, 1)) * 2.0 - 1.0)
        for x in range(cols):
            if x == 0:
                # The spine. Kept almost always solid so the sprite is ONE
                # thing -- the mirror doubles this column, so it is the piece
                # everything else hangs off.
                grid[y][x] = 1 if rng.chance(90 if vertical > 0.15 else 45, 100) else 0
                continue
            horizontal = 1.0 - (x / max(cols - 1, 1))
            weight = int(92 * (0.25 + 0.75 * horizontal) * (0.40 + 0.60 * vertical))
            grid[y][x] = 1 if rng.chance(weight, 100) else 0

    if kind == "ship":
        # A nose: the top two rows keep only the spine, so it points.
        for y in range(min(2, rows)):
            for x in range(1, cols):
                grid[y][x] = 0

    # A grid with no spine at all would mirror into two disconnected halves.
    if not any(grid[y][0] for y in range(rows)):
        grid[rows // 2][0] = 1

    grid = _keep_connected(grid, cols, rows)
    return _ensure_mass(grid, cols, rows), cols, rows


# Below this, a sprite is a smudge rather than a character. One unlucky seed
# in a handful lands there, and "your game got a 3-pixel enemy" is not an
# acceptable outcome of a dice roll.
MIN_SOLID_FRACTION = 0.35


def _ensure_mass(grid: list[list[int]], cols: int, rows: int) -> list[list[int]]:
    """GROW the existing silhouette until it has enough body.

    By dilation -- repeatedly adding empty cells that touch a solid one --
    rather than by filling cells in index order. The difference is not
    cosmetic. Filling by index pours the centre column in first, so every
    under-weight sprite converges on the same tall rectangle and four
    different prompts come out looking identical. Dilation grows whatever
    shape the seed actually produced, so a thin thing becomes a bigger thin
    thing and stays its own creature.

    Deterministic: the scan order is fixed, and only cells adjacent to the
    existing shape are eligible, which also keeps it connected for free.
    """
    target = int(cols * rows * MIN_SOLID_FRACTION)
    solid = sum(sum(row) for row in grid)

    while solid < target:
        candidates = [
            (y, x)
            for y in range(rows)
            for x in range(cols)
            if not grid[y][x] and any(
                0 <= y + dy < rows and 0 <= x + dx < cols and grid[y + dy][x + dx]
                for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1))
            )
        ]
        if not candidates:
            # Fully grown and still under target: the grid is as solid as it
            # can get, which is a legitimate (if rare) answer.
            break
        for y, x in candidates:
            if solid >= target:
                break
            grid[y][x] = 1
            solid += 1

    return grid


def _keep_connected(grid: list[list[int]], cols: int, rows: int) -> list[list[int]]:
    """Drop anything not reachable from ONE cell of the spine.

    Floating islands are the other half of why the first version looked like
    static: a detached cell becomes a lump of colour hanging in the air next
    to the creature.

    Seeding from a single cell matters, and getting it wrong is subtle. An
    earlier version seeded the search from EVERY solid spine cell, which
    quietly asserts the spine is connected to itself -- so a spine with a gap
    in it kept both halves and the sprite came out with a detached bar
    floating under its feet. One seed, and the gap does what it should.
    """
    seen = [[False] * cols for _ in range(rows)]
    spine = [y for y in range(rows) if grid[y][0]]
    # The middle-most spine cell, so the body is kept and a stray foot is the
    # thing that gets dropped rather than the other way round.
    start = min(spine, key=lambda y: abs(y - rows // 2))
    stack = [(0, start)]
    while stack:
        x, y = stack.pop()
        if not (0 <= x < cols and 0 <= y < rows) or seen[y][x] or not grid[y][x]:
            continue
        seen[y][x] = True
        stack.extend(((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)))
    return [[1 if seen[y][x] else 0 for x in range(cols)] for y in range(rows)]


def _upscale_mirrored(
    grid: list[list[int]], cols: int, rows: int, width: int, height: int
) -> list[list[int]]:
    """Cells -> pixels, mirrored about the vertical centre line.

    Distance from the centre (not absolute x) picks the cell, so column 0
    lands on the two middle pixels and the result is symmetric by
    construction rather than by a second pass.
    """
    half = width // 2
    mask = [[0] * width for _ in range(height)]
    for y in range(height):
        gy = min(rows - 1, y * rows // height)
        for distance in range(half):
            gx = min(cols - 1, distance * cols // half)
            value = grid[gy][gx]
            mask[y][half - 1 - distance] = value
            mask[y][half + distance] = value
    return mask


def _add_spikes(rng: Rng, mask: list[list[int]], width: int, height: int) -> list[list[int]]:
    """Spurs off the silhouette's outer edge, so a hazard looks like one.

    Grown OUTWARD from whatever the widest solid pixel on that row is, rather
    than drawn down the middle -- a spike inside the body is invisible.
    """
    half = width // 2
    for _ in range(3 + rng.below(3)):
        y = 1 + rng.below(max(1, height - 2))
        outermost = None
        for distance in range(half - 1, -1, -1):
            if mask[y][half - 1 - distance]:
                outermost = distance
                break
        if outermost is None:
            continue
        for step in range(1, 2 + rng.below(3)):
            reach = outermost + step
            if reach < half:
                mask[y][half - 1 - reach] = 1
                mask[y][half + reach] = 1
    return mask


def _tile_mask(rng: Rng, width: int, height: int) -> list[list[int]]:
    """Terrain fills its square; the 1s here mark the darker clusters.

    Clustered on a coarse grid for the same reason as everything else --
    per-pixel noise at this size just looks like dirt on the lens.
    """
    cols = rows = 8
    grid = [[1 if rng.chance(30, 100) else 0 for _ in range(cols)] for _ in range(rows)]
    mask = [[0] * width for _ in range(height)]
    for y in range(height):
        gy = min(rows - 1, y * rows // height)
        for x in range(width):
            gx = min(cols - 1, x * cols // width)
            mask[y][x] = grid[gy][gx]
    return mask


def build_mask(rng: Rng, kind: str, width: int, height: int) -> list[list[int]]:
    if kind == "tile":
        return _tile_mask(rng, width, height)

    grid, cols, rows = _cell_grid(rng, kind)
    mask = _upscale_mirrored(grid, cols, rows, width, height)
    if kind == "hazard":
        mask = _add_spikes(rng, mask, width, height)
    return mask


# ---------------------------------------------------------------------------
# Colouring.
# ---------------------------------------------------------------------------

def _is_edge(mask: list[list[int]], x: int, y: int, width: int, height: int) -> bool:
    for ny, nx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
        if not (0 <= ny < height and 0 <= nx < width) or mask[ny][nx] == 0:
            return True
    return False


def colourise(
    rng: Rng,
    mask: list[list[int]],
    palette: dict[str, tuple[int, int, int]],
    kind: str,
    width: int,
    height: int,
) -> list[list[tuple[int, int, int, int]]]:
    """Mask -> RGBA, with an outline and a top-lit ramp.

    Transparent outside the shape, so sprites composite over the background
    instead of carrying a box around with them.
    """
    transparent = (0, 0, 0, 0)
    pixels = [[transparent] * width for _ in range(height)]

    def lit(y: int) -> tuple[int, int, int]:
        """Lit from above, which is what reads as solid rather than flat."""
        band = y / max(height - 1, 1)
        if band < 0.33:
            return palette["light"]
        return palette["body"] if band < 0.70 else palette["dark"]

    for y in range(height):
        for x in range(width):
            if kind == "tile":
                # Terrain covers its whole square -- the mask marks the
                # darker clusters rather than the solid area.
                colour = palette["dark"] if mask[y][x] else lit(y)
            elif mask[y][x] == 0:
                continue
            elif _is_edge(mask, x, y, width, height):
                colour = palette["outline"]
            else:
                colour = lit(y)
            pixels[y][x] = (*colour, 255)

    if kind in ("creature", "ship"):
        _add_accent(rng, pixels, mask, palette, width, height)
    return pixels


def _add_accent(
    rng: Rng,
    pixels: list[list[tuple[int, int, int, int]]],
    mask: list[list[int]],
    palette: dict[str, tuple[int, int, int]],
    width: int,
    height: int,
) -> None:
    """Two symmetric accent pixels -- eyes, or a cockpit.

    Tiny, and does more than anything else to make a blob look deliberate.
    Placed only where the shape is actually solid, so it never floats.
    """
    row = height // 3
    for candidate in range(row, min(row + max(2, height // 6), height)):
        left = width // 2 - max(2, width // 8)
        right = width - 1 - left
        if 0 <= left < width and mask[candidate][left] and mask[candidate][right]:
            accent = (*palette["accent"], 255)
            pixels[candidate][left] = accent
            pixels[candidate][right] = accent
            return
    # No solid row found; a sprite with no eyes is better than eyes in space.


# ---------------------------------------------------------------------------
# Validation -- used on our own output, and by --check.
# ---------------------------------------------------------------------------

def is_power_of_two(value: int) -> bool:
    return value > 0 and (value & (value - 1)) == 0


def check_texture(path: Path, max_size: int = MAX_SIZE) -> tuple[int, int]:
    """Assert a file is a texture this console can actually draw.

    Raises ValueError naming the problem. Returns (width, height).
    """
    data = path.read_bytes()
    width, height, depth, colour = read_png_header(data)

    if not is_power_of_two(width) or not is_power_of_two(height):
        raise ValueError(
            f"{path}: {width}x{height} is not power-of-two in both dimensions -- "
            "GRRLIB may draw it as nothing at all rather than erroring"
        )
    if width > max_size or height > max_size:
        raise ValueError(f"{path}: {width}x{height} is larger than the {max_size}px cap")
    if depth != 8:
        raise ValueError(f"{path}: bit depth {depth}, expected 8")
    if colour != 6:
        raise ValueError(f"{path}: colour type {colour}, expected 6 (RGBA)")
    return width, height


# ---------------------------------------------------------------------------

def generate(name: str, description: str, kind: str, width: int, height: int) -> bytes:
    rng = Rng(seed_for(name, description, kind, width, height))
    palette = build_palette(rng)
    mask = build_mask(rng, kind, width, height)
    return encode_png(colourise(rng, mask, palette, kind, width, height))


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("path", type=Path, help="PNG to write, or to check with --check")
    ap.add_argument("--check", action="store_true",
                    help="validate an existing PNG instead of writing one")
    ap.add_argument("--name", default="sprite", help="sprite name; part of the seed")
    ap.add_argument("--description", default="", help="what it is; part of the seed")
    ap.add_argument("--kind", default="creature", choices=KINDS)
    ap.add_argument("--width", type=int, default=DEFAULT_SIZE)
    ap.add_argument("--height", type=int, default=DEFAULT_SIZE)
    ap.add_argument("--max-size", type=int, default=MAX_SIZE)
    args = ap.parse_args()

    if args.check:
        try:
            width, height = check_texture(args.path, args.max_size)
        except (OSError, ValueError) as problem:
            print(f"gen-art.py: {problem}", file=sys.stderr)
            return 1
        print(f"gen-art.py: {args.path} is a valid {width}x{height} RGBA texture")
        return 0

    # Refused up front as well as verified afterwards: a caller asking for
    # 30x30 has made a mistake worth naming, not a file worth writing.
    for label, value in (("width", args.width), ("height", args.height)):
        if not is_power_of_two(value):
            print(f"gen-art.py: {label} {value} is not a power of two", file=sys.stderr)
            return 2
        if value > args.max_size:
            print(f"gen-art.py: {label} {value} exceeds the {args.max_size}px cap",
                  file=sys.stderr)
            return 2

    png = generate(args.name, args.description, args.kind, args.width, args.height)
    args.path.parent.mkdir(parents=True, exist_ok=True)
    args.path.write_bytes(png)

    # Re-read what actually landed. make-icon.sh does the same rather than
    # trusting the tool that wrote it, and the habit has already paid once.
    try:
        check_texture(args.path, args.max_size)
    except ValueError as problem:
        print(f"gen-art.py: wrote an invalid texture: {problem}", file=sys.stderr)
        return 1

    print(f"gen-art.py: {args.path} ({args.width}x{args.height} {args.kind}, "
          f"{len(png)} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
