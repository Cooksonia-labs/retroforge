#include "draw.h"

#include <genesis.h>

#include "config.h"
#include "font8x8.h"
#include "gfx.h"

/*
 * ---------------------------------------------------------------------------
 * EIGHTEEN COLOURS INTO FOUR BANKS OF SIXTEEN.
 *
 * The Mega Drive's CRAM is 64 nine-bit colours arranged as four banks of
 * sixteen, and a tile or a sprite can only reach the sixteen in the bank its
 * tilemap cell or sprite attribute names. config.h declares eighteen
 * colours, so they do not fit in one bank and the assignment below is what
 * resolves that.
 *
 * It is NOT arbitrary. The twelve colours hud.c draws as SHAPES go in bank 0;
 * the six it draws as TEXT go in bank 1 at indices 1 to 6. The reason is the
 * font: a glyph tile has to have the colour baked into its pixels (see the
 * font banks below), so the set of indices text can use is the set of font
 * banks that exist, and keeping those six at 1..6 is what keeps that set
 * small.
 *
 * Banks 2 and 3 hold one colour each, at index 1, and exist only for
 * double-size text -- again, see the font banks.
 *
 * TWO SLOTS HOLD THE SAME COLOUR AND BOTH ARE NEEDED. COL_BACKGROUND is at
 * bank 0 index 0 because index 0 is what the VDP shows wherever every plane
 * is transparent, and at bank 0 index 13 because it is also a colour the game
 * DRAWS -- the dark core inside the player and the enemies. A sprite pixel of
 * value 0 is transparent rather than background-coloured, so a core drawn
 * with index 0 would show the arena floor through it instead of the colour
 * hud.c asked for.
 *
 * The tiles are palette-agnostic. A solid tile is "every pixel is value N",
 * and which colour that is depends on the bank the CELL names -- so the
 * sixteen solid tiles below serve all four banks, and any of the thirty
 * usable slots can be drawn with them. That is why COL_ACCENT, which lives
 * only in bank 1, is still a perfectly drawable rectangle colour.
 *
 * Nine bits means three bits a channel. RGB24_TO_VDPCOLOR does that
 * quantisation and it is the console, not a shortcut.
 * ---------------------------------------------------------------------------
 */
typedef struct {
    unsigned rgba;
    uint8_t bank;
    uint8_t index;
} ColourSlot;

static const ColourSlot COLOURS[] = {
    /* bank 0 -- everything drawn as a shape */
    {COL_ARENA_FLOOR, PAL0, 1},
    {COL_ARENA_EDGE, PAL0, 2},
    {COL_HUD_PANEL, PAL0, 3},
    {COL_PLAYER, PAL0, 4},
    {COL_PLAYER_HURT, PAL0, 5},
    {COL_PICKUP, PAL0, 6},
    {COL_ENEMY_CHASER, PAL0, 7},
    {COL_ENEMY_DRIFTER, PAL0, 8},
    {COL_ENEMY_WEAVER, PAL0, 9},
    {COL_ENEMY_SPRINTER, PAL0, 10},
    {COL_ENEMY_ORBITER, PAL0, 11},
    {COL_ENEMY_BOSS, PAL0, 12},
    {COL_BACKGROUND, PAL0, 13},
    {COL_WARN, PAL0, 14},
    {COL_DANGER, PAL0, 15},

    /* bank 1 -- everything drawn as text, at 1..6 so the font banks stay few */
    {COL_TEXT, PAL1, 1},
    {COL_DIM, PAL1, 4},
    {COL_ACCENT, PAL1, 3},
};

#define COLOUR_COUNT ((int) (sizeof(COLOURS) / sizeof(COLOURS[0])))

/*
 * The slot a colour that is not in the table above gets.
 *
 * Magenta, loudly, which is the same deliberate choice templates-gba makes:
 * a colour drawn that nobody assigned comes out WRONG rather than
 * approximately right, because approximately right is how an unassigned
 * colour survives review. Bank 3 index 15 is otherwise unused.
 */
#define MISSING_BANK PAL3
#define MISSING_INDEX 15
#define MISSING_RGB 0xFF00FFu

