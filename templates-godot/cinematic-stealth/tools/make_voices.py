#!/usr/bin/env python3
"""Every spoken line of a story, voiced -- with Qwen3-TTS (Apache-2.0), on the
machine you run it on. Nothing is sent anywhere.

    python3 tools/make_voices.py --plan              # what will be voiced; no model needed
    python3 tools/make_voices.py                     # voice everything that is missing
    python3 tools/make_voices.py --only "Iris Okafor"
    python3 tools/make_voices.py --check             # is every line voiced? (exit 1 if not)
    python3 tools/make_voices.py --fake              # placeholder audio, to test the game's wiring

HOW A CHARACTER KEEPS ONE VOICE
Qwen3-TTS can DESIGN a voice from a description ("a man in his forties, low,
tired...") and can CLONE a voice from a few seconds of audio. Designing every
line would drift: the same description gives a slightly different man each
time. So, per character:

  1. design a NEUTRAL reference clip from the character's "voice" description;
  2. design one reference per MOOD the story needs (sad, angry, afraid, warm,
     whisper, shout), several takes each, and keep the take whose speaker
     embedding is closest to the neutral one -- same man, different state;
  3. CLONE every line from the reference of its mood.

Every generated line is then CHECKED, and regenerated (up to --tries times)
when it fails:
  - words: Whisper transcribes it; the word error rate against the script
    must be under --max-wer (a garbled or truncated line fails);
  - voice: its speaker embedding must stay within --min-sim of the neutral
    reference (a line that turned into someone else fails);
  - length: no line may run past 2.2x its reading time (a stuck model fails).
Lines that never pass are listed in assets/voice/REVIEW.md for a human ear.

WHAT THE GAME GETS
  assets/voice/<key>.ogg        one file per (speaker, line)
  assets/voice/manifest.json    {"lines": {key: {"path", "seconds", "env", "rate", "who", "text"}}}
where key = sha1(who + "|" + text)[:16] -- the same key cutscene.gd computes --
and "env" is the line's loudness 30 times a second (0..1), which moves the
speaker's jaw. Radio lines are recorded clean; the game puts them through a
handset filter.

REQUIREMENTS (installed on demand by --setup):
  pip install -U qwen-tts soundfile numpy openai-whisper speechbrain
Models download from Hugging Face on first use (~10 GB in all):
  Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign, Qwen/Qwen3-TTS-12Hz-1.7B-Base (or 0.6B),
  speechbrain/spkrec-ecapa-voxceleb, Whisper "small.en".
Apple Silicon: runs on "mps" with float32 (bfloat16 is not dependable there);
a 16 GB Mac should use --small (the 0.6B clone model). Expect roughly real
time on an M-series GPU: a five-hour game's dialogue is a few hours to voice.
"""
import argparse
import hashlib
import json
import math
import os
import re
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
OUT = os.path.join(ROOT, "assets", "voice")
RATE = 30.0                      # envelope samples a second (cutscene.gd reads "rate")
MOODS = ["neutral", "sad", "angry", "afraid", "warm", "whisper", "shout"]

