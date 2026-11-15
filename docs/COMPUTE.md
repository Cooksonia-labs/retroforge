# Who pays for the AI — three ways

Every game here is written by an AI agent, and somebody pays for that. This
document is the whole of how: three modes, what each one costs, where the model
runs, and what is enforced rather than merely intended.

**It is a launch requirement that all three work.** See the rule at the bottom
of `CLAUDE.md`.

| | Who pays | Where the agent runs | Counted against the free tier? |
|---|---|---|---|
| **Free tier** | the operator | this server, on its key | **yes** — daily cap, and a monthly budget for the instance |
| **Your API key** | you, to your AI provider | this server, on your key | no |
| **Your subscription** | nobody extra — the plan you already have | **your machine** | no |

The builds are limited the same way in all three. Compute is compute, and a key
cannot buy past it.

---

## 1. The free tier

Nothing to set up. `POST /api/v1/forge` runs the agent here on the operator's
key, and two limits apply:

- a **daily allowance per account**, refused with `free_tier_exhausted`;
- a **monthly budget for the whole instance**, which pauses the free tier for
  everybody with `free_tier_paused` when it runs out.

Both are derived from the game records on disk rather than counted in memory,
because a counter that resets on restart is a cap you can clear by bouncing the
server.

Neither limit touches the two modes below — that is the point of them.

## 2. Your own API key

> **Your key, our server, your bill.**

Store a key on the **AI & usage** page, or through the API:

```bash
curl -b "rf_session=..." -X PUT -H 'Content-Type: application/json' \
     --data '{"apiKey":"sk-ant-..."}' "$BASE/me/key/anthropic"
```

Both supported vendors behave identically from here: the agent runs on this
server and the tokens are billed to you.

| | Anthropic | OpenAI |
|---|---|---|
| How it is checked on save | one `max_tokens: 1` message — the cheapest call this repo makes | `GET /v1/models`, which **spends nothing** |
| What forge drives | Claude Code, riding the key in its environment | forge's own tool loop against the Responses API |
| Cost reported per run | dollars, from the agent's own total | **tokens only** — see below |

**Three things worth knowing.**

**The key is checked before it is stored.** A revoked key, a key with no credit
and a key from the wrong vendor all answer `401`, so they all get the same
"check your key" sentence; a `429` or a `500` is reported as the provider's
problem instead, because telling somebody to replace a working credential is
the worse mistake. A `201` can carry a **`note`** — "stored, and it cannot see
the model a forge asks for" — which is not a refusal: the key is valid, and
refusing it would lock every user of that vendor out of the product the day a
model is retired.

**It is encrypted at rest**, AES-256-GCM under `RETROFORGE_TOKEN_KEY`, mode
0600, with the owner **and the provider** bound in as additional data. Binding
the provider means a key cannot be read back out of another provider's slot:
without it, your Anthropic key moved one field over would decrypt perfectly and
then be sent to OpenAI as a bearer token, and the refusal would arrive as a
baffling `401` from a vendor you never gave a key to.

**An OpenAI run reports tokens and no dollar figure**, and that is deliberate.
The Responses API returns token counts and no cost, there is no price table
anywhere in this repo, and a hard-coded one goes stale silently — which would
make the meter lie. `costUsd` stays **null**, which `forge/usage.js` already
treats as *not measured* and distinct from zero.

**Which key is spent**, when you have two, is decided when the run starts, in a
fixed order — Anthropic first — and read then rather than at request time, so a
key you remove while a job is queued is not spent and one you add is not
ignored. A key that will not decrypt does not end the search: a user with a
broken Anthropic key and a good OpenAI one runs on the OpenAI one.

## 3. Your subscription, through your terminal

> **Your AI, our compiler.**

A consumer Claude or ChatGPT subscription **cannot** be used from a server. The
credential is a browser login that belongs to a person, not an API key, and the
terms are about a person using a product. So this mode runs the **agent** where
that login already works — on your machine — and only the **build** here.

```bash
npm i -g @anthropic-ai/claude-code && claude login   # or: npm i -g @openai/codex && codex login
npm i -g @retroforge/cli && forge login
forge new "a lone diver exploring a sunken city" --local
```

What happens, in order:

1. **the agent is found first**, and its login is reported — so you know who is
   paying before anything starts. A scaffold fetched and then discarded because
   no CLI is installed would be a wasted request and a backwards error;
2. the server hands down the **same prompt and the same files** a hosted forge
   would use: the game scaffold, and the shared engine it compiles against;
3. your agent writes the game in a scratch directory **outside any checkout**;
4. the source is uploaded to `POST /api/v1/build` — the route `forge build`
   already uses, so every cap, the queue and the exit codes come with it;
5. the artefacts land in `./dist`.

**It produces a package, not a page.** No `game.json`, no gallery entry, no
slug to `forge open`, because no forge ran on this server. That is the mode
working as intended rather than a gap.

**Your own `CLAUDE.md` files are not read.** `CLAUDE_CODE_DISABLE_CLAUDE_MDS=1`
is set for the run and the scratch tree lives outside any repository, so the
agent gets forge's instructions and nothing else — a local game is written to
the same brief as a hosted one rather than to whatever your current project
happens to say. Proven by differential against the real binary: a scratch
directory whose `CLAUDE.md` named a passphrase gave it up without the variable
and answered `UNKNOWN` with it, while `claude auth status --json` still
reported the subscription.

**`--bare` is not used, and must not be.** Its own help text offers exactly
what a clean headless run wants and then says: *"Anthropic auth is strictly
ANTHROPIC_API_KEY or apiKeyHelper via --settings (OAuth and keychain are never
read)."* A subscription login is OAuth, so the flag that looks like the right
answer turns this mode off — and not by crashing: you would be told to sign in
to an account you are already signed in to.

**An API-key login is allowed and is reported as what it is.** If your `claude`
is authenticated with `ANTHROPIC_API_KEY` rather than a subscription, this
still works and you are billed per token — so it says so, in those words,
before it starts. Refusing would be defensible and would be a worse product.

### What is not proven

`codex` is **not installed** on the machine this was built on. Its adapter
follows OpenAI's published contract and is exercised against an injected spawn
— the argument list is asserted; the behaviour of the real binary is not. Claude
Code's half is measured against the real 2.1.133 binary throughout.

---

## Where the money is counted

| | Recorded in | Counts toward the monthly cap? |
|---|---|---|
| a free-tier forge | `games/<slug>/game.json`, `keySource: "house"` | **yes** |
| a forge on your key | the same, `keySource: "byok"` | no — it is not this instance's bill |
| a `--local` forge | `state/sessions/<month>.jsonl`, `kind: "local"` | no, and `costUsd` is **null** rather than zero: the agent ran somewhere this server cannot see, so the cost is *unmeasured*, not free |

The cap reads the game records rather than a running total, and
`forge/key-source.js:isHouseRun` is the one predicate behind it — because
`server/metering.js` sums them to decide whether to pause and `server/admin.js`
sums the same records to draw the page, and two copies of
`record.keySource !== 'byok'` is exactly how those two would stop agreeing.
