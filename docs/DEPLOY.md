# Putting Quovel on one VPS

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

**`npm install`, not `npm ci`, in the image.** `package-lock.json` was
generated on macOS and pins `@anthropic-ai/claude-agent-sdk-darwin-arm64` with
an `"os": ["darwin"]` constraint, so `npm ci` on Linux refuses a lockfile
whose optional set does not apply. The image therefore resolves dependencies
rather than reproducing them exactly. The proper fix is regenerating the
lockfile on Linux and committing it, which needs somebody in a position to do
that.

**The toolchain image is built on first use if absent**, inside the build
timeout, and it is 607 MB. Pre-pull or pre-build it so the first forge is not
also an image build:

```bash
docker build -t retroforge/wii-toolchain:dev toolchain/
```

**No disc images from a container.** `scripts/make-disc.sh` is run by hand on
a machine with the tooling; the download link only appears when the file is
really on disk.
