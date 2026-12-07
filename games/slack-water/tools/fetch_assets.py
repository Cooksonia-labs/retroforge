#!/usr/bin/env python3
"""Download the people this game is cast with: Microsoft Rocketbox avatars and
motion-capture animations (MIT licence), exactly the files named in
assets/rocketbox-manifest.json, into assets/rocketbox/.

    python3 tools/fetch_assets.py            # everything (~1.4 GB of textures)
    python3 tools/fetch_assets.py --check    # say what is missing, fetch nothing

Standard library only. Files already present are skipped, so it resumes.
The folder is gitignored: the repository never carries these files, the
manifest does, and this script turns one into the other.
"""
import argparse
import concurrent.futures
import json
import os
import sys
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MANIFEST = os.path.join(ROOT, "assets", "rocketbox-manifest.json")
OUT = os.path.join(ROOT, "assets", "rocketbox")


def jobs(manifest):
    for look in manifest["avatars"].values():
        base = os.path.join(OUT, "avatars", look["name"])
        yield look["fbx"], os.path.join(base, look["name"] + ".fbx")
        for tex in look["textures"]:
            yield tex, os.path.join(base, "Textures", os.path.basename(tex))
    for name, path in manifest["animations"].items():
        yield path, os.path.join(OUT, "anims", name + ".fbx")
    yield "LICENSE.md", os.path.join(OUT, "LICENSE-rocketbox.txt")


def fetch(raw, src, dest):
    if os.path.exists(dest) and os.path.getsize(dest) > 0:
        return "skip"
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    tmp = dest + ".part"
    with urllib.request.urlopen(raw + urllib.request.quote(src), timeout=120) as r, open(tmp, "wb") as f:
        while True:
            chunk = r.read(1 << 20)
            if not chunk:
                break
            f.write(chunk)
    with open(tmp, "rb") as f:
        head = f.read(64)
    # A Git LFS pointer is a small text file that starts like this: refuse it
    # rather than hand the importer a "model" that is three lines of text.
    if head.startswith(b"version https://git-lfs"):
        os.remove(tmp)
        raise RuntimeError(f"{src} came back as a Git LFS pointer, not the file")
    os.replace(tmp, dest)
    return "got"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--workers", type=int, default=8)
    args = ap.parse_args()
    with open(MANIFEST, encoding="utf8") as f:
        manifest = json.load(f)
    todo = list(jobs(manifest))
    missing = [d for _, d in todo if not (os.path.exists(d) and os.path.getsize(d) > 0)]
    if args.check:
        print(f"{len(todo) - len(missing)} of {len(todo)} files present")
        return 1 if missing else 0
    failed = 0
    with concurrent.futures.ThreadPoolExecutor(args.workers) as pool:
        futures = {pool.submit(fetch, manifest["raw"], s, d): s for s, d in todo}
        for n, fut in enumerate(concurrent.futures.as_completed(futures), 1):
            try:
                fut.result()
            except Exception as e:  # report every failure, then fail once
                failed += 1
                print(f"failed: {futures[fut]}: {e}", file=sys.stderr)
            if n % 25 == 0 or n == len(futures):
                print(f"{n}/{len(futures)}")
    print("done" if not failed else f"{failed} file(s) failed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