/* ------------------------------------------------------------ VRAM budget */

/*
 * Where every tile this file bakes lives, and what the whole lot costs.
 *
 *   16 solid                one per pixel value; also the transparent tile
 *  240 edge                 fifteen edge masks per pixel value
 *   16 disc                 one per pixel value
 *  384 font, single         six banks of the 64-glyph font
 *  256 font, double         one bank, each glyph as a 2x2 block of tiles
 *  ---
 *  912 tiles = 29,184 bytes
 *
 * plus SGDK's two 64x32 planes at 4 KB each, its sprite list at 640 bytes and
 * its scroll table at 1 KB: about 39 KB of the VDP's 64. draw_init() asserts
 * the top index against the ceiling SGDK computed for this plane layout
 * rather than trusting that arithmetic, because the ceiling moves if
 * gfx_init() ever asks for bigger planes.
 */
#define TILE_SOLID_BASE TILE_USER_INDEX
#define TILE_EDGE_BASE (TILE_SOLID_BASE + 16)
#define TILE_DISC_BASE (TILE_EDGE_BASE + (15 * 16))
#define TILE_FONT1_BASE (TILE_DISC_BASE + 16)
#define TILE_FONT2_BASE (TILE_FONT1_BASE + (6 * FONT_GLYPH_COUNT))
#define TILE_TOP_INDEX (TILE_FONT2_BASE + (4 * FONT_GLYPH_COUNT) - 1)

/* How many single-size font banks exist, and so the highest pixel value text
 * can be drawn in. The six text colours in COLOURS[] all sit at 1..6. */
#define FONT1_BANKS 6

/* The four edges of a cell, as a mask. An outline's corner cell carries two. */
#define EDGE_TOP 0x1u
#define EDGE_BOTTOM 0x2u
#define EDGE_LEFT 0x4u
#define EDGE_RIGHT 0x8u

/* ------------------------------------------------------- the frame's state */

/*
 * The two tilemaps, in work RAM, and the sprite list.
 *
 * 2,240 bytes each and 640 for the sprites: 5,120 bytes queued for DMA every
 * frame against the roughly 7,800 an NTSC vertical blank will carry. The
 * headroom is deliberate -- it is what a forged game that wants a few tiles
 * of its own art can spend.
 */
static uint16_t scenery[GFX_CELLS_Y][GFX_CELLS_X];
static uint16_t glyphs[GFX_CELLS_Y][GFX_CELLS_X];

/*
 * HwSprite and not Sprite: templates/common/sprite.h already has a Sprite,
 * which is the game's moving-thing-with-a-velocity, and it is compiled into
 * this same translation unit through config.h's neighbours. Two different
 * meanings for one name in one build is what the compiler stopped, and the
 * hardware one is the one that should give way -- the game's is shared across
 * six consoles and this is local to a file.
 */
typedef struct {
    int16_t x, y;
    uint8_t size;
    uint16_t attr;
} HwSprite;

static HwSprite sprites[GFX_SPRITE_MAX];
static uint16_t sprite_count;

/* ------------------------------------------------------------- the baker */

/*
 * ONE BAKER FOR EVERY TILE IN THE FILE.
 *
 * A Mega Drive tile is 32 bytes: eight rows of four, two four-bit pixels to a
 * byte, most significant nibble on the left. Every shape this template needs
 * -- a solid block, an edge, a disc, a glyph, a double-size glyph -- is a
 * one-bit-per-pixel 8x8 mask painted in a single colour, so they all go
 * through here and the only thing that differs is the eight bytes of mask.
 *
 * The bit order is the font's: most significant bit is the leftmost pixel,
 * matching the comment at the top of templates/common/font8x8.c and the
 * unpacking in every other port.
 */
static void bake(uint16_t index, const uint8_t mask[8], uint8_t value)
{
    uint32_t tile[8];

    for (int row = 0; row < 8; row++) {
        uint32_t packed = 0;

        for (int col = 0; col < 8; col++) {
            const uint32_t pixel =
                (mask[row] & (uint8_t) (0x80u >> col)) ? value : 0u;

            packed = (packed << 4) | pixel;
        }
        tile[row] = packed;
    }

    VDP_loadTileData(tile, index, 1, DMA);
}

