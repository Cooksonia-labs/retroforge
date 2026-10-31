/*
 * gpu.h -- the display, the frame boundary, and the display list.
 *
 * What GRRLIB_Init() and GRRLIB_Render() are to the Wii build, split in two
 * because the PlayStation draws by handing the GPU a linked list of
 * primitives rather than by calling a drawing function per shape.
 *
 *     gpu_init();
 *     while (1) {
 *         gpu_begin();          // start this frame's list
 *         ... draw.c / text.c calls, in the order they should appear ...
 *         gpu_end();            // wait for vblank, flip, hand the list over
 *     }
 *
 * ---------------------------------------------------------------------------
 * THE LIST IS BUILT IN SUBMISSION ORDER, NOT IN DEPTH BUCKETS.
 *
 * The usual PSn00bSDK pattern is ClearOTagR() plus addPrim() at a depth
 * index, which draws higher indices first and, WITHIN one index, draws the
 * most recently added primitive FIRST -- because addPrim prepends to a
 * linked list. That reversal is a trap for a 2D game: the arena floor and
 * its outline, or an enemy and its darker core, are painter's-order pairs
 * that would come out inverted unless each got its own bucket, and the bug
 * looks like a missing shape rather than a wrong order.
 *
 * So this keeps a tail pointer and appends. The cost is one pointer; what it
 * buys is that hud.c reads top to bottom in the order things appear on
 * screen, exactly as the GRRLIB version does, and that moving a draw call
 * moves what is in front of what.
 * ---------------------------------------------------------------------------
 */

#ifndef RF_GPU_H
#define RF_GPU_H

#include <stddef.h>
#include <stdint.h>

/* NTSC, non-interlaced. The Wii build reads these off `rmode`; on this
 * console they are a decision, and config.h's geometry is halved from the
 * Wii's because of it. */
#define SCREEN_W 320
#define SCREEN_H 240

/* Where the font atlas lives in VRAM, past both framebuffers.
 *
 * VRAM is 1024x512. The two 320x240 buffers occupy x 0..319 at y 0 and
 * y 240, so x 320 onward is free. The X must be a multiple of 64 and the Y a
 * multiple of 256 for a 16bpp texture page origin, which (320, 0) is.
 */
#define FONT_VRAM_X 320
#define FONT_VRAM_Y 0

void gpu_init(void);

/* Start this frame's display list. Everything drawn after this appears in
 * the order it was drawn. */
void gpu_begin(void);

/*
 * Reserve `size` bytes in this frame's primitive buffer, 4-byte aligned.
 *
 * Returns NULL when the buffer is full, which the draw helpers treat as
 * "skip this shape". It never scribbles past the end: a display list that
 * ran into the next allocation would corrupt whatever followed and show up
 * as a crash somewhere unrelated. gpu_dropped() is how a frame says it
 * happened.
 */
void *gpu_alloc(size_t size);

/* Append a filled-in primitive to this frame's list. Call it after the
 * primitive's fields are set, never before. */
void gpu_add(void *prim);

/*
 * Wait for the vertical blank, show the frame just drawn, and start drawing
 * the other buffer.
 *
 * This is the frame boundary and the clock every timer in main.c counts in,
 * the same role GRRLIB_Render() plays on the Wii. VSync(0) is the single
 * wait; a second one anywhere in the loop would halve the frame rate and,
 * because the stage clocks and the spawn timers are all frame counts, halve
 * the speed of the whole game.
 */
void gpu_end(void);

/* How many primitives the last completed frame had to drop for want of
 * buffer space. Zero in every frame that fitted. The pause screen shows it,
 * so a buffer that is too small is visible rather than mysterious. */
int gpu_dropped(void);

#endif /* RF_GPU_H */
