#!/usr/bin/env bash
#
# check-model-build.sh [target]
#
# Proves the ONE seam no unit test can reach: that a baked mesh actually
# travels the whole way into a console binary.
#
#     scripts/gen-obj.py   ->  templates/stealth-3d/assets/courier.obj
#     scripts/obj2gx.py    ->  templates/stealth-3d/data/courier.bin
#     devkitPro bin2s      ->  courier_bin[] + courier_bin.h
#     model_load()         ->  32-byte-aligned arrays, flushed
#     toolchain/build.sh   ->  a .dol with the mesh inside it
#
# Everything either side of that is covered on the host: the two generators by
# test/forge/obj2gx.test.js, the header parser by test/stealth-3d/
# test_model.c, the geometry by test_collide3.c. What none of them can see is
# whether `bin2s` ran at all, whether the generated header is named what
# render.c includes, and whether the loader survived the link.
#
# THE LINKER IS THE REASON THIS EXISTS. bin2s puts each blob in its own named
# section and the link discards sections nothing references -- so a model
# loader that was compiled but never CALLED from main() produces a .dol of the
# same size with the mesh absent, a green build, no warning, and a game that
# draws no figures. docs/ART.md records the same failure for textures, found
# the hard way.
#
# FOUR CHECKS, each for a different way the chain can break silently:
#
#   1. the committed .bin is still what the .obj bakes to -- regenerated and
#      compared byte for byte, because a .bin is a build input here and a stale
#      one would compile perfectly;
#   2. every mesh passes obj2gx.py's own oracle, which is stricter than a
#      header check: it recomputes the size the counts imply and range-checks
#      every index;
#   3. the model loader's anchor symbol is IN the linked ELF -- which is the
#      only evidence that main() reaches it;
#   4. the mesh BYTES are in the .dol, found by searching for the blob's magic
#      and the first vertex -- because the symbol surviving proves the code was
#      kept, not that the data was.
#
#   ./scripts/check-model-build.sh
#   ./scripts/check-model-build.sh gc
#
# Needs docker, like any build here. Takes a minute or two: it compiles a
# console game once.
set -euo pipefail

readonly TARGET="${1:-wii}"
readonly TEMPLATE="stealth-3d"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly SCRIPT_DIR
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd -P)"
readonly REPO_ROOT
readonly TEMPLATE_DIR="$REPO_ROOT/templates/$TEMPLATE"

die() { echo "check-model-build.sh: $*" >&2; exit 1; }
say() { echo "check-model-build.sh: $*"; }

command -v docker >/dev/null 2>&1 || die "docker is not installed or not on PATH"
command -v python3 >/dev/null 2>&1 || die "python3 is not on PATH"
[[ -d "$TEMPLATE_DIR" ]] || die "no such template: $TEMPLATE"

case "$TARGET" in
wii | gc) ;;
*) die "target must be wii or gc, got \"$TARGET\"" ;;
esac

readonly MESHES=(courier watchman crate)

# ---------------------------------------------------------------------------
# 1. THE COMMITTED .bin IS STILL WHAT THE .obj BAKES TO.
#
# The .bin is a committed build INPUT -- see .gitignore for why devkitPro's
# base_rules leaves no choice -- so nothing in a normal build would notice if
# somebody edited an .obj and forgot to re-bake. The symptom would be a game
# that draws the OLD mesh, which looks like the edit not having worked.
# ---------------------------------------------------------------------------
scratch="$(mktemp -d)"
cleanup() { rm -rf "$scratch"; }
trap cleanup EXIT

for mesh in "${MESHES[@]}"; do
    obj="$TEMPLATE_DIR/assets/$mesh.obj"
    committed="$TEMPLATE_DIR/data/$mesh.bin"
    [[ -f "$obj" ]] || die "$obj is missing"
    [[ -f "$committed" ]] || die "$committed is missing -- re-run scripts/obj2gx.py"

    python3 "$SCRIPT_DIR/obj2gx.py" "$obj" -o "$scratch/$mesh.bin" >/dev/null ||
        die "obj2gx.py failed on $obj"

    if ! cmp -s "$committed" "$scratch/$mesh.bin"; then
        echo "check-model-build.sh: $committed is NOT what $obj bakes to." >&2
        echo "Re-run:  python3 scripts/obj2gx.py $obj -o $committed" >&2
        exit 1
    fi
done
say "${#MESHES[@]} committed meshes match their .obj sources"

# The generator is also checked against the arithmetic that produced the .obj,
# so a hand-edited mesh is a named failure rather than a silent one.
python3 "$SCRIPT_DIR/gen-obj.py" --check "$TEMPLATE_DIR/assets" ||
    die "the committed .obj files are not what gen-obj.py produces"

