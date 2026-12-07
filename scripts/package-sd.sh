#!/usr/bin/env bash
#
# package-sd.sh [--target wii|gc|ps1|gba|psp|genesis|n64|nds|dreamcast] <game-dir>
#
# Builds dist/<game-name>-sd.zip, laid out the way the console's own loader
# wants it on an SD card. BOTH consoles load from an SD card, so the suffix is
# accurate for both -- what differs is the shape inside, and where the card
# goes.
#
#   wii   apps/<game-name>/boot.dol        scanned by the Homebrew Channel
#         apps/<game-name>/meta.xml        what HBC displays
#         apps/<game-name>/icon.png        its tile, 128x48
#
#   gc    <game-name>/boot.dol             launched from Swiss
#         <game-name>/README.txt           where the card goes, in words
#
# THE GAMECUBE PACKAGE CARRIES NO meta.xml AND NO ICON, and that is the point
# rather than an omission. meta.xml is a Homebrew Channel manifest and the
# icon is the tile HBC draws; a GameCube has no Homebrew Channel at all, so
# shipping either would imply a loader that does not exist on that machine.
# Swiss reads the .dol from the card directly and has no manifest format.
#
#   ./scripts/package-sd.sh wii-starter
#   ./scripts/package-sd.sh --target gc templates/platformer
#
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly SCRIPT_DIR
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd -P)"
readonly REPO_ROOT

die() { echo "package-sd.sh: $*" >&2; exit 1; }

usage() {
    echo "usage: package-sd.sh [--target wii|gc|ps1|gba|psp|genesis|n64|nds|dreamcast] <game-dir>" >&2
    echo "  writes dist/<game-name>-sd.zip, or -ps1.zip for ps1" >&2
    echo "  wii: apps/<game-name>/{boot.dol,meta.xml,icon.png}" >&2
    echo "  gc:  <game-name>/{boot.dol,README.txt}" >&2
    echo "  ps1: <game-name>/{<game-name>.bin,<game-name>.cue,README.txt}" >&2
    echo "  genesis: <game-name>/{<game-name>.gen,README.txt}" >&2
    echo "  n64: <game-name>/{<game-name>.z64,README.txt}" >&2
    echo "  nds: <game-name>/{<game-name>.nds,README.txt}" >&2
    echo "  dreamcast: <game-name>/{1ST_READ.BIN,<game-name>.elf,README.txt}" >&2
    exit 2
}

# Default wii, so scripts/smoke.sh, forge/finish.js and anyone's muscle memory
# keep working with the one-argument form.
target=wii
game_arg=""

while [[ $# -gt 0 ]]; do
    case "$1" in
        --target)
            [[ $# -ge 2 ]] || die "--target needs wii, gc, ps1, gba, psp, genesis, n64, nds or dreamcast"
            target="$2"
            shift 2
            ;;
        -h|--help) usage ;;
        -*) die "unknown option $1" ;;
        *)
            [[ -z "$game_arg" ]] || die "expected one game directory, got '$game_arg' and '$1'"
            game_arg="$1"
            shift
            ;;
    esac
done

[[ -n "$game_arg" ]] || usage

case "$target" in
    wii|gc|ps1|gba|psp|genesis|n64|nds|dreamcast) ;;
    *) die "--target must be wii, gc, ps1, gba, psp, genesis, n64, nds or dreamcast, got '$target'" ;;
esac

[[ -d "$game_arg" ]] || die "no such directory: $game_arg"

game_dir="$(cd "$game_arg" && pwd -P)"
game_name="$(basename "$game_dir")"

