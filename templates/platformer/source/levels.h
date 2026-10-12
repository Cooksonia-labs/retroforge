/*
 * levels.h -- the levels, as const character art.
 *
 * One string per row, LEVEL_H rows per level, every row exactly LEVEL_W
 * characters. Edit these to change the game; the glyphs are:
 *
 *     '#'  solid       stand on it, bump your head on it, cannot pass
 *     'o'  coin        collected on touch, worth COIN_SCORE
 *     'X'  hazard      touching it costs a life
 *     'E'  exit        reaching it clears the level
 *     'P'  player      where you start -- exactly one per level
 *     'B'  boss        the boss's starting position (boss level only)
 *     ' '  empty
 *
 * 'P' and 'B' are additions to the four glyphs the design called for: a
 * level cannot say where the player begins without one, and the boss has to
 * stand somewhere.
 *
 * ROW 0 IS ALWAYS SOLID. The HUD is drawn over the top of the screen, so
 * row 0 is hidden behind it; making it a ceiling means nothing important
 * can hide there and a jump cannot carry the player off the top.
 *
 * THE LAST LEVEL IS THE BOSS ARENA. It has a 'B' and no 'E' -- clearing it
 * means killing the boss, not walking to a door. test_levels.c enforces
 * exactly that, so the two kinds of level cannot drift into each other.
 *
 * What makes a level LEGAL is not a matter of taste, and it is not checked
 * by eye: test_levels.c holds every one of these to the jump arc that
 * config.h's GRAVITY and JUMP_VELOCITY actually produce -- at most a
 * two-tile climb, at most a three-tile gap -- and floods out from 'P' to
 * prove the exit can be reached at all. Raise gravity without re-authoring
 * these and the suite fails rather than the player.
 */

#ifndef PLATFORMER_LEVELS_H
#define PLATFORMER_LEVELS_H

#include <stdbool.h>

#include "collide.h"

#include "config.h"

/* Indexed [level][row]. Level 0 is the first level the player sees. */
static const char *const LEVELS[LEVEL_COUNT][LEVEL_H] = {
    /* ---- level 1 ---- */
    {"########################################",
     "                                        ",
     "                                        ",
     "              ooo                       ",
     "             #####                      ",
     "                                        ",
     "     ooo                   ooo          ",
     "    #####                 #####         ",
     "                                        ",
     "                                        ",
     "                                      E ",
     "                   ooo             #####",
     " P                #####                 ",
     "                                        ",
     "#########   ####################   #####"},
    /* ---- level 2 ---- */
    {"########################################",
     "                                        ",
     "                                        ",
     "         ooo              ooo           ",
     "        #####            #####          ",
     "                                        ",
     "                 ooo                    ",
     "                #####                 E ",
     "                                  ##### ",
     "                                        ",
     "   ooo                                  ",
     "  #####          ooo                    ",
     " P              #####                   ",
     "                                        ",
     "#####  ###X####   #####X###   ##########"},
    /* ---- level 3 ---- */
    {"########################################",
     "                                        ",
     "            ooo                    E    ",
     "           #####               #####    ",
     "                                        ",
     "      ooo              ooo              ",
     "     #####            #####             ",
     "                                        ",
     "                ooo                     ",
     "               #####                    ",
     "        ooo                             ",
     "       #####                            ",
     " P                                      ",
     "                                        ",
     "####X###   ####X####  ###X###   #####X##"},
    /* ---- level 4 ---- */
    {"########################################",
     "                                        ",
     "                    ooo                 ",
     "                   #####                ",
     "        ooo                  ooo        ",
     "       #####                #####       ",
     "                                        ",
     "  ooo                 ooo             E ",
     " #####               #####        ##### ",
     "                                        ",
     "               ooo                      ",
     "              #####                     ",
     " P                                      ",
     "       XX        XX         XX          ",
     "#####   ####   ####   #####   ##   #####"},
    /* ---- level 5 ---- */
    {"########################################",
     "                                        ",
     "       ooo                    ooo       ",
     "      #####                  #####      ",
     "            XX        XX                ",
     "           ####      ####               ",
     "   ooo                            ooo   ",
     "  #####                          #####  ",
     "        ooo          ooo              E ",
     "       #####        #####         ##### ",
     "                                        ",
     "            XX            XX            ",
     " P         ####          ####           ",
     "                                        ",
     "####   ###X###   ###X###   ###X###  ####"},
    /* ---- level 6 ---- */
    {"########################################",
     "                                        ",
     "    ooo        ooo        ooo       ooo ",
     "   #####      #####      #####     #####",
     "        XX          XX         XX       ",
     "       ####        ####       ####      ",
     "  ooo        ooo        ooo             ",
     " #####      #####      #####          E ",
     "       XX         XX        XX    ##### ",
     "      ####       ####      ####         ",
     "   ooo       ooo       ooo              ",
     "  #####     #####     #####             ",
     " P                                      ",
     "    XX     XX     XX     XX     XX      ",
     "###   ###   ###   ###   ###   ###   ####"},
    /* ---- the boss arena ---- */
    {"########################################",
     "                                        ",
     "                                        ",
     "        ooo                   ooo       ",
     "       #####                 #####      ",
     "                                        ",
     "                                        ",
     "                  B                     ",
     "                                        ",
     "                                        ",
     "            ooo       ooo               ",
     "           #####     #####              ",
     " P                                      ",
     "                                        ",
     "########################################"},
};

/* Glyphs, so nothing has to spell them as bare character literals. */
#define TILE_EMPTY ' '
#define TILE_SOLID '#'
#define TILE_COIN 'o'
#define TILE_HAZARD 'X'
#define TILE_EXIT 'E'
#define TILE_START 'P'
#define TILE_BOSS 'B'

/*
 * A level loaded and ready to play: a MUTABLE copy of the art above, so a
 * collected coin can be cleared without touching the const data and the
 * next attempt starts with every coin back.
 */
typedef struct {
    char cell[LEVEL_H][LEVEL_W];
    Vec2 start;      /* pixels, the player's top-left on arrival */
    Vec2 boss_start; /* pixels; only meaningful when has_boss */
    bool has_boss;
    bool has_exit;
    int coins_total; /* how many were in the level to begin with */
    int index;       /* 0-based */
    int time_frames; /* the clock for this level */
} Level;

/*
 * Copies level `index` into `out`. Returns false for an index out of range,
 * or for a level with no 'P' in it -- which would otherwise drop the player
 * at (0,0), inside row 0's ceiling, stuck for ever.
 */
bool level_load(Level *out, int index);

/* The glyph at a tile. Off the sides and off the TOP reads as solid, so the
 * level is a closed box; off the BOTTOM reads as empty, because falling out
 * of the world is how a pit kills you. */
char level_tile(const Level *l, int tx, int ty);

bool level_tile_is_solid(const Level *l, int tx, int ty);

/* Empties a tile -- how a coin is consumed. Out-of-range is a no-op. */
void level_clear_tile(Level *l, int tx, int ty);

/* The last level is the boss arena. */
bool level_is_boss(int index);

/* Seconds on the clock for this level. Out-of-range indices clamp. */
int level_seconds(int index);

#endif /* PLATFORMER_LEVELS_H */
