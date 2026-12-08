# 013 — A separate play domain, so browser play can be switched on

## What is blocked

Browser play is **off** on any signed-in Quovel until a second domain exists.

Prompt 55's first finding was that `/play/<slug>/` served a game's web build
from the site's own origin. A Godot game can call `HTTPRequest` and
`JavaScriptBridge`, so any game — written by an agent from a stranger's prompt,
or uploaded by a stranger — ran with the session of whoever played it. The fix
serves games only from a separate play origin that carries no Quovel cookie.

Without `QUOVEL_PLAY_ORIGIN` set, a server with sign-in configured simply does
not offer browser play, and says so in its startup log. **Desktop downloads are
unaffected**, so Slack Water still downloads and plays.

## Why a session cannot do it

- **Registering a domain costs money and is an account action.** It is Linden's.
- **It must be a different registrable domain, not a subdomain.** A subdomain is
  "same site" for cookies, which is exactly the boundary being bought here —
  so `play.quovel.example` would not work and `quovel-play.example` would.
- Pointing DNS at the server and reloading Caddy are operations on his machine.

## Exactly what to do

1. Register a second domain. Not a subdomain of the main one.
2. Point it at the same server.
3. Set `QUOVEL_PLAY_ORIGIN=https://<that domain>` in the environment — see
   `.env.example` and `docs/DEPLOY.md`.
4. Uncomment the play block in the `Caddyfile` and reload it.
5. Restart Quovel. The startup log should stop saying browser play is off.

## What becomes unblocked afterwards

Playing a web game in its page on a public, signed-in Quovel. Until then the
game page shows the desktop downloads and no player, which is correct rather
than broken — and `docs/SECURITY.md` records it as residual risk accepted on
purpose.
