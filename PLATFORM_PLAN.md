# Retro Forge — what this is

**One line:** describe a game in a sentence — or run a full project from your
own repo — and get a real game compiled for the actual chip of a classic
console, ready to play on original hardware.

Not an emulated lookalike, not a "retro-style" PC game: a `boot.dol` for a
Wii, an `EBOOT.PBP` for a PSP, a ROM for a Game Boy — built with the open-
source homebrew toolchains, playable on softmodded consoles people already
own. Fourteen targets planned, one pipeline, a console toggle.

**This folder is the seed.** `wii-starter/` is a minimal, real Wii homebrew
game (C, devkitPPC/libogc) — the first thing you'll compile. The two PDFs are
the complete build plan. Open a terminal in THIS folder, run `claude`, and
paste Prompt 1 from `retro-forge-prompts.pdf`.

---

## The product, in layers

**Forge (the viral front door).** A website: type "pong but the paddles are
sharks", pick a console, watch an AI agent write real C, compile it in a
Docker build box, and hand you a package for an SD card (Wii/GameCube), a
memory stick (PSP), a flashcart ROM (GBA/GB/Genesis/DS/N64), or — on the
Dreamcast — a burned CD-R that genuinely boots. Every creation is **private by
default**; publishing it puts it in the gallery, where anyone can **remix** it
(lineage tracked: "remixed from …").

**Studio (the durable product).** For advanced games: connect your own GitHub
repo, and the agent works in milestone-driven, resumable sessions — always on
`agent/*` branches, always ending in a PR you review, never merging itself.
Realistic ceiling: a focused original 3D stealth game over months, not a AAA
title over a weekend.

**The developer layer.** A `forge` terminal CLI with Claude-Code-style
device-code login; a documented public API at `/api/v1` (capped free tier on
the house key + bring-your-own-Anthropic-key for power users); and an MCP
server so Claude Code itself can drive Retro Forge as tools.

## Consoles

- **Launch five:** Wii (built FIRST — easiest toolchain, cresting nostalgia),
  GameCube (same toolchain, nearly free — **DONE, Prompt 29**), PS1 (PSn00bSDK
  — **DONE, Prompt 30**; the first target that shares *nothing* with the
  toolchain before it, and the first whose output needs a modded console or an
  emulator), GBA (devkitARM + libtonc — **DONE, Prompt 39**), PSP (pspdev —
  possibly the widest real-hardware audience: CFW PSPs are everywhere and
  installing is drag-and-drop — **DONE, Prompt 39**).
- **Wave 2:** Genesis/Mega Drive (SGDK — **DONE, Prompt 40**; the first target
  with no framebuffer at all, so scenery is tilemap cells and moving things
  are hardware sprites, and the first whose SDK ships a `config.h` of its own),
  N64 (libdragon — **DONE, Prompt 40**; the first analogue stick since the Wii
  and so the first target that actually reaches `STICK_DEADZONE`, and the
  first console here that cannot be run by ANY emulator available to this
  repo — see below), Nintendo DS (devkitARM + libnds — **DONE, Prompt 40**;
  the first console that cost ZERO Dockerfiles, because devkitARM already
  served the GBA, and the first target since the Wii with a real pointer),
  Dreamcast (KallistiOS — **DONE, Prompt 40**; the only target in this whole
  plan whose real hardware needs nothing bought and nothing modified, and the
  only one whose screen matches the Wii's — which is what forced a different
  kind of staging proof and is the most transferable lesson of the four),
  Game Boy/Color (GBDK-2020 — **BLOCKED, and not on effort**; see below).

**Wave 2 is complete except the Game Boy**, which is blocked on arithmetic
rather than effort — see the section below. Four consoles went in under
Prompt 40: the Mega Drive, the Nintendo 64, the Nintendo DS and the
Dreamcast.

### The Game Boy is blocked on arithmetic, not on work

Both images are built and committed — `toolchain/Dockerfile.gb` (GBDK-2020
4.5.0, native arm64 and amd64) and `toolchain/Dockerfile.sameboy`, which is
**the first gate in this repo that can see the PICTURE**: SameBoy's `tester`
writes the final frame to a BMP and only when it is not blank. Those are worth
having on their own and are reusable by whatever unblocks the template.

**What is missing is floating point.** GBDK-2020 ships no `math.h` anywhere
and none of its ten target libraries contains SDCC's soft-float helpers —
measured, not inferred:

    find /opt/gbdk -iname '*float*'        -> nothing
    strings lib/sm83/sm83.lib | grep __fs  -> nothing

