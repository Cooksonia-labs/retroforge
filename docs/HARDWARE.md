# Running Quovel output on real hardware

Emulators lie about timing, input feel and edge cases. Hardware is the truth.

**Nothing built by this repository has ever run on a real console.** That is
not a hedge — it is the current state, and this document is the *path*, not a
report of journeys taken. Every gate here proves something weaker than
"it plays": four of the nine consoles can be *booted* under an emulator, and of
those four exactly one can be *seen* — the **Game Boy Advance**, captured from
mGBA's SDL frontend under Xvfb as a 240x160 frame. The other three (PSP, Mega
Drive, Nintendo DS) prove only that the thing kept running, the N64 proves only
that it loaded, and the rest prove only that the bytes are right. `CLAUDE.md`
has the measurements and the dead ends in full.

**This paragraph named the Game Boy until Prompt 56, and that was stale rather
than wrong.** SameBoy's `tester` does write a frame to a BMP, and
`toolchain/Dockerfile.sameboy` was the first picture-capable gate here — but
the Game Boy template is blocked on floating point, so there has never been a
Game Boy game for it to photograph. Prompt 41 added the GBA's capture, which
runs against a template that actually builds. A gate with nothing to run is not
the answer to "which console can be seen".

So the six-point checklist below is the only thing that can tell you a game
actually works, and it needs a person, a television and twenty minutes.

---

## The six-point on-device checklist

Walk it in order. `forge verify --hardware <slug>` asks these six questions and
stamps `game.json` when you answer them, so the gallery can show a
"Hardware verified" badge that means something.

1. **It boots.** Power on with the media in, reach the game's first frame —
   not the loader's menu.
2. **The title is readable on a real TV.** Not on a monitor and not in an
   emulator window. CRT overscan and composite blur eat small text, and the
   templates' font sizes have never been checked against either.
3. **Input feels right.** The thing a host test cannot reach: latency,
   deadzone, whether a stick that reads fine numerically is usable.
4. **Audio plays.** Both music and effects, through the console's own output.
5. **Ten minutes without a crash.** Long enough for a leak, an overflow or an
   unhandled edge to show up. Prompt 12's score clamp overflowed *only on the
   console*, where `long` is 32 bits.
6. **It powers off safely.** No corrupted save, no card that needs
   re-formatting, nothing the console will not boot from next time.

A "no" on any point is the useful outcome. Record which one.

---

## Per console: the cheapest honest path

### How to read the cost column

**No price in this document was checked against a live listing.** They are
ballpark bands for planning only, in USD, for the used market, and they move
with region, condition and whoever is selling that week. Check a current
listing before buying anything. Where a band is wide, that is the real
spread rather than imprecision.

What each row does *not* include: a television, a controller, cables, or a
microSD/SD card, on the assumption you own a card already. Where a card is
genuinely the only purchase, the row says so.

| Console | What you need | Mod required? | Rough cost band |
|---|---|---|---|
| **Wii** | a softmodded Wii and a FAT32 SD card | **Yes** — softmod, free, no soldering | console $20–50 |
| **GameCube** | an SD Gecko (or SD2SP2), a FAT32 SD card, and Swiss | No console mod; an adapter | console $40–90 + adapter $10–25 |
| **PlayStation 1** | an emulator, or a modded console (modchip or ODE) and a blank CD-R | **Yes** — modchip (soldering) or an ODE | console $30–70 + mod $15–90 |
| **Game Boy Advance** | an emulator, or a GBA flashcart and the microSD card it takes | No — flashcart only | console $40–90 + flashcart $20–50 |
| **PSP** | a PSP running custom firmware, and a USB cable or a memory-stick reader | **Yes** — custom firmware, free | console $40–80 |
| **Mega Drive / Genesis** | an emulator, or a Mega Drive flashcart and the SD card it takes | No — flashcart only | console $40–90 + flashcart $40–90 |
| **Nintendo 64** | the ares emulator, or an N64 flashcart and the SD card it takes | No — flashcart only | console $40–90 + flashcart $60–160 |
| **Nintendo DS** | an emulator, or a DS flashcard and any microSD card | **No, and nothing is voided** | console $30–60 + flashcard $10–25 |
| **Dreamcast** | a blank CD-R and a burner, or the Flycast emulator | **None at all** | console $50–110 + a blank disc |

That "What you need" column is not written twice: it is the `needs` string
from `public/install.js`, which is the one copy the whole front end reads, and
`test/docs/hardware-doc.test.js` fails if this table and that file drift
apart. A document telling somebody what to buy must not contradict the button
they clicked.

### The two easy ones, said plainly

**The Dreamcast is the only console here with no "but".** A stock,
unmodified machine boots a burned CD-R — no modchip, no softmod, no firmware,
nothing installed. The limit is elsewhere and is real: what forge packages is
a disc *kit*, not a bootable disc image, because a self-booting disc needs an
`IP.BIN` carrying Sega's licence text that this repository does not generate.
You supply that yourself.

**The Nintendo DS is the cheapest and least invasive.** A flashcard costs less
than the console, takes a microSD you probably own, needs no softmod and voids
nothing. No other cartridge target here is true on all four counts.

### Start here

If you are buying one machine to prove the pipeline, buy the **flagship**: a
softmodded **Wii**, because it is the default target, the three templates are
written for it, and the softmod is free and reversible. The **Dreamcast** is
the runner-up if you would rather burn a disc than mod a console, and the
**DS** if you want the cheapest possible yes.

### Per-console steps

The install steps themselves are not duplicated here — they are per-console,
they ship with every download, and three surfaces already state them from one
source: the web install card, `forge install`, and the `README.txt` inside
each zip. Follow those. What this document adds is the *hardware* half: what
to own, what to modify, and how to know it worked.

Two traps worth naming because they are not in the install copy:

- **FAT32, not exFAT**, for the Wii and GameCube cards. A card formatted
  exFAT by a modern operating system mounts fine on a laptop and is invisible
  to the Homebrew Channel and to Swiss.
- **The GameCube has no Homebrew Channel.** It loads through Swiss from an SD
  Gecko or SD2SP2, which is why its package has no `meta.xml` and no icon —
  and why "it worked on my Wii" says nothing about it.

---

## What is still unproven, by name

Honesty rule, same as everywhere else in this repository: a mode that has not
been run end to end is listed as unproven rather than described in the present
tense.

- **No console has been hardware-verified.** Zero games carry a
  `hardwareTested` stamp. The badge exists and nothing wears it yet.
- **The Wii's three templates are the launch gate** — see `CLAUDE.md`. Until
  they are stamped, the site does not go public.
- **No PlayStation 1 game has been run anywhere**, emulator included: the
  blocker is DuckStation's BIOS hash allowlist, not the disc image, proven by
  it stalling identically with no disc at all.
- **The Game Boy template does not build**, so its two images have nothing to
  run. GBDK ships no soft-float for the sm83 and the shared game logic is
  float throughout.
- **The Nintendo 64 cannot be run by mupen64plus** — the most widely packaged
  N64 emulator — for reasons understood all the way down. Use **ares**. Every
  user-facing surface warns about this by name.

If you walk the checklist and something fails, that is the most valuable
output this project can receive. Record which point, on which console, and
open a note in `docs/followups/`.
