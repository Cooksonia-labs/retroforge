#include "levels.h"

#include <stddef.h>

#include "collide.h"

bool level_is_boss(int index)
{
    return index == LEVEL_COUNT - 1;
}

int level_seconds(int index)
{
    if (index < 0) {
        index = 0;
    }
    if (index >= LEVEL_COUNT) {
        index = LEVEL_COUNT - 1;
    }
    return LEVEL_SECONDS_BASE + LEVEL_SECONDS_PER_LEVEL * index;
}

char level_tile(const Level *l, int tx, int ty)
{
    /*
     * Off the sides and off the top is SOLID: the level is a box, so a run
     * cannot carry the player out of the world and a jump cannot carry them
     * over the ceiling. Off the BOTTOM is empty, because falling out of the
     * level is how a pit kills you -- make it solid and a pit becomes a
     * harmless dip.
     */
    if (tx < 0 || tx >= LEVEL_W || ty < 0) {
        return TILE_SOLID;
    }
    if (ty >= LEVEL_H) {
        return TILE_EMPTY;
    }
    return l->cell[ty][tx];
}

bool level_tile_is_solid(const Level *l, int tx, int ty)
{
    return level_tile(l, tx, ty) == TILE_SOLID;
}

void level_clear_tile(Level *l, int tx, int ty)
{
    if (tx < 0 || tx >= LEVEL_W || ty < 0 || ty >= LEVEL_H) {
        return;
    }
    l->cell[ty][tx] = TILE_EMPTY;
}

bool level_load(Level *out, int index)
{
    if (out == NULL || index < 0 || index >= LEVEL_COUNT) {
        return false;
    }

    out->index = index;
    out->coins_total = 0;
    out->has_boss = false;
    out->has_exit = false;
    out->time_frames = level_seconds(index) * FRAMES_PER_SECOND;

    /* No start found yet. Left as a sentinel so a level missing its 'P'
     * fails loudly here rather than dropping the player at (0,0) -- which
     * is inside row 0's ceiling, where they would be stuck for ever. */
    bool found_start = false;

    out->start = (Vec2) {0.0f, 0.0f};
    out->boss_start = (Vec2) {0.0f, 0.0f};

    for (int ty = 0; ty < LEVEL_H; ty++) {
        const char *row = LEVELS[index][ty];

        for (int tx = 0; tx < LEVEL_W; tx++) {
            /*
             * A row shorter than LEVEL_W would read past its NUL. Treat the
             * terminator as empty rather than trusting the data: this is the
             * one place a miscounted row in levels.h could corrupt memory,
             * and test_levels.c separately refuses a short row outright.
             */
            const char c = (row[tx] == '\0') ? TILE_EMPTY : row[tx];

            switch (c) {
            case TILE_START:
                /* The marker is scenery once read: the player is drawn
                 * there instead, and leaving a 'P' in the grid would make
                 * an unknown glyph of it later. */
                out->cell[ty][tx] = TILE_EMPTY;
                out->start = (Vec2) {(float) (tx * TILE), (float) (ty * TILE)};
                found_start = true;
                break;

            case TILE_BOSS:
                out->cell[ty][tx] = TILE_EMPTY;
                out->boss_start =
                    (Vec2) {(float) (tx * TILE), (float) (ty * TILE)};
                out->has_boss = true;
                break;

            case TILE_COIN:
                out->cell[ty][tx] = c;
                out->coins_total++;
                break;

            case TILE_EXIT:
                out->cell[ty][tx] = c;
                out->has_exit = true;
                break;

            default:
                out->cell[ty][tx] = c;
                break;
            }
        }
    }

    return found_start;
}
