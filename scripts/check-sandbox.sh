#!/usr/bin/env bash
#
# check-sandbox.sh
#
# Proves the build container is actually confined, by trying to escape it.
#
#   ./scripts/check-sandbox.sh
#
# IT SOURCES toolchain/sandbox.sh RATHER THAN RESTATING THE FLAGS. That is the
# whole design. A check that greps build.sh for the string "--network none"
# passes happily against a container that still has a network -- it tests the
# spelling of the flag, not its effect. This runs real containers under the
# real flag list and asserts what they can and cannot do, so weakening
# sandbox.sh fails this script rather than quietly widening the sandbox.
#
# Needs: docker.
#
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly SCRIPT_DIR
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd -P)"
readonly REPO_ROOT
readonly IMAGE="${RETROFORGE_IMAGE:-retroforge/toolchain:dev}"

# shellcheck source=toolchain/sandbox.sh
. "${REPO_ROOT}/toolchain/sandbox.sh"

die()  { echo "check-sandbox.sh: $*" >&2; exit 1; }
say()  { echo "check-sandbox.sh: $*"; }
pass() { echo "  ok   $*"; }

failures=0
fail() { echo "  FAIL $*" >&2; failures=$((failures + 1)); }

command -v docker >/dev/null 2>&1 || die "docker is not installed or not on PATH"
docker image inspect "$IMAGE" >/dev/null 2>&1 \
    || die "image $IMAGE not found -- run: docker build -t $IMAGE toolchain/"

# A sandboxed container, exactly as toolchain/build.sh runs one.
boxed() {
    docker run --rm \
        "${RETROFORGE_SANDBOX[@]}" \
        "${RETROFORGE_NO_NETWORK[@]}" \
        -v "$REPO_ROOT":/work:ro \
        -v "$REPO_ROOT/wii-starter":/work/wii-starter \
        -w /work/wii-starter \
        --user "$(id -u):$(id -g)" \
        --entrypoint bash "$IMAGE" -c "$1" 2>&1
}

# ---------------------------------------------------------------------------
# 1. NETWORK -- negative control first.
#
# "the container could not reach the internet" is also what you get on a
# laptop with the wifi off, in a CI runner behind a firewall, or when the
# probe itself is broken. So prove the probe can tell the difference BEFORE
# believing it, and if it cannot, skip loudly rather than pass.
# ---------------------------------------------------------------------------
say "network (negative control first)"

readonly TCP_PROBE='timeout 8 bash -c "exec 3<>/dev/tcp/1.1.1.1/443" >/dev/null 2>&1 && echo REACHED || echo BLOCKED'

control="$(docker run --rm --entrypoint bash "$IMAGE" -c "$TCP_PROBE" 2>/dev/null || true)"
if [ "$control" != "REACHED" ]; then
    say "SKIPPED -- the network probe cannot discriminate here:"
    say "          a container WITHOUT --network none also failed to reach 1.1.1.1,"
    say "          so this host has no outbound network and a 'blocked' result"
    say "          below would prove nothing. Re-run with networking available."
else
    pass "control: a container without --network none reaches 1.1.1.1"

    got="$(boxed "$TCP_PROBE")"
    [ "$got" = "BLOCKED" ] \
        && pass "sandboxed container cannot open a TCP connection" \
        || fail "sandboxed container REACHED the network (got: $got)"

    got="$(boxed 'getent hosts github.com >/dev/null 2>&1 && echo RESOLVED || echo NORESOLVE')"
    [ "$got" = "NORESOLVE" ] \
        && pass "sandboxed container cannot resolve DNS" \
        || fail "sandboxed container RESOLVED a hostname (got: $got)"
fi

# ---------------------------------------------------------------------------
# 2. FILESYSTEM -- what it may and may not write.
#
# Both directions matter. "cannot write anywhere" would also be satisfied by a
# container that cannot build at all, so the writable cases are assertions too,
# not conveniences.
# ---------------------------------------------------------------------------
say "filesystem"

