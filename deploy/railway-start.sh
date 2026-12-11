#!/bin/sh
# deploy/railway-start.sh -- the start command on Railway (railway.json).
#
# WHY THIS EXISTS. The server keeps everything it must not lose inside the
# checkout: games/ (the gallery's database), state/ (sessions, sign-in tokens,
# stored keys), workspace/ (Studio and build logs) and dist/ (the downloads).
# On a VPS, docker-compose.yml bind-mounts the host checkout over all of it.
# Railway has no bind mounts and allows ONE volume per service, so this script
# puts those four directories on that one volume, as symlinks, and then starts
# the server exactly as the Dockerfile's CMD would.
#
# Symlinks are safe here: forge/jail.js canonicalises both the permitted roots
# and the requested path through realpath, so a games/ that is a link onto the
# volume is still one root, not an escape.
#
# THE COMMITTED GAMES ARE A SEED. The image carries games/<slug>/ for every
# committed game (.dockerignore). Each is copied onto the volume the first time
# this script sees it, and its name is written to .seeded-games so that a game
# you later delete from the volume stays deleted across deploys.
#
# IT REFUSES TO START WITHOUT A VOLUME. Without one, every deploy would start
# from an empty disk: every game made since, every sign-in and every stored key
# gone, with nothing to say so. A server that will not start is the louder and
# better failure.

set -eu

ROOT=/srv/retroforge
DATA="${RAILWAY_VOLUME_MOUNT_PATH:-}"

cd "$ROOT"

if [ -z "$DATA" ]; then
    echo "railway-start: no volume is attached to this service." >&2
    echo "railway-start: games, sign-ins and stored keys would be lost on every deploy." >&2
    echo "railway-start: attach a volume (mount path /data) and redeploy. See docs/DEPLOY.md, Railway." >&2
    exit 1
fi

mkdir -p "$DATA"
SEEDED="$DATA/.seeded-games"
touch "$SEEDED"

for dir in games state workspace dist; do
    mkdir -p "$DATA/$dir"
    if [ -d "$ROOT/$dir" ] && [ ! -L "$ROOT/$dir" ]; then
        if [ "$dir" = games ]; then
            for game in "$ROOT/games"/*/; do
                [ -d "$game" ] || continue
                name="$(basename "$game")"
                if grep -qxF "$name" "$SEEDED"; then
                    continue
                fi
                if [ ! -e "$DATA/games/$name" ]; then
                    cp -R "$game" "$DATA/games/$name"
                    echo "railway-start: seeded games/$name onto the volume"
                fi
                echo "$name" >> "$SEEDED"
            done
        fi
        rm -rf "${ROOT:?}/$dir"
    fi
    ln -sfn "$DATA/$dir" "$ROOT/$dir"
done

exec node server/index.js
