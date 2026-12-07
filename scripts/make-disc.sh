#!/usr/bin/env bash
#
# make-disc.sh <game-dir>
#
# Builds dist/<game-name>-disc.iso: a Wii-format disc image of an already-built
# game, for burning to DVD-R.
#
#   ./scripts/make-disc.sh wii-starter
#
# This is the collector's edition, not the way anyone plays these. Modded
# consoles only; most Wiis cannot boot burned DVD-Rs; SD is the normal way to
# play -- scripts/package-sd.sh is that path and it works on every softmodded
# console. Read docs/DISC-FINDINGS.md before changing anything here.
#
# How it works, and why it needs a download: a bootable Wii partition needs an
# apploader -- the code the System Menu runs to read the filesystem and load
# main.dol. On a retail disc that binary is Nintendo's, and it is the one piece
# that cannot be written from scratch here. HackMii published an open-source
# replacement in 2008, inside a template disc image, expressly so that
# redistributable homebrew ISOs could exist. This fetches that template, swaps
# its main.dol for the game's, and re-composes the image with wit. No Nintendo
# file is downloaded and no retail disc is dumped.
#
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly SCRIPT_DIR
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd -P)"
readonly REPO_ROOT
readonly IMAGE="${RETROFORGE_IMAGE:-retroforge/toolchain:dev}"

# RETROFORGE_SANDBOX / RETROFORGE_NO_NETWORK -- the container restrictions,
# kept in one file so five scripts cannot drift apart. See toolchain/sandbox.sh.
# shellcheck source=toolchain/sandbox.sh
. "${REPO_ROOT}/toolchain/sandbox.sh"

# HackMii's template, pinned by content. Both hashes are checked: the archive
# before it is fed to a decompressor, and the image before it is used. An
# upstream blob that changes under us must stop the build, not get quietly
# baked into a disc.
readonly TEMPLATE_URL="https://static.hackmii.com/iso_template.iso.bz2"
readonly TEMPLATE_BZ2_SHA256="343fdf001de68807da1b925c952b9209a638ffec5494c87e34125c215a6a3afa"
readonly TEMPLATE_ISO_SHA256="afdbbaad54dcfc86bc08bcda496932422ad5a15371e032577757fb5442473ff2"

die() { echo "make-disc.sh: $*" >&2; exit 1; }
say() { echo "make-disc.sh: $*"; }

usage() {
    echo "usage: make-disc.sh <game-dir>" >&2
    echo "  writes dist/<game-name>-disc.iso (modded consoles only; SD is the normal path)" >&2
    exit 2
}

