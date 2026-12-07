#!/usr/bin/env bash
#
# check-dockerfiles.sh -- lint every Dockerfile, in seconds, BEFORE the hour.
#
# WHY THIS EXISTS. Fourteen Dockerfiles in toolchain/ build twelve images in
# CI, and nothing checked any of them. A Dockerfile defect was therefore
# discoverable only by building: the Dreamcast box alone is about an hour, it
# is step twelve of the image sequence, and the mupen64plus box is step
# seventeen -- so a mistake in the last of them cost roughly 110 minutes to
# learn about, and $0.70 of runner time to learn nothing else.
#
# `docker build --check` reads the Dockerfile and resolves its FROM metadata
# WITHOUT building a layer, so the cost is registry round-trips and nothing
# else. Two measurements, because they differ by a factor of seven and the
# second is the one the cost argument rests on:
#
#   ~40s   all fourteen, on an arm64 laptop over a home connection. Three of
#          the images are amd64-only, so their metadata is a cross-platform
#          resolve from here.
#   6s     all fourteen, on the amd64 ubuntu-24.04 runner -- measured in CI,
#          run 47375886848 step 6, 16:28:50 -> 16:28:56. Native arch, and
#          GitHub's path to Docker Hub.
#
# Against the ~110 minutes it takes to reach the last image, that is the whole
# argument for the gate: the same information, roughly a thousand times
# cheaper, before the first image is built.
#
# THE RULE, NOT THE DEFECT, which is what the EXEMPT table below is for.
#
# Three of the fourteen legitimately emit one warning each:
#
#     FromPlatformFlagConstDisallowed
#     FROM --platform flag should not use constant value "linux/amd64"
#
# and that warning is WRONG FOR THIS REPO rather than a thing to fix. PSn00bSDK,
# pspdev and the SGDK image publish amd64 only, and CLAUDE.md's measured
# finding is that the platform pin has to live in the Dockerfile's FROM: a
# digest-pinned FROM plus a `--platform` on `docker run` makes the Docker 29
# daemon stop finding the local image and try to pull it (`pull access
# denied`). So the constant is deliberate, documented, and load-bearing.
#
# A blanket skip of those three files would have been the easy version and the
# wrong one, for two reasons:
#
#   1. It would launder EVERY FUTURE RULE on them. A missing `ARG X=` default,
#      a JSON-args warning, a secret in a RUN -- all invisible, on three of
#      the four images that are hardest to build. The exemption is keyed on
#      (file, RULE), so only that one rule is forgiven and only there.
#   2. It would not notice the exemption going away. Each expected warning
#      MUST STILL FIRE: if someone deletes a `--platform=linux/amd64`, this
#      gate fails and says so, because that constant is what keeps those three
#      images buildable. An allowlist that cannot detect its own obsolescence
#      is how a deliberate decision rots into an accident.
#
# Shown to bite, by mutation, rather than assumed -- the four ways this can go
# wrong and the exit each produces:
#
#   - a NEW warning on any file                     -> 1, names file+rule
#   - a new warning on an EXEMPT file               -> 1, names file+rule
#   - an expected warning that STOPPED firing       -> 1, "no longer emits"
#   - the glob matching no Dockerfile at all        -> 1, "scanned NO"
#
# THE FILE LIST COMES FROM GIT, not from `find`. A `find toolchain -name
# 'Dockerfile*'` also matches build leftovers and editor backups that are not
# in the repository, so the gate would check files CI never sees and miss a
# file that is committed but untracked locally. `git ls-files` is the set CI
# actually builds from.
#
# AND THE EXIT CODE READ IS DOCKER'S OWN. `docker build --check` exits 1 when
# it finds a warning, which means the exempt files exit 1 on a healthy run --
# so the exit code alone cannot be the verdict and the OUTPUT is parsed
# instead. Nothing here is piped: each run is written to a file and the file is
# read, because a pipeline's status is its last command's and `grep`'s verdict
# on docker's output is not docker's.

set -uo pipefail

cd "$(dirname "$0")/.." || exit 1

# A SKIP IS A LIE WHERE DOCKER IS GUARANTEED, which is the whole reason this
# is two branches and not one `exit 0`.
#
# On a laptop with no Docker, skipping is right: there is nothing to lint
# against and failing would make the repo un-checkable for anyone without
# Docker Desktop. From scripts/smoke.sh the branch is unreachable anyway,
# because that call sits inside the `docker_skip_reason` non-skip arm.
#
# In CI it is the opposite. ci.yml runs this as an unconditional step on a
# runner where Docker is always present, so a skip there cannot be a correct
# outcome -- it means the daemon died, and the step would report SUCCESS for
# a gate that checked nothing. That the run still goes red (the
# build-push-action steps below it fail hard on the same daemon) makes it a
# step that lies rather than a silent green, which is better and is still not
# good enough to leave: the log would name the wrong cause.
#
# So CI=true turns both skips into failures. `CI` is set to `true` by GitHub
# Actions on every runner, and by most other CI systems; locally it is unset.
# Override with CHECK_DOCKERFILES_REQUIRE=0 if a CI job ever legitimately has
# no Docker -- deliberately an opt-OUT, so the safe behaviour is the default.
require_docker="${CHECK_DOCKERFILES_REQUIRE:-}"
if [ -z "$require_docker" ]; then
    case "${CI:-}" in
        true | 1 | TRUE | True) require_docker=1 ;;
        *) require_docker=0 ;;
    esac
