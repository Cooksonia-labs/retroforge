#!/usr/bin/env bash
#
# preview.sh <dol> [out-dir]
#
# Boots a built game in the installed Dolphin, lets it run ~12 seconds, and
# drops three screenshots into the game's preview/ folder.
#
#   ./scripts/preview.sh games/my-game/my-game.dol
#   ./scripts/preview.sh games/my-game/my-game.dol /tmp/shots
#
# ON THIS MACHINE IT EXITS 3, AND THAT IS THE HONEST ANSWER RATHER THAN A BUG.
# Dolphin 2609a reads the DOL and then stops: the last thing it ever logs is a
# complaint about the DOL's section alignment, and no CORE, VIDEO or OSREPORT
# line is ever written even with every log category at verbosity 4. The process
# stays alive, sleeping, with its CPU decaying to ~1% and its RSS falling. The
# emulated machine never starts, so there is nothing to screenshot.
#
# Six things were tried and ruled out before settling on that (2026-10-17,
# Dolphin 2609a). They are listed because the previous verdict in CLAUDE.md gave
# a reason that turns out to be wrong, and the next person deserves better:
#
#   1. LOGGING WAS NEVER ON. The old note says "no [VIDEO] line is ever
#      logged" -- but Logger.ini had every category False and WriteToFile off,
#      and dolphin.log was 0 bytes. That was evidence about the logger, not
#      about the renderer. This script turns logging on, which is why there is
#      now a real diagnosis to read.
#   2. THE OLD FRAME-DUMP KEY DOES NOT EXIST HERE. `DumpFramesAsImages` is not
#      a [Movie] key in this version. The real ones are Movie.DumpFrames and
#      Movie.DumpFramesSilent, with General.DumpPath -- verified honoured,
#      because Dolphin creates the DumpPath directory tree on boot.
#   3. NO FFMPEG, WHICH IS GOOD NEWS. The binary says "FrameDump: Dolphin was
#      not compiled with FFmpeg, using fallback option. Frames will be saved as
#      PNG images instead." So frame dumping is the capture mechanism and needs
#      no encoder. (There is no --screenshot flag; `Dolphin --help` is the
#      authority, not memory.)
#   4. NOT BATCH-SPECIFIC. Identical with and without -b: same halt, same zero
#      frames, same zero CORE lines.
#   5. NOT A MISSING WINDOW SERVER. `launchctl managername` says Aqua and
#      CGSessionCopyCurrentDictionary returns non-NULL, so a GUI app can
#      realize a window from here. Qt offscreen is not an option either way --
#      Contents/MacOS/platforms/ ships only libqcocoa.dylib.
#   6. NOT THE FIRST-RUN CONSENT MODAL. Pre-answering Analytics.PermissionAsked
#      and Analytics.Enabled changes nothing. Launching through LaunchServices
#      (`open -a Dolphin --args ...`) changes nothing either.
#
# So the review step uses the fallback instead: `node forge/cli.js review
# <slug> <screenshot.png>`, with a frame captured by a human at the keyboard.
# CLAUDE.md has always held that playtests here are Linden's.
#
# This script is still worth having and worth running. It is the one command
# that settles whether capture works, it writes the emulator's own log where
# you can read it, and it is what starts producing previews the day the blocker
# moves -- without forge needing to change.
#
# Exit codes, because forge branches on them:
#   0  screenshots were produced; their paths are on stdout, one per line
#   3  Dolphin ran but produced no frames -- capture is unavailable here. The
#      emulator's log tail goes to stderr so the reason is on the record.
#   2  usage error
#   1  anything else
#
set -euo pipefail

