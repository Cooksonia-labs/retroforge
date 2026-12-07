# shellcheck shell=bash
#
# sandbox.sh -- the flags every Retro Forge container runs under.
#
# SOURCED, never executed:
#
#     . "$REPO_ROOT/toolchain/sandbox.sh"
#     docker run --rm "${RETROFORGE_SANDBOX[@]}" "${RETROFORGE_NO_NETWORK[@]}" ...
#
# THIS FILE IS A DELIBERATE DEPARTURE FROM THE HOUSE STYLE. Every other script
# here redefines its own `die`/`usage`/`SCRIPT_DIR` rather than sourcing a
# shared library, and that is right for three-line helpers: a copy that drifts
# costs nothing. A security boundary is the opposite. Five scripts run
# containers; if the flag list lived in five places, the fifth would quietly
# fall behind the other four and nothing would notice, because a container
# with too FEW restrictions still builds a perfectly good .dol. One list, one
# place to audit.
#
# Why each flag, since a flag nobody can justify is a flag someone deletes:
#
#   --network none          A compile needs no network. Verified: nothing in
#                           any game Makefile shells out to curl/wget/git or
#                           dkp-pacman; GRRLIB and devkitPPC are baked into
#                           the image at `docker build` time. NOT in this
#                           array -- see RETROFORGE_NO_NETWORK below.
#   --memory / --memory-swap  Both, or the container swaps instead of dying
#                           and a runaway build takes the host down slowly
#                           instead of quickly. wii-starter builds in 256m;
#                           the 2g default is eight times the measured floor.
#   --cpus                  A build is one `make` with no -j, so 2 is plenty.
#                           Note `nproc` inside the container still reports
#                           the host's core count -- the cgroup quota is what
#                           binds, not what the process believes.
#   --pids-limit            A fork bomb in a build script stops being the
#                           host's problem.
#   --read-only + --tmpfs   The image itself becomes immutable. /tmp has to
#                           come back as a tmpfs because gcc writes
#                           intermediates there, and ImageMagick wants
#                           HOME/XDG_CACHE_HOME (both already pointed at /tmp
#                           by make-icon.sh and art-retrofit.sh).
#   --cap-drop ALL          A cross-compiler needs no capabilities at all.
#   --security-opt no-new-privileges
#                           Nothing in the container may gain privilege it did
#                           not start with, setuid binary or not.
#
# Override the two numbers for a slow machine or a big game:
#   RETROFORGE_BUILD_MEM=4g RETROFORGE_BUILD_CPUS=4 ./toolchain/build.sh <dir>
#
# Tested by scripts/check-sandbox.sh, which asserts the EFFECT of these flags
# inside a real container rather than grepping for their presence here.

# SC2034: read by the twelve scripts that source this file, never in it --
#         toolchain/build.sh, build-godot.sh, and every scripts/check-*-boot.sh.
#         Nothing can see across the source boundary to find those uses.
#         (Do not start a comment line with the tool's own name: a line whose
#         first word is that name is parsed as a directive, and SC1072 then
#         fails the whole FILE to parse -- which every script sourcing this one
#         reports as SC1094.)
# SC2054: the commas belong to the --tmpfs OPTION STRING
#         (/tmp:rw,nosuid,nodev,size=512m), not to the array. Taking the
#         "fix" and separating them with spaces would hand docker four
#         arguments instead of one and quietly drop nosuid and nodev.
# shellcheck disable=SC2034,SC2054
RETROFORGE_SANDBOX=(
    --memory "${RETROFORGE_BUILD_MEM:-2g}"
    --memory-swap "${RETROFORGE_BUILD_MEM:-2g}"
    --cpus "${RETROFORGE_BUILD_CPUS:-2}"
    --pids-limit 512
    --read-only
    --tmpfs /tmp:rw,nosuid,nodev,size=512m
    --cap-drop ALL
    --security-opt no-new-privileges
)

# Separate, because exactly one caller must NOT have it: scripts/deploy-wii.sh
# pushes a .dol to a real console over TCP, so a network-less container would
# break the one thing that script exists to do. Every other container gets it.
# SC2034: sourced, like the array above. scripts/deploy-wii.sh is the one
#         caller that deliberately does NOT use it.
# shellcheck disable=SC2034
RETROFORGE_NO_NETWORK=(
    --network none
)