[[ $# -eq 1 ]] || usage
[[ -n "${1:-}" ]] || usage

game_arg="$1"
[[ -d "$game_arg" ]] || die "no such directory: $game_arg"

# pwd -P rather than realpath, matching build.sh: realpath is not guaranteed on
# macOS, and this also strips any trailing slash so the name cannot come out
# empty.
game_dir="$(cd "$game_arg" && pwd -P)"
game_name="$(basename "$game_dir")"
[[ -n "$game_name" ]] || die "could not derive a game name from: $game_arg"

for tool in docker curl bunzip2 shasum cmp python3; do
    command -v "$tool" >/dev/null 2>&1 || die "$tool is not installed or not on PATH"
done

boot_dol="$REPO_ROOT/dist/$game_name/boot.dol"
# Name the fixing command. "No such file" on its own sends people hunting.
[[ -f "$boot_dol" ]] || die "missing dist/$game_name/boot.dol -- run: ./toolchain/build.sh $game_arg"

docker image inspect "$IMAGE" >/dev/null 2>&1 \
    || die "image $IMAGE not found -- run: docker build -t $IMAGE toolchain/"

# Everything wit touches lives under the repo, so the repo root is the only
# mount needed. --user keeps the outputs owned by the caller rather than root.
wit() {
    docker run --rm \
        "${RETROFORGE_SANDBOX[@]}" \
        "${RETROFORGE_NO_NETWORK[@]}" \
        -v "$REPO_ROOT":/work \
        -w /work \
        --user "$(id -u):$(id -g)" \
        --entrypoint wit \
        "$IMAGE" "$@"
}

# ---------------------------------------------------------------------------
# The template, cached under build/ (gitignored). Fetched once, then reused.
# ---------------------------------------------------------------------------
template_dir="$REPO_ROOT/build/disc-template"
template_iso="$template_dir/iso_template.iso"

sha256_of() { shasum -a 256 "$1" | cut -d' ' -f1; }

verify_sha256() {
    local path="$1" want="$2" label="$3" got
    got="$(sha256_of "$path")"
    [[ "$got" == "$want" ]] || die "$label checksum mismatch: got $got, expected $want"
}

if [[ -f "$template_iso" ]] && [[ "$(sha256_of "$template_iso")" == "$TEMPLATE_ISO_SHA256" ]]; then
    say "template already cached at build/disc-template/iso_template.iso"
else
    mkdir -p "$template_dir"
    say "fetching the open-source disc template from static.hackmii.com"
    curl -fsSL --max-time 180 -o "$template_dir/iso_template.iso.bz2" "$TEMPLATE_URL" \
        || die "could not download the template from $TEMPLATE_URL"
    verify_sha256 "$template_dir/iso_template.iso.bz2" "$TEMPLATE_BZ2_SHA256" "template archive"
    bunzip2 -cf "$template_dir/iso_template.iso.bz2" >"$template_iso" \
        || die "could not decompress the template archive"
    rm -f "$template_dir/iso_template.iso.bz2"
    verify_sha256 "$template_iso" "$TEMPLATE_ISO_SHA256" "template image"
    say "template verified ($(wc -c <"$template_iso" | tr -d ' ') bytes)"
fi

# ---------------------------------------------------------------------------
# Stage, extract, swap, re-compose.
# ---------------------------------------------------------------------------
stage="$REPO_ROOT/build/disc/$game_name"
rel_stage="build/disc/$game_name"
# A leftover tree from a previous run would be extracted *over* rather than
# replaced, so a stale main.dol could survive into the new image. Start clean.
rm -rf "$stage"
mkdir -p "$stage"

say "extracting the template"
wit extract "/work/build/disc-template/iso_template.iso" --DEST "/work/$rel_stage/fs" >/dev/null

# wit extracts a single-partition disc flat: sys/ and files/ at the root, with
# the ticket, TMD and cert chain beside them. Assert every input the compose
# needs, because wit synthesises none of them -- and the apploader in
# particular is the whole reason this template exists.
for required in \
    sys/apploader.img \
    sys/boot.bin \
    sys/bi2.bin \
    sys/main.dol \
    ticket.bin \
    tmd.bin \
    cert.bin \
    disc/header.bin
do
    [[ -f "$stage/fs/$required" ]] || die "the extracted template is missing $required"
done

cp -f "$boot_dol" "$stage/fs/sys/main.dol"

# Stamp the disc's identity through setup.txt, which is wit's own documented
# compose-time input ("scanned by wit+wwt while composing a disc") rather than
# a hand-patched header -- the template ships it with the parameters present
# but deactivated by a leading '!'. Without this a burned disc and an emulator
# would both announce themselves as "Sample Template ISO".
#
# Six characters by convention. RF marks it as ours and collides with no real
# licensee code.
disc_id="$(python3 -c '
import re, sys
slug = re.sub(r"[^A-Za-z0-9]", "", sys.argv[1]).upper()
print(("RF" + (slug + "XXXX")[:4]))
' "$game_name")"
[[ ${#disc_id} -eq 6 ]] || die "derived disc id '$disc_id' is not six characters"

# wit reads part-name as a single line; a newline here would silently truncate
# the file and drop image-type.
disc_name="$(printf '%s' "$game_name" | tr -d '\n\r')"

{
    echo "# Written by scripts/make-disc.sh. Scanned by wit while composing."
    echo "disc-type = Wii"
    echo "image-type = ISO"
    echo
    echo "part-id = $disc_id"
    echo "part-name = $disc_name"
} >"$stage/fs/setup.txt"

iso_path="$REPO_ROOT/dist/$game_name-disc.iso"
mkdir -p "$(dirname "$iso_path")"
# Re-composing over an existing image is not a clean overwrite in every tool;
# the same lesson package-sd.sh learned about zip appending.
rm -f "$iso_path"

# Left to itself wit writes a full 4.7 GB disc. That is valid and sparse on
# disk, but it stops being sparse the moment it is copied or uploaded, so the
# image is capped instead.
#
# NOT with --trunc, which is the obvious flag and produces a BROKEN image: it
# cut 448 KB off the end of the partition, leaving a disc whose header and
# partition table are flawless and whose data wit itself then refuses to read
# ("End of data behind end of file"). --disc-size reserves a smaller disc up
# front and composes within it, which round-trips.
#
# 335544320b is 320 MiB. The trailing 'b' is load-bearing: it means bytes, and
# a bare integer is read in a larger unit and rejected as "too large". The
# value is a whole multiple of wit's 32768-byte block because otherwise wit
# warns and rounds on every disc build, which reads like a fault but is not.
#
# It is a cap, not a measurement. A game whose partition outgrows it makes the
# round-trip check below fail the build rather than ship a corrupt disc -- that
# check is proven to catch exactly this, which is what makes a fixed number
# safe here. Raise it if a build ever stops on that error.
readonly DISC_SIZE="${RETROFORGE_DISC_SIZE:-335544320b}"

say "composing the image as $disc_id ($disc_name)"
wit copy "/work/$rel_stage/fs" --DEST "/work/dist/$game_name-disc.iso" \
    --disc-size "$DISC_SIZE" >/dev/null

[[ -f "$iso_path" ]] || die "wit reported success but produced no image"

# ---------------------------------------------------------------------------
# Verify. The header says "a Wii disc"; only the round-trip says "this game".
# ---------------------------------------------------------------------------
python3 "$SCRIPT_DIR/check-iso.py" "$iso_path" || die "the image we just wrote fails check-iso.py"

say "round-tripping the image to confirm the game is really inside"
wit extract "/work/dist/$game_name-disc.iso" --DEST "/work/$rel_stage/roundtrip" >/dev/null

recovered="$stage/roundtrip/sys/main.dol"
[[ -f "$recovered" ]] || die "could not find sys/main.dol in the composed image"
cmp -s "$recovered" "$boot_dol" \
    || die "the main.dol recovered from the image differs from dist/$game_name/boot.dol"
python3 "$SCRIPT_DIR/check-dol.py" "$recovered" >/dev/null \
    || die "the main.dol recovered from the image is not a valid DOL"

say "round-trip OK: recovered main.dol is byte-identical to dist/$game_name/boot.dol"
echo "make-disc.sh: dist/$game_name-disc.iso ($(wc -c <"$iso_path" | tr -d ' ') bytes)"
echo "make-disc.sh: modded consoles only; most Wiis cannot boot burned DVD-Rs; SD is the normal way to play."