# OPT-IN, AND OFF BY DEFAULT SINCE PROMPT 26.
#
# This script launches Dolphin, and on this machine Dolphin READS THE DOL AND
# NEVER EXITS -- CLAUDE.md records the diagnosis: "the process stays alive and
# sleeping with its CPU decaying to ~1%", with the emulated machine never
# started, so no frame is ever captured. It cannot succeed here, and it leaves
# a GUI process behind every time it tries.
#
# forge calls it at the end of EVERY finished run (forge/finish.js), so the
# cost landed on anything that forges: `make test`, smoke.sh stage 6,
# forge-smoke.sh, and scripts/mutate.py which runs `make test` once per
# mutation. A 50-mutation run opened fifty Dolphins and they all stayed open.
#
# So it now refuses unless somebody asks for it by name. Nothing is lost that
# worked: the capture has never produced a screenshot on this machine, and
# forge already treats "no preview" as a normal outcome rather than a failure
# ("A PROVIDER FAILURE IS NEVER FATAL" is the same reasoning art.js uses).
# Exit 3 is the documented "tried and could not" code, which is exactly what
# this is, so every caller already handles it.
#
#     FORGE_PREVIEW=1 ./scripts/preview.sh <dol>   # really try it
#
# Remove this block the day Dolphin can be driven headless here.
if [[ "${FORGE_PREVIEW:-0}" != "1" ]]; then
    echo "preview.sh: not attempting a capture -- Dolphin never starts the emulated" >&2
    echo "preview.sh: machine on this machine and the process it leaves behind does not" >&2
    echo "preview.sh: exit. Set FORGE_PREVIEW=1 to try anyway." >&2
    exit 3
fi

readonly SECONDS_TO_RUN="${PREVIEW_SECONDS:-12}"
readonly SHOTS="${PREVIEW_SHOTS:-3}"
readonly DOLPHIN="${DOLPHIN_BIN:-/Applications/Dolphin.app/Contents/MacOS/Dolphin}"
# How long to let a SIGTERM land before insisting.
readonly KILL_GRACE=2

readonly SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd -P)"

die()   { echo "preview.sh: $*" >&2; exit 1; }
usage() { echo "preview.sh: $*" >&2; echo "usage: preview.sh <dol> [out-dir]" >&2; exit 2; }
say()   { echo "preview.sh: $*" >&2; }

