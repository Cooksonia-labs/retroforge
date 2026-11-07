#!/usr/bin/env python3
"""Bake a Wavefront .obj into the vertex arrays GX draws from.

    python3 scripts/obj2gx.py templates/stealth-3d/data/courier.obj \\
            -o templates/stealth-3d/data/courier.bin

    python3 scripts/obj2gx.py --check templates/stealth-3d/data/courier.bin

WHY A BAKE AND NOT A LOADER. A .obj is text: floats in decimal, faces as
one-based indices into three separate lists, and no index buffer at all. A
console parsing that at startup would be spending its one load window on
`strtod`, and GX cannot draw from it in any case -- it reads POSITION, NORMAL
and TEXCOORD out of flat arrays with a fixed stride, through indices it is
handed. So the conversion happens here, once, on a machine with a filesystem
and a float parser, and the console reads bytes it can point an array at.

THE .obj STAYS, AND THAT IS THE POINT. It is committed beside the .bin as the
editable source: open it in Blender, replace it, rebuild. "The generated source
is ALWAYS visible, editable and rebuildable by the user; never a black box" is
the first line of CLAUDE.md, and a mesh that only existed as a C array would be
exactly the black box it rules out.

BIG-ENDIAN, BECAUSE THE TARGET IS. powerpc-eabi is big-endian and the host this
runs on is not, so every number here is written with an explicit '>' -- struct's
native order would produce a file that loads perfectly on the dev machine's
host tests and draws garbage on the console. CLAUDE.md's rule about never
assuming a C type's width is the same hazard one layer along.

WELDED BY TRIPLE, NOT BY POSITION. An .obj face names a position, a normal and
a texcoord separately, so one position can appear with several normals -- which
is how a cube gets flat faces from eight corners. Welding by position alone
would average those normals and round the cube off; welding by the (v, vn, vt)
triple keeps each distinct combination as its own vertex, which is what a
single GX array set can represent.

STDLIB ONLY, as scripts/gen-art.py is and for the same reasons: nothing
third-party is installed on this machine or in the container, CI installs
nothing, and CLAUDE.md forbids adding a dependency without asking.
"""

from __future__ import annotations

import argparse
import struct
import sys

MAGIC = b"RFM1"
VERSION = 1

FLAG_NORMALS = 1 << 0
FLAG_TEXCOORDS = 1 << 1

# 40 bytes: magic, version, flags, two counts, the bounding box, and four
# reserved bytes so a later field does not have to move the arrays.
HEADER_SIZE = 40

# 4096 vertices. The index array is u16, so 65535 is the format's ceiling --
# this is far below it on purpose. A starter mesh is tens of vertices, and a
# model that needs thousands is a finding about the 60fps budget rather than
# something to accept silently; it is refused with the number so somebody can
# decide rather than discover.
MAX_VERTICES = 4096

# 12288 indices, i.e. 4096 triangles. Same reasoning.
MAX_INDICES = 12288


class ObjError(Exception):
    """A .obj this cannot bake, with the line that could not be read."""


def _floats(parts, want, lineno, what):
    if len(parts) < want:
        raise ObjError(f"line {lineno}: {what} needs {want} numbers, got {len(parts)}")
    out = []
    for raw in parts[:want]:
        try:
            out.append(float(raw))
        except ValueError as exc:
            raise ObjError(f"line {lineno}: {what} has {raw!r}, which is not a number") from exc
    return out


def _one_based(raw, count, lineno, what):
    """An .obj index: one-based, and negative means relative to the end."""
    try:
        index = int(raw)
    except ValueError as exc:
        raise ObjError(f"line {lineno}: {what} index {raw!r} is not a whole number") from exc
    if index == 0:
        raise ObjError(f"line {lineno}: {what} index 0 -- .obj indices start at 1")
    resolved = index - 1 if index > 0 else count + index
    if not 0 <= resolved < count:
        raise ObjError(
            f"line {lineno}: {what} index {index} is outside the {count} declared"
        )
    return resolved


