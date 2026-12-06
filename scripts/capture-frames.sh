#!/bin/sh
#
# capture-frames.sh --window <name> --screen <WxH> --settle <sec> --idle <sec>
#                   --out <dir> [--keys k1,k2,...] -- <emulator> [args ...]
#
# Drives one emulator under a virtual X server and writes frames out. Prompt
# 41's capture half, shared by every console whose emulator opens a window.
#
# ---------------------------------------------------------------------------
# THIS RUNS INSIDE THE EMULATOR CONTAINER, NOT ON THE HOST, which is why it is
# POSIX sh and not bash: the emulator boxes are a mix of Debian and Alpine, and
# one of them has no bash in a RUN step. It is mounted read-only into the
# container by the calling check-*-boot.sh and executed there.
#
# IT CAPTURES AND IT DOES NOT JUDGE. Nothing here decides whether a frame is
# blank or whether an input did anything -- that is scripts/check-screenshot.py
# on the HOST, for two reasons. These images have no Python and should not grow
# one (Dockerfile.mgba's own comment: "a dependency of the judge becomes a
# dependency of the build"), and a judge that runs inside the sandbox it is
# judging is worth less than one outside it.
#
# ---------------------------------------------------------------------------
# WHAT IT WRITES, and the names are the contract:
#
#   <out>/idle-a.ppm     after --settle seconds, no input
#   <out>/idle-b.ppm     --idle seconds later, still no input
#   <out>/after-N.ppm    after pressing the Nth key in --keys
#   <out>/capture.log    the emulator's own output
#
# IDLE-A AND IDLE-B ARE THE CONTROL AND THEY ARE THE POINT OF THE DESIGN. If
# they are identical the screen is holding still, so any later difference is
# attributable to the input that was injected. If they differ, the screen was
# animating on its own and NO input claim can be made from a single frame --
# the caller is expected to say so rather than pass. Measured on the GBA
# template: idle-a and idle-b are byte-identical five seconds apart, and the
# frame after one keypress differs in 93% of its pixels.
#
# A SINGLE RUN RATHER THAN THREE. The first design ran the emulator three
# times -- twice with no input to establish determinism, once with -- and
# comparing across runs is both slower and weaker evidence than comparing
# within one. Taking the control from the same process that produced the
# measurement removes every cross-run variable there is.
#
# ---------------------------------------------------------------------------
# TWO THINGS ABOUT X THAT COST REAL TIME, both measured rather than read:
#
# 1. THE SETTLE MUST BE GENEROUS, because a capture taken too early is
#    indistinguishable from a game that draws nothing. The first xclock
#    control written for this harness came back with ONE distinct colour at a
#    two-second settle and 199 colours at four. There is no error; the frame
#    is simply blank. Default 5.
#
# 2. `xdotool key --window <id>` DOES NOT WORK and looks like it does. It
#    sends a synthetic event with XSendEvent, and SDL ignores events with
#    send_event set -- so twenty keypresses delivered that way changed nothing
#    and the honest reading was "this game ignores input". Plain `xdotool key`
#    uses XTEST, which the server delivers as real input, and that needs the
#    window to hold focus. There is no window manager here, so
#    `xdotool windowfocus --sync` sets it directly. `windowactivate` is the
#    one that cannot work: it asks for _NET_ACTIVE_WINDOW and says so.
# ---------------------------------------------------------------------------
set -eu

window=""
screen="480x320"
settle=5
idle=4
out=""
keys=""

while [ $# -gt 0 ]; do
    case "$1" in
        --window) window="$2"; shift 2 ;;
        --screen) screen="$2"; shift 2 ;;
        --settle) settle="$2"; shift 2 ;;
        --idle)   idle="$2";   shift 2 ;;
        --out)    out="$2";    shift 2 ;;
        --keys)   keys="$2";   shift 2 ;;
        --)       shift; break ;;
        *)
            echo "capture-frames.sh: unknown option $1" >&2
            exit 2
            ;;
    esac
done

