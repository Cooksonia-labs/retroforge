# Sprite art, and connecting your own generator

Until this existed, every pixel in every Retro Forge game was a GRRLIB
primitive — a rectangle, a circle, a line. There was nowhere for an image to
come from and nowhere for one to go. This is both halves of that road.

## The short version

Nothing needs configuring. Out of the box forge draws its own sprites:

```
games/<slug>/data/player.png        generated, power-of-two, deterministic
                 ↓ devkitPro bin2s
         player_png[] + player_png.h
                 ↓ art_load_png()
         GRRLIB_LoadTexturePNG → a texture the game draws
```

The agent asks for art in words (`request_art`) and is told the C symbol to
use. It never handles image bytes.

## The two engines

### `procedural` — the default

`scripts/gen-art.py`, Python 3 and the standard library, nothing else. Pillow
is installed on neither this machine nor the toolchain container, and CI
installs nothing, so the PNG is written with `zlib` and `struct`.

It is **deterministic**: the same name and description always produce the same
bytes, seeded from `sha256(name|description|kind|size)`. A game can be rebuilt
from its prompt alone, and regenerating never shows up as a spurious diff.

```bash
python3 scripts/gen-art.py out.png --name diver --kind creature \
        --description "a lone diver" --width 32 --height 32
python3 scripts/gen-art.py --check out.png
```

`--kind` is one of `creature`, `ship`, `hazard`, `prop`, `tile`. Sizes are 8,
16, 32 or 64 — see *Power-of-two* below.

### A provider — opt in

Set `FORGE_ART_PROVIDER` and the keys for whichever service:

| Provider | Variables |
|---|---|
| `higgsfield` | `FORGE_ART_KEY_ID`, `FORGE_ART_KEY_SECRET`, optionally `FORGE_ART_MODEL_PATH` |
| `openai-compatible` | `FORGE_ART_API_KEY`, optionally `FORGE_ART_BASE_URL`, `FORGE_ART_MODEL`, `FORGE_ART_SIZE` |
| `replicate` | `FORGE_ART_API_KEY`, `FORGE_ART_MODEL` (the model version) |

```bash
export FORGE_ART_PROVIDER=higgsfield
export FORGE_ART_KEY_ID=...  FORGE_ART_KEY_SECRET=...
node forge/cli.js "a lone diver dodges drifting jellyfish"
```

`openai-compatible` is the one to reach for first with an unlisted vendor:
a great many services copy the `POST /v1/images/generations` shape, so
pointing `FORGE_ART_BASE_URL` at one is usually the whole integration.

**A provider failure is never fatal.** No key, a 500, a rate limit, an `nsfw`
refusal, a timeout, or an image that could not be made into a texture — each
falls back to the procedural generator and records *why* in `forge-log.md`.
A build must not die because an image API had a bad afternoon; and silently
shipping a substitute while reporting success would be worse.

### Adding another

`forge/art-providers.js`. A provider is an async function taking
`{request, env, transport, sleep}` and returning `{imageUrl}` or
`{imageBase64}` — around thirty lines. It must not resize, quantise or
validate: `scripts/art-retrofit.sh` owns all of that, and a second
implementation of the power-of-two rule is exactly the thing that drifts.

`transport` is injected, which is how all of them are tested with no key and
no network.

## Why the retrofit step exists

A provider returns a 1024×1024 photographic render. Scaled down the ordinary
way it becomes a grey smear, because a smooth filter averages neighbouring
pixels and at 32×32 every pixel is an edge. `scripts/art-retrofit.sh` runs
ImageMagick inside the toolchain container (so nothing extra is needed on the
host) with four flags that each matter:

- `-filter point` — nearest-neighbour. Hard pixel edges rather than blur.
  This is the single biggest difference between pixel art and a thumbnail.
- `-resize WxH!` — the `!` forces an exact power of two. Without it
  ImageMagick preserves aspect ratio and hands back 64×41.
- `-colors N -dither None` — a small flat palette, and no dithering, which
  fakes missing colours by scattering lone pixels and at this size reads as
  dirt.
- `-depth 8` — the container ships a Q16 ImageMagick that would otherwise
  write 16 bits per channel for a sixteen-colour image.

Timestamps are stripped, so the same input gives the same bytes.

## Power-of-two

> Textures must be power-of-two in both dimensions. **A non-power-of-two
> texture may draw as nothing at all rather than erroring.**

That silence is why the rule is enforced three separate times: when the art is
generated (`gen-art.py` refuses the size and re-checks the file it wrote),
when it is loaded (`art_load_png` returns `NULL`), and in
`test/common/test_art.c`, which is the only one a laptop can see.

Zero is the case worth knowing about. The usual one-liner `(v & (v-1)) == 0`
says zero *is* a power of two, and zero is exactly what a failed decode or a
truncated asset leaves in `tex->w`.

## Using art in a game

```c
#include "player_png.h"   /* generated from data/player.png */
#include "art.h"

static GRRLIB_texImg *player_tex = NULL;

player_tex = art_load_png(player_png, 32, 32);   /* once, before the loop */

if (player_tex != NULL) {
    sprite_draw_texture(&player, player_tex);
} else {
    sprite_draw_rect(&player, PLAYER_COLOUR);    /* always keep this */
}

art_free(player_tex);                            /* once, at shutdown */
```

Three things that bite:

1. **The load must be reached from `main`.** `bin2s` puts each image in its
   own named section and the linker drops sections nothing references, so a
   texture loaded in a function nobody calls is silently discarded: green
   build, no growth in the `.dol`, no art on screen. It looks exactly like
   the generation failed.
2. **Load once, outside the frame loop.** Decoding allocates, and there is no
   `malloc` in the frame loop on this hardware.
3. **Keep the primitive fallback.** `art_load_png` returns `NULL` rather than
   crashing, and a game that boots without its art is worth far more than one
   that does not boot.

## Cost

The first texture adds about **76 KB** to the `.dol`, because
`GRRLIB_LoadTexturePNG` pulls in libpng. Every texture after that costs only
its own pixels — a 32×32 sprite is a couple of hundred bytes. Two or three
sprites is a sensible budget for a 1.5 MB game.

## What is and is not proven

`scripts/check-art-build.sh` builds a template twice, with and without art,
and asserts the `.dol` grew and that the PNG's bytes are physically inside it.
That covers `gen-art.py → bin2s → art_load_png → GRRLIB` end to end.

**No provider has been run against a live service.** There is no image-API
credential on the machine this was built on, so each is written to its
published contract and tested against a replayed transport: the wiring, the
polling, the error paths and the fallback are genuinely covered; the belief
that a given endpoint answers exactly as documented is not.

And as everywhere else in this repo: nothing here has been seen on a screen.
Dolphin does not boot on this machine, so "the sprite looks right" remains a
human's job.
