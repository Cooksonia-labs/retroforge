#include "hud.h"

#include <grrlib.h>

#include "config.h"
#include "text.h"

/* The framebuffer this draws into. Every devkitPPC template here draws at
 * 640x480, and the HUD's positions in config.h are in those pixels. */
#define SCREEN_W 640
#define SCREEN_H 480

/* ---------------------------------------------------------------- the meter */

/*
 * TWO BARS IN ONE PLACE, and that is the HUD's whole job here.
 *
 * The outer bar is the METER: how close to being caught. The inner tick is the
 * current EXPOSURE, against the threshold at which being looked at starts to
 * count. A player who can only see the meter cannot tell whether moving two
 * steps left would help, and a player who can only see the exposure cannot
 * tell how much time they have -- and the mechanic is the conjunction of the
 * two, so a HUD showing one of them explains half a game.
 */
static void draw_meter(const Stealth *s)
{
    const float meter = s != NULL ? s->meter : 0.0f;
    const float exposure = s != NULL ? s->exposure : 0.0f;
    const bool seen = s != NULL && s->seen;
    unsigned fill_colour;

    /* The frame, so an empty meter is still visibly a meter. An invisible
     * empty bar makes the first second of a run look like a HUD that has not
     * loaded. */
    GRRLIB_Rectangle((f32) METER_X - 2.0f, (f32) METER_Y - 2.0f,
                     (f32) METER_W + 4.0f, (f32) METER_H + 4.0f, COL_DIM,
                     false);

    /*
     * THREE COLOURS, AND THE MIDDLE ONE IS THE USEFUL ONE. Safe while nothing
     * is filling; amber the moment the meter is RISING, which is the signal a
     * player needs in the frame it happens rather than when the bar is nearly
     * full; red once caught.
     */
    if (meter >= 1.0f) {
        fill_colour = COL_METER_CAUGHT;
    } else if (seen) {
        fill_colour = COL_METER_SEEN;
    } else {
        fill_colour = COL_METER_SAFE;
    }

    if (meter > 0.0f) {
        GRRLIB_Rectangle((f32) METER_X, (f32) METER_Y, (f32) METER_W * meter,
                         (f32) METER_H, fill_colour, true);
    }

    /*
     * The exposure tick, drawn as a notch along the same bar. It sits where
     * the current exposure falls on 0..1, so the threshold's position is
     * visible as a fixed mark and the tick's relation to it is the thing the
     * player reads.
     */
    GRRLIB_Rectangle((f32) METER_X + (f32) METER_W * exposure,
                     (f32) METER_Y - 5.0f, 2.0f, (f32) METER_H + 10.0f,
                     COL_TEXT, true);
    GRRLIB_Rectangle((f32) METER_X + (f32) METER_W * EXPOSURE_SEEN_THRESHOLD,
                     (f32) METER_Y - 8.0f, 1.0f, (f32) METER_H + 16.0f, COL_DIM,
                     true);

    text_draw((f32) METER_X, (f32) METER_Y - 24.0f, COL_DIM, 1.0f, "EXPOSURE");
}

/* ------------------------------------------------------------------ the HUD */