# How each mood is asked for, appended to the character's own description.
MOOD_DIRECTION = {
    "neutral": "speaking naturally, conversational, close to the microphone",
    "sad": "grieving, voice heavy and quiet, close to tears, slow",
    "angry": "angry, controlled and hard, clipped words",
    "afraid": "frightened, breathless, fast and tight",
    "warm": "warm and fond, a smile in the voice, relaxed",
    "whisper": "whispering urgently, very quiet, breathy",
    "shout": "shouting across a distance, strained, urgent",
}
# A sentence each reference clip says (its own transcript, which cloning needs).
REFERENCE_LINE = {
    "neutral": "I walked down to the harbour this morning, and the tide was already on the turn.",
    "sad": "I keep thinking she'll call. I keep thinking the phone will ring and it'll be her.",
    "angry": "Don't you dare tell me what it cost. I know exactly what it cost.",
    "afraid": "Someone's on the stairs. I can hear them. Please, just pick up.",
    "warm": "You always say that, and you're always late, and I always forgive you.",
    "whisper": "Stay low. Two of them by the gate. Wait for my signal.",
    "shout": "Get down! Get away from the edge, now!",
}
# Barks the guards shout during play (guard.gd); voiced by a small pool.
GUARD_BARKS = [
    "Hm? Who's there?", "Man down! Raise the alarm!", "What was that?!", "...?",
    "Lights went out over there.", "Lost him. Search the area.", "There! Contact!",
    "Must have been nothing.", "I'm hit! He's armed!",
]
GUARD_POOL = {
    "Guard 1": "A man in his thirties, gruff, a flat working-class accent, bored security guard",
    "Guard 2": "A heavy-set man in his fifties, deep and gravelly voice, slow",
    "Guard 3": "A young man in his twenties, nervous edge, quick and higher voice",
    "Guard 4": "A woman in her thirties, firm and alert, low-pitched, a security officer",
}


def key(who, text):
    return hashlib.sha1((who + "|" + text).encode("utf-8")).hexdigest()[:16]


# ------------------------------------------------------------------ the script
def mood_of(beat):
    """The same reading of a beat's action as cutscene.gd's mood_of, plus the
    two delivery moods only a voice has."""
    if beat.get("mood"):
        return beat["mood"] if beat["mood"] in MOODS else "neutral"
    do = beat.get("do", "")
    if do in ("grieve", "talk_sad", "listen_sad", "phone"):
        return "sad"
    if do in ("nervous", "talk_nervous", "afraid"):
        return "afraid"
    if do in ("talk_angry", "listen_angry", "deny"):
        return "angry"
    if do in ("laugh", "warm"):
        return "warm"
    if do in ("crouch",) and beat.get("radio"):
        return "whisper"
    return "neutral"


def _scenes_lines(scenes, where, out):
    for si, scene in enumerate(scenes or []):
        for bi, b in enumerate(scene.get("beats", [])):
            who = b.get("who", "")
            line = b.get("line")
            if who in ("caption", "choice") or not line:
                continue
            out.append({"who": who, "text": line, "mood": mood_of(b), "radio": bool(b.get("radio")),
                        "where": f"{where} scene {si + 1} beat {bi + 1}"})


def script(story, missions):
    """Every line anyone says, in play order, once per (speaker, words)."""
    lines = []
    _scenes_lines(story.get("prologue"), "prologue", lines)
    for m in story.get("missions", []):
        n = m.get("n")
        for slot in ("intro", "outro"):
            _scenes_lines(m.get("cutscenes", {}).get(slot), f"chapter {n} {slot}", lines)
    for m in missions:
        for o in m.get("objectives", []):
            if o.get("type") == "talk":
                _scenes_lines(o.get("scenes"), f"{m['id']} talk {o['id']}", lines)
        for r in m.get("radio", []):
            lines.append({"who": r.get("from", "Handler"), "text": r["text"], "mood": r.get("mood", "whisper"),
                          "radio": True, "where": f"{m['id']} radio at {r.get('at')}"})
    _scenes_lines(story.get("epilogue"), "epilogue", lines)
    for g in GUARD_POOL:
        for bark in GUARD_BARKS:
            if bark.strip(".?! "):
                lines.append({"who": g, "text": bark, "mood": "shout" if "!" in bark else "neutral",
                              "radio": False, "where": "guard barks"})
    seen, unique = set(), []
    for l in lines:
        k = key(l["who"], l["text"])
        if k not in seen:
            seen.add(k)
            l["key"] = k
            unique.append(l)
    return unique


def voices_of(story):
    """name -> voice description. Every speaking character must have one."""
    people = {}
    for k in ("protagonist", "handler", "antagonist"):
        p = story.get(k) or {}
        if p.get("name"):
            people[p["name"]] = p
    for p in story.get("cast", []):
        people[p["name"]] = p
    out = {n: p.get("voice", "") for n, p in people.items()}
    out.update(GUARD_POOL)
    return out