# ---------------------------------------------------------------------------
# 2. EVERY MESH PASSES THE ORACLE, and the oracle is proved to BITE.
#
# A checker that silently stopped parsing looks exactly like a clean build --
# the lesson smoke.sh's GBA and PSP stages record. So one byte of a copy is
# mutated and the checker must refuse it.
# ---------------------------------------------------------------------------
for mesh in "${MESHES[@]}"; do
    python3 "$SCRIPT_DIR/obj2gx.py" --check "$TEMPLATE_DIR/data/$mesh.bin" ||
        die "$mesh.bin failed its own oracle"
done

cp "$TEMPLATE_DIR/data/courier.bin" "$scratch/mutant.bin"
python3 - "$scratch/mutant.bin" <<'MUT'
import sys
p = sys.argv[1]
d = bytearray(open(p, "rb").read())
# Truncate the index array's last entry. Every byte of the header is still
# correct, so only a size check computed from the counts can notice -- which is
# the failure a header check passes.
open(p, "wb").write(d[:-2])
MUT

rc=0
python3 "$SCRIPT_DIR/obj2gx.py" --check "$scratch/mutant.bin" >/dev/null 2>&1 || rc=$?
[[ "$rc" -ne 0 ]] || {
    echo "obj2gx.py --check ACCEPTED a truncated mesh." >&2
    echo "The passes above therefore prove nothing. Fix the checker." >&2
    exit 1
}
say "the mesh oracle refuses a truncated blob, so its passes mean something"

# ---------------------------------------------------------------------------
# 3. THE BUILD, AND THE ANCHOR SYMBOL IN THE LINKED ELF.
# ---------------------------------------------------------------------------
say "building $TEMPLATE for $TARGET"
"$REPO_ROOT/toolchain/build.sh" --target "$TARGET" "$TEMPLATE_DIR" >/dev/null ||
    die "the build failed"

readonly ELF="$TEMPLATE_DIR/$TEMPLATE.elf"
[[ -f "$ELF" ]] || die "no ELF at $ELF to scan"

# THE ABSOLUTE PATH TO nm, AND THIS IS NOT PEDANTRY. `powerpc-eabi-nm` is not
# on the container's PATH -- it lives in $DEVKITPRO/devkitPPC/bin -- so a bare
# invocation fails, and a `| grep -q` over its empty output reports "the symbol
# is absent", which is exactly this script's failure message. The GBA and PSP
# stages in smoke.sh CAN call their nm bare; this one cannot.
docker run --rm --network=none -v "$REPO_ROOT":/work:ro -w /work \
    "${RETROFORGE_IMAGE:-retroforge/toolchain:dev}" \
    sh -c '$DEVKITPRO/devkitPPC/bin/powerpc-eabi-nm "$1" \
           | grep -q rf_stealth3d_model_linked \
           || { echo "the model loader is NOT linked into $1" >&2; exit 1; }' \
    _ "templates/$TEMPLATE/$TEMPLATE.elf" ||
    die "rf_stealth3d_model_linked is absent -- main() does not reach model.c"
say "rf_stealth3d_model_linked is in the ELF"

# ---------------------------------------------------------------------------
# 4. THE MESH BYTES ARE IN THE .dol.
#
# The symbol surviving proves the CODE was kept. It does not prove the DATA
# was: bin2s's blob lives in its own section, and a section nothing references
# is discarded independently of the function that would have read it. So the
# blob is looked for in the finished binary, by its magic and by the bytes of
# its first vertex -- which together cannot plausibly occur by accident.
# ---------------------------------------------------------------------------
if [[ "$TARGET" == wii ]]; then
    readonly DOL="$REPO_ROOT/dist/$TEMPLATE/boot.dol"
else
    readonly DOL="$REPO_ROOT/dist/$TEMPLATE/$TARGET/boot.dol"
fi
[[ -f "$DOL" ]] || die "no .dol at $DOL"

python3 - "$DOL" "$TEMPLATE_DIR/data" "${MESHES[@]}" <<'FIND'
import sys

dol_path, data_dir = sys.argv[1], sys.argv[2]
meshes = sys.argv[3:]
dol = open(dol_path, "rb").read()

missing = []
for name in meshes:
    blob = open(f"{data_dir}/{name}.bin", "rb").read()
    # The header plus the first vertex: 52 bytes, of which 12 are the position
    # floats. The magic alone would match any of the three; the vertex data
    # makes the needle specific to this mesh.
    needle = blob[:52]
    if needle not in dol:
        missing.append(name)

if missing:
    sys.stderr.write(
        "check-model-build.sh: these meshes are NOT in the .dol: "
        f"{', '.join(missing)}\n"
        "The build was green and the binary does not contain them, which is\n"
        "the linker having discarded an unreferenced section. Something in\n"
        "main() has to touch the loader -- see model.h.\n"
    )
    sys.exit(1)

print(f"check-model-build.sh: all {len(meshes)} meshes are in {dol_path}")
FIND

say "PASSED -- the mesh chain reaches the $TARGET binary"