/* The eight rows of a cell carrying some combination of the four edges. */
static void edge_mask(unsigned edges, uint8_t mask[8])
{
    for (int row = 0; row < 8; row++) {
        uint8_t bits = 0;

        if ((edges & EDGE_TOP) && row == 0) {
            bits = 0xFFu;
        }
        if ((edges & EDGE_BOTTOM) && row == 7) {
            bits = 0xFFu;
        }
        if (edges & EDGE_LEFT) {
            bits |= 0x80u;
        }
        if (edges & EDGE_RIGHT) {
            bits |= 0x01u;
        }
        mask[row] = bits;
    }
}

/*
 * A disc that fills an 8x8 cell.
 *
 * Doubled integer arithmetic so the centre lands between pixels where it
 * belongs: the centre of an 8x8 box is (3.5, 3.5), and (2x-7) is twice the
 * distance from it. A radius of 4 then includes everything within 8 doubled
 * units, which keeps the four corners out and reads as round at this size.
 */
static void disc_mask(uint8_t mask[8])
{
    for (int y = 0; y < 8; y++) {
        uint8_t bits = 0;

        for (int x = 0; x < 8; x++) {
            const int dx = (2 * x) - 7;
            const int dy = (2 * y) - 7;

            if ((dx * dx) + (dy * dy) <= 64) {
                bits |= (uint8_t) (0x80u >> x);
            }
        }
        mask[y] = bits;
    }
}

/*
 * One glyph of the double-size font, as four tiles.
 *
 * Each source pixel becomes a 2x2 block, so tile (sx, sy) of the glyph holds
 * source rows sy*4..sy*4+3 and source columns sx*4..sx*4+3, each stretched
 * twice over. The shifts are what do the stretching: source column c lands in
 * destination columns 2*(c - sx*4) and that plus one.
 */
static void double_glyph_mask(int glyph, int sx, int sy, uint8_t mask[8])
{
    for (int row = 0; row < 8; row++) {
        const uint8_t src = FONT8X8[glyph][(sy * 4) + (row / 2)];
        uint8_t bits = 0;

        for (int col = 0; col < 4; col++) {
            if (src & (uint8_t) (0x80u >> ((sx * 4) + col))) {
                bits |= (uint8_t) (0xC0u >> (col * 2));
            }
        }
        mask[row] = bits;
    }
}

/* -------------------------------------------------------- colour lookup */

static const ColourSlot *slot_of(unsigned rgba)
{
    for (int i = 0; i < COLOUR_COUNT; i++) {
        if (COLOURS[i].rgba == rgba) {
            return &COLOURS[i];
        }
    }
    return NULL;
}

uint8_t draw_index(unsigned rgba)
{
    const ColourSlot *slot = slot_of(rgba);

    return slot ? slot->index : (uint8_t) MISSING_INDEX;
}

uint8_t draw_bank(unsigned rgba)
{
    const ColourSlot *slot = slot_of(rgba);

    return slot ? slot->bank : (uint8_t) MISSING_BANK;
}

/* ---------------------------------------------------------------- startup */