def load(root):
    story = json.load(open(os.path.join(root, "story.json"), encoding="utf-8"))
    missions = []
    camp = os.path.join(root, "missions", "campaign.json")
    if os.path.exists(camp):
        for f in json.load(open(camp, encoding="utf-8")).get("missions", []):
            missions.append(json.load(open(os.path.join(root, "missions", f), encoding="utf-8")))
    return story, missions


# ------------------------------------------------------------------ audio helpers
def envelope(wav, sr):
    """Loudness 30 times a second, 0..1, shaped for a jaw: quiet syllables
    still part the lips, the loudest open them most of the way."""
    import numpy as np
    hop = int(sr / RATE)
    n = max(1, int(math.ceil(len(wav) / hop)))
    rms = np.array([float(np.sqrt(np.mean(np.square(wav[i * hop:(i + 1) * hop])) + 1e-12)) for i in range(n)])
    peak = float(np.percentile(rms, 95)) or 1.0
    env = np.clip(rms / peak, 0.0, 1.0) ** 0.7
    env[rms < peak * 0.08] = 0.0       # silence between words: mouth shut
    return [round(float(v), 3) for v in env]


def normalise(wav):
    import numpy as np
    wav = wav.astype("float32")
    wav = wav - float(np.mean(wav))
    peak = float(np.max(np.abs(wav))) or 1.0
    rms = float(np.sqrt(np.mean(np.square(wav)))) or 1e-6
    gain = min(0.1 / rms, 0.89 / peak)  # about -20 dBFS RMS, never clipping
    # trim leading/trailing silence, keeping 80 ms
    thresh = 0.01 * peak
    idx = np.where(np.abs(wav) > thresh)[0]
    return wav * gain, idx


def write_ogg(path, wav, sr):
    import numpy as np
    import soundfile as sf
    wav, idx = normalise(np.asarray(wav))
    if len(idx):
        pad = int(0.08 * sr)
        wav = wav[max(0, idx[0] - pad): min(len(wav), idx[-1] + pad)]
    sf.write(path, wav, sr, format="OGG", subtype="VORBIS")
    return wav


def reading_seconds(text):
    return 0.6 + len(text) / 14.0


def wer(ref, hyp):
    norm = lambda s: re.sub(r"[^a-z0-9' ]", " ", s.lower()).split()
    r, h = norm(ref), norm(hyp)
    if not r:
        return 0.0
    d = list(range(len(h) + 1))
    for i in range(1, len(r) + 1):
        prev, d[0] = d[0], i
        for j in range(1, len(h) + 1):
            cur = d[j]
            d[j] = min(d[j] + 1, d[j - 1] + 1, prev + (r[i - 1] != h[j - 1]))
            prev = cur
    return d[len(h)] / len(r)


