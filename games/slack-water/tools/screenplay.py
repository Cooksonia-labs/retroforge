#!/usr/bin/env python3
"""SCREENPLAY.md from story.json: every scene in play order, every line, every
choice and both of its paths, and the conversations in the walk-and-talk
chapters.

    python3 -I tools/screenplay.py story.json SCREENPLAY.md
"""
import json
import sys

DO = {"grieve": "{n} can't speak.", "listen_sad": "{n} takes it in.", "look_around": "{n} looks away.",
      "crouch": "{n} waits in the dark.", "documents": "{n} reads the page.", "nervous": "{n} shifts, uneasy.",
      "phone": "{n} holds the phone, silent.", "sit": "{n} sits.", "umbrella": "{n} stands under an umbrella in the rain.",
      "thoughtful": "{n} thinks.", "idle": "{n} waits.", "sit_talk": "{n} sits.", "shrug": "{n} shrugs."}


def cond(d):
    c = d.get("if")
    if not c:
        return ""
    cs = c if isinstance(c, list) else [c]
    return " *[" + ", ".join(("not " + x[1:]) if x.startswith("!") else x for x in cs) + "]*"


def scenes(sc):
    out = []
    for x in sc:
        out += [f"**{x['stage'].replace('_', ' ').upper()} — {x['time']}** *({x['weather']})*{cond(x)}", ""]
        for b in x["beats"]:
            who, line = b["who"], b.get("line")
            tag = cond(b)
            if who == "caption":
                out.append(f"> {line}{tag}")
            elif who == "choice":
                out.append(f"**CHOICE** — *{line or ''}*")
                for i, o in enumerate(b.get("options", []), 1):
                    out.append(f"{i}. {o['text']} → `{o.get('set', '')}`")
            elif line:
                out.append(f"**{who.upper()}{' (radio)' if b.get('radio') else ''}:** {line}{tag}")
            else:
                out.append("*" + DO.get(b.get("do"), "{n} waits.").format(n=who.split()[0]) + "*" + tag)
            out.append("")
    return out


def main():
    s = json.load(open(sys.argv[1], encoding="utf-8"))
    out = [f"# {s['title']} — the screenplay", "", f"*{s['logline']}*", "",
           "Generated from `story.json` by `tools/screenplay.py`. A bracketed flag after a line, like *[mercy]*, "
           "means it plays only on that path; every **CHOICE** lists the flag each answer sets.", "",
           "## People", ""]
    for k in ("protagonist", "handler", "antagonist"):
        p = s[k]
        out.append(f"- **{p['name']}** — {p['role']}. *Voice:* {p.get('voice', '')}")
    for p in s["cast"]:
        out.append(f"- **{p['name']}** — {p['role']}. *Voice:* {p.get('voice', '')}")
    out += ["", "## The heart of it", ""] + [f"- **{k.title()}.** {s['arc'][k]}" for k in ("bond", "wound", "turn", "cost")]
    out += ["", "## Prologue", ""] + scenes(s["prologue"])
    acts = s.get("acts", [])
    bounds = [8, 14, 19, 21]
    act = -1
    for m in s["missions"]:
        while act + 1 < len(acts) and m["n"] > (bounds[act] if act >= 0 else 0):
            act += 1
            out += [f"## {acts[act]['name']}", "", acts[act]["summary"], ""]
        out += [f"### Chapter {m['n']} — {m['title']}  ({m.get('kind', 'stealth')})", "", f"*{m['setting']}.* {m['synopsis']}", "",
                "**Before**", ""] + scenes(m["cutscenes"]["intro"])
        for tid, sc in m.get("talks", {}).items():
            out += [f"**Conversation — {tid}**", ""] + scenes(sc)
        out += ["**After**", ""] + scenes(m["cutscenes"]["outro"])
    out += ["## Epilogue", ""] + scenes(s["epilogue"])
    open(sys.argv[2], "w", encoding="utf-8").write("\n".join(out).replace(" -- ", " — ") + "\n")
    print(f"wrote {sys.argv[2]}")


if __name__ == "__main__":
    main()