# AND SINCE PROMPT 46 THE LAST COMPONENT MAY BE THE TREE, NOT THE GAME.
#
# A multi-target game is laid out one directory per tree -- the primary console
# at games/<slug>/ and every other at games/<slug>/<tree>/ -- so `basename`
# gives `gba` where it used to give the slug. Every use of $game_name below is
# the GAME's name: where the build wrote its artifact, and what the zip is
# called. Left uncorrected this looked in dist/gba/gba/ for gba.gba and
# refused, which is how it was found -- by forging wii,gba,psp and reading the
# failure rather than by reasoning about it.
#
# The SAME derivation as toolchain/build.sh's, deliberately, and recognised by
# the parent being `games` rather than by matching the last component against
# console names: a game whose slug happens to contain one -- `forge "a game
# about the dreamcast"` -- must not be reinterpreted as a tree. The two scripts
# have to agree about where the build wrote, so they agree by using one rule.
if [[ "$(basename "$(dirname "$(dirname "$game_dir")")")" == games ]]; then
    game_name="$(basename "$(dirname "$game_dir")")"
fi
[[ -n "$game_name" ]] || die "could not derive a game name from: $game_arg"

command -v zip >/dev/null 2>&1 || die "zip is not installed or not on PATH"

# Matches toolchain/build.sh's output paths: the Wii keeps the bare one, and a
# second console gets a subdirectory rather than moving the default's path.
if [[ "$target" == wii ]]; then
    boot_rel="dist/$game_name/boot.dol"
    build_cmd="./toolchain/build.sh $game_arg"
else
    boot_rel="dist/$game_name/$target/boot.dol"
    build_cmd="./toolchain/build.sh --target $target $game_arg"
fi

# THE PS1 ARTIFACT IS A PAIR, AND NEITHER HALF IS "THE" FILE.
#
# Both PowerPC consoles produce one boot.dol. A PlayStation produces a .cue
# sheet and the .bin it names, and the cue is useless without the bin -- so
# both are located, both are checked, and both go in the archive. The cue is
# treated as the primary one because it is what an emulator is pointed at and
# what scripts/check-psx.py takes as its argument.
if [[ "$target" == ps1 ]]; then
    cue_rel="dist/$game_name/$target/$game_name.cue"
    bin_rel="dist/$game_name/$target/$game_name.bin"
    build_cmd="./toolchain/build.sh --target $target $game_arg"
fi

# The two handhelds each produce ONE file, and they disagree about its name.
#
# A flashcart lists ROMs by filename, so the GBA artifact carries the game's
# name. Custom firmware looks for the literal path PSP/GAME/<folder>/EBOOT.PBP,
# so the PSP artifact cannot be renamed at all and the FOLDER is what carries
# the identity. toolchain/build.sh makes the same distinction for the same
# reason; this is the packaging half of it.
if [[ "$target" == gba ]]; then
    gba_rel="dist/$game_name/$target/$game_name.gba"
    build_cmd="./toolchain/build.sh --target $target $game_arg"
elif [[ "$target" == genesis ]]; then
    gen_rel="dist/$game_name/$target/$game_name.gen"
    build_cmd="./toolchain/build.sh --target $target $game_arg"
elif [[ "$target" == n64 ]]; then
    z64_rel="dist/$game_name/$target/$game_name.z64"
    build_cmd="./toolchain/build.sh --target $target $game_arg"
elif [[ "$target" == nds ]]; then
    nds_rel="dist/$game_name/$target/$game_name.nds"
    build_cmd="./toolchain/build.sh --target $target $game_arg"
elif [[ "$target" == dreamcast ]]; then
    dc_elf_rel="dist/$game_name/$target/$game_name.elf"
    dc_bin_rel="dist/$game_name/$target/1ST_READ.BIN"
    build_cmd="./toolchain/build.sh --target $target $game_arg"
elif [[ "$target" == psp ]]; then
    pbp_rel="dist/$game_name/$target/EBOOT.PBP"
    build_cmd="./toolchain/build.sh --target $target $game_arg"
fi

boot_dol="$REPO_ROOT/$boot_rel"
meta_xml="$game_dir/meta.xml"
icon_png="$game_dir/icon.png"

# Name the fixing command. "No such file" on its own sends people hunting.
if [[ "$target" == ps1 ]]; then
    [[ -f "$REPO_ROOT/$cue_rel" ]] || die "missing $cue_rel -- run: $build_cmd"
    # Checked SEPARATELY from the cue rather than assumed to accompany it: a
    # rename that moved the cue and not the bin, or rewrote the cue's FILE line
    # wrongly, leaves a cue that parses and names nothing.
    [[ -f "$REPO_ROOT/$bin_rel" ]] || die "missing $bin_rel -- the cue names a disc image that is not there; run: $build_cmd"