# ------------------------------------------------------------------ models
class Studio:
    def __init__(self, args):
        import torch
        self.torch = torch
        self.args = args
        if args.device == "auto":
            self.device = "cuda:0" if torch.cuda.is_available() else ("mps" if torch.backends.mps.is_available() else "cpu")
        else:
            self.device = args.device
        self.dtype = torch.bfloat16 if self.device.startswith("cuda") else torch.float32
        self.attn = "flash_attention_2" if self.device.startswith("cuda") and args.flash else "sdpa"
        self._design = self._clone = self._asr = self._spk = None
        print(f"voices: device {self.device}, {self.dtype}, attention {self.attn}")

    def _load(self, name):
        from qwen_tts import Qwen3TTSModel
        return Qwen3TTSModel.from_pretrained(name, device_map=self.device, dtype=self.dtype, attn_implementation=self.attn)

    def design(self, text, instruct):
        if self._design is None:
            self._design = self._load("Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign")
        wavs, sr = self._design.generate_voice_design(text=text, language="English", instruct=instruct)
        return wavs[0], sr

    def drop_design(self):
        self._design = None
        if self.device.startswith("cuda"):
            self.torch.cuda.empty_cache()

    def prompt(self, wav, sr, text):
        if self._clone is None:
            size = "0.6B" if self.args.small else "1.7B"
            self._clone = self._load(f"Qwen/Qwen3-TTS-12Hz-{size}-Base")
        return self._clone.create_voice_clone_prompt(ref_audio=(wav, sr), ref_text=text, x_vector_only_mode=False)

    def clone(self, text, prompt):
        wavs, sr = self._clone.generate_voice_clone(text=text, language="English", voice_clone_prompt=prompt)
        return wavs[0], sr

    def transcribe(self, path):
        if self._asr is None:
            import whisper
            self._asr = whisper.load_model("small.en", device="cpu")
        return self._asr.transcribe(path, fp16=False)["text"]

    def embedding(self, wav, sr):
        import numpy as np
        if self._spk is None:
            try:
                from speechbrain.inference.speaker import EncoderClassifier
            except ImportError:
                from speechbrain.pretrained import EncoderClassifier
            self._spk = EncoderClassifier.from_hparams(source="speechbrain/spkrec-ecapa-voxceleb",
                                                       savedir=os.path.join(ROOT, ".voice-models", "ecapa"))
        t = self.torch
        w = t.tensor(np.asarray(wav, dtype="float32")).unsqueeze(0)
        if sr != 16000:
            import torchaudio
            w = torchaudio.functional.resample(w, sr, 16000)
        e = self._spk.encode_batch(w).squeeze().detach().cpu().numpy()
        return e / (np.linalg.norm(e) or 1.0)


# ------------------------------------------------------------------ the session
def references(studio, who, description, moods, refdir):
    """The neutral reference, then the closest-sounding take of each mood."""
    import numpy as np
    import soundfile as sf
    os.makedirs(refdir, exist_ok=True)
    refs = {}
    base = os.path.join(refdir, f"{key(who, 'neutral')}_neutral.wav")
    if os.path.exists(base):
        wav, sr = sf.read(base)
    else:
        wav, sr = studio.design(REFERENCE_LINE["neutral"], f"{description}. {MOOD_DIRECTION['neutral']}.")
        sf.write(base, wav, sr)
    anchor = studio.embedding(wav, sr)
    refs["neutral"] = (wav, sr, REFERENCE_LINE["neutral"])
    for mood in moods:
        if mood == "neutral":
            continue
        path = os.path.join(refdir, f"{key(who, 'neutral')}_{mood}.wav")
        if os.path.exists(path):
            w, r = sf.read(path)
        else:
            best, best_sim = None, -2.0
            for take in range(studio.args.takes):
                w, r = studio.design(REFERENCE_LINE[mood], f"{description}. {MOOD_DIRECTION[mood]}.")
                sim = float(np.dot(anchor, studio.embedding(w, r)))
                print(f"    {who} / {mood} take {take + 1}: same-speaker {sim:.2f}")
                if sim > best_sim:
                    best, best_sim = (w, r), sim
            w, r = best
            sf.write(path, w, r)
        refs[mood] = (w, r, REFERENCE_LINE[mood])
    return refs, anchor


