# The public API

Everything the website and the `forge` command do, as HTTP, under
`/api/v1`.

**The reference is `/docs` on a running server**, rendered from
`docs/openapi.yaml` in this repository. This file is the part a reference
page cannot tell you: how the thing is put together, what it costs, and
which of its behaviours are decisions rather than accidents.

---

## Getting a token

The API authenticates with a personal access token — the same one
`forge login` stores — sent as a header:

```bash
curl -H "Authorization: Bearer rf_pat_..." https://your.domain/api/v1/me
```

Getting one is a device-code flow, and it needs no credential to start:

```bash
# 1. Ask for a code.
curl -X POST -H 'Content-Type: application/json' \
     --data '{"scopes":["forge","build","publish"]}' \
     https://your.domain/api/v1/device/code

# 2. Open the verification_uri it returns, signed in, and approve the
#    user_code. That step is a BROWSER's: a token cannot approve its own
#    successor, or a leaked credential could mint another with nobody in
#    the loop.

# 3. Poll with the device_code until it answers 201.
curl -X POST -H 'Content-Type: application/json' \
     --data '{"device_code":"..."}' \
     https://your.domain/api/v1/device/token
```

**Waiting is a `200`, not an error** — `{"status":"pending"}` with the
interval to wait. RFC 8628 answers a pending poll with a 400; this does
not, because waiting is not a failure. The codes inside it
(`authorization_pending`, `slow_down`) are the standard's own spellings,
so a client written against the RFC still works.

Or just run `forge login` and read the token out of `~/.forge/config.json`.

### Scopes

Three, frozen: `forge` spends agent time, `build` consumes the compiler,
`publish` changes what other people can see. Reads need none. A route
that needs one says so on `/docs` and in the spec as `x-forge-scope`.

A token missing the scope gets `403 {"code":"scope_required","scope":"..."}`
— which is a different answer from a token that is no good, and the
distinction is the point of carrying codes at all.

---

## The loop

```bash
BASE=https://your.domain/api/v1
T=rf_pat_...

# Forge. Returns at once; the build takes 5-25 minutes.
curl -H "Authorization: Bearer $T" -X POST \
     -H 'Content-Type: application/json' \
     --data '{"prompt":"a lone diver dodges drifting jellyfish","target":"wii"}' \
     "$BASE/forge"

# Watch it. Server-Sent Events: status, log, restart, done, error.
curl -H "Authorization: Bearer $T" -N "$BASE/forge/<slug>/stream"

# Read it, and take the download link off the record.
curl -H "Authorization: Bearer $T" "$BASE/games/<slug>"

# Pull the package.
curl -H "Authorization: Bearer $T" -OJ "$BASE/downloads/<slug>-sd.zip"
```

**Follow the links in a response rather than building paths.** A `201`
carries `stream` and `game`; a game carries `download` and
`discDownload`. Those are what move when a path changes, and they are
already correct for the version you called — a request to `/api/v1` gets
`/api/v1` links back. `test/cli/new.test.js` pins that the CLI follows
them, with a fixture pointing somewhere else entirely.

The log **replays from the start** on every connection, so reconnecting
loses nothing and there is no cursor to keep. There is deliberately no
`?token=` on the stream: a credential in a URL ends up in proxy logs and
`Referer` headers. A browser's `EventSource` cannot set headers, which is
why the website uses its session cookie there and `curl` uses the header.

---

## Errors

One shape, always:

```json
{ "error": "a sentence written for a person", "code": "free_tier_exhausted" }
```

**Branch on `code`.** The sentence is prose and any release may improve
it. `/docs` lists every code the server can emit, and
`scripts/check-openapi.sh` fails the build if that list and the server's
disagree — so a code you can see is a code you can rely on.

Some refusals add a `slug` or a `scope`.

### 404 is overloaded, on purpose

A game that does not exist, a private game that is not yours, and a build
belonging to somebody else all answer `404` with the same body. A `403`
would confirm the thing is there, and a slug is derived from its prompt,
so guessing is cheap. `not_yours` appears only where you are already
entitled to know the thing exists — changing the visibility of a game you
can see but do not own.

---

## What it costs

Every forge run spends real Claude tokens and real build minutes, so
"free" has two shapes.

### The free tier

`forgeRunsPerUserPerDay` runs a day per account (five, in
`server/limits.json`), on the operator's Anthropic key. The count resets
at midnight UTC and `GET /api/v1/me/usage` tells you where you are:

```json
{ "keySource": "house", "runsToday": 4, "runsPerDay": 5,
  "freeTierExhausted": false, "freeTierPaused": false }
```

Past it, `429 {"code":"free_tier_exhausted"}`.

The instance also has a **monthly cap** (`monthlySpendCapUsdCents`). When
it trips, the free tier pauses with `503
{"code":"free_tier_paused"}` until the month turns. Two codes rather than
one because the remedies differ: wait a day, versus wait a month or bring
your own key.

**The cap pauses the free tier and nothing else.** It does not pause the
operator's own account — the one account whose spending it exists to
protect — and it does not pause anybody forging on their own key, because
that is a bill this instance is not on.

### Bring your own key

Store a key and your runs bill to you, uncounted and uncapped:

```bash
# A BROWSER SESSION, not a token. See below.
curl -b "rf_session=..." -X PUT -H 'Content-Type: application/json' \
     --data '{"apiKey":"sk-ant-..."}' "$BASE/me/key/anthropic"

curl -b "rf_session=..." -X PUT -H 'Content-Type: application/json' \
     --data '{"apiKey":"sk-..."}' "$BASE/me/key/openai"
```

