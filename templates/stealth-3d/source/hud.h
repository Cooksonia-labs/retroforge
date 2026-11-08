/*
 * hud.h -- every pixel this game draws in screen space.
 *
 * The same role hud.c has in the other three templates, and the same promise:
 * to change how the starter LOOKS, edit config.h and this file. Nothing here
 * decides anything about the game -- it reads state and draws it.
 *
 * WHAT IT HAS TO MAKE LEGIBLE is more than the other templates: a stealth game
 * whose player cannot see why they were caught is a game that feels unfair. So
 * the HUD shows BOTH halves of the detection rule -- how lit the courier is
 * right now, and how much of the meter has filled -- because the conjunction
 * is the mechanic and a single bar cannot explain it.
 *
 * AND IT SHOWS THE FRAME MEASUREMENT, which no other template does. The
 * acceptance bar for this starter is 60fps on real hardware, measured; the
 * number on screen is how a human reading a photograph of a television can see
 * whether it held, and templates/common/perf.c's CSV is how the same number
 * comes back as data.
 */

#ifndef STEALTH_3D_HUD_H
#define STEALTH_3D_HUD_H

#include "perf.h"
#include "stealth.h"

/* The state the HUD needs, gathered so it takes one argument and cannot read
 * anything it was not given. */
typedef struct {
    const Stealth *stealth;
    const PerfTally *perf;

    /* True while the courier is crouched, so the HUD can say so -- a player
     * who cannot tell whether they are crouched will not trust the crouch. */
    bool crouched;

    /* True once the courier has reached the exit. */
    bool escaped;

    /* The camera's achieved distance, and whether a solid is forcing it in.
     * Shown because a camera permanently at its minimum is a level that is too
     * tight, and that is worth seeing without a controller in hand. */
    float camera_distance;
    bool camera_pulled_in;

    /* True while the capture has been written to the card this run. */
    bool captured;
} HudState;

void hud_draw(const HudState *s);

/* The title card, before a run starts. */
void hud_draw_title(void);

/* The two endings. Separate functions rather than a flag, because they say
 * different things and a caller that got the flag backwards would congratulate
 * somebody for being caught. */
void hud_draw_caught(void);
void hud_draw_escaped(void);

#endif /* STEALTH_3D_HUD_H */