for target in /probe /opt/devkitpro/probe /work/templates/probe /work/Makefile; do
    got="$(boxed "touch '$target' >/dev/null 2>&1 && echo WROTE || echo DENIED")"
    [ "$got" = "DENIED" ] \
        && pass "cannot write $target" \
        || fail "WROTE $target -- it should be read-only (got: $got)"
done

# /var/tmp, specifically, and it is not padding. The four paths above are also
# refused by plain file permissions, because the container runs as a non-root
# uid that does not own them -- so they stay green even with --read-only
# deleted, and prove only that we are not root. /var/tmp is mode 1777: any uid
# may write it, so the ONLY thing that can refuse this write is a read-only
# root filesystem. Removing --read-only from sandbox.sh was survivable until
# this line existed.
got="$(boxed 'touch /var/tmp/probe >/dev/null 2>&1 && echo WROTE || echo DENIED')"
[ "$got" = "DENIED" ] \
    && pass "cannot write /var/tmp (so the root filesystem really is read-only)" \
    || fail "WROTE /var/tmp -- the root filesystem is writable (got: $got)"

got="$(boxed 'touch /work/wii-starter/.sandbox-probe >/dev/null 2>&1 && rm -f /work/wii-starter/.sandbox-probe && echo WROTE || echo DENIED')"
[ "$got" = "WROTE" ] \
    && pass "can write the game directory (a build needs this)" \
    || fail "cannot write the game directory -- the build would break (got: $got)"

got="$(boxed 'touch /tmp/probe >/dev/null 2>&1 && echo WROTE || echo DENIED')"
[ "$got" = "WROTE" ] \
    && pass "can write /tmp (gcc and ImageMagick need this)" \
    || fail "cannot write /tmp -- compiles would break (got: $got)"

# The read side of the read-only mount has to keep working, or every game that
# shares templates/common stops compiling.
got="$(boxed 'ls /work/templates/common/*.c >/dev/null 2>&1 && echo READABLE || echo UNREADABLE')"
[ "$got" = "READABLE" ] \
    && pass "can still read templates/common" \
    || fail "cannot read templates/common -- shared code would not compile (got: $got)"

# ---------------------------------------------------------------------------
# 3. RESOURCE LIMITS -- read the cgroup, not the flag we passed.
# ---------------------------------------------------------------------------
say "resource limits"

got="$(boxed 'cat /sys/fs/cgroup/memory.max 2>/dev/null || echo MISSING')"
case "$got" in
    ''|MISSING|max) fail "memory is uncapped (memory.max = ${got:-empty})" ;;
    *[!0-9]*)       fail "memory.max is not a number: $got" ;;
    *)              pass "memory capped at $got bytes" ;;
esac

got="$(boxed 'cat /sys/fs/cgroup/cpu.max 2>/dev/null || echo MISSING')"
case "$got" in
    max\ *|MISSING|'') fail "CPU is uncapped (cpu.max = ${got:-empty})" ;;
    *)                 pass "CPU quota set to $got" ;;
esac

# ---------------------------------------------------------------------------
# 4. PRIVILEGE
# ---------------------------------------------------------------------------
say "privilege"

got="$(boxed 'id -u')"
[ "$got" != "0" ] \
    && pass "runs as uid $got, not root" \
    || fail "runs as root"

# CapBnd, the BOUNDING set -- deliberately not CapEff.
#
# CapEff is zero for any non-root process, so asserting on it passes whether
# or not --cap-drop ALL was ever passed: it measures `--user`, not the drop.
# CapBnd is the ceiling on what the process could ever acquire, and Docker
# leaves it at a80425fb by default. Only --cap-drop ALL zeroes it.
got="$(boxed 'grep ^CapBnd /proc/self/status | awk "{print \$2}"')"
case "$got" in
    '')     fail "could not read CapBnd" ;;
    *[!0]*) fail "container could still acquire capabilities (CapBnd=$got)" ;;
    *)      pass "capability bounding set is empty (CapBnd=$got)" ;;
esac

echo
if [ "$failures" -gt 0 ]; then
    die "$failures sandbox assertion(s) failed"
fi
say "PASSED -- the build container is confined"