fi

skip_or_die() {
    if [ "$require_docker" = "1" ]; then
        echo "check-dockerfiles.sh: FATAL -- $1" >&2
        echo "       This is CI (CI=${CI:-unset}), where Docker is guaranteed, so a" >&2
        echo "       skip here would report success for a gate that linted nothing." >&2
        echo "       Set CHECK_DOCKERFILES_REQUIRE=0 if that is genuinely expected." >&2
        exit 1
    fi
    echo "check-dockerfiles.sh: SKIPPED -- $1" >&2
    exit 0
}

if ! command -v docker >/dev/null 2>&1; then
    skip_or_die "docker is not on PATH"
fi

if ! docker info >/dev/null 2>&1; then
    skip_or_die "the docker daemon is not reachable"
fi

# BUILDX_EXPERIMENTAL is what turns `--check` on. Without it the flag is
# rejected outright, which would read as a Dockerfile problem.
export BUILDX_EXPERIMENTAL=1

out_dir=$(mktemp -d)
trap 'rm -rf "$out_dir"' EXIT

files=$(git ls-files 'toolchain/Dockerfile*')

if [ -z "$files" ]; then
    echo "check-dockerfiles.sh: scanned NO Dockerfiles -- git ls-files matched nothing" >&2
    exit 1
fi

# One `--check` per file. The exit code is recorded next to the output rather
# than acted on: see the header -- 1 is the healthy result for an exempt file.
for f in $files; do
    safe=$(printf '%s' "$f" | tr '/' '_')
    docker build --check -f "$f" toolchain > "$out_dir/$safe.txt" 2>&1
    echo "$?" > "$out_dir/$safe.rc"
    echo "$f" > "$out_dir/$safe.path"
done

python3 - "$out_dir" <<'PY'
import re
import sys
from pathlib import Path

out_dir = Path(sys.argv[1])

# (path, rule) pairs that are expected, each with the reason. Every one of
# these MUST still fire -- see the header. Keyed on the rule, so a different
# warning on the same file is a failure.
EXEMPT = {
    ("toolchain/Dockerfile.genesis", "FromPlatformFlagConstDisallowed"):
        "SGDK publishes amd64 only; the pin must be in FROM, not on docker run",
    ("toolchain/Dockerfile.ps1", "FromPlatformFlagConstDisallowed"):
        "PSn00bSDK publishes amd64 only; same reason",
    ("toolchain/Dockerfile.psp", "FromPlatformFlagConstDisallowed"):
        "pspdev publishes amd64 only; same reason",
}

# `WARNING: RuleName - https://docs.docker.com/go/dockerfile/rule/...`
#
# THE URL IS OPTIONAL AND THAT IS NOT A DETAIL -- requiring it was a bug in
# the first version of this gate, and the bug was the one this gate exists to
# catch in other people's code: a check that cannot fail.
#
# Documented rules carry the ` - https://...` suffix. Some do not:
# `InvalidBaseImagePlatform` prints as a bare `WARNING: InvalidBaseImagePlatform`
# with the explanation on the following line. With `- http` required, that
# whole class parsed as ZERO warnings, the file fell through to the
# exited-non-zero-with-no-warning branch below, and the gate reported a
# useless row of dashes as its diagnosis.
#
# Measured, because that rule is exactly the one that matters here: deleting
# `--platform=linux/amd64` from Dockerfile.psp on an arm64 host produces
#
#     WARNING: InvalidBaseImagePlatform
#     Base image pspdev/pspdev@sha256:54895e6f... was pulled with platform
#     "linux/amd64", expected "linux/arm64" for current build
#
# -- the single most important finding this script can report, and the first
# draft was blind to it.
WARNING = re.compile(r"^WARNING:\s+([A-Za-z][A-Za-z0-9_]*)\s*(?:-\s+http\S*)?\s*$", re.M)
# The line docker could not even read the Dockerfile on.
HARD_ERROR = re.compile(r"^(ERROR|error:|failed to )", re.M)
# Separator rows and the source excerpt docker prints under a finding; never a
# useful diagnosis on their own.
NOISE = re.compile(r"^(-{3,}|#\d+\s|\s*\d+\s*\||\s*$)")