elif [[ "$target" == gba ]]; then
    [[ -f "$REPO_ROOT/$gba_rel" ]] || die "missing $gba_rel -- run: $build_cmd"
elif [[ "$target" == genesis ]]; then
    [[ -f "$REPO_ROOT/$gen_rel" ]] || die "missing $gen_rel -- run: $build_cmd"
elif [[ "$target" == n64 ]]; then
    [[ -f "$REPO_ROOT/$z64_rel" ]] || die "missing $z64_rel -- run: $build_cmd"
elif [[ "$target" == nds ]]; then
    [[ -f "$REPO_ROOT/$nds_rel" ]] || die "missing $nds_rel -- run: $build_cmd"
elif [[ "$target" == dreamcast ]]; then
    [[ -f "$REPO_ROOT/$dc_elf_rel" ]] || die "missing $dc_elf_rel -- run: $build_cmd"
    [[ -f "$REPO_ROOT/$dc_bin_rel" ]] || die "missing $dc_bin_rel -- run: $build_cmd"
elif [[ "$target" == psp ]]; then
    [[ -f "$REPO_ROOT/$pbp_rel" ]] || die "missing $pbp_rel -- run: $build_cmd"
else
    [[ -f "$boot_dol" ]] || die "missing $boot_rel -- run: $build_cmd"
fi
if [[ "$target" == wii ]]; then
    [[ -f "$meta_xml" ]] || die "missing $game_arg/meta.xml -- every HBC app needs one"
    [[ -f "$icon_png" ]] || die "missing $game_arg/icon.png -- run: ./scripts/make-icon.sh $game_arg \"<Title>\""
fi

# -ps1.zip, not -sd.zip: there is no SD card in this and the download button
# for it says "disc image". See PS1_SUFFIX in server/games.js.
#
# A SUFFIX PER NON-CARD TARGET, and the rule is honesty rather than mechanism.
#
# wii and gc USED TO share -sd.zip because both really do load from an SD card
# and a game had exactly one console, so only one package was ever wanted. ps1
# broke that because "-sd.zip" would be a lie about a disc image.
#
# The others split the same way. A PSP package IS a removable-card package --
# it is dragged onto a memory stick -- but calling it "-sd" would name the
# wrong kind of card, and a GBA ROM is not a card package at all. Each gets
# its own suffix, so the filename never contradicts the download button in
# front of it. See install.js, whose whole purpose is that agreement.
#
# AND SINCE PROMPT 46 THE GAMECUBE HAS ITS OWN, because that prompt removed the
# premise rather than because the GameCube changed. A game forged for wii AND
# gc wants two packages, and two packages cannot share a filename -- the second
# build would simply have overwritten the first, and the download would have
# served one console's binary under both names with nothing to notice it. The
# Wii keeps the unsuffixed name for the same reason it keeps dist/<slug>/: the
# default target's path is the one that does not move. See GC_SUFFIX in
# server/games.js, which has to agree with this line.
if [[ "$target" == wii ]]; then
    zip_path="$REPO_ROOT/dist/$game_name-sd.zip"
else
    zip_path="$REPO_ROOT/dist/$game_name-$target.zip"
fi

stage="$(mktemp -d -t retroforge-sd.XXXXXX)"
trap 'rm -rf "$stage"' EXIT

if [[ "$target" == wii ]]; then
    app_dir="$stage/apps/$game_name"
    mkdir -p "$app_dir"
    cp -f "$boot_dol" "$app_dir/boot.dol"
    cp -f "$meta_xml" "$app_dir/meta.xml"
    cp -f "$icon_png" "$app_dir/icon.png"
    zip_root=apps