[[ $# -ge 1 && $# -le 2 ]] || usage "expected 1 or 2 arguments, got $#"

dol="$1"
[[ -f "$dol" ]] || usage "no such file: $dol"
[[ "$dol" == *.dol ]] || usage "expected a .dol, got: $dol"
dol="$(cd "$(dirname "$dol")" && pwd -P)/$(basename "$dol")"

# Defaults to the game's own preview/ directory, which is what forge reads.
out_dir="${2:-$(dirname "$dol")/preview}"

[[ -x "$DOLPHIN" ]] || die "Dolphin is not installed at $DOLPHIN (override with DOLPHIN_BIN)"

# A PRIVATE user folder, every time. -C writes into whichever user folder is
# active, so without this the script would quietly rewrite the settings of the
# Dolphin that Linden actually plays games on.
work="$(mktemp -d -t retroforge-preview.XXXXXX)"
dolphin_pid=""
cleanup() {
    if [[ -n "$dolphin_pid" ]] && kill -0 "$dolphin_pid" 2>/dev/null; then
        # Only ever our own PID. `pkill -x Dolphin` would take down a Dolphin
        # the user has open for an actual playtest.
        kill -TERM "$dolphin_pid" 2>/dev/null || true
        sleep "$KILL_GRACE"
        kill -KILL "$dolphin_pid" 2>/dev/null || true
    fi
    rm -rf "$work"
}
trap cleanup EXIT

mkdir -p "$work/user/Config" "$out_dir"

# Logging ON -- finding 1. Without this a failure is invisible and the only
# honest thing anyone can say afterwards is "it didn't work".
{
    echo '[Logs]'
    for category in BOOT CORE VIDEO COMMON HOST_GPU OSREPORT; do
        echo "$category = True"
    done
    echo '[Options]'
    echo 'Verbosity = 4'
    echo 'WriteToConsole = False'
    echo 'WriteToFile = True'
} >"$work/user/Config/Logger.ini"

# Pre-answered so nothing can be waiting on a modal that --batch never draws
# (finding 6). Harmless if it was never the cause.
{
    echo '[Analytics]'
    echo 'Enabled = False'
    echo 'PermissionAsked = True'
} >"$work/user/Config/Dolphin.ini"

# One attempt. `backend` empty means "whatever Dolphin picks".
attempt() {
    local backend="$1" dump="$2"
    local -a argv=(
        "$DOLPHIN"
        -u "$work/user"
        # Requires --exec, per Dolphin --help.
        -b
        -e "$dol"
        -C Dolphin.Movie.DumpFrames=True
        -C Dolphin.Movie.DumpFramesSilent=True
        -C Dolphin.General.DumpPath="$dump"
        -C Dolphin.Interface.ConfirmStop=False
        -C Dolphin.Interface.UsePanicHandlers=False
        -C Dolphin.Core.PauseOnFocusLost=False
        -C Dolphin.DSP.Backend="No Audio Output"
    )
    [[ -n "$backend" ]] && argv+=(-v "$backend")

    mkdir -p "$dump"
    "${argv[@]}" >"$work/stdout.log" 2>"$work/stderr.log" &
    dolphin_pid=$!

    # Hand-rolled watchdog: there is no `timeout` or `gtimeout` on macOS.
    sleep "$SECONDS_TO_RUN"
    kill -TERM "$dolphin_pid" 2>/dev/null || true
    sleep "$KILL_GRACE"
    kill -KILL "$dolphin_pid" 2>/dev/null || true
    wait "$dolphin_pid" 2>/dev/null || true
    dolphin_pid=""

    # Sorted so "spread across the run" means spread across TIME; Dolphin
    # numbers frame files sequentially.
    find "$dump" -type f -name '*.png' | sort
}

frames=""
for backend in "Software Renderer" "" "Vulkan"; do
    say "booting ${backend:-the default backend} for ${SECONDS_TO_RUN}s"
    dump="$work/dump-$(echo "${backend:-default}" | tr -c '[:alnum:]' '-')"
    frames="$(attempt "$backend" "$dump" || true)"
    if [[ -n "$frames" ]]; then
        say "$(wc -l <<<"$frames" | tr -d ' ') frames from ${backend:-the default backend}"
        break
    fi
    say "no frames from ${backend:-the default backend}"
done

if [[ -z "$frames" ]]; then
    {
        echo "preview.sh: Dolphin produced no frames, so there is nothing to screenshot."
        echo "preview.sh: this is the documented state on this machine -- see the header."
        echo "preview.sh: --- the emulator's own log, which is the evidence ---"
        tail -14 "$work/user/Logs/dolphin.log" 2>/dev/null || echo "(no dolphin.log was written)"
        if [[ -s "$work/stderr.log" ]]; then
            echo "preview.sh: --- stderr ---"
            tail -6 "$work/stderr.log"
        fi
        echo "preview.sh: capture is unavailable; use \`node forge/cli.js review <slug> <png>\` with a"
        echo "preview.sh: screenshot taken by hand in the Dolphin GUI."
    } >&2
    exit 3
fi

# Spread the picks across the run rather than taking the first N, which would
# all be the same black boot frame.
total="$(wc -l <<<"$frames" | tr -d ' ')"
picked=0
for i in $(seq 1 "$SHOTS"); do
    # i/(SHOTS+1) through the run: 1/4, 1/2, 3/4 for three shots.
    index=$(( total * i / (SHOTS + 1) ))
    [[ $index -lt 1 ]] && index=1
    src="$(sed -n "${index}p" <<<"$frames")"
    [[ -n "$src" ]] || continue
    dest="$out_dir/frame-$i.png"
    cp "$src" "$dest"
    picked=$(( picked + 1 ))
    echo "$dest"
done

say "wrote $picked screenshot(s) to $out_dir (from $total frames)"
[[ $picked -gt 0 ]] || exit 3