def parse_obj(text):
    """Reads an .obj into positions, normals, texcoords and triangles.

    Returns (vertices, triangles) where a vertex is
    ((x, y, z), (nx, ny, nz) | None, (u, v) | None) and a triangle is a tuple
    of three indices into `vertices`.
    """
    positions = []
    normals = []
    texcoords = []

    # The weld table: a (v, vn, vt) triple to its index in `vertices`.
    seen = {}
    vertices = []
    triangles = []

    for lineno, raw_line in enumerate(text.splitlines(), start=1):
        line = raw_line.split("#", 1)[0].strip()
        if not line:
            continue
        parts = line.split()
        tag = parts[0]
        rest = parts[1:]

        if tag == "v":
            positions.append(tuple(_floats(rest, 3, lineno, "v")))
        elif tag == "vn":
            normals.append(tuple(_floats(rest, 3, lineno, "vn")))
        elif tag == "vt":
            texcoords.append(tuple(_floats(rest, 2, lineno, "vt")))
        elif tag == "f":
            if len(rest) < 3:
                raise ObjError(f"line {lineno}: a face needs at least 3 corners")
            corners = []
            for corner in rest:
                fields = corner.split("/")
                v = _one_based(fields[0], len(positions), lineno, "vertex")
                vt = None
                vn = None
                if len(fields) > 1 and fields[1] != "":
                    vt = _one_based(fields[1], len(texcoords), lineno, "texcoord")
                if len(fields) > 2 and fields[2] != "":
                    vn = _one_based(fields[2], len(normals), lineno, "normal")

                key = (v, vn, vt)
                if key not in seen:
                    seen[key] = len(vertices)
                    vertices.append((
                        positions[v],
                        normals[vn] if vn is not None else None,
                        texcoords[vt] if vt is not None else None,
                    ))
                corners.append(seen[key])

            # FAN-TRIANGULATED, and only for CONVEX faces -- which every face a
            # modeller exports as a quad is. A concave n-gon fanned from its
            # first corner produces triangles outside itself, so this is stated
            # rather than silently assumed: keep faces convex, or triangulate
            # in the modeller.
            for i in range(1, len(corners) - 1):
                triangles.append((corners[0], corners[i], corners[i + 1]))
        # Everything else -- o, g, s, usemtl, mtllib -- is grouping or material
        # information this format does not carry, and is skipped rather than
        # refused: a .obj straight out of Blender has all of it.

    if not vertices:
        raise ObjError("no faces -- a mesh with vertices and no `f` lines draws nothing")
    return vertices, triangles


def bake(vertices, triangles):
    """Vertices and triangles to the blob the console reads."""
    if len(vertices) > MAX_VERTICES:
        raise ObjError(
            f"{len(vertices)} vertices, over the {MAX_VERTICES} this format carries. "
            "That is a question about the frame budget, not a limit to raise quietly."
        )
    index_count = len(triangles) * 3
    if index_count > MAX_INDICES:
        raise ObjError(
            f"{len(triangles)} triangles ({index_count} indices), over the "
            f"{MAX_INDICES // 3} this format carries."
        )

    # ALL OR NOTHING per attribute. GX reads an array with one stride for every
    # vertex, so a mesh where half the corners have normals cannot be drawn
    # from one array set -- and silently writing a zero normal for the rest
    # would light those faces black, which looks like a shading bug a long way
    # from here.
    has_normals = all(v[1] is not None for v in vertices)
    has_texcoords = all(v[2] is not None for v in vertices)
    partial_normals = any(v[1] is not None for v in vertices) and not has_normals
    partial_texcoords = any(v[2] is not None for v in vertices) and not has_texcoords
    if partial_normals:
        raise ObjError("some faces give normals and some do not -- GX needs one array for all")
    if partial_texcoords:
        raise ObjError("some faces give texcoords and some do not -- GX needs one array for all")

    flags = (FLAG_NORMALS if has_normals else 0) | (FLAG_TEXCOORDS if has_texcoords else 0)

    xs = [v[0][0] for v in vertices]
    ys = [v[0][1] for v in vertices]
    zs = [v[0][2] for v in vertices]
    bounds = (min(xs), min(ys), min(zs), max(xs), max(ys), max(zs))

    out = bytearray()
    out += MAGIC
    out += struct.pack(">HHHH", VERSION, flags, len(vertices), index_count)
    out += struct.pack(">6f", *bounds)
    out += b"\0\0\0\0"
    assert len(out) == HEADER_SIZE, f"header is {len(out)} bytes, not {HEADER_SIZE}"

    for position, _normal, _texcoord in vertices:
        out += struct.pack(">3f", *position)
    if has_normals:
        for _position, normal, _texcoord in vertices:
            out += struct.pack(">3f", *normal)
    if has_texcoords:
        for _position, _normal, texcoord in vertices:
            out += struct.pack(">2f", *texcoord)
    for triangle in triangles:
        out += struct.pack(">3H", *triangle)

    return bytes(out)


