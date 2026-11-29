/*
 * config.h -- every feel constant in the game, for the Nintendo DS.
 *
 * The DS twin of templates/top-down/source/config.h. The shared game logic is
 * compiled from that tree and includes THIS header, which is what makes the
 * identical stage curve, the identical five behaviours and the identical
 * scoring play on a 256x192 screen.
 *
 * It is NOT done with -I order, which cannot work: a quoted #include resolves
 * against the including file's own directory before any -I is consulted, and
 * the shared sources sit beside the Wii config.h. The Makefile stages them
 * into a directory with no config.h instead; see the staging block there, and
 * source/config_check.c for the static assertions that prove it took.
 *
 * ---------------------------------------------------------------------------
 * EVERY DISTANCE IS THE WII'S x 0.4, AND THAT FACTOR IS EXACT.
 *
 * 256x192 is 640x480 scaled by exactly 0.4 in both axes, so this file is the
 * Wii's numbers multiplied by 0.4 and nothing else. Where a product is not
 * representable the value is rounded to one decimal and config_check.c pins
 * the result, so a later edit cannot drift it.
 *
 * HUD_HEIGHT is the one deliberate exception, and it is the same exception
 * every other port makes: text does not scale with the playfield. An 8-pixel
 * glyph is 8 pixels on every console because it has to stay legible, so the
 * HUD band is sized for two rows of text plus gutters rather than scaled from
 * 48.
 *
 * ---------------------------------------------------------------------------
 * TWO SCREENS, AND THE GAME IS ON THE BOTTOM ONE.
 *
 * This is the only target here with a second display, and `lcdMainOnBottom()`
 * in gfx.c puts the main engine's framebuffer on the TOUCH screen rather than
 * the top one. That is not a cosmetic choice:
 *
 *   - it makes the touch screen's coordinates and the game's coordinates THE
 *     SAME COORDINATES, so pad.c can report a real pointer with no mapping
 *     and no scaling. This is the first target since the Wii where
 *     `pointer_valid` is ever true, exactly as the N64 is the first since the
 *     Wii where STICK_DEADZONE is ever reached.
 *   - the top screen is then free for an information panel that does not
 *     compete with the arena for space.
 *
 * The top-down template does not USE the pointer -- it asks for
 * RF_NEEDS_BUTTONS -- but the shared `input_from_pointer` is compiled on
 * every console and has had exactly one caller since Prompt 12. A
 * pointer-shooter port to this console would need no new plumbing.
 * ---------------------------------------------------------------------------
 */

#ifndef TOP_DOWN_CONFIG_H
#define TOP_DOWN_CONFIG_H

#include "theme.h"

/* ------------------------------------- what theme.h means on THIS console */

/*
 * NO DEFINES IN THIS SECTION, deliberately. These are facts about how a
 * Nintendo DS treats constants that theme.h defines, and they have nowhere
 * else to live: theme.h is the portable file and must not acquire a paragraph
 * about 15-bit colour.
 *
 * SAVE_NAME names a save slot nothing on this target reads. This template
 * ships no save code, because a DS writes to the cartridge's own save chip and
 * a flashcard presents that differently per card. The game says scores are not
 * kept rather than pretending. The shared hiscore.c formatting half is still
 * compiled, so the record format stays one format across consoles.
 *
 * FRAMES_PER_SECOND is 60 even though the DS's real refresh is 59.8261 Hz, the
 * same 60 every other port uses: every stage clock and spawn interval is an
 * integer frame count, so a fractional rate would turn all of them into
 * rounding decisions.
 *
 * STICK_DEADZONE IS NEVER REACHED ON THIS CONSOLE, and is left in because the
 * shared logic reads it unconditionally. A DS has no analogue stick: pad.c
 * reports stick_present = false and the shared input_from_stick() is compiled
 * and dead, exactly as on the PS1, GBA, PSP and Mega Drive. Only three targets
 * reach it -- the Wii through its nunchuk, the Nintendo 64 and the Dreamcast.
 * What this console HAS instead is a pointer; see the header note.
 *
 * THE COL_* LITERALS LOSE THREE BITS A CHANNEL. The DS shows 15-bit colour, so
 * draw.c drops the low three bits of each on the way to a pixel. That is a
 * real loss and a harmless one here: every colour is a flat UI tone with no
 * gradient to band. There is no palette in this mode, so unlike the Mega Drive
 * there is no bank assignment and unlike the GBA no index table -- a
 * nineteenth colour would simply work.
 *
 * COL_VEIL's ALPHA BYTE MEANS SOMETHING HERE. The Wii blends it; the GBA
 * stipples because it cannot blend; the Mega Drive uses a hardware shadow bit;
 * the N64 has a blending primitive. This console owns its framebuffer
 * outright, so draw_veil() reads each pixel back and mixes it in software --
 * which honours the 0x96 exactly, at the cost of one read per pixel.
 */

/* ----------------------------------------------------------- the screen */

/*
 * 256x192, which is both of this console's screens and is not adjustable.
 *
 * These are the dimensions the game is drawn at; the top screen is the same
 * size and holds text only. gfx.c asks for a 16-bit framebuffer in VRAM
 * rather than a tiled mode, which is what lets draw.c be pixel writes like
 * the Wii's and the N64's instead of a tilemap like the Mega Drive's.
 */
