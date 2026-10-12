#include "sound.h"

#include <malloc.h>
#include <stddef.h>
#include <string.h>

#include <asndlib.h>

#include "music_data.h"
#include "sfx_data.h"

/* asndlib.h: "the buffer must be aligned and padded to 32 bytes!" */
#define AUDIO_ALIGN 32

/* Music owns one voice for its whole life so a long loop is never stolen by
 * an effect. Effects take whatever is free above it. */
#define MUSIC_VOICE 0
#define FIRST_SFX_VOICE 1

static bool initialised = false;
static int sfx_volume = 200;
static int music_volume = 140;

/* Synthesised on demand and kept, so re-entering a state does not pay for
 * the same track twice. */
static signed char *music_buffer[MUSIC_COUNT];
static int music_length[MUSIC_COUNT];
static int music_current = -1;

typedef struct {
    const signed char *pcm;
    int length;
} SfxClip;

static const SfxClip SFX_TABLE[SFX_COUNT] = {
    [SFX_SHOOT] = {SFX_SHOOT_PCM, (int) sizeof(SFX_SHOOT_PCM)},
    [SFX_HIT] = {SFX_HIT_PCM, (int) sizeof(SFX_HIT_PCM)},
    [SFX_PICKUP] = {SFX_PICKUP_PCM, (int) sizeof(SFX_PICKUP_PCM)},
    [SFX_GAME_OVER] = {SFX_GAME_OVER_PCM, (int) sizeof(SFX_GAME_OVER_PCM)},
};

typedef struct {
    const MusicNote *lead;
    int lead_count;
    const MusicNote *bass;
    int bass_count;
    int samples;
} MusicTrack;

static const MusicTrack MUSIC_TABLE[MUSIC_COUNT] = {
    [MUSIC_TITLE] = {MUSIC_TITLE_LEAD,
                     (int) (sizeof(MUSIC_TITLE_LEAD) / sizeof(MusicNote)),
                     MUSIC_TITLE_BASS,
                     (int) (sizeof(MUSIC_TITLE_BASS) / sizeof(MusicNote)),
                     MUSIC_TITLE_SAMPLES},
    [MUSIC_ACTION] = {MUSIC_ACTION_LEAD,
                      (int) (sizeof(MUSIC_ACTION_LEAD) / sizeof(MusicNote)),
                      MUSIC_ACTION_BASS,
                      (int) (sizeof(MUSIC_ACTION_BASS) / sizeof(MusicNote)),
                      MUSIC_ACTION_SAMPLES},
    [MUSIC_TENSE] = {MUSIC_TENSE_LEAD,
                     (int) (sizeof(MUSIC_TENSE_LEAD) / sizeof(MusicNote)),
                     MUSIC_TENSE_BASS,
                     (int) (sizeof(MUSIC_TENSE_BASS) / sizeof(MusicNote)),
                     MUSIC_TENSE_SAMPLES},
};

bool sound_init(void)
{
    if (initialised) {
        return true;
    }

    ASND_Init();

    /* asndlib.h, line 209: "The sound starts paused when ASND_Init() is
     * called." Miss this and everything below works perfectly in silence,
     * with no error to explain it. */
    ASND_Pause(0);

    initialised = true;
    return true;
}

void sound_shutdown(void)
{
    if (!initialised) {
        return;
    }

    music_stop();
    for (int i = 0; i < MUSIC_COUNT; i++) {
        free(music_buffer[i]);
        music_buffer[i] = NULL;
        music_length[i] = 0;
    }

    ASND_End();
    initialised = false;
}

void sound_play(SfxId id)
{
    if (!initialised || id < 0 || id >= SFX_COUNT) {
        return;
    }

    const SfxClip *clip = &SFX_TABLE[id];
    const s32 voice = ASND_GetFirstUnusedVoice();

    /* Every voice busy just means a very noisy moment; dropping the sound
     * is better than cutting one already playing. */
    if (voice < FIRST_SFX_VOICE) {
        return;
    }

    ASND_SetVoice(voice, VOICE_MONO_8BIT, SFX_SAMPLE_RATE, 0,
                  (void *) clip->pcm, clip->length, sfx_volume, sfx_volume,
                  NULL);
}