def voice_all(args):
    import numpy as np
    story, missions = load(ROOT)
    lines = script(story, missions)
    cast = voices_of(story)
    missing = sorted({l["who"] for l in lines if not cast.get(l["who"])})
    if missing:
        sys.exit("voices: no 'voice' description for: " + ", ".join(missing) + " (add one to story.json)")
    os.makedirs(OUT, exist_ok=True)
    manifest_path = os.path.join(OUT, "manifest.json")
    manifest = json.load(open(manifest_path)) if os.path.exists(manifest_path) else {"version": 1, "lines": {}}
    todo = [l for l in lines if (not args.only or l["who"] == args.only)
            and (args.redo or l["key"] not in manifest["lines"] or not os.path.exists(os.path.join(OUT, l["key"] + ".ogg")))]
    print(f"voices: {len(lines)} lines in the script, {len(todo)} to record")
    if not todo:
        return
    studio = Studio(args)
    review = []
    by_who = {}
    for l in todo:
        by_who.setdefault(l["who"], []).append(l)
    # every reference first, while the design model is loaded, then drop it
    refs = {}
    for who, ls in by_who.items():
        moods = sorted({l["mood"] for l in ls} | {"neutral"})
        print(f"voices: casting {who} ({', '.join(moods)})")
        refs[who] = references(studio, who, cast[who], moods, os.path.join(ROOT, ".voice-refs"))
    studio.drop_design()
    started = time.time()
    done = 0
    for who, ls in by_who.items():
        (moodrefs, anchor) = refs[who]
        prompts = {m: studio.prompt(*moodrefs[m]) for m in moodrefs}
        for l in ls:
            path = os.path.join(OUT, l["key"] + ".ogg")
            ok, notes = False, ""
            for attempt in range(args.tries):
                wav, sr = studio.clone(l["text"], prompts.get(l["mood"], prompts["neutral"]))
                wav = write_ogg(path, wav, sr)
                seconds = len(wav) / sr
                heard = studio.transcribe(path)
                err = wer(l["text"], heard)
                sim = float(np.dot(anchor, studio.embedding(wav, sr)))
                too_long = seconds > 2.2 * reading_seconds(l["text"]) + 1.0
                notes = f"wer {err:.2f}, same-speaker {sim:.2f}, {seconds:.1f}s; heard: {heard.strip()!r}"
                if err <= args.max_wer and sim >= args.min_sim and not too_long:
                    ok = True
                    break
                print(f"    retry {attempt + 1}: {notes}")
            manifest["lines"][l["key"]] = {"path": f"res://assets/voice/{l['key']}.ogg", "seconds": round(seconds, 3),
                                          "env": envelope(wav, sr), "rate": RATE, "who": l["who"], "text": l["text"],
                                          "mood": l["mood"], "checked": ok}
            if not ok:
                review.append((l, notes))
            done += 1
            if done % 10 == 0:
                json.dump(manifest, open(manifest_path, "w"), indent=0)
                rate = (time.time() - started) / done
                print(f"voices: {done}/{len(todo)}, about {rate * (len(todo) - done) / 60:.0f} min left")
    json.dump(manifest, open(manifest_path, "w"), indent=0)
    with open(os.path.join(OUT, "REVIEW.md"), "w") as f:
        f.write("# Lines that did not pass the automatic checks\n\nListen to each; re-run with --only to redo a speaker.\n\n")
        for l, notes in review:
            f.write(f"- **{l['who']}** ({l['where']}): \"{l['text']}\" -- {notes} -- `{l['key']}.ogg`\n")
    print(f"voices: done. {len(review)} line(s) for a human to listen to: assets/voice/REVIEW.md")


# ------------------------------------------------------------------ test audio
def fake(args):
    """Placeholder speech: a voiced buzz shaped into syllables, one per vowel
    group, at roughly speaking pace. Not a voice -- a way to prove the game
    plays recordings, times lines to them and moves jaws, with no model."""
    import numpy as np
    story, missions = load(ROOT)
    lines = script(story, missions)
    os.makedirs(OUT, exist_ok=True)
    manifest = {"version": 1, "fake": True, "lines": {}}
    sr = 22050
    for l in lines:
        h = int(l["key"][:4], 16)
        f0 = 105 + h % 90
        syll = max(1, len(re.findall(r"[aeiouy]+", l["text"].lower())))
        seconds = max(0.6, syll * 0.21 + 0.3)
        t = np.arange(int(seconds * sr)) / sr
        buzz = sum(np.sin(2 * np.pi * f0 * k * t) / k for k in range(1, 8))
        shape = np.clip(np.sin(np.pi * t * syll / seconds), 0, 1) ** 0.6
        wav = (buzz * shape * 0.2).astype("float32")
        path = os.path.join(OUT, l["key"] + ".ogg")
        wav = write_ogg(path, wav, sr)
        manifest["lines"][l["key"]] = {"path": f"res://assets/voice/{l['key']}.ogg", "seconds": round(len(wav) / sr, 3),
                                      "env": envelope(wav, sr), "rate": RATE, "who": l["who"], "text": l["text"], "mood": l["mood"]}
    json.dump(manifest, open(os.path.join(OUT, "manifest.json"), "w"), indent=0)
    print(f"voices: {len(lines)} placeholder lines written (NOT voices) to assets/voice/")