**Two providers, one key each, and both at once if you like.** Which one a
run spends is decided when it starts, in the order above — Anthropic
first — and it is read then rather than when the request was made, so a
key you remove while a job is queued is not spent and one you add is not
ignored. Removing one leaves the other; when the last one goes you are
back on the free tier.

`$BASE/me/key` with no provider is the **Anthropic** key, which is what it
has meant since it was published, and `GET` on it carries a `providers`
object with every provider's state so a page needs one request rather than
one per vendor. An unrecognised provider is a `400` naming the valid set,
never a fall back to the default: a typo that stored your OpenAI key in
the Anthropic slot would answer `201` and tell you it had been checked.

Five things worth knowing:

- **It is checked against that provider before it is stored.** Anthropic's
  check costs one token; OpenAI's is a model listing and costs nothing.
  A key that does not work is refused now
  (`byok_key_rejected`) rather than twenty minutes into a forge that
  fails, which is the failure a shape check would have let through: a
  revoked key, a key with no credit and a key from another provider all
  look fine. Measured against the real API, every one of those answers
  `401`, so they all get the same "check your key" sentence; a `429` or a
  `500` is reported as Anthropic's problem instead, because telling
  somebody to replace a working credential is the worse mistake.
- **It is encrypted at rest** (AES-256-GCM under `RETROFORGE_TOKEN_KEY`,
  mode 0600, the owner **and the provider** bound in as additional data)
  and **never returned** — `GET /api/v1/me/key` reports the last four
  characters and nothing else. Binding the provider means a key cannot be
  read back out of another provider's slot: without it, your Anthropic key
  moved one field over would decrypt perfectly and then be sent to OpenAI
  as a bearer token, and the refusal would arrive as a baffling `401` from
  a vendor you never gave a key to. With no `RETROFORGE_TOKEN_KEY`
  configured, storing one is refused outright (`byok_unavailable`); there
  is no cleartext fallback, because a store that degraded to cleartext
  when misconfigured would appear to work.
- **A `201` can carry a `note`, and a note is not a refusal.** An OpenAI
  key whose project cannot see the model a forge asks for is a valid key:
  it is stored, and you are told. Refusing it would lock every OpenAI user
  out of the product the day a model is retired.
- **A browser session manages it, never a token.** A `forge` token lives
  in a file on a laptop, and a leaked one should be able to spend your
  free tier — not delete the key that stops it being free, or replace it
  with somebody else's. A token *can* read `GET /api/v1/me/usage`:
  knowing how you are metered is not the same as being able to change it.
- **Deleting it puts you back on the free tier.** Nothing else changes.

### Builds are limited either way

`POST /api/v1/build` runs no agent and spends no Claude tokens, so it
costs no free-tier run. It is still one job at a time across the whole
instance, still bounded by `maxBuildMinutesPerRun`, and still refused
with `queue_full` when the queue is full. Compute is compute, and a key
cannot buy past it.

---

## The spec, and why it cannot drift

`docs/openapi.yaml` is hand-written and committed. `/docs` renders it;
`GET /api/v1/openapi.yaml` serves it verbatim and
`GET /api/v1/openapi.json` serves it parsed.

Two gates hold it to the server, and the split matters:

| | reads | runs |
|---|---|---|
| `scripts/check-openapi.sh` | `V1_ROUTES` + the YAML, as data | **every push** — `smoke.sh` stage 4, which never skips |
| `test/server/v1.test.js` | the mounted Express router stack | locally, where express is installed |

The script compares paths **both directions** — an undocumented route
fails, and a documented route that does not exist fails — plus every
scope, every auth kind and the whole error-code list. The test proves the
route table matches the server that was actually built. CI installs
nothing, so the test skips there; that is exactly why the script exists
and is not a test.

**What is not claimed:** that the document validates against a
third-party OpenAPI tool. This repo has three production dependencies and
CI installs none of them, so nothing here can run one. On a machine with
network npm:

```bash
npx @redocly/cli lint docs/openapi.yaml
```

### Adding a route

1. Register it. Anything under `/api/` is reachable at `/api/v1/`
   automatically — a denylist, not an allowlist, so a new route becomes
   public at once and the gate makes somebody decide.
2. Add a row to `V1_ROUTES` in `server/v1.js`, with its scope and auth kind.
3. Write it into `docs/openapi.yaml`.
4. If it spends money, consumes the compiler or is seen by strangers, add
   it to `test/server/scopes.test.js`'s `GUARDED` table — that table has
   a completeness assertion, so a route left out of it is unguarded by
   construction.

Steps 2 and 3 are not optional: `./scripts/check-openapi.sh` fails
without them, and it runs before the slow half of the gate.

---

## The legacy paths

Everything is still reachable at the old unversioned `/api/...`, because
the website uses those paths and this prompt is not the place to change
what the website does. They are **undocumented and unversioned** — use
`/api/v1`.

One behaviour genuinely differs, rather than merely being a different
spelling. On the legacy read routes a revoked or malformed token is
*ignored* and you get the public list with a `200`. On `/api/v1` it is a
`401` with the code saying which of the five things went wrong. A script
whose token had been revoked would otherwise conclude its games had been
deleted.

Sending no credential at all is still anonymous on both, and public games
are readable with none.

---

## Related

- `docs/CLI.md` — the `forge` command, which is a client of this API.
- `docs/DEPLOY.md` — running a server, and the environment it reads.
- `server/v1.js` — the route table, and why `/api/v1` is a rewrite rather
  than a second registration.
