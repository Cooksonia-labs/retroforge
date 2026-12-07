# 010 — A trademark search for "Quovel"

## What is blocked

Prompt 48 renames the product from Retro Forge to Quovel in everything a person
reads: the site, the CLI, the MCP server, the documentation, the container
labels and the packaged READMEs. **No trademark search has been done on that
name**, in any class or any jurisdiction.

The rename has shipped regardless, because the name is Linden's decision and the
work was commissioned under it. This doc records that the check has not been
made, so nobody later mistakes "it is everywhere in the repo" for "it was
cleared".

## Why a session cannot do it

Three reasons, and the first alone is enough:

- It is a **legal** question, not a technical one. A register search that looks
  clear is not advice, and reading one as advice is the failure mode.
- It needs a decision about **Linden's own intent** — which classes, which
  territories, whether a similar mark is close enough to matter commercially —
  that no evidence in this repository settles.
- Registers worth searching are **behind accounts or paid services**, and an
  account is his to open.

## Exactly what to do

1. Search the name in the classes a developer tool actually sits in — software
   (9), SaaS and software development services (42), and arguably online
   entertainment (41) if games made with it are published under the brand.
2. Search the registers for the territories that matter: at minimum the UKIPO
   and the EUIPO, plus the USPTO if the site will take US customers.
3. Check the plain commercial surface too — an unregistered mark in active use
   can still be a problem: a domain search, an npm name search (`quovel`), and a
   GitHub organisation search.
4. If anything close turns up, take advice before launch rather than after.

## What becomes unblocked afterwards

The public launch. The name is currently load-bearing in user-facing copy, the
`quovel` npm-adjacent naming, and anything printed on a packaged game's
`README.txt` — so a forced rename after launch is far more expensive than one
before it. Note that the environment variables, package names, image tags and
the `retroforge/` Docker namespace were deliberately **not** renamed, so the
blast radius of a reversal is display text only.