[ -n "$window" ] || { echo "capture-frames.sh: --window is required" >&2; exit 2; }
[ -n "$out" ]    || { echo "capture-frames.sh: --out is required" >&2; exit 2; }
[ $# -gt 0 ]     || { echo "capture-frames.sh: no emulator command after --" >&2; exit 2; }

for tool in Xvfb xwd xwdtopnm xdotool; do
    command -v "$tool" >/dev/null 2>&1 || {
        echo "capture-frames.sh: $tool is not in this image" >&2
        exit 2
    }
done

DISPLAY=":99"
export DISPLAY
# SDL opens an audio device whether or not anything listens, and there is no
# sound card in a container: the dummy driver keeps forty lines of ALSA
# complaint out of a log somebody has to read when a capture fails.
SDL_AUDIODRIVER="dummy"
export SDL_AUDIODRIVER
# Emulators write config and save files under HOME, and the image root is
# read-only with a tmpfs on /tmp.
HOME="/tmp"
export HOME

Xvfb "$DISPLAY" -screen 0 "${screen}x24" >/tmp/xvfb.log 2>&1 &
xvfb_pid=$!
sleep 2
kill -0 "$xvfb_pid" 2>/dev/null || {
    echo "capture-frames.sh: Xvfb did not start on $DISPLAY" >&2
    sed -n '1,20p' /tmp/xvfb.log >&2
    exit 2
}

"$@" >"$out/capture.log" 2>&1 &
emu_pid=$!

cleanup() {
    kill "$emu_pid" 2>/dev/null || true
    kill "$xvfb_pid" 2>/dev/null || true
}
trap cleanup EXIT

sleep "$settle"

kill -0 "$emu_pid" 2>/dev/null || {
    echo "capture-frames.sh: the emulator exited during the settle window" >&2
    sed -n '1,20p' "$out/capture.log" >&2
    exit 1
}

win_id="$(xdotool search --name "$window" 2>/dev/null | head -1 || true)"
[ -n "$win_id" ] || {
    echo "capture-frames.sh: no window named '$window' appeared after ${settle}s" >&2
    xdotool search --name . 2>/dev/null | while read -r w; do
        echo "  saw: $(xdotool getwindowname "$w" 2>/dev/null)" >&2
    done
    exit 1
}

grab() {
    # Named rather than --root, so the frame is the emulator's own output at
    # its native size. The GBA window is 240x160 on a 480x320 screen; a root
    # grab would be three quarters black and depress the coverage of every
    # frame by the same amount.
    xwd -name "$window" -display "$DISPLAY" 2>/dev/null | xwdtopnm >"$out/$1" 2>/dev/null
    [ -s "$out/$1" ] || {
        echo "capture-frames.sh: captured nothing into $1" >&2
        exit 1
    }
}

grab idle-a.ppm
sleep "$idle"
grab idle-b.ppm

[ -n "$keys" ] || { echo "capture-frames.sh: captured idle-a.ppm idle-b.ppm"; exit 0; }

xdotool windowfocus --sync "$win_id" 2>/dev/null || {
    echo "capture-frames.sh: could not give '$window' input focus; XTEST keys" >&2
    echo "                   would go to the root window and nothing would" >&2
    echo "                   register as an input." >&2
    exit 1
}

# Each key in turn, cumulatively, each followed by its own frame. The caller
# compares them against idle-a and reports which one first moved the picture.
# Cumulative on purpose: a template that boots to a title screen needs its
# confirm button before a direction can do anything, and one run that presses
# A then Start then a direction costs a third of three runs that press one
# each.
n=0
remaining="$keys"
while [ -n "$remaining" ]; do
    key="${remaining%%,*}"
    case "$remaining" in
        *,*) remaining="${remaining#*,}" ;;
        *)   remaining="" ;;
    esac
    [ -n "$key" ] || continue
    n=$((n + 1))

    # Held for a beat rather than tapped: a game sampling input once a frame
    # can miss a press and release that land between two polls.
    xdotool keydown "$key" 2>/dev/null || true
    sleep 1
    xdotool keyup "$key" 2>/dev/null || true
    sleep 1

    kill -0 "$emu_pid" 2>/dev/null || {
        echo "capture-frames.sh: the emulator exited after '$key' was injected" >&2
        sed -n '1,20p' "$out/capture.log" >&2
        exit 1
    }
    grab "after-$n.ppm"
done

echo "capture-frames.sh: captured idle-a.ppm idle-b.ppm and $n frame(s) after input"
