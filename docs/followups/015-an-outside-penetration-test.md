# 015 — An outside penetration test, before anyone else is invited in

## What is blocked

Prompt 55 closed ten findings, one of them critical. It was **a read of the
code plus tests written by the same party that wrote the fixes**. That is worth
something and it is not an audit.

What it cannot tell you: whether the threat model missed a category, whether a
fix is correct under conditions nobody here thought to try, or whether the
parts interact in a way no single file review would show.

## Why a session cannot do it

- An outside test is **a third party by definition**. A session reviewing its
  own work is the thing this is meant to correct.
- It costs money and is a contract.
- It needs a deployed target and permission to attack it, both of which are
  Linden's to give.

## Exactly what to do

1. Stand up a deployment that is not the real one, with its own throwaway
   credentials, and `QUOVEL_PUBLIC_ORIGIN` set.
2. Give the tester `docs/SECURITY.md` — the findings, the fixes and the
   residual risk are all written down, so they can start from what is known
   rather than rediscovering it.
3. Point them in particular at the two places this project knows are thin: the
   play-origin boundary (`server/security.js`'s `playCsp` and the signed
   ticket), and the Docker socket (followup 014).
4. Rotate every credential the test environment used afterwards.

## What becomes unblocked afterwards

Honest confidence. Until then `docs/SECURITY.md` says plainly that no third
party has looked, and the README should not claim otherwise.