def expected_size(vertex_count, index_count, flags):
    size = HEADER_SIZE + vertex_count * 12
    if flags & FLAG_NORMALS:
        size += vertex_count * 12
    if flags & FLAG_TEXCOORDS:
        size += vertex_count * 8
    return size + index_count * 2


def check(blob, *, source="a model"):
    """Reads a blob back and refuses anything the console's loader would.

    The ORACLE, and it is deliberately stricter than "the magic is right". A
    header check passes a truncated container -- the lesson Prompt 25 recorded
    the hard way -- so the size implied by the counts is computed and compared
    against the bytes actually present, and every index is checked against the
    vertex count. A model whose indices point past the end draws from whatever
    follows it in memory, which on a console is somebody else's texture.
    """
    if len(blob) < HEADER_SIZE:
        raise ObjError(f"{source} is {len(blob)} bytes, shorter than the {HEADER_SIZE}-byte header")
    if blob[:4] != MAGIC:
        raise ObjError(f"{source} does not start with {MAGIC.decode()} -- got {blob[:4]!r}")

    version, flags, vertex_count, index_count = struct.unpack(">HHHH", blob[4:12])
    if version != VERSION:
        raise ObjError(f"{source} is version {version}; this reads version {VERSION}")
    if flags & ~(FLAG_NORMALS | FLAG_TEXCOORDS):
        raise ObjError(f"{source} sets unknown flags {flags:#x}")
    if vertex_count == 0 or index_count == 0:
        raise ObjError(f"{source} declares {vertex_count} vertices and {index_count} indices")
    if index_count % 3 != 0:
        raise ObjError(f"{source} declares {index_count} indices, which is not whole triangles")

    want = expected_size(vertex_count, index_count, flags)
    if len(blob) != want:
        raise ObjError(
            f"{source} is {len(blob)} bytes; its own header says it should be {want}. "
            "A header that parses is not a file that is all there."
        )

    bounds = struct.unpack(">6f", blob[12:36])
    for axis, (low, high) in enumerate(zip(bounds[:3], bounds[3:])):
        if not low <= high:
            raise ObjError(f"{source} has an inverted bounding box on axis {axis}")

    indices = struct.unpack(f">{index_count}H", blob[want - index_count * 2:])
    worst = max(indices)
    if worst >= vertex_count:
        raise ObjError(
            f"{source} has an index of {worst} against {vertex_count} vertices -- "
            "it would draw from memory that is not its own"
        )

    return {
        "version": version,
        "flags": flags,
        "vertices": vertex_count,
        "indices": index_count,
        "triangles": index_count // 3,
        "bounds": bounds,
        "bytes": len(blob),
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("input", help="a .obj to bake, or a .bin to --check")
    parser.add_argument("-o", "--output", help="where to write the blob")
    parser.add_argument(
        "--check", action="store_true",
        help="read a baked blob back and refuse anything the console's loader would",
    )
    args = parser.parse_args(argv)

    try:
        if args.check:
            with open(args.input, "rb") as handle:
                info = check(handle.read(), source=args.input)
            print(
                f"obj2gx.py: {args.input} OK -- {info['vertices']} vertices, "
                f"{info['triangles']} triangles, {info['bytes']} bytes, flags {info['flags']:#x}"
            )
            return 0

        if not args.output:
            parser.error("baking needs -o/--output")

        with open(args.input, "r", encoding="utf-8") as handle:
            vertices, triangles = parse_obj(handle.read())
        blob = bake(vertices, triangles)

        # RE-READ AND RE-CHECK, the way scripts/gen-art.py verifies its own
        # IHDR rather than trusting what it just wrote. A generator that
        # validated its inputs and not its output is a generator whose bug
        # reaches the console.
        check(blob, source="the blob just baked")

        with open(args.output, "wb") as handle:
            handle.write(blob)
        print(
            f"obj2gx.py: {args.input} -> {args.output} "
            f"({len(vertices)} vertices, {len(triangles)} triangles, {len(blob)} bytes)"
        )
        return 0
    except ObjError as error:
        sys.stderr.write(f"obj2gx.py: {error}\n")
        return 1
    except OSError as error:
        sys.stderr.write(f"obj2gx.py: {error}\n")
        return 1


if __name__ == "__main__":
    sys.exit(main())
