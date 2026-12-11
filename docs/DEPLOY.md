# Putting Quovel on one VPS

> **New to servers?** Start at [§0](#0-start-here-digitalocean-step-by-step): one DigitalOcean server, step by step. This is the main way to run Quovel, because it is the one where games can be built.
>
> **Deploying to Railway instead?** Jump to [§13](#13-railway-the-site-without-builds). Railway gives a service no Docker, so it serves the site but cannot build games.
>
> **Read [SECURITY.md](SECURITY.md) first.** Since Prompt 55 a signed-in server off loopback needs `QUOVEL_PUBLIC_ORIGIN` (docker-compose.yml derives it), and browser play needs a separate play domain (`QUOVEL_PLAY_ORIGIN`).

Written for somebody who can use a shell and has a domain, but has not seen
this repo before. Every command here was run; the ones that were run against a
real Caddy rather than only validated say so, because the difference matters
and it caught a bug once.

One machine, two containers, TLS from Let's Encrypt, and `rsync` for backup.
No Kubernetes, no serverless — **a forge run is 5 to 25 minutes of one
process**, measured at 770, 1379 and 1451 seconds, and there is no function
platform that holds a request open that long.

---

## 0. Start here: DigitalOcean, step by step

The main deployment (December 2026): one DigitalOcean server running the
`docker-compose.yml` stack. It is the one host where everything works,
building games included, because the server can reach Docker. Railway (§13)
is kept as a site-only fallback.

**These steps were written from the sections below and from Docker's and
DigitalOcean's own instructions, and have not yet been run end to end on a
real droplet.** The sections they link to were. If a step fails, the section
it links to has the detail.

**What it costs.** The server (DigitalOcean's 8 GB "Basic" plan was $48 a
month in December 2026, with $200 of credit for a new account's first 60
days), a domain (a few dollars a year), and an Anthropic API key if forging
should work (§1). Check the prices when you buy; they change.

**What it asks of you.** On a server you are the administrator: keep it
updated, keep backups, and know that the server container can control Docker,
which is root on the machine (§1). Use this server for Quovel and nothing else.

1. **Make an SSH key on your Mac**, if you do not have one (`ls ~/.ssh/*.pub`
   shows any you have):

   ```bash
   ssh-keygen -t ed25519
   cat ~/.ssh/id_ed25519.pub        # copy this whole line
   ```

2. **Create the server (a "Droplet")** in DigitalOcean:
   - Image: **Ubuntu 24.04 LTS** (a newer LTS also works).
   - Region: the one nearest your players, e.g. **Toronto**.
   - Size: **Basic, 8 GB RAM / 4 vCPUs / 160 GB disk**. Less memory works for
     the site alone, but builds need it (§2), and the console images are large.
   - Authentication: **SSH key** -- paste the line from step 1. Not a password.
   - Turn on **backups** if you can afford them; they cover the disk, which is
     where every game and every sign-in lives (§10).

   Note the server's **IP address** when it is created.

3. **Point your domain at it.** At the company you bought the domain from, add
   an **A record**: name `@` (or a subdomain), value = the IP address. Caddy
   asks Let's Encrypt for a certificate on first start, which only works once
   this record is live -- check with `dig +short your.domain` on your Mac.

4. **Log in and make a normal user** (do the rest as that user, not root):

   ```bash
   ssh root@YOUR_IP
   adduser quovel
   usermod -aG sudo quovel
   rsync --archive --chown=quovel:quovel ~/.ssh /home/quovel
   exit
   ssh quovel@YOUR_IP
   ```

5. **Turn on the firewall**, leaving SSH, HTTP and HTTPS open:

   ```bash
   sudo ufw allow OpenSSH
   sudo ufw allow 80/tcp
   sudo ufw allow 443/tcp
   sudo ufw allow 443/udp
   sudo ufw enable
   ```

   Ubuntu installs security updates by itself (`unattended-upgrades`); leave
   that on. Reboot now and then with `sudo reboot` when it asks.

6. **Install Docker** with Docker's own apt repository steps, from
   <https://docs.docker.com/engine/install/ubuntu/> (not the one-line
   "convenience script", which Docker says is not for production). Then let
   your user run it and check it works:

   ```bash
   sudo usermod -aG docker quovel
   exit                              # log out and back in for the group
   ssh quovel@YOUR_IP
   docker run hello-world
   docker compose version
   ```

7. **Get the code** into `/srv/retroforge` -- exactly that path; §3 says why:

   ```bash
   sudo mkdir -p /srv/retroforge
   sudo chown quovel:quovel /srv/retroforge
   git clone https://github.com/Cooksonia-labs/retroforge.git /srv/retroforge
   cd /srv/retroforge
   ```

8. **Make the GitHub OAuth app** (§4), with the callback
   `https://your.domain/auth/callback`, and note your numeric GitHub id.

9. **Fill in `.env`** (§5): `cp .env.example .env`, then `nano .env`. At least
   `RETROFORGE_DOMAIN`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`,
   `SESSION_SECRET`, `RETROFORGE_ADMINS`, and `ANTHROPIC_API_KEY` if games
   should be forged. Leave `QUOVEL_BUILDS` empty -- this server can build.
   Then `chmod 600 .env`, so only your user can read the secrets.

10. **Build every console's image once** -- about an hour or more, so in
    `tmux`, which keeps it running if your connection drops:

    ```bash
    sudo apt install -y tmux
    tmux new -s images
    ./scripts/prebuild-images.sh --emulators
    ```

    Detach with `Ctrl-b` then `d`; come back with `tmux attach -t images`.

11. **Start it, and make it start on every boot** (§6, §7):

    ```bash
    docker compose up -d --build
    sudo cp deploy/retroforge.service /etc/systemd/system/
    sudo systemctl daemon-reload
    sudo systemctl enable --now retroforge
    ```

12. **Check it.** `docker compose ps` shows both services and the server as
    healthy; `https://your.domain` shows the site; `https://your.domain/healthz`
    says `ok`. Sign in with GitHub, open `/admin`, and forge one small game.

13. **Back it up.** `games/` and `state/` are everything that cannot be rebuilt
    (§10). Droplet backups cover them; so does copying them off the server.

**Before telling strangers about it**, read the two launch rules at the end of
`CLAUDE.md` -- all three ways of paying for a forge working end to end, and the
Wii's three templates run on a real Wii. Neither is true yet.

---

## 1. Read this part before you start

Two things this deployment does not do, stated here rather than discovered on
the day.

**Serving the site and forging a game need different things.** With a domain,
a GitHub OAuth app and a session secret, you get the whole site: the gallery,
sign-in, game pages, downloads, `/admin`. You do **not** get forging until the
server can reach an agent — `forge/cli.js` needs `claude` on `PATH` or an
`ANTHROPIC_API_KEY`, and without one the first forge fails at the first agent
call with `ExecError: claude: spawnSync ENOENT`. Everything else works. If you
are only standing this up to look at it, you can skip the credential and come
back.

**The server container can control Docker on the host.** `docker-compose.yml`
mounts `/var/run/docker.sock`, because a forge run shells out to `docker run`
three times — the compiler, the icon, the sprite retrofit. Access to that
socket is **root-equivalent on the host**. That is not a footnote: it means
this stack should run on a machine you are willing to dedicate to it, not
alongside anything you care about. The alternative is running the server
directly on the host, which keeps the socket private but is not what this
prompt builds.

## 2. What you need

| | |
|---|---|
| A VPS | 2 GB RAM is enough to serve; a build wants ~4 GB and real disk. The toolchain image alone is 607 MB. |
| Docker | with the `compose` plugin. `docker compose version` should answer. |
| A domain | an `A` record already pointing at the VPS. Caddy proves ownership over port 80, so this must be true *before* you start. |
| Ports 80 and 443 | open. Caddy needs 80 for the ACME challenge even though the site ends up on 443. |
| A GitHub OAuth app | free; step 4. |

## 3. Get the code into place

The deployment directory **is** the checkout, and the path matters:

```bash
sudo mkdir -p /srv/retroforge
sudo chown "$USER":"$USER" /srv/retroforge
git clone https://github.com/Cooksonia-labs/retroforge.git /srv/retroforge
cd /srv/retroforge
```

**Use `/srv/retroforge` or change it in three places together.** This is the
one piece of this deployment that is not arbitrary, and it is worth
understanding rather than copying.

A forge run asks the Docker daemon to mount the repository into a compiler
container: `toolchain/build.sh` runs `docker run -v "$REPO_ROOT":/work`. That
`-v` is resolved by the **daemon**, against the **host** filesystem — not by
the container that asked for it. `$REPO_ROOT` is computed inside the server
container from the script's own location. So the only way the daemon can
resolve it is for that path to exist, identically, on the host.

Hence: host `/srv/retroforge`, container `/srv/retroforge`, `WORKDIR
/srv/retroforge`. All three the same string. If you move it, move all three
(`docker-compose.yml`'s volume, the `Dockerfile`'s `WORKDIR`, and the systemd
unit's `WorkingDirectory`).

Getting this wrong fails in a way that does not describe itself: Docker
creates the missing host directory, mounts it empty, and `make` reports no
Makefile.

## 4. A GitHub OAuth app

GitHub → Settings → Developer settings → OAuth Apps → New OAuth App.

| Field | Value |
|---|---|
| Application name | anything |
| Homepage URL | `https://your.domain` |
| **Authorization callback URL** | `https://your.domain/auth/callback` |

The callback must match **exactly**, including the scheme. GitHub compares it
on both the authorize and the token-exchange call, and a mismatch surfaces as
`sign-in failed` with nothing pointing at the cause. (The server gets this
right behind a proxy only because `TRUST_PROXY=1` is set — see §8.)

Then find your numeric id, which is what `/admin` is keyed on:

```bash
curl -s https://api.github.com/users/YOUR_LOGIN | grep '"id"'
```

The **numeric** id, not the login. A login can be renamed; the id cannot.

## 5. Configure

```bash
cp .env.example .env
$EDITOR .env
```

Fill in `RETROFORGE_DOMAIN`, the two GitHub values, `RETROFORGE_ADMINS`
(`github:583231`), and generate the session secret:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

`.env` is gitignored and always has been. Nothing in it belongs in a commit.

**If you leave `RETROFORGE_ADMINS` empty, `/admin` is reachable by nobody.**
That is the safe direction — the default allowlist matches no GitHub identity,
so forgetting locks you out rather than letting strangers in — but it does
mean you cannot see your own spending.

## 6. Start it

```bash
docker compose up -d --build
```

The first build takes a few minutes. Then:

```bash
docker compose ps          # both services, server healthy
curl -I https://your.domain
```

Caddy gets a certificate on first request, so the first `curl` may take a
second or two. A `200` over TLS is the done-when.

If the server will not start, it says why — every startup refusal is a
sentence rather than a stack:

```bash
docker compose logs server | tail -20
```

The two you are most likely to meet:

- `SESSION_SECRET must be at least 32 characters` — exactly what it says.
- `refusing to bind 0.0.0.0 with no sign-in configured` — you left the GitHub
  values empty. The server will not face a network while every request would
  arrive holding the operator's identity. Fill them in, or run it on loopback
  for yourself.

## 7. Make it survive a reboot

`restart: unless-stopped` brings a crashed container back. It does **not**
bring the stack back after the machine reboots — that is what the unit is for,
and without it a reboot leaves the VPS serving nothing until somebody notices.

```bash
sudo cp deploy/retroforge.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now retroforge
systemctl status retroforge
```

## 8. Why the proxy settings are what they are

Two settings in this stack are load-bearing rather than tuning, and both were
verified against a real Caddy in front of a real server rather than read off
the documentation.

**`TRUST_PROXY=1` (compose) — without it, sign-in is broken.** The server
builds its OAuth `redirect_uri` from `req.protocol`, and Express only consults
`X-Forwarded-Proto` when `trust proxy` is set. Behind a TLS-terminating proxy
without it, that header is ignored and the scheme is `http` — which GitHub
compares against your `https` callback and refuses. Measured both ways:

```
through Caddy (X-Forwarded-Proto: https, TRUST_PROXY=1)
  redirect_uri = https://localhost/auth/callback
direct, no forwarded headers
  redirect_uri = http://localhost:4882/auth/callback
```

It is **off by default in code** on purpose: trusting that header is only
correct when something is genuinely overwriting it, and a server exposed
directly would otherwise let any client claim `https` and collect a `Secure`
cookie over plain HTTP.

**`read_timeout 0` (Caddyfile) — without it, live build logs get cut.**
`GET /api/forge/:slug/stream` is Server-Sent Events held open for the whole
build, and a run may take an hour. Caddy's default read timeout would sever
it mid-build, and the symptom is misleading: the log pane stops, the build
carries on, and the page looks broken while nothing is wrong. The server
already defends itself with a 15-second heartbeat, a 60-second idle end and a
50-client ceiling, so the proxy does not need to.

Proven streaming rather than buffering, through Caddy:

```
169 bytes arrived before the stream ended
a line appended to the log mid-stream reached the attached client
```

And query strings survive the proxy, which is worth checking rather than
assuming — a Caddy config that rewrote paths once dropped them silently:

(Recorded while that game was still in the repository; it was removed in
December 2026. Use any slug your gallery holds.)

```
GET /game.html?slug=pong-but-the-paddles-are-sharks  through Caddy
  og:title content="pong-but-the-paddles-are-sharks — Quovel"
```

## 9. Limits and spending

`server/limits.json` is five numbers, editable without touching code:

| | |
|---|---|
| `forgeRunsPerUserPerDay` | per person, resets at midnight UTC |
| `maxStoredGamesPerUser` | per person |
| `maxQueued` | across everybody |
| `maxBuildMinutesPerRun` | a single build's ceiling, enforced by killing it |
| `monthlySpendCapUsdCents` | **the whole instance, in cents** |

The spend cap is the one that is not a personal quota. When this month's
recorded spend reaches it, **forging pauses for everybody including you**, and
every attempt answers `503` with a sentence saying so. That is the point: the
bill belongs to the instance, and a cap that only stopped the heaviest user
would not stop the bill.

It is in **cents** because the loader only accepts positive integers, and
because money should not be a float. `5000` is fifty dollars.

`/admin` shows the month against the cap, and every month's total. It reads
the same records the cap does, so the two cannot disagree.

Changing a limit needs a restart — the file is read at startup:

```bash
$EDITOR server/limits.json
docker compose restart server
```

Two things the cap cannot see, both stated on the page as well as here: runs
forged before cost was recorded have no cost to count, and **artwork from a
paid image provider is not reported anywhere**, so a game whose sprites came
from one cost more than any number here says. Out of the box the artwork is
drawn locally and costs nothing.

## 10. Backup is `games/`

`games/` is the database. There is no other state worth keeping — `dist/` is
rebuildable, and sessions are signed cookies rather than rows.

```bash
rsync -av --delete /srv/retroforge/games/ backup@elsewhere:/backups/retroforge/games/
```

That is the whole backup. Restore by rsyncing it back and restarting.

Worth knowing about `dist/`: it holds the SD zips the download links point at.
Losing it does not lose a game — the record, the source and the log are all in
`games/<slug>/` — but every download 404s until the game is forged again.
Back it up too if you would rather not re-forge.

A nightly timer, if you want one:

```bash
echo '0 4 * * * rsync -aq --delete /srv/retroforge/games/ backup@elsewhere:/backups/retroforge/games/' \
  | crontab -
```

## 11. Updating

```bash
cd /srv/retroforge
git pull
docker compose up -d --build
```

`games/` is on the bind mount and is not touched by a rebuild. A build in
flight when you do this is killed with the container; it leaves a folder with
a log and no record, which the site reports as `interrupted` — accurate, and
the way `game.json` is written last and atomically is what makes it safe.

## 12. Known rough edges

**`npm ci` in the image, since December 2026.** It was `npm install` while
the lockfile pinned only macOS builds of the Agent SDK; the current lockfile
lists every platform's build, so the image now installs exactly what is
locked. If `npm ci` ever refuses the lockfile again, regenerate it rather than
going back to `npm install`.

**Each console's toolchain image is built on first use if absent**, inside
that build's timeout. The Wii/GameCube one is 607 MB; the Dreamcast one
compiles two GCC toolchains from source and took 51 minutes on a CI runner.
Build them all once, before the site is open, so no forge is also an image
build:

```bash
./scripts/prebuild-images.sh              # every console, and Godot
./scripts/prebuild-images.sh --emulators  # also the optional boot checks
```

**No disc images from a container.** `scripts/make-disc.sh` is run by hand on
a machine with the tooling; the download link only appears when the file is
really on disk.

## 13. Railway: the site without builds

Railway runs the server well, but **it cannot build games**. Every build is
`docker run` against a Docker daemon (`toolchain/build.sh`), and a Railway
service has no Docker socket and cannot run Docker inside itself. So on
Railway, Quovel runs in "site only" mode:

| Works | Does not work |
|---|---|
| gallery, game pages, sign-in with GitHub, `/admin` | forging a new game, remix, surprise |
| downloads, once the files are on the volume (step 7) | `forge new --local` (its build happens on the server) |
| the API and the CLI for everything above | Studio's rebuild and "ask the agent" |

`QUOVEL_BUILDS=off` is what turns builds off. Every build route then answers
`501 not_configured` with a sentence that says why, and the home page greys
out the prompt box instead of letting somebody wait ten minutes for a failure.
To build games for this site, run Quovel on a machine with Docker (§1-§12), or
see `docs/followups/014-builds-on-a-separate-machine.md`.

Three files make the repository ready for it:

- `railway.json` -- builds the existing `Dockerfile`, starts with
  `deploy/railway-start.sh`, and health-checks `GET /healthz`.
- `deploy/railway-start.sh` -- puts `games/`, `state/`, `workspace/` and
  `dist/` on the volume, copies the committed games onto it the first time,
  and **refuses to start without a volume**, because without one every deploy
  would silently wipe every game, sign-in and stored key.
- `GET /healthz` in `server/app.js` -- answers Railway's checker, which sends
  `Host: healthcheck.railway.app`. Every other route still refuses that host
  name (DNS rebinding, see SECURITY.md), and `/healthz` returns one word.

### Steps

1. **Create the service from GitHub.** In Railway, make a new project from the
   GitHub repository `Cooksonia-labs/retroforge`, branch `main`. Railway reads
   `railway.json` and builds the `Dockerfile`.
2. **Attach a volume** to the service, mount path **`/data`**. One volume is
   all Railway allows per service, and the start script needs exactly one.
3. **Give it a domain**: a generated `*.up.railway.app` domain, or your own.
   Point it at port **3000**.
4. **Make a GitHub OAuth app** as in §4, with the callback
   `https://<that domain>/auth/callback`.
5. **Set the variables** on the service:

   | Variable | Value |
   |---|---|
   | `QUOVEL_BUILDS` | `off` |
   | `PORT` | `3000` (set it, so the domain, the health check and the server agree) |
   | `TRUST_PROXY` | `1` -- Railway ends TLS in front of the server; without this, sign-in breaks (§8) |
   | `QUOVEL_PUBLIC_ORIGIN` | `https://${{RAILWAY_PUBLIC_DOMAIN}}`, or `https://` plus your own domain |
   | `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | from step 4 |
   | `SESSION_SECRET` | 32+ characters: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
   | `RETROFORGE_ADMINS` | your numeric id, `github:<id>` (§4) |
   | `RETROFORGE_TOKEN_KEY` | optional; see `.env.example` |
   | `QUOVEL_PLAY_ORIGIN` | optional; a separate site for browser play. Unset, browser play is off (SECURITY.md) |

   `HOST=0.0.0.0` and `NODE_ENV=production` come from the `Dockerfile`. No
   `ANTHROPIC_API_KEY` is needed: with builds off nothing calls the agent
   except a GitHub repository task, which works only if you set one.
6. **Deploy, and check it.** The deploy log should say
   `railway-start: seeded games/slack-water onto the volume` the first time,
   and `server: QUOVEL_BUILDS=off`. Then `https://<domain>/healthz` says `ok`,
   the gallery shows Slack Water, and the home page says this server cannot
   build new games.
7. **Downloads.** The download buttons read `dist/<slug>-<platform>.zip`, which
   is never in git. On Railway that folder is `/data/dist`. Put Slack Water's
   three zips there (`docs/followups/011-slack-water-demo-on-the-public-site.md`
   has where they come from) and their buttons appear.

### What to know

- **A deploy has a short outage.** Railway will not run two deployments on one
  volume at once, so the old one stops before the new one starts. No replicas
  either, for the same reason.
- **Committed games are copied once.** `.seeded-games` on the volume lists
  them, so a game you delete stays deleted. A later change to a committed
  game in git does not reach the volume by itself; delete that game's name
  from `/data/.seeded-games` and its folder from `/data/games/`, then redeploy.
- **Deploy from GitHub, not from a laptop.** The image carries the committed
  games as the seed, and `railway up` from a checkout with untracked games in
  it would carry those too (`.dockerignore` says so).
- **Back up the volume.** `/data/games` is the gallery and `/data/state` is
  every session, connection and stored key. §10's reasoning applies unchanged.