elif [[ "$target" == ps1 ]]; then
    app_dir="$stage/$game_name"
    mkdir -p "$app_dir"
    cp -f "$REPO_ROOT/$cue_rel" "$app_dir/$game_name.cue"
    cp -f "$REPO_ROOT/$bin_rel" "$app_dir/$game_name.bin"
    # THE ONLY INSTRUCTIONS THAT TRAVEL WITH THE FILE, and the only place the
    # hardware constraint is stated to somebody who downloaded this and has no
    # page open. It leads with the emulator because that path needs no
    # hardware, and it says what a stock console will do rather than leaving
    # them to find out by burning a disc.
    cat >"$app_dir/README.txt" <<EOF
$game_name -- a PlayStation 1 game made with Retro Forge.

TO PLAY IT

  In an emulator:  open $game_name.cue in DuckStation (or any emulator that
                   reads a .cue). Both files must stay in the same folder --
                   the .cue is a text file that names the .bin beside it.

  On real hardware: you need a modchip or an optical-drive emulator (ODE).

A STOCK PLAYSTATION CANNOT BOOT THIS, and that is the hardware rather than
anything about this disc. The drive checks for a wobble groove pressed into
genuine discs that a CD burner cannot reproduce, so a burned CD-R is refused
before it is read. No amount of re-burning changes that.

No licence data is embedded in this image. The string a retail disc carries is
region-specific Sony code, which this project does not ship. Emulators and
modchips do not need it.

High scores are NOT saved -- there is no Memory Card support yet, and the game
says so on its own title screen rather than pretending otherwise.
EOF
    zip_root="$game_name"
elif [[ "$target" == gba ]]; then
    app_dir="$stage/$game_name"
    mkdir -p "$app_dir"
    cp -f "$REPO_ROOT/$gba_rel" "$app_dir/$game_name.gba"
    cat >"$app_dir/README.txt" <<EOF
$game_name -- a Game Boy Advance game made with Retro Forge.

TO PLAY IT

  In an emulator:  open $game_name.gba in mGBA (or any GBA emulator).

  On real hardware: you need a FLASHCART -- a cartridge with a microSD slot
                    that loads .gba files. Copy the ROM onto its card.

A GAME BOY ADVANCE CANNOT BE SOFTMODDED. It has no writable storage and no
loader of its own, so unlike a Wii or a PSP there is no free route onto the
console: the flashcart is the hardware that makes homebrew possible at all.

High scores are NOT saved -- there is no cartridge-save support yet, and the
game says so on its own title screen rather than pretending otherwise.
EOF
    zip_root="$game_name"
elif [[ "$target" == genesis ]]; then
    app_dir="$stage/$game_name"
    mkdir -p "$app_dir"
    cp -f "$REPO_ROOT/$gen_rel" "$app_dir/$game_name.gen"
    cat >"$app_dir/README.txt" <<EOF
$game_name -- a Sega Mega Drive / Genesis game made with Retro Forge.

TO PLAY IT

  In an emulator:  open $game_name.gen in BlastEm (or any Mega Drive
                   emulator -- the file is a plain ROM image, and .bin or .md
                   are the same bytes under another name).

  On real hardware: it NEEDS A FLASHCART -- a cartridge with an SD slot, such
                    as a Mega EverDrive. Copy the ROM onto its card.

A MEGA DRIVE HAS NO WRITABLE STORAGE AND NO LOADER OF ITS OWN, so unlike a Wii
or a PSP there is no free route onto the console: the cartridge slot is the
only way in, and a flashcart is the cartridge that makes homebrew possible at
all. The good news is that it then runs on the real thing, at full speed, with
no softmod and nothing to install.

The ROM is region-free, so it boots on a Japanese, American or European
console -- but a PAL machine runs at 50 Hz, and this game's timers are counted
in frames, so it plays about a sixth slower there.

High scores are NOT saved -- there is no cartridge-SRAM support yet, and the
game says so on its own title screen rather than pretending otherwise.
EOF
    zip_root="$game_name"
elif [[ "$target" == n64 ]]; then
    app_dir="$stage/$game_name"
    mkdir -p "$app_dir"
    cp -f "$REPO_ROOT/$z64_rel" "$app_dir/$game_name.z64"
    cat >"$app_dir/README.txt" <<EOF
$game_name -- a Nintendo 64 game made with Retro Forge.

