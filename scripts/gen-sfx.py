#!/usr/bin/env python3
"""Generate the baked-in audio for templates/common.

Writes two headers:

    templates/common/sfx_data.h     four short effects
    templates/common/music_data.h   one looping chiptune track per mood

Everything is synthesised here -- square, triangle, sine and noise -- so the
repo ships no third-party audio and there is no licence question.

Two constraints come straight from asndlib.h and are not negotiable:

  * "the buffer must be aligned and padded to 32 bytes!"  Every array is
    emitted with __attribute__((aligned(32))) and padded with silence up to
    a multiple of 32 bytes. A misaligned buffer does not fail loudly; it
    plays noise, or works in an emulator and not on hardware.

  * ASND resamples whatever you give it, and `pitch` is simply the source
    rate in Hz. So effects and music can use different rates: effects get a
    higher one because they are short, music a lower one because it is long
    and every kilobyte lands in the .dol.

Output is deterministic: same script, same bytes, every run. Regenerating
must never produce a spurious diff.

    python3 scripts/gen-sfx.py
"""

from __future__ import annotations

import argparse
import math
import random
from pathlib import Path

SFX_RATE = 22050   # short sounds; quality matters more than size
MUSIC_RATE = 8000  # long loops; size matters more than brilliance
ALIGN = 32

# ---------------------------------------------------------------- oscillators
#
# All return a float in -1.0 .. 1.0 for phase in 0.0 .. 1.0.


def saw(p: float) -> float:
    return 2.0 * (p - math.floor(p + 0.5))


def square(p: float, duty: float = 0.5) -> float:
    return 1.0 if (p % 1.0) < duty else -1.0


def triangle(p: float) -> float:
    return 2.0 * abs(saw(p)) - 1.0


def sine(p: float) -> float:
    return math.sin(2.0 * math.pi * p)


def make_noise(seed: int):
    """Deterministic noise, so the output never changes between runs."""
    rng = random.Random(seed)
    return lambda _p: rng.uniform(-1.0, 1.0)


# ---------------------------------------------------------------- synthesis


def render(rate: int, duration: float, freq_at, wave, amp_at) -> list[float]:
    """Sweep a single oscillator. freq_at/amp_at take t in 0..1."""
    n = int(rate * duration)
    out = []
    phase = 0.0
    for i in range(n):
        t = i / n if n else 0.0
        phase += freq_at(t) / rate
        out.append(wave(phase) * amp_at(t))
    return out


def decay(power: float = 1.0):
    return lambda t: (1.0 - t) ** power


def to_signed_bytes(samples: list[float]) -> bytes:
    """Float -1..1 to signed 8-bit, padded with silence to the 32-byte
    boundary asndlib requires."""
    out = bytearray()
    for s in samples:
        v = int(round(max(-1.0, min(1.0, s)) * 127.0))
        out.append(v & 0xFF)
    while len(out) % ALIGN != 0:
        out.append(0)  # signed 8-bit silence
    return bytes(out)


# ---------------------------------------------------------------- the effects


def sfx_shoot() -> bytes:
    """Square wave diving fast. The classic pew."""
    s = render(SFX_RATE, 0.12,
               freq_at=lambda t: 1200.0 - 900.0 * t,
               wave=lambda p: square(p, 0.5),
               amp_at=decay(2.0))
    return to_signed_bytes(s)


def sfx_hit() -> bytes:
    """Noise burst with a low square under it: a thud, not a beep."""
    noise = make_noise(1337)
    n = render(SFX_RATE, 0.15,
               freq_at=lambda t: 1.0, wave=noise, amp_at=decay(3.0))
    body = render(SFX_RATE, 0.15,
                  freq_at=lambda t: 180.0 - 80.0 * t,
                  wave=lambda p: square(p, 0.5),
                  amp_at=decay(2.0))
    return to_signed_bytes([0.6 * a + 0.5 * b for a, b in zip(n, body)])


def sfx_pickup() -> bytes:
    """Two rising triangle notes -- the universal 'you got it'."""
    first = render(SFX_RATE, 0.07, lambda t: 660.0, triangle, decay(1.0))
    second = render(SFX_RATE, 0.14, lambda t: 990.0, triangle, decay(1.5))
    return to_signed_bytes(first + second)


def sfx_game_over() -> bytes:
    """Four descending sine notes. Slow enough to feel like a verdict."""
    out: list[float] = []
    for freq in (440.0, 392.0, 330.0, 220.0):
        out += render(SFX_RATE, 0.16, lambda t, f=freq: f, sine, decay(1.2))
    return to_signed_bytes(out)