void hud_draw(const HudState *s)
{
    if (s == NULL) {
        return;
    }

    draw_meter(s->stealth);

    /* The crouch, said in words. A player who cannot tell whether they are
     * crouched will not trust the crouch, and a posture is not visible from
     * behind at this camera distance. */
    text_draw(20.0f, 20.0f, s->crouched ? COL_METER_SAFE : COL_DIM, 1.0f,
              s->crouched ? "CROUCHED" : "STANDING");

    /*
     * THE FRAME MEASUREMENT, which no other template shows.
     *
     * The acceptance bar for this starter is 60fps on real hardware, measured
     * -- and this is how a human reading a photograph of a television can see
     * whether it held. `on_time_permille` is shown as tenths of a percent
     * because that is the precision the measurement supports; a "60 FPS"
     * label would be a claim rather than a reading.
     */
    if (s->perf != NULL && s->perf->frames > 0) {
        text_draw(SCREEN_W - 220.0f, 20.0f,
                  perf_held_sixty(s->perf) ? COL_METER_SAFE : COL_METER_SEEN,
                  1.0f, "ON TIME %u.%u%%  WORST %ums",
                  perf_on_time_permille(s->perf) / 10u,
                  perf_on_time_permille(s->perf) % 10u,
                  s->perf->worst_cpu_us / 1000u);
        text_draw(SCREEN_W - 220.0f, 36.0f, COL_DIM, 1.0f,
                  "FRAMES %u  DROPPED %u", s->perf->frames,
                  s->perf->late_one + s->perf->late_many);
    }

    /* The camera, when it is being squeezed. Only when -- a line that is
     * always there is a line nobody reads. */
    if (s->camera_pulled_in) {
        text_draw(20.0f, 36.0f, COL_DIM, 1.0f, "CAMERA %u.%um",
                  (unsigned) s->camera_distance,
                  ((unsigned) (s->camera_distance * 10.0f)) % 10u);
    }

    if (s->captured) {
        text_draw(20.0f, SCREEN_H - 24.0f, COL_METER_SAFE, 1.0f,
                  "FRAME CAPTURE WRITTEN TO THE CARD");
    }
}

/* --------------------------------------------------------------- the cards */

void hud_draw_title(void)
{
    text_draw_centred(SCREEN_W / 2.0f, 140.0f, COL_TEXT, 3.0f, GAME_TITLE);
    text_draw_centred(SCREEN_W / 2.0f, 200.0f, COL_DIM, 1.0f,
                      "CROSS THE DEPOT WITHOUT BEING SEEN");

    text_draw_centred(SCREEN_W / 2.0f, 260.0f, COL_TEXT, 1.0f,
                      "STICK OR D-PAD  MOVE");
    text_draw_centred(SCREEN_W / 2.0f, 280.0f, COL_TEXT, 1.0f,
                      "A  CROUCH -- SLOWER, AND HARDER TO SEE");
    text_draw_centred(SCREEN_W / 2.0f, 300.0f, COL_TEXT, 1.0f,
                      "B  WRITE A FRAME CAPTURE TO THE CARD");
    text_draw_centred(SCREEN_W / 2.0f, 320.0f, COL_TEXT, 1.0f,
                      "HOME  PAUSE     PLUS  QUIT");

    /*
     * SAID ON THE TITLE SCREEN, because it is the honest thing to say and
     * because this is a STARTER rather than a game. Somebody who boots it
     * expecting a finished stealth game should be told in the first five
     * seconds that it is one room and one guard, not discover it by finishing.
     */
    text_draw_centred(SCREEN_W / 2.0f, 380.0f, COL_DIM, 1.0f,
                      "A STARTER: ONE ROOM, ONE WATCHMAN, ONE WAY OUT");
    text_draw_centred(SCREEN_W / 2.0f, 420.0f, COL_LAMP_GLOW, 1.0f, "PRESS A");
}

void hud_draw_caught(void)
{
    text_draw_centred(SCREEN_W / 2.0f, 180.0f, COL_METER_CAUGHT, 3.0f, "SEEN");
    text_draw_centred(SCREEN_W / 2.0f, 250.0f, COL_TEXT, 1.0f,
                      "THE WATCHMAN HAD YOU IN THE LAMPLIGHT");
    text_draw_centred(SCREEN_W / 2.0f, 280.0f, COL_DIM, 1.0f,
                      "CROUCH, AND KEEP A CRATE BETWEEN YOU");
    text_draw_centred(SCREEN_W / 2.0f, 340.0f, COL_LAMP_GLOW, 1.0f,
                      "PRESS A TO TRY AGAIN");
}

void hud_draw_escaped(void)
{
    text_draw_centred(SCREEN_W / 2.0f, 180.0f, COL_METER_SAFE, 3.0f, "AWAY");
    text_draw_centred(SCREEN_W / 2.0f, 250.0f, COL_TEXT, 1.0f,
                      "ACROSS THE DEPOT AND OUT THE FAR SIDE");
    text_draw_centred(SCREEN_W / 2.0f, 340.0f, COL_LAMP_GLOW, 1.0f,
                      "PRESS A TO GO AGAIN");
}