void draw_init(void)
{
    uint8_t mask[8];

    /*
     * The backdrop first, because it is what shows through every transparent
     * pixel of every plane and a frame drawn before it is set flashes
     * whatever the VDP powered up holding.
     */
    PAL_setColor(0, RGB24_TO_VDPCOLOR(COL_BACKGROUND >> 8));
    VDP_setBackgroundColor(0);

    for (int i = 0; i < COLOUR_COUNT; i++) {
        PAL_setColor((COLOURS[i].bank * 16) + COLOURS[i].index,
                     RGB24_TO_VDPCOLOR(COLOURS[i].rgba >> 8));
    }

    /*
     * Banks 2 and 3, index 1, for double-size text. draw_glyph_base() routes
     * a scale-2 string to one of three banks and the colour comes from the
     * bank rather than from the tile, so these two slots are the other two
     * colours hud.c prints large. Bank 1 index 1 is already COL_TEXT above.
     */
    PAL_setColor((PAL2 * 16) + 1, RGB24_TO_VDPCOLOR(COL_DANGER >> 8));
    PAL_setColor((PAL3 * 16) + 1, RGB24_TO_VDPCOLOR(COL_ACCENT >> 8));
    PAL_setColor((MISSING_BANK * 16) + MISSING_INDEX,
                 RGB24_TO_VDPCOLOR(MISSING_RGB));

    /* Sixteen solid tiles. Pixel value 0 makes the first one the transparent
     * tile every empty cell carries, which is why the loop starts at 0. */
    for (int value = 0; value < 16; value++) {
        for (int row = 0; row < 8; row++) {
            mask[row] = 0xFFu;
        }
        bake((uint16_t) (TILE_SOLID_BASE + value), mask, (uint8_t) value);
    }

    /* Fifteen edge combinations per pixel value. All fifteen rather than the
     * eight an ordinary outline uses, so a one-cell-wide or one-cell-tall
     * frame -- which needs opposite edges in the same cell -- is not a
     * special case. */
    for (unsigned edges = 1; edges <= 15; edges++) {
        edge_mask(edges, mask);
        for (int value = 0; value < 16; value++) {
            bake((uint16_t) (TILE_EDGE_BASE + ((edges - 1) * 16) + value), mask,
                 (uint8_t) value);
        }
    }

    disc_mask(mask);
    for (int value = 0; value < 16; value++) {
        bake((uint16_t) (TILE_DISC_BASE + value), mask, (uint8_t) value);
    }

    /*
     * The font, once per pixel value 1..6, and once more at double size.
     *
     * SIX BANKS AT SINGLE SIZE AND ONE AT DOUBLE, which is the one asymmetry
     * in this file and worth the paragraph. A glyph tile has the colour baked
     * into its pixels, so single-size text needs a bank per colour: six
     * colours, 384 tiles, 12 KB. Doing the same for double size would be
     * four tiles a glyph times six colours -- 1,536 tiles and 49 KB, which
     * does not fit in a 64 KB VDP alongside anything else.
     *
     * So the double-size font is baked ONCE at pixel value 1 and coloured by
     * the BANK the cell names instead: banks 1, 2 and 3 hold COL_TEXT,
     * COL_DANGER and COL_ACCENT at index 1, which are the three colours hud.c
     * prints large. draw_glyph_base() maps a colour to one of them and falls
     * back to COL_TEXT's bank, so an unexpected colour at scale 2 comes out
     * legible in the wrong colour rather than invisible.
     */
    for (int value = 1; value <= FONT1_BANKS; value++) {
        for (int glyph = 0; glyph < FONT_GLYPH_COUNT; glyph++) {
            for (int row = 0; row < 8; row++) {
                mask[row] = FONT8X8[glyph][row];
            }
            bake((uint16_t) (TILE_FONT1_BASE +
                             ((value - 1) * FONT_GLYPH_COUNT) + glyph),
                 mask, (uint8_t) value);
        }
    }

    for (int glyph = 0; glyph < FONT_GLYPH_COUNT; glyph++) {
        for (int sy = 0; sy < 2; sy++) {
            for (int sx = 0; sx < 2; sx++) {
                double_glyph_mask(glyph, sx, sy, mask);
                bake((uint16_t) (TILE_FONT2_BASE + (glyph * 4) + (sy * 2) + sx),
                     mask, 1);
            }
        }
    }

    /*
     * The ceiling, checked rather than assumed.
     *
     * TILE_USER_MAX_INDEX is a variable SGDK sets from where it placed the
     * tilemaps, so it moves if gfx_init() ever asks for bigger planes. If the
     * tiles above ran past it they would have overwritten a tilemap and the
     * screen would be garbage with nothing to say why -- so say it here, on
     * the one screen that is guaranteed to work because it needs no tiles of
     * ours at all.
     */
    if (TILE_TOP_INDEX > TILE_USER_MAX_INDEX) {
        VDP_drawText("TILE BUDGET EXCEEDED", 2, 2);
        VDP_drawText("SEE draw.c VRAM BUDGET", 2, 4);
        while (TRUE) {
            SYS_doVBlankProcess();
        }
    }
}