SFX = [
    ("SFX_SHOOT", "shoot", sfx_shoot),
    ("SFX_HIT", "hit", sfx_hit),
    ("SFX_PICKUP", "pickup", sfx_pickup),
    ("SFX_GAME_OVER", "game_over", sfx_game_over),
]

# ---------------------------------------------------------------- the music

# Semitone offsets from A4, so melodies read as note names rather than Hz.
A4 = 440.0
NOTE = {n: i for i, n in enumerate(
    ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"])}


def pitch(name: str, octave: int) -> float:
    semitones = NOTE[name] + 12 * (octave - 4) - NOTE["A"]
    return A4 * (2.0 ** (semitones / 12.0))


def rest() -> float:
    return 0.0


# Each mood: (bpm, lead pattern, bass pattern). A pattern is a list of
# (note-or-None, beats). Eight bars of 4/4 each.
MOODS = {
    "MUSIC_TITLE": dict(
        bpm=100,
        lead=[("E", 5, 1), ("B", 4, 1), ("C", 5, 1), ("D", 5, 1),
              ("E", 5, .5), ("D", 5, .5), ("C", 5, 1), ("B", 4, 2),
              ("A", 4, 1), ("A", 4, 1), ("C", 5, 1), ("E", 5, 1),
              ("D", 5, 1), ("C", 5, 1), ("B", 4, 3), (None, 0, 1)] * 2,
        bass=[("A", 2, 2), ("E", 2, 2), ("F", 2, 2), ("C", 3, 2),
              ("G", 2, 2), ("D", 3, 2), ("A", 2, 2), ("E", 2, 2)] * 2,
    ),
    "MUSIC_ACTION": dict(
        bpm=150,
        lead=[("A", 4, .5), ("A", 4, .5), ("C", 5, .5), ("A", 4, .5),
              ("D", 5, .5), ("A", 4, .5), ("E", 5, .5), ("A", 4, .5),
              ("G", 4, .5), ("G", 4, .5), ("B", 4, .5), ("G", 4, .5),
              ("C", 5, .5), ("G", 4, .5), ("D", 5, .5), ("G", 4, .5)] * 4,
        bass=[("A", 2, 1), ("A", 2, 1), ("G", 2, 1), ("G", 2, 1)] * 8,
    ),
    "MUSIC_TENSE": dict(
        bpm=84,
        lead=[("D", 5, 1.5), ("D#", 5, .5), ("D", 5, 1), ("A", 4, 1),
              ("A#", 4, 1.5), ("A", 4, .5), ("G", 4, 1), ("F", 4, 1)] * 4,
        bass=[("D", 2, 4), ("A#", 1, 4)] * 4,
    ),
}


def render_pattern(pattern, rate: int, bpm: float, wave, amp_scale: float,
                   gate: float = 0.85) -> list[float]:
    """Lay notes end to end. `gate` leaves a gap so repeated notes are
    audible as separate hits rather than one held tone."""
    out: list[float] = []
    for entry in pattern:
        name, octave, beats = entry
        samples = int(rate * beats * 60.0 / bpm)
        if name is None:
            out += [0.0] * samples
            continue
        freq = pitch(name, octave)
        sounding = int(samples * gate)
        for i in range(samples):
            if i >= sounding:
                out.append(0.0)
                continue
            t = i / max(1, sounding)
            env = min(1.0, (1.0 - t) * 1.4 + 0.15)  # slight decay, not a drone
            out.append(wave(freq * i / rate) * env * amp_scale)
    return out


def mood_notes(pattern, rate: int, bpm: float):
    """Flatten a pattern into (freq_hz, samples) pairs. 0 Hz means a rest.

    Integer hertz is plenty: C5 lands on 523 instead of 523.25, which is
    0.05 percent flat and inaudible, and it keeps a note to four bytes.
    """
    out = []
    for name, octave, beats in pattern:
        samples = int(rate * beats * 60.0 / bpm)
        freq = 0 if name is None else int(round(pitch(name, octave)))
        out.append((freq, samples))
    return out


def mood_total_samples(spec) -> int:
    lead = sum(s for _f, s in mood_notes(spec["lead"], MUSIC_RATE, spec["bpm"]))
    bass = sum(s for _f, s in mood_notes(spec["bass"], MUSIC_RATE, spec["bpm"]))
    n = max(lead, bass)
    return n + (-n % ALIGN)  # pad up to asndlib's 32-byte boundary


# ---------------------------------------------------------------- emitting C


def c_array(name: str, data: bytes) -> str:
    lines = [
        f"static const signed char {name}[{len(data)}] "
        f"__attribute__((aligned({ALIGN}))) = {{"
    ]
    for i in range(0, len(data), 16):
        chunk = data[i:i + 16]
        vals = ", ".join(f"{b - 256 if b > 127 else b:4d}" for b in chunk)
        lines.append(f"    {vals},")
    lines.append("};")
    return "\n".join(lines)


HEADER_NOTE = """/*
 * GENERATED by scripts/gen-sfx.py -- do not edit by hand.
 *
 * Regenerate with:  python3 scripts/gen-sfx.py
 *
 * Every array is 32-byte aligned and padded to a 32-byte multiple, because
 * asndlib.h says the buffer "must be aligned and padded to 32 bytes!" and a
 * buffer that is not does not fail loudly -- it plays noise, or works in an
 * emulator and not on hardware. test/test_sfx_data.c enforces both.
 */
"""


def write_sfx(root: Path) -> Path:
    parts = [HEADER_NOTE, "",
             "#ifndef RETROFORGE_SFX_DATA_H",
             "#define RETROFORGE_SFX_DATA_H", "",
             f"#define SFX_SAMPLE_RATE {SFX_RATE}", ""]
    for _enum, slug, fn in SFX:
        data = fn()
        secs = len(data) / SFX_RATE
        parts.append(f"/* {slug}: {len(data)} bytes, {secs:.3f}s "
                     f"at {SFX_RATE} Hz */")
        parts.append(c_array(f"SFX_{slug.upper()}_PCM", data))
        parts.append("")
    parts += ["#endif /* RETROFORGE_SFX_DATA_H */", ""]
    path = root / "templates/common/sfx_data.h"
    path.write_text("\n".join(parts))
    return path


def c_notes(name: str, notes) -> str:
    lines = [f"static const MusicNote {name}[{len(notes)}] = {{"]
    for i in range(0, len(notes), 6):
        chunk = notes[i:i + 6]
        lines.append("    " + " ".join(f"{{{f:5d},{s:6d}}}," for f, s in chunk))
    lines.append("};")
    return "\n".join(lines)


def write_music(root: Path) -> Path:
    """Emit note tables, not PCM.

    Rendering these three moods to baked arrays came to 458 KB of audio and
    a 2.9 MB source file -- unreasonable to commit and to carry in the .dol
    for a track a game may never play. The same music as note tables is
    about 3 KB; sound.c synthesises it into an aligned RAM buffer when a
    mood is first played. The effects stay as real PCM arrays: they are
    short, and 25 KB is a fair price for not synthesising at every trigger.
    """
    parts = [HEADER_NOTE, "",
             "#ifndef RETROFORGE_MUSIC_DATA_H",
             "#define RETROFORGE_MUSIC_DATA_H", "",
             f"#define MUSIC_SAMPLE_RATE {MUSIC_RATE}", "",
             "/* 0 Hz is a rest. Durations are in samples at the rate above. */",
             "typedef struct {",
             "    unsigned short freq_hz;",
             "    unsigned short samples;",
             "} MusicNote;", ""]
    for enum, spec in MOODS.items():
        lead = mood_notes(spec["lead"], MUSIC_RATE, spec["bpm"])
        bass = mood_notes(spec["bass"], MUSIC_RATE, spec["bpm"])
        total = mood_total_samples(spec)
        parts.append(f"/* {enum}: {spec['bpm']} bpm, {len(lead)} lead notes, "
                     f"{len(bass)} bass notes,")
        parts.append(f" * {total} samples = {total / MUSIC_RATE:.2f}s "
                     f"synthesised at runtime. */")
        parts.append(f"#define {enum}_SAMPLES {total}")
        parts.append(c_notes(f"{enum}_LEAD", lead))
        parts.append(c_notes(f"{enum}_BASS", bass))
        parts.append("")
    parts += ["#endif /* RETROFORGE_MUSIC_DATA_H */", ""]
    path = root / "templates/common/music_data.h"
    path.write_text("\n".join(parts))
    return path


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--root", type=Path,
                    default=Path(__file__).resolve().parent.parent)
    args = ap.parse_args()

    for path in (write_sfx(args.root), write_music(args.root)):
        kb = path.stat().st_size / 1024
        print(f"gen-sfx: {path.relative_to(args.root)}  ({kb:.0f} KB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