/*
 * Square and triangle, the two voices a chiptune is made of. Phase is kept
 * in samples-per-cycle rather than floats so this stays cheap: the Wii has
 * an FPU, but there is no reason to spend it here.
 */
static int square_at(int freq_hz, int sample)
{
    if (freq_hz <= 0) {
        return 0;
    }
    const int period = MUSIC_SAMPLE_RATE / freq_hz;
    if (period <= 1) {
        return 0;
    }
    /* 25% duty: thinner and more "lead" than a square half-and-half. */
    return ((sample % period) < (period / 4)) ? 1 : -1;
}

static int triangle_at(int freq_hz, int sample)
{
    if (freq_hz <= 0) {
        return 0;
    }
    const int period = MUSIC_SAMPLE_RATE / freq_hz;
    if (period <= 1) {
        return 0;
    }
    const int half = period / 2;
    const int pos = sample % period;
    /* Rise over the first half, fall over the second: -64..+64. */
    return (pos < half) ? (-64 + (128 * pos) / half)
                        : (64 - (128 * (pos - half)) / (period - half));
}

/* Lays one part down over the buffer, note after note. */
static void render_part(signed char *out, int total, const MusicNote *notes,
                        int count, bool is_lead)
{
    int cursor = 0;

    for (int n = 0; n < count && cursor < total; n++) {
        const int freq = notes[n].freq_hz;
        const int length = notes[n].samples;
        /* A gap at the tail so repeated notes are separate hits rather
         * than one held tone. */
        const int sounding = (length * 85) / 100;

        for (int i = 0; i < length && cursor < total; i++, cursor++) {
            if (freq == 0 || i >= sounding) {
                continue;
            }

            /* Fade across the note so it reads as plucked, not droning. */
            const int env = 100 - (60 * i) / (sounding > 0 ? sounding : 1);
            int v;

            if (is_lead) {
                v = (square_at(freq, i) * 46 * env) / 100;
            } else {
                v = (triangle_at(freq, i) * 86 * env) / 6400;
            }

            int mixed = out[cursor] + v;
            if (mixed > 127) {
                mixed = 127;
            }
            if (mixed < -127) {
                mixed = -127;
            }
            out[cursor] = (signed char) mixed;
        }
    }
}

static signed char *synthesise(MusicMood mood)
{
    const MusicTrack *track = &MUSIC_TABLE[mood];

    /* memalign, not malloc: asndlib requires a 32-byte aligned buffer, and
     * the generator already padded the length to match. */
    signed char *buf = memalign(AUDIO_ALIGN, (size_t) track->samples);
    if (buf == NULL) {
        return NULL;
    }
    memset(buf, 0, (size_t) track->samples);

    render_part(buf, track->samples, track->bass, track->bass_count, false);
    render_part(buf, track->samples, track->lead, track->lead_count, true);

    music_length[mood] = track->samples;
    return buf;
}

void music_play(MusicMood mood)
{
    if (!initialised || mood < 0 || mood >= MUSIC_COUNT) {
        return;
    }
    if (music_current == (int) mood) {
        return; /* already playing; do not restart the loop */
    }

    if (music_buffer[mood] == NULL) {
        music_buffer[mood] = synthesise(mood);
        if (music_buffer[mood] == NULL) {
            return;
        }
    }

    ASND_StopVoice(MUSIC_VOICE);
    ASND_SetInfiniteVoice(MUSIC_VOICE, VOICE_MONO_8BIT, MUSIC_SAMPLE_RATE, 0,
                          music_buffer[mood], music_length[mood], music_volume,
                          music_volume);
    music_current = (int) mood;
}

void music_stop(void)
{
    if (!initialised) {
        return;
    }
    ASND_StopVoice(MUSIC_VOICE);
    music_current = -1;
}

static int clamp_volume(int v)
{
    return v < 0 ? 0 : (v > 255 ? 255 : v);
}

void sound_set_sfx_volume(int volume)
{
    sfx_volume = clamp_volume(volume);
}

void sound_set_music_volume(int volume)
{
    music_volume = clamp_volume(volume);
    if (initialised && music_current >= 0) {
        ASND_ChangeVolumeVoice(MUSIC_VOICE, music_volume, music_volume);
    }
}