/* ------------------------------------------------------------- the frame */

void draw_flush(void)
{
    VDP_setTileMapDataRect(BG_B, &scenery[0][0], 0, 0, GFX_CELLS_X, GFX_CELLS_Y,
                           GFX_CELLS_X, DMA_QUEUE);
    VDP_setTileMapDataRect(BG_A, &glyphs[0][0], 0, 0, GFX_CELLS_X, GFX_CELLS_Y,
                           GFX_CELLS_X, DMA_QUEUE);

    /*
     * At least one sprite, always.
     *
     * The sprite list is a LINKED list in VRAM and the VDP walks it until a
     * link of zero. Sending a count of zero would leave last frame's list in
     * place, so a frame with nothing to draw is sent one fully transparent
     * sprite parked above the screen instead -- tile value 0, which is the
     * transparent solid tile, at y = -16.
     */
    if (sprite_count == 0) {
        VDP_setSpriteFull(
            0, 0, -16, SPRITE_SIZE(1, 1),
            TILE_ATTR_FULL(PAL0, FALSE, FALSE, FALSE, TILE_SOLID_BASE), 0);
        VDP_updateSprites(1, DMA_QUEUE);
        return;
    }

    for (uint16_t i = 0; i < sprite_count; i++) {
        const uint8_t link = (uint8_t) ((i + 1 < sprite_count) ? (i + 1) : 0);

        VDP_setSpriteFull(i, sprites[i].x, sprites[i].y, sprites[i].size,
                          sprites[i].attr, link);
    }
    VDP_updateSprites(sprite_count, DMA_QUEUE);
}

/* ----------------------------------------------------------- primitives */

static void push_sprite(int x, int y, int tiles_w, int tiles_h, uint8_t bank,
                        uint16_t tile)
{
    if (sprite_count >= GFX_SPRITE_MAX) {
        return;
    }
    sprites[sprite_count++] = (HwSprite) {
        .x = (int16_t) x,
        .y = (int16_t) y,
        .size = SPRITE_SIZE(tiles_w, tiles_h),
        .attr = TILE_ATTR_FULL(bank, FALSE, FALSE, FALSE, tile),
    };
}

/* Whole cells covered by a rectangle, clipped to the screen. Returns false if
 * nothing is left after clipping. */
static bool cell_span(float x, float y, float w, float h, int *cx, int *cy,
                      int *cw, int *ch)
{
    int x0 = (int) x / 8;
    int y0 = (int) y / 8;
    int x1 = ((int) (x + w) + 7) / 8;
    int y1 = ((int) (y + h) + 7) / 8;

    if (x0 < 0) {
        x0 = 0;
    }
    if (y0 < 0) {
        y0 = 0;
    }
    if (x1 > GFX_CELLS_X) {
        x1 = GFX_CELLS_X;
    }
    if (y1 > GFX_CELLS_Y) {
        y1 = GFX_CELLS_Y;
    }
    if (x1 <= x0 || y1 <= y0) {
        return FALSE;
    }

    *cx = x0;
    *cy = y0;
    *cw = x1 - x0;
    *ch = y1 - y0;
    return TRUE;
}

/* The routing rule from draw.h, as a predicate: aligned in position and size,
 * in both axes. The float comparison is exact on purpose -- these numbers are
 * written as multiples of 8 in config.h and hud.c, and a value that is 8.0001
 * because it came out of a division is not aligned and should not pretend to
 * be. */
static bool grid_aligned(float x, float y, float w, float h)
{
    return x == (float) (((int) x / 8) * 8) &&
           y == (float) (((int) y / 8) * 8) &&
           w == (float) (((int) w / 8) * 8) &&
           h == (float) (((int) h / 8) * 8) && x >= 0.0f && y >= 0.0f &&
           w > 0.0f && h > 0.0f;
}

static void fill_cells(int cx, int cy, int cw, int ch, uint16_t attr)
{
    for (int row = cy; row < cy + ch; row++) {
        for (int col = cx; col < cx + cw; col++) {
            scenery[row][col] = attr;
        }
    }
}

