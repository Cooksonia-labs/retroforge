#!/usr/bin/env python3
"""Compose and synthesise every sound in the game: the score, the weather and
the effects. Nothing is sampled -- it is all additive synthesis, filtered
noise and a convolution reverb made of decaying noise -- so every sound is
this repository's own work, with no licence to track.

    python3 tools/make_audio.py            # writes assets/audio/*.ogg
    python3 tools/make_audio.py --wav      # keep the .wav files too

Needs numpy and scipy (pip install numpy scipy) and ffmpeg with libvorbis.
The .ogg files it writes are committed, so playing or building the game
needs none of this; it is here so the sound can be remade or changed.

THE SCORE. One theme in D minor -- "slack water", four bars that rise and
settle and never quite resolve -- heard on piano over strings in the title
and story scenes, stripped to single notes for grief, and reduced to its
first interval as a low pulse under play.
"""
import argparse
import os
import subprocess
import sys

import numpy as np
from scipy import signal

SR = 44100
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "assets", "audio")
RNG = np.random.default_rng(20261206)


# ------------------------------------------------------------------ tools
def secs(t):
    return int(t * SR)


def midi(n):
    return 440.0 * 2 ** ((n - 69) / 12)


NOTE = {n: i for i, n in enumerate(["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"])}


def m(name):
    """'D4' -> MIDI number."""
    return 12 * (int(name[-1]) + 1) + NOTE[name[:-1]]


def env_adsr(n, a=0.01, d=0.1, s=0.7, r=0.3):
    t = np.arange(n) / SR
    total = n / SR
    e = np.ones(n) * s
    e[t < a] = t[t < a] / a
    dmask = (t >= a) & (t < a + d)
    e[dmask] = 1 - (1 - s) * (t[dmask] - a) / d
    rmask = t > total - r
    e[rmask] *= np.clip((total - t[rmask]) / r, 0, 1)
    return e


def lowpass(x, hz, order=2):
    b, a = signal.butter(order, hz / (SR / 2), "low")
    return signal.lfilter(b, a, x)


def highpass(x, hz, order=2):
    b, a = signal.butter(order, hz / (SR / 2), "high")
    return signal.lfilter(b, a, x)


def bandpass(x, lo, hi, order=2):
    b, a = signal.butter(order, [lo / (SR / 2), hi / (SR / 2)], "band")
    return signal.lfilter(b, a, x)


def pink(n):
    w = RNG.standard_normal(n)
    f = np.fft.rfft(w)
    k = np.arange(len(f))
    k[0] = 1
    return np.fft.irfft(f / np.sqrt(k), n)


_IR = {}


def reverb(x, seconds=2.8, wet=0.32, bright=4000):
    key = (seconds, bright)
    if key not in _IR:
        n = secs(seconds)
        t = np.arange(n) / SR
        ir = RNG.standard_normal((2, n)) * np.exp(-t * 6.9 / seconds)
        ir = np.stack([lowpass(c, bright) for c in ir])
        ir[:, : secs(0.012)] = 0
        _IR[key] = ir / np.sqrt((ir ** 2).sum(axis=1, keepdims=True))
    ir = _IR[key]
    if x.ndim == 1:
        x = np.stack([x, x])
    out = np.stack([signal.fftconvolve(x[c], ir[c])[: x.shape[1]] for c in range(2)])
    return x * (1 - wet) + out * wet * 3.0


def loop_fade(x, tail):
    """Make a loop seamless: fold the reverb tail back onto the start."""
    n = x.shape[-1] - tail
    y = x[..., :n].copy()
    y[..., :tail] += x[..., n:]
    return y


def norm(x, peak=0.89):
    return x / (np.max(np.abs(x)) + 1e-9) * peak


def write(name, x, keep_wav=False):
    os.makedirs(OUT, exist_ok=True)
    if x.ndim == 1:
        x = np.stack([x, x])
    pcm = (np.clip(x.T, -1, 1) * 32767).astype("<i2")
    wav = os.path.join(OUT, name + ".wav")
    import wave
    with wave.open(wav, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())
    ogg = os.path.join(OUT, name + ".ogg")
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", wav, "-c:a", "libvorbis", "-q:a", "4", ogg], check=True)
    if not keep_wav:
        os.remove(wav)
    print(f"{name}.ogg  {x.shape[1] / SR:5.1f} s")