def plan(args):
    story, missions = load(ROOT)
    lines = script(story, missions)
    cast = voices_of(story)
    by = {}
    for l in lines:
        by.setdefault(l["who"], []).append(l)
    chars = sum(len(l["text"]) for l in lines)
    print(f"{len(lines)} distinct lines, {chars} characters, about {chars / 14 / 60:.0f} minutes of speech\n")
    for who, ls in sorted(by.items(), key=lambda kv: -len(kv[1])):
        moods = sorted({l["mood"] for l in ls})
        desc = cast.get(who) or "!! NO VOICE DESCRIPTION"
        print(f"  {who:18} {len(ls):4} lines  moods: {', '.join(moods)}\n      {desc}")
    path = os.path.join(ROOT, "voice_script.tsv")
    with open(path, "w", encoding="utf-8") as f:
        f.write("key\twho\tmood\tradio\twhere\ttext\n")
        for l in lines:
            f.write(f"{l['key']}\t{l['who']}\t{l['mood']}\t{int(l['radio'])}\t{l['where']}\t{l['text']}\n")
    print(f"\nthe full script, one line per row: {os.path.relpath(path, ROOT)}")


def check(args):
    story, missions = load(ROOT)
    lines = script(story, missions)
    mpath = os.path.join(OUT, "manifest.json")
    manifest = json.load(open(mpath)) if os.path.exists(mpath) else {"lines": {}}
    missing = [l for l in lines if l["key"] not in manifest["lines"] or not os.path.exists(os.path.join(OUT, l["key"] + ".ogg"))]
    unchecked = [k for k, v in manifest["lines"].items() if v.get("checked") is False]
    print(f"voices: {len(lines) - len(missing)} of {len(lines)} lines recorded"
          + (" (PLACEHOLDERS)" if manifest.get("fake") else "")
          + (f"; {len(unchecked)} failed the automatic checks (assets/voice/REVIEW.md)" if unchecked else ""))
    for l in missing[:20]:
        print(f"  missing: {l['who']}: {l['text']}")
    sys.exit(1 if missing or manifest.get("fake") else 0)


def setup(_args):
    import subprocess
    subprocess.check_call([sys.executable, "-m", "pip", "install", "-U", "qwen-tts", "soundfile", "numpy",
                           "openai-whisper", "speechbrain", "torchaudio"])


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--plan", action="store_true")
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--fake", action="store_true")
    ap.add_argument("--setup", action="store_true")
    ap.add_argument("--only", default="")
    ap.add_argument("--redo", action="store_true", help="re-record lines that already exist")
    ap.add_argument("--device", default="auto")
    ap.add_argument("--small", action="store_true", help="the 0.6B clone model (less memory)")
    ap.add_argument("--flash", action="store_true", help="FlashAttention 2 (CUDA only)")
    ap.add_argument("--takes", type=int, default=3, help="takes per mood reference")
    ap.add_argument("--tries", type=int, default=3, help="attempts per line before it goes to REVIEW.md")
    ap.add_argument("--max-wer", type=float, default=0.15)
    ap.add_argument("--min-sim", type=float, default=0.55)
    args = ap.parse_args()
    if args.setup:
        return setup(args)
    if args.plan:
        return plan(args)
    if args.check:
        return check(args)
    if args.fake:
        return fake(args)
    voice_all(args)


if __name__ == "__main__":
    main()