TO PLAY IT

  In an emulator:  open $game_name.z64 in ares. Use that one specifically --
                   mupen64plus will NOT run this ROM, and the reason is the
                   emulator's rather than the game's: it works out when the
                   console's memory holds garbage by recognising Nintendo's
                   boot code, and this ROM uses an open-source replacement
                   that writes the same hardware registers in a different
                   order. The emulator then corrupts memory for the whole run
                   and nothing appears.

  On real hardware: it NEEDS A FLASHCART -- a cartridge with an SD slot, such
                    as an EverDrive-64 or a SummerCart64. Copy the ROM onto
                    its card.

A NINTENDO 64 HAS NO WRITABLE STORAGE AND NO LOADER OF ITS OWN, so like a
Mega Drive or a Game Boy Advance there is no free route onto the console: the
cartridge slot is the only way in. The good news is the same as the Mega
Drive's -- once the cartridge is there it runs on the real machine at full
speed, with no softmod and nothing to install.

The ROM is a .z64, which is the big-endian byte order the console itself
reads. If a tool asks you to pick, that is the one; .n64 and .v64 are the
same data byte-swapped for old PC utilities.

High scores are NOT saved -- there is no Controller Pak support yet, and the
game says so on its own title screen rather than pretending otherwise.
EOF
    zip_root="$game_name"
elif [[ "$target" == dreamcast ]]; then
    app_dir="$stage/$game_name"
    mkdir -p "$app_dir"
    cp -f "$REPO_ROOT/$dc_bin_rel" "$app_dir/1ST_READ.BIN"
    cp -f "$REPO_ROOT/$dc_elf_rel" "$app_dir/$game_name.elf"
    cat >"$app_dir/README.txt" <<EOF
$game_name -- a Sega Dreamcast game made with Retro Forge.

TO PLAY IT

  In an emulator:  open $game_name.elf in Flycast. Most Dreamcast emulators
                   load an .elf directly and need no disc image and no file
                   from a real console.

  On real hardware: THIS IS THE ONE CONSOLE ON THE LIST THAT NEEDS NOTHING
                    BOUGHT AND NOTHING BROKEN INTO. A stock, unmodified
                    Dreamcast boots a burned CD-R. No modchip, no softmod, no
                    custom firmware, no flashcart, nothing installed. Every
                    other console here needs at least one of those.

WHAT IS IN THIS ZIP, AND WHAT IS NOT

  1ST_READ.BIN   the scrambled binary the console executes. The name is not a
                 choice -- the disc's bootstrap looks for that exact filename,
                 in capitals, in the root of the disc.
  $game_name.elf  the same program as an ELF, which is what an emulator wants.

  NOT INCLUDED: IP.BIN, the 32 KiB bootstrap that goes in the first sectors of
  a bootable disc. It contains Sega's licence text, so this project does not
  generate or ship one -- the same reason the PlayStation target here does not
  ship a licence sector. You can produce one with KallistiOS's own \`makeip\`
  tool, or take one from the many homebrew disc-building guides.

