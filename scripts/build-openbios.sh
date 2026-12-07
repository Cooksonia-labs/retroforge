#!/usr/bin/env bash
#
# build-openbios.sh [output-dir]
#
# Builds OpenBIOS -- an open-source reimplementation of the PlayStation 1 BIOS
# -- from source, in the PS1 toolchain container. Writes openbios.bin and
# openbios.elf to <output-dir> (default: dist/openbios/).
#
# WHY THIS EXISTS: a PS1 emulator needs a BIOS image, and the obvious source is
# a dump from a real console -- which is Sony's copyrighted code and exactly
# what CLAUDE.md's "no vendor SDK files, ever" forbids. OpenBIOS is the clean
# alternative: an independent implementation, buildable from source, with no
# Sony code in it. Nothing is committed to this repository; the image is a
# build artifact like any other and lands in the gitignored dist/.
#
# ---------------------------------------------------------------------------
# WHERE IT LIVES, WHICH TOOK THREE SEARCHES TO ESTABLISH
#
# Every stale reference points at `grumpycoders/pcsx-redux`. Two things moved:
# the GitHub ORG is now `pcsx-redux/pcsx-redux`, and OpenBIOS itself was split
# OUT of that repository into `pcsx-redux/nugget`. A code search against the
# old owner returns zero hits, which reads exactly like "it does not exist any
# more" -- it is what looking in the wrong place produces.
#
# NO PREBUILT IMAGE IS PUBLISHED. nugget's releases carry no assets, so this
# compiles it. The happy accident is that nugget's common.mk declares
#
#     PREFIX ?= mipsel-none-elf
#
# which is precisely the toolchain toolchain/Dockerfile.ps1 already installs
# for building games. So this needs no new image, no new download beyond the
# source, and no second compiler: measured at MAKE_EXIT=0 first try, producing
# a 524,288-byte image -- the correct 512 KB for a PS1 BIOS.
#
# ---------------------------------------------------------------------------
# WHAT IT DOES *NOT* GET YOU, AND THIS IS THE IMPORTANT PART
#
# DuckStation will NOT boot with this image, and the reason is DuckStation's,
# not OpenBIOS's. It scans the BIOS directory, hashes each file, matches the
# hash against a table of KNOWN retail images, and refuses to proceed on an
# unknown one -- in the GUI by asking "Are you sure you wish to continue
# without selecting a BIOS image?", and under `-batch -nogui` by simply
# waiting for an answer that cannot arrive.
#
# Measured, with a differential that rules out this repository's artifacts:
#
#     duckstation-qt -batch -nogui -bios          (NO DISC AT ALL)
#       -> "Hash for BIOS 'openbios.bin': 82bc870f3257dc8317115cfea963805d"
#       -> then nothing, until the timeout killed it
#
#     duckstation-qt -batch -nogui -- game.cue
#       -> identical: hashes the BIOS, then nothing
#
# The stall is in the same place with and without a disc, so the game's .cue is
# never reached and nothing about the .cue can change the outcome. Do not go
# looking for a bug in the disc image on the strength of this.
#
# So the honest status of Prompt 30's done-when is: the .cue is verified by
# parsing (scripts/check-psx.py), and "boots in DuckStation" is UNPROVEN
# because the only BIOS this project is allowed to ship cannot get past
# DuckStation's allowlist. Routes that would settle it, in order of cost:
#
#   1. A recognised BIOS image. Forbidden here -- that means a Sony dump.
#   2. `duckstation-regtest`, the headless frontend built for automation,
#      which may not have the interactive gate. It is not in the published
#      assets and needs a from-source build (clang-22 and ~50 dev packages,
#      x86_64 only, which is emulated on this machine).
#   3. An emulator with no BIOS allowlist.
#
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly SCRIPT_DIR
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd -P)"
readonly REPO_ROOT