# ------------------------------------------------------------------ instruments
def piano(freq, dur, vel=0.7):
    """A struck string: inharmonic partials that decay faster the higher they
    are, a felt-hammer thump, and a little detune between the strings."""
    n = secs(dur + 2.5)
    t = np.arange(n) / SR
    out = np.zeros(n)
    B = 0.0004
    for k in range(1, 14):
        f = freq * k * np.sqrt(1 + B * k * k)
        if f > 12000:
            break
        amp = vel * (1.0 / k ** 1.15) * (0.9 + 0.2 * RNG.random())
        decay = 0.9 + 0.55 * k + freq / 400
        for detune in (-0.6, 0.6):
            out += amp * 0.5 * np.sin(2 * np.pi * (f + detune) * t + RNG.random() * 6.28) * np.exp(-t * decay * 0.6)
    hammer = lowpass(RNG.standard_normal(secs(0.03)), 1800) * np.exp(-np.arange(secs(0.03)) / SR * 120) * 0.25 * vel
    out[: len(hammer)] += hammer
    release = np.ones(n)
    off = secs(dur)
    release[off:] = np.exp(-(np.arange(n - off)) / SR * 5)
    return out * release


def strings(freqs, dur, bright=1400, vib=4.8):
    """A bowed section: detuned saws, slow swell, gentle vibrato, filtered."""
    n = secs(dur)
    t = np.arange(n) / SR
    out = np.zeros(n)
    for f in freqs:
        for d in (-0.35, 0.0, 0.4):
            ph = 2 * np.pi * np.cumsum(f * (1 + d / 100) * (1 + 0.0025 * np.sin(2 * np.pi * vib * t + RNG.random() * 6))) / SR
            out += signal.sawtooth(ph) * 0.2
    out = lowpass(out, bright, 2)
    return out * env_adsr(n, a=min(1.6, dur * 0.3), d=0.5, s=0.85, r=min(1.8, dur * 0.35))


def sub_pulse(freq, n_beats, bpm, dur_each=0.5, level=0.6):
    beat = 60 / bpm
    n = secs(n_beats * beat)
    out = np.zeros(n)
    for i in range(n_beats):
        s0 = secs(i * beat)
        k = secs(dur_each)
        t = np.arange(k) / SR
        out[s0:s0 + k] += np.sin(2 * np.pi * freq * t) * np.exp(-t * 6) * level
    return out


def drum(freq=70, dur=0.6, level=0.9):
    n = secs(dur)
    t = np.arange(n) / SR
    f = freq * (1 + 1.6 * np.exp(-t * 28))
    body = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 7)
    click = lowpass(RNG.standard_normal(n), 3000) * np.exp(-t * 60) * 0.3
    return (body + click) * level


def place(buf, x, at):
    s0 = max(0, secs(at))
    e = min(len(buf), s0 + len(x))
    if e > s0:
        buf[s0:e] += x[: e - s0]


# ------------------------------------------------------------------ the theme
BPM = 66
BEAT = 60 / BPM
# The theme, in beats: (note, start beat, length in beats)
THEME = [("A4", 0, 1.5), ("D5", 1.5, 0.5), ("E5", 2, 1), ("F5", 3, 3), ("E5", 6, 1), ("D5", 7, 1),
         ("C5", 8, 1.5), ("D5", 9.5, 0.5), ("A4", 10, 2), ("F4", 12, 1), ("G4", 13, 1), ("A4", 14, 2),
         ("Bb4", 16, 1.5), ("A4", 17.5, 0.5), ("G4", 18, 1), ("F4", 19, 2), ("E4", 21, 1),
         ("F4", 22, 1), ("E4", 23, 1), ("D4", 24, 4), ("A4", 28, 4)]