problems = []
found = set()
checked = 0

for path_file in sorted(out_dir.glob("*.path")):
    stem = path_file.with_suffix("")
    path = path_file.read_text().strip()
    text = Path(f"{stem}.txt").read_text(errors="replace")
    rc = int(Path(f"{stem}.rc").read_text().strip())
    checked += 1

    # Each warning is parsed WITH THE BLOCK THAT FOLLOWS IT, so the reported
    # line number belongs to the warning rather than to whichever `path:NN`
    # happens to appear first in the output. docker prints
    #
    #     WARNING: RuleName - url
    #     <explanation>
    #     toolchain/Dockerfile.x:31
    #     --------------------  <excerpt>  --------------------
    #
    # once per finding, so a single search over the whole text attributed
    # every warning on a file to the FROM line. Cosmetic, and it would have
    # sent a reader to the wrong line of a Dockerfile they did not write.
    hits = list(WARNING.finditer(text))
    rules = {}
    for i, hit in enumerate(hits):
        block = text[hit.end(): hits[i + 1].start() if i + 1 < len(hits) else len(text)]
        where = re.search(rf"^{re.escape(path)}:(\d+)", block, re.M)
        rules.setdefault(hit.group(1), where.group(1) if where else None)

    # A non-zero exit with no warning parsed is docker failing for some other
    # reason -- an unresolvable FROM, a syntax error, no network. That is a
    # real failure and must not be mistaken for "clean".
    if rc != 0 and not rules:
        lines = [ln.strip() for ln in text.splitlines()]
        detail = next(
            (ln for ln in lines if HARD_ERROR.match(ln)),
            # Not simply the last line: docker ends a finding with a `-------`
            # separator and an excerpt of the source, so the tail is noise.
            # The first draft printed exactly that and diagnosed nothing.
            next((ln for ln in reversed(lines) if ln and not NOISE.match(ln)), "(no output)"),
        )
        problems.append(f"{path}: docker build --check exited {rc} with no warning -- {detail}")
        continue

    for rule, lineno in sorted(rules.items()):
        key = (path, rule)
        if key in EXEMPT:
            found.add(key)
        else:
            line = f":{lineno}" if lineno else ""
            problems.append(
                f"{path}{line}: {rule} -- not in the EXEMPT table in "
                f"scripts/check-dockerfiles.sh. Fix it, or add it there WITH THE REASON."
            )

# The half an allowlist normally cannot do: notice that it is obsolete.
#
# READ FROM THE SOURCE, NOT FROM WHETHER THE WARNING FIRED, and the difference
# is architecture. `FromPlatformFlagConstDisallowed` is a static rule on the
# Dockerfile text, so it fires on any host -- but keying the obsolescence
# check on that would make this gate's verdict depend on a lint rule behaving
# identically on an arm64 laptop and an amd64 runner, which is a property of
# somebody else's tool and not of this repository. `--platform=linux/amd64`
# either is in the file or is not, on every machine. The warning allowlist
# above still suppresses by (file, rule); only the "is it still needed?"
# question is answered from the bytes.
PLATFORM_PIN = re.compile(r"^FROM\s+--platform=linux/amd64\s", re.M)

for key, reason in sorted(EXEMPT.items()):
    path, rule = key
    if rule != "FromPlatformFlagConstDisallowed":
        # Any future exemption that is not about the platform pin has no
        # source-level counterpart, so fall back to requiring that it fired.
        if key not in found:
            problems.append(
                f"{path}: no longer emits {rule}, which this gate expects. "
                f"It was exempt because: {reason}. Update the EXEMPT table."
            )
        continue

    if not PLATFORM_PIN.search(Path(path).read_text(encoding="utf-8")):
        problems.append(
            f"{path}: has no `FROM --platform=linux/amd64` any more, and this "
            f"gate expects one. It was exempt because: {reason}. That constant "
            f"is load-bearing -- CLAUDE.md's measured finding is that a "
            f"digest-pinned FROM plus a --platform on `docker run` makes the "
            f"Docker 29 daemon fail to find the local image and try to pull it. "
            f"If the image genuinely went multi-arch, drop its EXEMPT entry too."
        )

for problem in problems:
    sys.stderr.write(f"check-dockerfiles.sh: {problem}\n")

if problems:
    sys.stderr.write(
        f"check-dockerfiles.sh: {len(problems)} problem(s) across "
        f"{checked} Dockerfile(s)\n"
    )
    raise SystemExit(1)

# The tally is printed for the reason check-cdn-pins.sh prints its own: a
# version of this that scanned nothing would otherwise exit 0 and read as
# "every Dockerfile is clean".
print(
    f"check-dockerfiles.sh: {checked} Dockerfile(s) checked, "
    f"{len(found)} documented exemption(s) all still firing, no other warnings"
)
PY