void draw_clear(unsigned rgba)
{
    const uint8_t bank = draw_bank(rgba);
    const uint16_t attr = TILE_ATTR_FULL(bank, FALSE, FALSE, FALSE,
                                         TILE_SOLID_BASE + draw_index(rgba));
    const uint16_t blank =
        TILE_ATTR_FULL(PAL0, FALSE, FALSE, FALSE, TILE_SOLID_BASE);

    for (int row = 0; row < GFX_CELLS_Y; row++) {
        for (int col = 0; col < GFX_CELLS_X; col++) {
            scenery[row][col] = attr;
            glyphs[row][col] = blank;
        }
    }

    sprite_count = 0;

    /*
     * Out of shadow, every frame.
     *
     * draw_veil() puts the VDP into shadow mode and nothing else takes it
     * out. Clearing it here rather than there means a frame that does not
     * call draw_veil() is a frame at full brightness, which is the state
     * every screen but PAUSED wants, and it costs one register write.
     */
    VDP_setHilightShadow(FALSE);
}

void draw_rect(float x, float y, float w, float h, unsigned rgba)
{
    const uint8_t bank = draw_bank(rgba);
    const uint8_t value = draw_index(rgba);
    int cx, cy, cw, ch;

    if (grid_aligned(x, y, w, h)) {
        if (cell_span(x, y, w, h, &cx, &cy, &cw, &ch)) {
            fill_cells(cx, cy, cw, ch,
                       TILE_ATTR_FULL(bank, FALSE, FALSE, FALSE,
                                      TILE_SOLID_BASE + value));
        }
        return;
    }

    /*
     * The sprite path. A sprite is at most four tiles on a side, so a
     * rectangle wider or taller than 32 pixels becomes a grid of them --
     * which is the case the boss bar's fill hits at 120 pixels wide, and the
     * case a forged game drawing something large and unaligned would hit.
     *
     * Sizes round UP to whole tiles. Everything config.h gives to something
     * drawn is already a multiple of 8, so this only ever rounds for a
     * rectangle whose width is computed -- the boss bar's fill again -- where
     * a few pixels of overhang reads as a bar that is slightly generous
     * rather than as a bar that is wrong.
     */
    const int tiles_w = ((int) (w + 7.0f)) / 8;
    const int tiles_h = ((int) (h + 7.0f)) / 8;

    if (tiles_w <= 0 || tiles_h <= 0) {
        return;
    }

    for (int ty = 0; ty < tiles_h; ty += 4) {
        for (int tx = 0; tx < tiles_w; tx += 4) {
            const int chunk_w = (tiles_w - tx > 4) ? 4 : tiles_w - tx;
            const int chunk_h = (tiles_h - ty > 4) ? 4 : tiles_h - ty;

            push_sprite((int) x + (tx * 8), (int) y + (ty * 8), chunk_w,
                        chunk_h, bank, (uint16_t) (TILE_SOLID_BASE + value));
        }
    }
}

void draw_frame(float x, float y, float w, float h, unsigned rgba)
{
    const uint8_t bank = draw_bank(rgba);
    const uint8_t value = draw_index(rgba);
    int cx, cy, cw, ch;

    /*
     * Cells always, even for an outline that is not grid-aligned.
     *
     * A one-pixel line is the one shape a sprite cannot express: the smallest
     * sprite is 8x8 and its pixels would have to carry the line, which would
     * mean a tile per line length. hud.c's only frame is the arena, which
     * config.h aligns deliberately, so the unaligned case is a forged game's
     * and it gets an outline snapped to the cell grid -- off by at most seven
     * pixels, and visibly an outline, which is what it is for.
     */
    if (!cell_span(x, y, w, h, &cx, &cy, &cw, &ch)) {
        return;
    }

    for (int row = cy; row < cy + ch; row++) {
        for (int col = cx; col < cx + cw; col++) {
            unsigned edges = 0;

            if (row == cy) {
                edges |= EDGE_TOP;
            }
            if (row == cy + ch - 1) {
                edges |= EDGE_BOTTOM;
            }
            if (col == cx) {
                edges |= EDGE_LEFT;
            }
            if (col == cx + cw - 1) {
                edges |= EDGE_RIGHT;
            }
            if (edges == 0) {
                continue;
            }

            scenery[row][col] =
                TILE_ATTR_FULL(bank, FALSE, FALSE, FALSE,
                               TILE_EDGE_BASE + ((edges - 1) * 16) + value);
        }
    }
}