CHORDS = [(["D3", "A3", "F4"], 0, 4), (["Bb2", "F3", "D4"], 4, 4), (["F2", "C3", "A3"], 8, 4), (["C3", "G3", "E4"], 12, 4),
          (["G2", "D3", "Bb3"], 16, 4), (["Bb2", "F3", "D4"], 20, 4), (["D3", "A3", "F4"], 24, 4), (["A2", "E3", "C#4"], 28, 4)]


def theme(sparse=False, beats=32):
    n = secs(beats * BEAT + 3.0)
    left = np.zeros(n)
    pad = np.zeros(n)
    for notes, b, length in CHORDS:
        if b >= beats:
            continue
        place(pad, strings([midi(m(x)) for x in notes], length * BEAT + 0.6, bright=900 if sparse else 1500), b * BEAT)
        if not sparse:
            # left hand: the chord's root, then a broken fifth
            place(left, piano(midi(m(notes[0]) - 12), BEAT * 2, 0.45), b * BEAT)
            place(left, piano(midi(m(notes[1])), BEAT * 1.5, 0.3), (b + 2) * BEAT)
    right = np.zeros(n)
    for note, b, length in THEME:
        if b >= beats or (sparse and b % 4 not in (0, 3)):
            continue
        vel = 0.62 if not sparse else 0.5
        place(right, piano(midi(m(note)), length * BEAT, vel + 0.08 * RNG.random()), b * BEAT + RNG.normal(0, 0.008))
    mix = right * 0.9 + left * 0.7 + pad * (0.55 if not sparse else 0.4)
    return mix


def music_theme():
    a = theme()
    b = theme()
    x = np.concatenate([a[: secs(32 * BEAT)], b])
    x = reverb(x, 3.2, 0.35)
    return norm(loop_fade(x, secs(3.0)), 0.8)


def music_grief():
    x = theme(sparse=True)
    x = np.concatenate([x[: secs(32 * BEAT)], x])
    x = reverb(lowpass(x, 3500), 4.0, 0.45)
    return norm(loop_fade(x, secs(3.0)), 0.7)


def music_calm():
    n_bars = 8
    n = secs(n_bars * 4 * BEAT + 3.0)
    x = np.zeros(n)
    for i, (notes, b, length) in enumerate(CHORDS[:n_bars]):
        place(x, strings([midi(m(q)) for q in notes], length * BEAT + 0.8, bright=800), b * BEAT)
    x = reverb(x, 3.0, 0.4)
    return norm(loop_fade(x, secs(3.0)), 0.6)


def music_tension():
    """Under play: a low D drone, the theme's first interval (A to D) as a
    slow pulse, and high glass harmonics that come and go."""
    beats = 48
    n = secs(beats * (60 / 60) + 3.0)
    t = np.arange(n) / SR
    drone = sum(np.sin(2 * np.pi * f * t + RNG.random() * 6) * a for f, a in [(midi(m("D2")), 0.5), (midi(m("A2")), 0.25), (midi(m("D3")), 0.15)])
    drone *= 0.6 + 0.4 * np.sin(2 * np.pi * t / 16.0) ** 2
    pulse = np.zeros(n)
    for i in range(0, beats, 4):
        place(pulse, piano(midi(m("A2")), 1.0, 0.35), i * 1.0)
        place(pulse, piano(midi(m("D2")), 2.0, 0.4), i * 1.0 + 1.5)
    glass = np.zeros(n)
    for i in range(6):
        f = midi(m(["A5", "D6", "F6", "E6", "C6", "D6"][i]))
        k = secs(6.0)
        tt = np.arange(k) / SR
        g = np.sin(2 * np.pi * f * tt) * np.sin(np.pi * tt / 6.0) ** 2 * 0.06
        place(glass, g, i * 8.0 + 2.0)
    x = drone * 0.5 + pulse * 0.6 + glass
    x = reverb(lowpass(x, 5000), 3.0, 0.35)
    return norm(loop_fade(x, secs(3.0)), 0.55)