# Pinned to a branch rather than a tag because nugget publishes no releases.
# A commit SHA would be reproducible and is the right change the moment this
# output is ever depended upon; today it is a developer convenience.
readonly NUGGET_REF="${NUGGET_REF:-main}"
readonly NUGGET_URL="https://codeload.github.com/pcsx-redux/nugget/tar.gz/refs/heads/${NUGGET_REF}"
readonly IMAGE="${RETROFORGE_IMAGE_PS1:-retroforge/toolchain-ps1:dev}"

out_dir="${1:-$REPO_ROOT/dist/openbios}"

die() { echo "build-openbios.sh: $*" >&2; exit 1; }
say() { echo "build-openbios.sh: $*"; }

command -v docker >/dev/null 2>&1 || die "docker is not installed or not on PATH"
command -v curl >/dev/null 2>&1 || die "curl is not installed or not on PATH"
docker image inspect "$IMAGE" >/dev/null 2>&1 \
    || die "image $IMAGE not found -- run: ./toolchain/build.sh --target ps1 templates-ps1/top-down"

work="$(mktemp -d -t retroforge-openbios.XXXXXX)"
trap 'rm -rf "$work"' EXIT

say "fetching nugget ($NUGGET_REF)"
curl -fsSL --max-time 300 -o "$work/nugget.tar.gz" "$NUGGET_URL" \
    || die "could not download $NUGGET_URL"
tar -xzf "$work/nugget.tar.gz" -C "$work"

src="$work/nugget-${NUGGET_REF}"
[[ -d "$src/openbios" ]] || die "no openbios/ in the archive -- has nugget's layout changed?"

# OPENBIOS_SHELL=shell, not the default `shello`.
#
# The default embeds the psyqo shell, which is C++ and pulls in EASTL from
# nugget's third_party/ -- a git submodule, and therefore EMPTY in a source
# tarball. `shell` is the older C one, is in-tree, and is a shell this project
# never shows anybody: the disc boots straight into the game.
say "building (this takes a minute or two)"
docker run --rm --platform=linux/amd64 --network=none \
    -v "$src":/nugget -w /nugget/openbios \
    --user "$(id -u):$(id -g)" \
    "$IMAGE" \
    make OPENBIOS_SHELL=shell -j"$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 2)" \
    >"$work/make.log" 2>&1 \
    || { tail -30 "$work/make.log" >&2; die "the openbios build failed; log above"; }

bin="$src/openbios/openbios.bin"
[[ -f "$bin" ]] || die "make exited 0 but produced no openbios.bin"

# PARSED, NOT TRUSTED, the same discipline check-dol.py and check-psx.py apply
# to this repo's own output. A PS1 BIOS is exactly 512 KB; an image of any
# other size is one no emulator will take, and `make` exiting 0 does not rule
# that out.
size="$(wc -c <"$bin" | tr -d ' ')"
[[ "$size" -eq 524288 ]] \
    || die "openbios.bin is $size bytes, expected 524288 (512 KB) -- not a usable BIOS image"

# And not a blank or mostly-blank image, which would also be 512 KB.
python3 - "$bin" <<'PY' || die "openbios.bin failed its content check"
import sys
data = open(sys.argv[1], "rb").read()
nonzero = sum(1 for b in data if b)
share = 100.0 * nonzero / len(data)
if share < 10.0:
    sys.exit(f"only {share:.1f}% of the image is non-zero; that is not a BIOS")
print(f"build-openbios.sh: {len(data)} bytes, {share:.1f}% non-zero")
PY

mkdir -p "$out_dir"
cp -f "$bin" "$out_dir/openbios.bin"
[[ -f "$src/openbios/openbios.elf" ]] && cp -f "$src/openbios/openbios.elf" "$out_dir/openbios.elf"

say "wrote $out_dir/openbios.bin"
say ""
say "This is an open-source BIOS with no Sony code in it. DuckStation will"
say "refuse it anyway -- it allowlists BIOS images by hash. See this script's"
say "header for the measurement that establishes that, and for what it means"
say "for the 'boots in DuckStation' half of Prompt 30's done-when."