void draw_disc(float cx, float cy, float r, unsigned rgba)
{
    const uint8_t bank = draw_bank(rgba);
    const uint8_t value = draw_index(rgba);

    /*
     * One sprite carrying the baked disc tile, which covers a radius of up to
     * four pixels -- PICKUP_SIZE is 8, so that is every disc this game draws.
     *
     * A larger radius falls through to draw_rect rather than being scaled,
     * because a tile cannot be: there is no 16x16 disc tile and baking one
     * per radius per colour is how a tile budget disappears. A square is
     * visibly not a circle, which is the right way for this to be wrong.
     */
    if (r > 4.0f) {
        draw_rect(cx - r, cy - r, r * 2.0f, r * 2.0f, rgba);
        return;
    }

    push_sprite((int) (cx - 4.0f), (int) (cy - 4.0f), 1, 1, bank,
                (uint16_t) (TILE_DISC_BASE + value));
}

void draw_veil(unsigned rgba)
{
    (void) rgba;

    /*
     * THE ONE PLACE THIS CONSOLE DOES IT BETTER THAN THE OTHERS.
     *
     * COL_VEIL's alpha byte is an alpha on the Wii, which blends; the GBA
     * cannot blend and stipples instead; the PSP has hardware blending. The
     * Mega Drive has neither blending nor a framebuffer to stipple -- and it
     * has SHADOW MODE, a single VDP bit that halves the brightness of the
     * whole display in hardware, which is exactly what a pause veil is.
     *
     * Two consequences worth knowing. It costs one register write rather than
     * a pass over every pixel, so PAUSED is the cheapest screen in the game
     * here and the most expensive one on the GBA. And because shadow mode
     * spares HIGH-PRIORITY pixels, the pause text that hud.c draws after this
     * call stays at full brightness over a dimmed world -- which is what the
     * other ports approximate by drawing text on top of a veil, arrived at
     * for free.
     *
     * Not verified on a screen. Nothing in this repo can see a Mega Drive
     * frame: scripts/check-genesis-boot.sh proves the game ran and wrote to
     * the VDP, not what it looked like.
     */
    VDP_setHilightShadow(TRUE);
}

/* ---------------------------------------------------------------- glyphs */

uint16_t draw_glyph_base(unsigned rgba, int scale)
{
    const ColourSlot *slot = slot_of(rgba);
    const uint8_t bank = slot ? slot->bank : (uint8_t) MISSING_BANK;
    const uint8_t value = slot ? slot->index : (uint8_t) MISSING_INDEX;

    if (scale >= 2) {
        /* One double-size bank, coloured by the cell's palette. The three
         * banks that carry a text colour at index 1 are the three colours
         * hud.c prints large; anything else reads as COL_TEXT. */
        uint8_t text_bank = PAL1;

        if (rgba == COL_DANGER) {
            text_bank = PAL2;
        } else if (rgba == COL_ACCENT) {
            text_bank = PAL3;
        }
        return TILE_ATTR_FULL(text_bank, TRUE, FALSE, FALSE, TILE_FONT2_BASE);
    }

    /* Single size: the bank carries the colour and the font bank carries the
     * pixel value, so only values 1..6 have a bank baked. A colour outside
     * that range still draws, in bank 1's colour, rather than vanishing. */
    const uint8_t font = (value >= 1 && value <= FONT1_BANKS) ? value : 1;

    return TILE_ATTR_FULL(bank, TRUE, FALSE, FALSE,
                          TILE_FONT1_BASE + ((font - 1) * FONT_GLYPH_COUNT));
}

void draw_glyph_cell(int cx, int cy, uint16_t attr)
{
    if (cx < 0 || cy < 0 || cx >= GFX_CELLS_X || cy >= GFX_CELLS_Y) {
        return;
    }
    glyphs[cy][cx] = attr;
}