def music_alert():
    bpm = 116
    beat = 60 / bpm
    bars = 8
    n = secs(bars * 4 * beat + 2.0)
    x = np.zeros(n)
    for b in range(bars * 4):
        place(x, drum(62, 0.5, 0.9 if b % 4 == 0 else 0.55), b * beat)
        if b % 2 == 1:
            place(x, drum(110, 0.3, 0.35), b * beat + beat * 0.5)
    ost = ["D3", "D3", "F3", "D3", "E3", "D3", "A2", "C3"]
    for i in range(bars * 8):
        note = ost[i % len(ost)]
        place(x, strings([midi(m(note))], beat * 0.45, bright=2200, vib=0) * 1.2, i * beat * 0.5)
    for bar in range(0, bars, 2):
        place(x, strings([midi(m("D2")), midi(m("A2"))], beat * 8, bright=600) * 0.8, bar * 4 * beat)
    x = reverb(x, 1.8, 0.22)
    return norm(loop_fade(x, secs(2.0)), 0.8)


def music_fail():
    n = secs(6.0)
    x = np.zeros(n)
    place(x, strings([midi(m("D2")), midi(m("Ab2")), midi(m("D3"))], 5.0, bright=700) * 1.2, 0.0)
    place(x, drum(48, 2.5, 1.0), 0.0)
    place(x, piano(midi(m("Ab3")), 3.0, 0.5), 0.4)
    return norm(reverb(x, 3.5, 0.4), 0.85)


# ------------------------------------------------------------------ the weather
def rain(seconds=24.0, heavy=False):
    n = secs(seconds)
    hiss = bandpass(pink(n), 900, 9000) * (0.5 if not heavy else 0.75)
    roar = lowpass(pink(n), 500) * (0.25 if not heavy else 0.5)
    drops = np.zeros(n)
    for _ in range(int(seconds * (90 if not heavy else 160))):
        at = RNG.integers(0, n - secs(0.05))
        k = secs(RNG.uniform(0.008, 0.03))
        f = RNG.uniform(1800, 5200)
        tt = np.arange(k) / SR
        drops[at:at + k] += np.sin(2 * np.pi * f * tt) * np.exp(-tt * 300) * RNG.uniform(0.05, 0.25)
    x = np.stack([hiss + roar + drops, np.roll(hiss, secs(0.21)) + roar + np.roll(drops, secs(0.37))])
    if heavy:
        t = np.arange(n) / SR
        wind = lowpass(pink(n), 380) * (0.5 + 0.5 * np.sin(2 * np.pi * t / 9.0 + 1) ** 2) * 1.2
        x += np.stack([wind, np.roll(wind, secs(0.5))])
        for at in (5.0, 17.0):
            k = secs(5.0)
            tt = np.arange(k) / SR
            th = lowpass(RNG.standard_normal(k), 160) * np.exp(-tt * 0.9) * (1 - np.exp(-tt * 12)) * 4.0
            x[:, secs(at):secs(at) + k] += th
    # crossfade the ends so it loops
    f = secs(1.0)
    ramp = np.linspace(0, 1, f)
    x[:, :f] = x[:, :f] * ramp + x[:, -f:] * (1 - ramp)
    return norm(x[:, :-f], 0.6)


def harbour(seconds=30.0):
    """A dry night: distant traffic hum, water against the quay, a ship's horn."""
    n = secs(seconds)
    t = np.arange(n) / SR
    hum = lowpass(pink(n), 220) * 0.5
    lap = bandpass(pink(n), 200, 1200) * (0.3 + 0.3 * np.sin(2 * np.pi * t / 3.7) ** 2)
    x = hum + lap
    k = secs(4.5)
    tt = np.arange(k) / SR
    horn = sum(np.sin(2 * np.pi * f * tt) / i for i, f in enumerate([92, 184, 276, 368], 1))
    horn *= env_adsr(k, a=0.4, d=0.3, s=0.8, r=1.5) * 0.25
    x[secs(11):secs(11) + k] += lowpass(horn, 900)
    f = secs(1.0)
    ramp = np.linspace(0, 1, f)
    x[:f] = x[:f] * ramp + x[-f:] * (1 - ramp)
    return norm(reverb(x[:-f], 3.0, 0.4), 0.45)