TO BURN IT

  Put IP.BIN and 1ST_READ.BIN together into a bootable disc image -- the usual
  route is \`mkisofs\` followed by a tool that writes the Dreamcast's
  audio-then-data track layout -- and burn that image to a CD-R. Searching for
  "Dreamcast selfboot CD-R" will find the current recipe; it has not changed
  much in twenty years.

High scores are NOT saved. A Dreamcast saves to a VMU, the little memory card
with a screen that plugs into the controller, and this template ships no VMU
code. The game says so on its own title screen rather than pretending
otherwise.
EOF
    zip_root="$game_name"
elif [[ "$target" == nds ]]; then
    app_dir="$stage/$game_name"
    mkdir -p "$app_dir"
    cp -f "$REPO_ROOT/$nds_rel" "$app_dir/$game_name.nds"
    cat >"$app_dir/README.txt" <<EOF
$game_name -- a Nintendo DS game made with Retro Forge.

TO PLAY IT

  In an emulator:  open $game_name.nds in melonDS or DeSmuME. Either works
                   and neither needs any file from a real console.

  On real hardware: it NEEDS A FLASHCARD -- a DS-shaped cartridge with a
                    microSD slot in it, such as an R4 or an Acekard. Copy
                    $game_name.nds anywhere on the card, put the card in the
                    DS, and start it from the flashcard's own menu.

THIS IS THE EASIEST CONSOLE ON THE LIST TO PLAY ON REAL HARDWARE, and that is
worth saying plainly because every other cartridge machine here is the
opposite. A DS flashcard costs less than the console, takes a microSD you
probably already own, needs no softmod and voids nothing. There is no
equivalent for a Game Boy Advance, a Mega Drive or a Nintendo 64 -- their
flashcarts cost many times more.

Nothing has to be installed on the DS itself. The flashcard is the loader.

The game is drawn on the BOTTOM screen, which is the touch screen, and the
top screen shows the controls. That is deliberate: it puts the game's own
coordinates and the touch screen's coordinates in the same place, so a game
made from this template can read the stylus without any conversion.

High scores are NOT saved -- a DS writes to the save chip in its own
cartridge, and a flashcard emulates whichever kind its menu was told to, so
there is no way for the game to know what it is writing to. It says so on its
own title screen rather than pretending otherwise.
EOF
    zip_root="$game_name"
elif [[ "$target" == psp ]]; then
    #
    # PSP/GAME/<name>/EBOOT.PBP -- THE ARCHIVE IS ALREADY THE RIGHT SHAPE.
    #
    # Custom firmware lists whatever it finds under PSP/GAME on the memory
    # stick. "Drag the folder on, done" is only true if the folder somebody
    # drags is the one the firmware expects, so the zip contains that tree
    # rather than a bare EBOOT with instructions for building it by hand.
    #
    app_dir="$stage/PSP/GAME/$game_name"
    mkdir -p "$app_dir"
    cp -f "$REPO_ROOT/$pbp_rel" "$app_dir/EBOOT.PBP"
    cat >"$app_dir/README.txt" <<EOF
$game_name -- a PSP game made with Retro Forge.

TO PLAY IT

  On a PSP:  connect it by USB (or put its memory stick in a reader) and copy
             the PSP folder from this archive to the root of the stick. It
             merges with the PSP folder already there. The game then appears
             under Game on the PSP's menu.

  In an emulator: open EBOOT.PBP in PPSSPP.

THIS NEEDS CUSTOM FIRMWARE. A stock PSP will not list homebrew at all -- the
game will be on the stick and simply not appear, which looks like a failed
copy rather than a locked console.

Nothing else is required: no adapter, no card reader gymnastics, no burning.
That is why the PSP is the easiest of these consoles to put a game on.

High scores are NOT saved -- there is no memory-stick save support yet, and
the game says so on its own title screen rather than pretending otherwise.
EOF
    zip_root="PSP"
else
    app_dir="$stage/$game_name"
    mkdir -p "$app_dir"
    cp -f "$boot_dol" "$app_dir/boot.dol"
    # The only instructions that travel WITH the file. Somebody who finds this
    # card in a drawer in a year has no page to read, and "boot.dol" on its own
    # does not say which machine it is for or what loads it.
    cat >"$app_dir/README.txt" <<EOF
$game_name -- a GameCube game made with Retro Forge.

Put this folder on a FAT32 SD card, put the card in an SD Gecko (a memory
card slot adapter) or an SD2SP2 (serial port 2), and launch boot.dol from
Swiss.

There is no Homebrew Channel on a GameCube -- that is a Wii application --
so there is no meta.xml and no icon here. Swiss reads the .dol directly.

High scores are saved back to this card.
EOF
    zip_root="$game_name"
fi

# ONE ZIP NAME FOR BOTH TARGETS, and the second call overwrites the first.
#
# That is correct rather than a limitation: a game has exactly one console --
# it is in its game.json -- so only one package is ever wanted, and keeping the
# path stable means server/games.js's download route needs no notion of a
# target at all. The only thing that builds one directory for BOTH consoles is
# the gate in scripts/smoke.sh, which is why it asserts each archive's contents
# immediately after producing it rather than at the end.
#
# zip also APPENDS to an existing archive. Without the rm below, re-packaging
# would quietly accumulate stale entries -- including, across a target switch,
# the other console's meta.xml -- and the zip would still look fine at a
# glance. The exact-set verification at the foot of this file is the backstop.
rm -f "$zip_path"
mkdir -p "$(dirname "$zip_path")"

# Zipping from inside the staging dir is what keeps the archive paths
# relative -- otherwise the host's directory layout ends up baked in.
( cd "$stage" && zip -q -r "$zip_path" "$zip_root" )

[[ -f "$zip_path" ]] || die "zip reported success but produced no archive"

# Verify the archive actually contains the three expected entries and nothing
# unexpected, rather than trusting that the staging step did its job.
python3 - "$zip_path" "$game_name" "$target" <<'PY'
import sys, zipfile

path, game, target = sys.argv[1], sys.argv[2], sys.argv[3]
with zipfile.ZipFile(path) as z:
    names = sorted(n for n in z.namelist() if not n.endswith("/"))

if target == "wii":
    expected = sorted([
        f"apps/{game}/boot.dol",
        f"apps/{game}/meta.xml",
        f"apps/{game}/icon.png",
    ])
elif target == "ps1":
    # BOTH HALVES OF THE PAIR, as an exact set. A cue without its bin is a
    # text file naming a disc image that is not in the archive -- it opens in
    # an emulator and fails there rather than here, which is the wrong place
    # to find out. A boot.dol leaking in would mean a PowerPC binary shipped
    # to somebody with a PlayStation.
    expected = sorted([
        f"{game}/{game}.cue",
        f"{game}/{game}.bin",
        f"{game}/README.txt",
    ])
elif target == "gba":
    expected = sorted([
        f"{game}/{game}.gba",
        f"{game}/README.txt",
    ])
elif target == "genesis":
    expected = sorted([
        f"{game}/{game}.gen",
        f"{game}/README.txt",
    ])
elif target == "n64":
    expected = sorted([
        f"{game}/{game}.z64",
        f"{game}/README.txt",
    ])
elif target == "nds":
    expected = sorted([
        f"{game}/{game}.nds",
        f"{game}/README.txt",
    ])
elif target == "dreamcast":
    expected = sorted([
        f"{game}/1ST_READ.BIN",
        f"{game}/{game}.elf",
        f"{game}/README.txt",
    ])
elif target == "psp":
    # The FIRMWARE'S path, asserted exactly. A PBP one directory too high or
    # too low is a game the PSP's menu does not list, and the symptom -- a
    # folder that copied fine and shows nothing -- points at the console
    # rather than at this archive.
    expected = sorted([
        f"PSP/GAME/{game}/EBOOT.PBP",
        f"PSP/GAME/{game}/README.txt",
    ])
else:
    # An EXACT set, so a meta.xml leaking into a GameCube package is a failure
    # and not a harmless extra: it would tell its owner to look for a Homebrew
    # Channel their console does not have.
    expected = sorted([
        f"{game}/boot.dol",
        f"{game}/README.txt",
    ])

if names != expected:
    print(f"package-sd.sh: unexpected archive contents in {path}", file=sys.stderr)
    for n in sorted(set(names) - set(expected)):
        print(f"  unexpected: {n}", file=sys.stderr)
    for n in sorted(set(expected) - set(names)):
        print(f"  missing:    {n}", file=sys.stderr)
    sys.exit(1)

print(f"package-sd.sh: verified {len(names)} entries in {path}")
PY

# THE REPO-RELATIVE PATH, and forge parses this line.
#
# It briefly printed only the basename, which looked tidier and broke
# forge/cli.js's runPackage: its regex wants `dist/<something>.zip`, so with no
# `dist/` prefix it matched nothing, zipPath came back null, and forge printed
# a fallback path instead -- for a ps1 game, a `-sd.zip` that does not exist.
# The one line forge shows the user was wrong. Keep the `dist/` prefix.
echo "package-sd.sh: dist/$(basename "$zip_path") for $target ($(wc -c <"$zip_path" | tr -d ' ') bytes)"