A four-line program that multiplies two floats fails at link, `lcc` exiting 1:

    ?ASlink-Warning-Undefined Global '___fssub' referenced by module 'f'
    ?ASlink-Warning-Undefined Global '___fsmul' referenced by module 'f'
    ?ASlink-Warning-Undefined Global '___fslt'  referenced by module 'f'

The shared game logic in `templates/top-down/source` is float throughout —
positions, speeds, collision. So a Game Boy port needs one of two things, and
**neither belongs inside a single console's branch**:

- **A fixed-point build of the shared logic.** This is the right answer and it
  is a SEVEN-console change: the inherited `test/top-down/` suite asserts
  against float values, so converting the shared layer re-opens every other
  target's numbers at the same time. Smuggling that in behind the Game Boy
  would be the largest unreviewed change in the repo.
- **A soft-float library for the sm83.** Tractable, and the wrong answer
  anyway: a Game Boy CPU runs at 4.19 MHz and has no multiply instruction, so
  IEEE-754 arithmetic for sixteen entities a frame will not hold 60 fps even
  once it links. The blocker is telling the truth about the hardware.

So the Game Boy is sequenced AFTER a fixed-point shared layer, on its own
branch, and the two images wait there for it.
- **Deep cuts (marketing gold):** Virtual Boy, Vectrex, WonderSwan, the
  post-Soviet Dendy/NES, Atari 2600, Atari Lynx, Neo Geo Pocket Color.
- Adding any console = one Dockerfile + one template port. Same shape every
  time — **and Prompt 40 measured the rest of it**: the shape is the same and
  the REGISTRATION is eighteen files, two of which fail silently. CLAUDE.md's
  picker rule carries the list. The N64 was registered straight from that
  table and it was the cheap half of the console; the expensive half was the
  emulator, which is not in the list at all.

## How it's built (the rules Claude Code lives by)

- **43 prompts, pasted in order** — one prompt = one session = one commit,
  each with a testable "done when". Full text: `retro-forge-prompts.pdf`.
- **Languages, fixed:** C (C99) + GNU Make for all console code; bash for
  scripts; Python 3 for asset generators only; Node.js 20+ **plain JavaScript,
  ES modules — TypeScript strictly banned and CI-enforced**; plain HTML/CSS/JS
  front end; YAML API spec.
- **Proof over hope:** every forged game must BOOT in its emulator (screenshot
  pixel-variance check + input test) before it counts as done; golden-game
  regressions guard every toolchain change; hardware verification gates the
  public launch. Compiling was never the bar — booting is.
- **Legal lane:** open-source toolchains only; original characters and names
  only — no Nintendo/Sony/anyone's IP, SDKs, or assets, enforced in the
  agent's system prompt and a content gate; users softmod their own consoles.

## Order of battle

Prompts **1–8**: first weekend — toolchain in Docker, first `.dol` booting in
Dolphin, real-Wii deploy. **9–15**: the craft — shared engine + three genuinely
fun templates (this is where the product lives or dies; build the Prompt 41
verifier right after 15). **16–19**: the AI agent. **20**: Dolphin eyes, one
timeboxed evening. **21–24**: the website. **25**: collector disc. **26–28**:
hardening before strangers. **29–31, 39–40**: more consoles. **32–35**: Studio.
**36–38**: CLI, API, MCP — last, because an API is a promise. **41–43**: the
proof layer, kept green throughout.

## Why this can work

The 2006-era nostalgia wave (Wii, Frutiger Aero) is cresting right now, and
every console toggle is a *different* nostalgic generation — Wii kids, PSP
kids, Game Boy kids. Softmodding is trivial and widespread, the toolchains are
free, and almost nobody ships NEW original games for these machines — the
scenes build tools, not titles. "Type a sentence, get a real Wii game" goes
viral once; the gallery + remix lineage is what keeps people. The killer
use-case is gifts: a custom game about someone's cat, booting on a real
console at their birthday.

## Reference

- Full prompt pack + analysis (living doc): the "Retro Forge" doc on
  claude.ai (and the two PDFs in this folder).
- UI demo (build Prompt 22 to match): https://claude.ai/artifact/QfpTA5bC1hDAVPQwpSJgHT
- Studio demo (build Prompt 35 to match): https://claude.ai/artifact/9hW1wngYPSUpgtagRGRURa

*Retro Forge is a fan-made homebrew project built entirely with open-source
tools. It is not affiliated with or endorsed by Nintendo, Sony, Sega, or any
console manufacturer.*