def town(seconds=30.0):
    """A southern old town at night: crickets, a distant guitar figure from a
    café, voices too far off to understand, a dog, a moped going by."""
    n = secs(seconds)
    t = np.arange(n) / SR
    air = lowpass(pink(n), 300) * 0.15
    crickets = np.zeros(n)
    for f, rate, ph in ((4300, 3.1, 0.0), (4700, 2.7, 1.3), (3900, 3.6, 2.1)):
        chirp = np.sin(2 * np.pi * f * t) * (np.sin(2 * np.pi * 28 * t) > 0.2)
        gate = (np.sin(2 * np.pi * rate * t / 4 + ph) > 0.55).astype(float)
        crickets += lowpass(chirp * gate, 7000) * 0.05
    murmur = bandpass(pink(n), 250, 1400) * (0.12 + 0.08 * np.sin(2 * np.pi * t / 7.0) ** 2)
    x = air + crickets + murmur
    guitar = np.zeros(n)
    scale = [64, 67, 69, 71, 72, 71, 69, 67]
    for k in range(int(seconds / 0.42)):
        if RNG.random() < 0.7:
            place(guitar, piano(midi(scale[k % 8] - 12), 0.9, 0.35), k * 0.42 + RNG.normal(0, 0.01))
    x += lowpass(guitar, 1800) * 0.25
    k = secs(3.0)
    tt = np.arange(k) / SR
    moped = np.sin(2 * np.pi * (110 + 40 * np.sin(tt * 2.0)) * tt) * np.exp(-((tt - 1.5) ** 2) * 1.6) * 0.15
    x[secs(16):secs(16) + k] += lowpass(moped, 1200)
    f = secs(1.0)
    ramp = np.linspace(0, 1, f)
    x[:f] = x[:f] * ramp + x[-f:] * (1 - ramp)
    return norm(reverb(x[:-f], 2.0, 0.25), 0.45)


def sea(seconds=30.0):
    """A ship in a gale: wind in the rigging, waves slamming the hull, the
    engine's low drone, steel groaning as she rolls."""
    n = secs(seconds)
    t = np.arange(n) / SR
    wind = bandpass(pink(n), 300, 2500) * (0.4 + 0.4 * np.sin(2 * np.pi * t / 5.3) ** 2)
    howl = bandpass(pink(n), 700, 900) * (0.2 + 0.3 * np.sin(2 * np.pi * t / 8.1 + 2) ** 2)
    engine = sum(np.sin(2 * np.pi * f * t) / i for i, f in enumerate([38, 76, 114], 1)) * 0.12
    x = wind + howl + engine
    for at in np.arange(1.5, seconds - 3, 4.2):
        k = secs(2.5)
        tt = np.arange(k) / SR
        slam = lowpass(RNG.standard_normal(k), 300) * np.exp(-tt * 2.2) * (1 - np.exp(-tt * 40)) * 1.6
        x[secs(at):secs(at) + k] += slam
    for at in (7.0, 21.0):
        k = secs(2.0)
        tt = np.arange(k) / SR
        groan = np.sin(2 * np.pi * (60 + 25 * tt) * tt) * np.exp(-((tt - 1.0) ** 2) * 3) * 0.3
        x[secs(at):secs(at) + k] += lowpass(groan, 500)
    f = secs(1.0)
    ramp = np.linspace(0, 1, f)
    x[:f] = x[:f] * ramp + x[-f:] * (1 - ramp)
    return norm(x[:-f], 0.55)


