# Customizing a Sega Mega Drive template

What to edit, and what not to. This is the Mega Drive's version of
`templates/CUSTOMIZING.md`, written separately rather than copied: the Wii
document recommends GRRLIB calls, `WPAD_BUTTON_*` constants and a GPU render
call as the frame boundary, and **none of those exist on this console**. A
document that is 95% right is worse than a shorter one.

## 1. The two halves, and which one you are allowed to edit

A Mega Drive game here is in two parts.

**The game**, which is shared and must not be edited from this tree:

    ../../templates/top-down/source/stages.c
    ../../templates/top-down/source/enemy.c
    ../../templates/top-down/source/arena.c
    ../../templates/top-down/source/run.c
    ../../templates/top-down/source/spawn.c
    ../../templates/top-down/source/input.c
    ../../templates/common/collide.c
    ../../templates/common/sprite.c
    ../../templates/common/game_state.c
    ../../templates/common/font8x8.c
    ../../templates/common/hiscore.c

Those files are compiled into this build by the staging block in
`top-down/Makefile`. They are the same bytes the Wii build compiles. Editing
them changes every console at once, which is sometimes right and is never
right by accident.

**And one shared file you ARE meant to edit**, which is the exception to the
paragraph above:

    ../../templates/top-down/source/theme.h

`theme.h` holds the constants that do not change when the screen does -- the
title, the run length, frame counts, ratios, scores and every colour. It is
staged into this build like the sources above, and editing it changes every
console at once *on purpose*: a game is for the consoles its creator picked,
and a reskin has to reach all of them. `source/config.h` includes it.

**The console**, which is this tree and is yours:

    top-down/source/config.h      the screen size, the distances, the buttons
    top-down/source/main.c        the rules and the frame loop
    top-down/source/hud.c         every pixel drawn
    top-down/source/draw.c        the primitives hud.c draws with
    top-down/source/gfx.c         the VDP mode, the planes, the frame boundary
    top-down/source/text.c        glyphs into tilemap cells
    top-down/source/pad.c         buttons
    top-down/source/rom_head.c    the cartridge header a flashcart menu reads
    top-down/source/rf_format.c   the three C-library functions SGDK lacks
    top-down/source/rf_prelude.h  the four SDK collisions, reconciled once

The last three have no equivalent in any other tree. Read `rf_prelude.h`
before changing an `#include` anywhere in here; it is short, and it is the
difference between a build and twenty minutes of a compiler error in a header
neither file mentions.

## 2. Reskinning without touching code

Colours and the title are all in `../../templates/top-down/source/theme.h`
-- **not** this tree's `config.h`, which is where they used to be. Change
`GAME_TITLE` and the eighteen `COL_*` literals there and the game is reskinned
on every console it was forged for, not just this one. `config.h` keeps the
320x224 screen and everything measured in pixels from it.

**A new colour must be added in two places.** `draw.c` holds a table mapping
each `COL_*` literal to a (bank, index) pair, and a colour that is not in it
draws as **magenta**. That is deliberate — see §6.

**Sixteen colours per bank is a hardware limit, not a table size.** The
Mega Drive's palette is four banks of sixteen nine-bit colours, and a tile or
sprite reaches only the sixteen in the bank its cell names. `draw.c` spends
bank 0 on everything drawn as a shape and bank 1 on everything drawn as text,
which leaves room; a nineteenth colour means deciding which bank it belongs
to, and a colour used for BOTH text and shapes needs a slot in each.

**Nine bits means three bits a channel.** Every literal is quantised to one of
eight levels per channel on the way in, so two colours that differ only
slightly become the same colour. That is the console.

## 3. Changing how it plays

Every number is in `config.h` and the comments there say which ones scale with
the screen and which do not. Frame counts, scores, ratios and angles are not
distances and must not be scaled.

**Two rules this console adds.** Any size that gets DRAWN must stay a multiple
of 8 — `config_check.c` static-asserts it, because a misaligned rectangle
still draws and takes the hardware-sprite path, where it eats the
per-scanline budget and silently drops the game's enemies. And
`MAX_ENEMY_SLOTS` is now a sprite budget as well as an array size: `draw.c`
spends up to two sprites per enemy against the VDP's eighty, and
`config_check.c` asserts the worst case fits.

**The host tests are the fastest way to know you broke something.** `make
test-c` compiles `test/top-down/` against this tree's `config.h` as the
`tdgen_` group — the same assertions the Wii build is held to, on this
console's numbers.

## 4. Drawing

`hud.c` is every pixel. It calls five primitives from `draw.h` plus the text
functions, and on this console there is one rule behind them worth knowing:

**A rectangle aligned to the 8-pixel grid in position AND size is drawn as
tilemap cells; anything else becomes hardware sprites.** That is not a size
threshold, and it lands the right way round for this game — the arena floor,
its outline and the HUD band are written as multiples of 8 and cost two bytes
a cell, while the player, the enemies and the pickups have fractional
positions and are placed to the pixel. `draw.h` carries the reasoning and
`gfx.h` the DMA budget it comes from.

So a new piece of SCENERY should be grid-aligned, and a new MOVING thing
should not worry about it.

**Text lands on the grid too.** A glyph is a cell, so `text_draw`'s x and y
are divided down by 8. Every y in `hud.c` is a multiple of 8 for that reason;
one that is not gets rounded down by up to seven pixels, silently.

**Scale 2 has three colours and scale 1 has six.** `draw.c` bakes the font
once per colour at single size and once in total at double size, coloured by
the bank instead — 49 KB of VRAM is the difference. A scale-2 string in an
unexpected colour comes out legible in the wrong colour rather than invisible.

## 5. Input

`pad.c` reports a D-pad, A, B, C and START, which is every control a
three-button pad has. `config.h` maps them.

**There is no SELECT and no fourth face button.** Six-button pads add X, Y, Z
and MODE and SGDK reports them, but a template that reached for one would play
differently depending on which pad was plugged in. `pad.h` says why the macros
for them are absent rather than defined-and-unused.

## 6. What will break the build on purpose

- A colour drawn that is not in `draw.c`'s table → **magenta**, visibly.
- A drawn size in `config.h` that is not a multiple of 8 → a compile error
  from `config_check.c`.
- A worst-case sprite count over eighty → a compile error from the same file.
- Editing `config.h` to the Wii's screen size → a compile error, because
  `config_check.c` asserts the staged shared logic sees THIS config.
- Deleting `config_check.c` → an undefined reference to
  `rf_genesis_config_checked` at link time, which `main.c` names for exactly
  that reason.
- A `.res` file in the tree → SGDK's resource compiler enters the build and
  wants Java. Nothing here needs one; art is baked from `config.h`'s colours.

## 7. Building and checking it

    ./toolchain/build.sh --target genesis templates-genesis/top-down
    python3 scripts/check-genesis.py dist/top-down/genesis/top-down.gen
    ./scripts/check-genesis-boot.sh dist/top-down/genesis/top-down.gen
    ./scripts/package-sd.sh --target genesis templates-genesis/top-down

The first is the only supported way to compile — never a bare `make`, which
has no `GDK` and stops with a message saying so.

The second parses the cartridge header and recomputes the checksum. The third
boots the ROM in headless BlastEm for 600 frames and checks it kept writing to
the video hardware, which is what distinguishes a game from a ROM that booted
and stopped. Neither can see the picture; that part is still a human at a
screen.