/*
 * #undef FIRST, AND THIS IS THIS CONSOLE'S VERSION OF THE MEGA DRIVE'S
 * config.h COLLISION.
 *
 * libnds defines SCREEN_WIDTH and SCREEN_HEIGHT ITSELF, in
 * nds/arm9/video.h, as aliases for LCD_WIDTH and LCD_HEIGHT. So any console
 * file that includes both <nds.h> and this header gets:
 *
 *     config.h:76: error: 'SCREEN_WIDTH' redefined [-Werror]
 *     video.h:142: note: this is the location of the previous definition
 *
 * That is a HARD ERROR here rather than a warning, because every template in
 * this repo compiles with -Werror -- which is the good outcome. The bad one
 * would have been the SDK's definition silently winning in a file that
 * included <nds.h> first while ours won everywhere else, giving one
 * translation unit a different screen size from the rest.
 *
 * The values happen to AGREE -- libnds says 256x192 because that is the
 * panel, and so does this file -- so the #undef changes no behaviour today.
 * It is still not left to luck: source/gfx.c static-asserts ours against
 * LCD_WIDTH and LCD_HEIGHT, which libnds also provides and which nothing
 * here redefines. That turns a name clash into a check that this config
 * matches the hardware the SDK describes.
 *
 * #undef of an undefined macro is legal and does nothing, so this is also
 * correct on the host, where the root Makefile's tdnds_ group compiles this
 * file with no libnds anywhere.
 */
#undef SCREEN_WIDTH
#undef SCREEN_HEIGHT
#define SCREEN_WIDTH 256
#define SCREEN_HEIGHT 192

/* ----------------------------------------------------------- the geometry */

/* The arena is the screen inset by this much on every side, below the HUD.
 * 5.6 is the Wii's 14.0 x 0.4. Unlike a television this screen has no
 * overscan, so here it really is margin rather than crop insurance -- but it
 * is kept because the arena's proportions are part of the feel. */
#define ARENA_MARGIN 5.6f

/*
 * The HUD band across the top; the arena starts below it.
 *
 * 24 and NOT the Wii's 48 x 0.4 = 19.2, which is the deliberate exception
 * this file's header describes: 24 is what two rows of 8-pixel text plus
 * gutters need, and no scale factor changes that. The same 24 as the Mega
 * Drive's and the Nintendo 64's, for the same reason.
 */
#define HUD_HEIGHT 24.0f

/* The player's box, and how fast they move. RUN_SPEED is pixels per frame,
 * so 1.0 is 60 pixels a second. */
#define PLAYER_SIZE 10.4f
#define RUN_SPEED 1.36f

/* ------------------------------------------------- speeds and enemy boxes */

/* Size of the enemy array. Must leave room for a full arena of enemies plus
 * the boss. Not a sprite budget: every shape on this console is drawn by a
 * CPU loop into a framebuffer, so the only ceiling is time. */

#define ENEMY_SPEED_BASE 0.46f
#define ENEMY_SPEED_PER_STAGE 0.044f

#define ENEMY_SIZE 9.6f
#define BOSS_SIZE 20.8f

/* ------------------------------------------------------- enemy behaviours */

#define DRIFTER_ACCEL 0.036f

#define ORBITER_RADIUS 48.0f
#define ORBITER_CLOSE_RATE 0.068f

/* ------------------------------------------------------------- the pickups */

#define PICKUP_SIZE 7.2f

/* How far from the player, and from anything already in the arena, a new
 * thing must appear. Still the most load-bearing number in the file. */
#define SPAWN_CLEARANCE 38.4f

/* --------------------------------------------------------------- CONTROLS */

/*
 * No #ifdef guard, like templates-gba's and templates-n64's and unlike the
 * Wii config.h's #ifdef GEKKO. pad.h here includes no SDK header -- it writes
 * the DS pad's own bits out and pad.c asserts every one of them against
 * libnds's KEY_* values -- so it is host-safe rather than guarded away.
 */
#include "pad.h"

/*
 * A DS has a D-pad, A/B/X/Y, L/R, START and SELECT, and a touch screen.
 *
 *   D-PAD   moves
 *   A       starts and confirms
 *   START   pauses
 *   SELECT  ends the run
 *
 * SELECT and not B, which is the same reasoning the Mega Drive and the N64
 * use: B sits in the same cluster as A under one thumb, and a mispress there
 * would end a run instead of starting one. SELECT is across the console next
 * to START, where nothing is reached for in a hurry.
 */
#define MOVE_UP_BUTTON RF_UPRIGHT_UP
#define MOVE_DOWN_BUTTON RF_UPRIGHT_DOWN
#define MOVE_LEFT_BUTTON RF_UPRIGHT_LEFT
#define MOVE_RIGHT_BUTTON RF_UPRIGHT_RIGHT
#define START_BUTTON RF_BTN_A
#define PAUSE_BUTTON RF_BTN_PLUS
#define END_RUN_BUTTON RF_BTN_MINUS

#endif /* TOP_DOWN_CONFIG_H */