def mountain(seconds=30.0):
    """A high pass at night in the snow: wind over rock, a far-off diesel
    idling, a signal relay clicking."""
    n = secs(seconds)
    t = np.arange(n) / SR
    wind = lowpass(pink(n), 900) * (0.3 + 0.5 * np.sin(2 * np.pi * t / 11.0) ** 2)
    whistle = bandpass(pink(n), 1100, 1300) * 0.25 * (np.sin(2 * np.pi * t / 6.0) ** 4)
    diesel = sum(np.sin(2 * np.pi * f * t) / i for i, f in enumerate([31, 62, 93, 124], 1)) * 0.08 * (1 + 0.2 * np.sin(2 * np.pi * 9 * t))
    x = wind + whistle + diesel
    for at in np.arange(2.0, seconds, 3.0):
        k = secs(0.03)
        x[secs(at):secs(at) + k] += highpass(RNG.standard_normal(k), 2000) * 0.2
    f = secs(1.0)
    ramp = np.linspace(0, 1, f)
    x[:f] = x[:f] * ramp + x[-f:] * (1 - ramp)
    return norm(reverb(x[:-f], 2.5, 0.3), 0.5)


def music_abroad():
    """The theme carried south: the same melody, plucked and warm, over a
    slow guitar-like ostinato."""
    a = theme(sparse=True)
    n = len(a)
    pluck = np.zeros(n)
    for k in range(int(n / SR / (BEAT / 2))):
        notes = [50, 57, 62, 57]
        place(pluck, piano(midi(notes[k % 4]), BEAT, 0.28), k * BEAT / 2)
    x = lowpass(a, 4200) * 0.8 + lowpass(pluck, 2200) * 0.6
    x = np.concatenate([x[: secs(32 * BEAT)], x])
    return norm(loop_fade(reverb(x, 2.6, 0.3), secs(3.0)), 0.7)


def music_chase():
    """Running: a fast low pulse, a snare-like tick, the alarm's two notes."""
    bpm = 150
    beat = 60.0 / bpm
    bars = 16
    n = secs(bars * 4 * beat + 2.0)
    x = np.zeros(n)
    for b in range(bars * 4):
        place(x, drum(55, 0.35, 0.9 if b % 4 == 0 else 0.55), b * beat)
        k = secs(0.06)
        tick = highpass(RNG.standard_normal(k), 3000) * np.exp(-np.arange(k) / SR * 60) * 0.25
        place(x, tick, b * beat + beat / 2)
    for b in range(0, bars * 4, 8):
        place(x, strings([midi(50), midi(57)], beat * 4, bright=2200) * 0.8, b * beat)
        place(x, strings([midi(51), midi(58)], beat * 4, bright=2400) * 0.8, (b + 4) * beat)
    return norm(loop_fade(x, secs(1.5)), 0.75)


# ------------------------------------------------------------------ effects
def sfx_shot():
    """A handgun outdoors: a hard crack and a short slap back."""
    k = secs(1.2)
    tt = np.arange(k) / SR
    crack = RNG.standard_normal(k) * np.exp(-tt * 55) * 1.0
    body = lowpass(RNG.standard_normal(k), 900) * np.exp(-tt * 14) * 0.8
    x = crack + body
    x += np.roll(lowpass(x, 1500), secs(0.09)) * 0.35
    return norm(x, 0.95)


def sfx_alarm():
    n = secs(2.4)
    t = np.arange(n) / SR
    f = np.where((t * 2.5).astype(int) % 2 == 0, 680.0, 520.0)
    x = signal.square(2 * np.pi * np.cumsum(f) / SR) * 0.3
    x = bandpass(x, 300, 3000) * env_adsr(n, 0.01, 0.1, 0.9, 0.3)
    return norm(reverb(x, 1.6, 0.3), 0.7)


def sfx_objective():
    n = secs(2.2)
    x = np.zeros(n)
    for i, note in enumerate(["D5", "A5"]):
        place(x, piano(midi(m(note)), 1.0, 0.5), i * 0.12)
    return norm(reverb(x[:n], 2.0, 0.35), 0.6)


def sfx_takedown():
    n = secs(0.7)
    t = np.arange(n) / SR
    thud = np.sin(2 * np.pi * np.cumsum(90 * (1 + np.exp(-t * 30))) / SR) * np.exp(-t * 14)
    cloth = bandpass(RNG.standard_normal(n), 300, 2500) * np.exp(-t * 18) * 0.4
    return norm(thud + cloth, 0.8)


