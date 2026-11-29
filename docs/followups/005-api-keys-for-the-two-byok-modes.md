# 005 — An Anthropic key and an OpenAI key, for the two BYOK modes

**Blocked on:** a credential. Two of them, and neither exists on this machine.

## What is blocked

Prompt 44's done-when asks for **one test game forged end to end in each of
four ways**. Two of them are done and two cannot be:

| Mode | Proven? |
|---|---|
| the free tier (the house key) | **yes** — the house key here is the Claude Code login, and a forge ran on it |
| **a user's own Anthropic key** | **no — needs an `sk-ant-…` key** |
| **a user's own OpenAI key** | **no — needs an `sk-…` key** |
| `forge new --local` | **yes** — through the real Claude Code, 2.1.133, on the subscription signed in here |

## Why a session cannot do it

There is no API key of any kind on this machine, and there is no honest way to
make one:

```
ANTHROPIC_API_KEY      NOT SET
OPENAI_API_KEY         NOT SET
RETROFORGE_TOKEN_KEY   NOT SET        (generated per-run for testing)
```

The Claude Code CLI here is signed in to a **claude.ai subscription**, which is
a browser login belonging to a person — it is not an API key and cannot be used
as one. That distinction is the whole reason mode 3 exists, and it is the same
distinction that makes modes 2a and 2b unreachable from here.

**What a session CAN do without one, and did:**

- the OpenAI tool loop is exercised against an injected transport that replays
  recorded response shapes;
- the real `api.openai.com` was probed with no valid key, which is what
  established the status mapping the verifier depends on — a bogus key, an
  **Anthropic-shaped** key and no header at all all answer `401`, so a `400`
  really is this server's request being wrong;
- the key store, the per-provider routes, the env isolation and the metering
  are covered by tests and by mutation sweeps.

None of that is the same as a game coming out. Per the launch rule in
`CLAUDE.md`, these two modes are **listed as unproven by name** rather than
described in the present tense.

## Exactly what to do

1. Make an Anthropic API key at <https://console.anthropic.com/settings/keys>
   and an OpenAI one at <https://platform.openai.com/api-keys>. A few dollars
   of credit on each is enough; one forge is well under a dollar.

2. Start a server with a token key, as any deployment does:

   ```bash
   export RETROFORGE_TOKEN_KEY=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
   PORT=4480 node server/index.js
   ```

3. Sign in on the website, open **AI & usage**, and paste each key into its own
   form. Both should answer within a second or two: the Anthropic check spends
   one token, the OpenAI check spends nothing.

4. Forge once on each, and watch which key pays:

   ```bash
   forge new "a lone diver exploring a sunken city" --server http://127.0.0.1:4480
   ```

   With both keys stored, the **Anthropic** one is spent — the order is fixed
   and documented. Remove it from the page and forge again to exercise the
   OpenAI path.

5. Check the meter on **AI & usage** after each. It should say *"Your own
   Anthropic key is paying for forges"* and then *"Your own OpenAI key…"*, with
   no free-tier count beside either.

## What to watch for, because it is the half that is unproven

- **The OpenAI run reports tokens and no dollar figure.** That is deliberate —
  the Responses API returns no cost and a hard-coded price table would go stale
  silently — but it means `costUsd` is `null` in `game.json`. Null is "not
  measured", not zero, and the admin spend page should show it as such.
- **The tool loop has never driven a real model.** The shapes it replays are
  recorded, not invented, and the first real run is still the first real run.
  Watch for a tool call it does not recognise and for the turn limit
  (`FORGE_OPENAI_MAX_TURNS`, default 40).
- **The model id is pinned and dated**: `gpt-6.1-sol`, read from OpenAI's
  catalogue on 2026-11-14. If the key is valid and the save reports a `note`
  saying it cannot see that model, the model is the problem and `FORGE_MODEL`
  overrides it.

## What this unblocks

The launch rule in `CLAUDE.md` — *all three compute modes work before the site
goes public* — and with it the whole of Prompt 44's done-when. Until then the
honest statement is: mode 2 is built, tested and **never run against a real
vendor**.