def sfx_lock():
    n = secs(0.6)
    x = np.zeros(n)
    for at, f in [(0.0, 4200), (0.18, 3600), (0.34, 2600)]:
        k = secs(0.04)
        tt = np.arange(k) / SR
        place(x, (np.sin(2 * np.pi * f * tt) + bandpass(RNG.standard_normal(k), 2000, 8000) * 0.5) * np.exp(-tt * 150), at)
    return norm(x, 0.6)


def sfx_pellet():
    n = secs(0.35)
    t = np.arange(n) / SR
    return norm(highpass(RNG.standard_normal(n), 1500) * np.exp(-t * 30) * 0.8 + np.sin(2 * np.pi * 180 * t) * np.exp(-t * 40) * 0.3, 0.6)


def sfx_glass():
    n = secs(1.6)
    x = np.zeros(n)
    for i in range(26):
        at = RNG.uniform(0, 0.35)
        k = secs(RNG.uniform(0.05, 0.5))
        tt = np.arange(k) / SR
        f = RNG.uniform(2500, 9000)
        place(x, np.sin(2 * np.pi * f * tt) * np.exp(-tt * RNG.uniform(10, 40)) * RNG.uniform(0.1, 0.4), at)
    t = np.arange(n) / SR
    x += highpass(RNG.standard_normal(n), 3000) * np.exp(-t * 18) * 0.5
    return norm(reverb(x, 1.2, 0.25), 0.7)


def sfx_clatter():
    n = secs(1.2)
    x = np.zeros(n)
    for hit, at in enumerate([0.0, 0.16, 0.27, 0.36, 0.43]):
        k = secs(0.5)
        tt = np.arange(k) / SR
        tone = sum(np.sin(2 * np.pi * f * tt) for f in [620, 1530, 2810, 4170]) * np.exp(-tt * 14) * (0.8 ** hit)
        place(x, tone * 0.25, at)
    return norm(reverb(x, 1.0, 0.2), 0.7)


def sfx_nv():
    n = secs(0.9)
    t = np.arange(n) / SR
    f = 3000 + 5000 * (t / t[-1])
    x = np.sin(2 * np.pi * np.cumsum(f) / SR) * 0.08 * env_adsr(n, 0.05, 0.2, 0.6, 0.3)
    return norm(x + highpass(RNG.standard_normal(n), 6000) * 0.02, 0.35)


def sfx_step(surface="concrete"):
    n = secs(0.18)
    t = np.arange(n) / SR
    body = lowpass(RNG.standard_normal(n), 900 if surface == "concrete" else 600) * np.exp(-t * 45)
    grit = bandpass(RNG.standard_normal(n), 2000, 7000) * np.exp(-t * 70) * (0.25 if surface == "concrete" else 0.6)
    return norm(body + grit, 0.5)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--wav", action="store_true")
    args = ap.parse_args()
    jobs = {
        "music_theme": music_theme, "music_grief": music_grief, "music_calm": music_calm,
        "music_tension": music_tension, "music_alert": music_alert, "music_fail": music_fail,
        "amb_rain": lambda: rain(24.0, False), "amb_storm": lambda: rain(24.0, True), "amb_harbour": harbour,
        "sfx_alarm": sfx_alarm, "sfx_objective": sfx_objective, "sfx_takedown": sfx_takedown,
        "sfx_lock": sfx_lock, "sfx_pellet": sfx_pellet, "sfx_glass": sfx_glass, "sfx_clatter": sfx_clatter,
        "sfx_nv": sfx_nv, "sfx_step": lambda: sfx_step("concrete"), "sfx_step_wet": lambda: sfx_step("wet"),
        "amb_town": town, "amb_sea": sea, "amb_mountain": mountain,
        "music_abroad": music_abroad, "music_chase": music_chase, "sfx_shot": sfx_shot,
    }
    for name, make in jobs.items():
        write(name, make(), args.wav)
    return 0


if __name__ == "__main__":
    sys.exit(main())
