#!/usr/bin/env python3
"""check-godot-safety.py -- refuse a Godot game that can reach outside itself.

    python3 scripts/check-godot-safety.py <game-dir>

Prompt 55. A Godot game on Quovel is code somebody else wrote -- an agent
working from a stranger's prompt, or a stranger directly -- and it is handed
to other people two ways: as a web build that runs in their browser, and as a
Windows, Mac or Linux program that runs with their full rights. Either way,
a game that can open a network connection, run a program, evaluate code it
was not shipped with or load a native library can do far more than be a game.

So before build-godot.sh exports anything, this reads every script the game
ships and refuses the APIs that reach outside it. It is a deny-list over
SOURCE, not a sandbox: what it cannot see (a name assembled at runtime) is
covered by also refusing the doors those tricks need -- ClassDB.instantiate,
Engine.get_singleton, Expression, a GDScript compiled from a string -- and by
the web build's own policy (server/security.js, playCsp: connect-src 'self').

What is refused, and why each:
  network      HTTPRequest, HTTPClient, StreamPeerTCP, TCPServer, PacketPeerUDP,
               UDPServer, WebSocketPeer, WebSocketMultiplayerPeer, ENet*,
               WebRTC*, StreamPeerTLS, DTLSServer, PacketPeerDTLS
  processes    OS.execute, OS.execute_with_pipe, OS.create_process,
               OS.create_instance, OS.shell_open, OS.shell_show_in_file_manager,
               OS.kill, OS.move_to_trash
  the browser  JavaScriptBridge (and Godot 3's JavaScript singleton)
  runtime code Expression, ClassDB.instantiate, Engine.get_singleton,
               `.source_code =`, GDScript.new()
  native code  any .gdextension, .gdnlib, .so, .dll, .dylib, .cs file
  files        a FileAccess / DirAccess call on a LITERAL path that is not
               res:// or user:// -- a game reads its own files and writes its
               own saves

Comments are stripped before the scan, so a comment that names an API is not
a use of it. Exit 0: clean. Exit 1: refused, with file:line for each use.
"""
import re
import sys
from pathlib import Path

NETWORK = [
    "HTTPRequest", "HTTPClient", "StreamPeerTCP", "TCPServer", "PacketPeerUDP",
    "UDPServer", "WebSocketPeer", "WebSocketMultiplayerPeer", "ENetMultiplayerPeer",
    "ENetConnection", "ENetPacketPeer", "WebRTCPeerConnection", "WebRTCMultiplayerPeer",
    "WebRTCDataChannel", "StreamPeerTLS", "DTLSServer", "PacketPeerDTLS",
]
PROCESSES = [
    "OS.execute", "OS.execute_with_pipe", "OS.create_process", "OS.create_instance",
    "OS.shell_open", "OS.shell_show_in_file_manager", "OS.kill", "OS.move_to_trash",
]
BROWSER = ["JavaScriptBridge", "JavaScriptObject", "JavaScript.eval"]
RUNTIME = ["Expression", "ClassDB.instantiate", "Engine.get_singleton", "GDScript.new"]
NATIVE = {".gdextension", ".gdnlib", ".so", ".dll", ".dylib", ".cs"}

SKIP_DIRS = {".godot", ".import", "build", "tests", "tools"}


def strip_comments(line):
    """Drop a GDScript # comment, minding strings."""
    out, quote, i = [], None, 0
    while i < len(line):
        c = line[i]
        if quote:
            out.append(c)
            if c == "\\" and i + 1 < len(line):
                out.append(line[i + 1])
                i += 2
                continue
            if c == quote:
                quote = None
        elif c in "\"'":
            quote = c
            out.append(c)
        elif c == "#":
            break
        else:
            out.append(c)
        i += 1
    return "".join(out)


def word(name):
    return re.compile(r"(?<![\w.])" + re.escape(name) + r"(?!\w)")


RULES = (
    [(word(n), f"network access ({n})") for n in NETWORK]
    + [(word(n), f"starts a program or touches the desktop ({n})") for n in PROCESSES]
    + [(word(n), f"reaches into the browser page ({n})") for n in BROWSER]
    + [(word(n), f"runs code it was not shipped with ({n})") for n in RUNTIME]
    + [(re.compile(r"\.source_code\s*="), "compiles a script from a string (.source_code =)")]
    + [(re.compile(r"\b(?:FileAccess|DirAccess)\.\w+\(\s*\"(?!res://|user://)[^\"]*\""),
        "a file path outside res:// and user://")]
)


def scripts(game):
    for path in sorted(game.rglob("*")):
        rel = path.relative_to(game)
        if any(part in SKIP_DIRS for part in rel.parts[:-1]) or rel.parts[0] in SKIP_DIRS:
            continue
        if path.is_symlink() and not path.exists():
            continue
        if path.suffix.lower() in NATIVE:
            yield rel, None
        elif path.suffix == ".gd" or path.suffix == ".tscn" or path.suffix == ".tres":
            yield rel, path


def scan(game):
    problems = []
    for rel, path in scripts(game):
        if path is None:
            problems.append(f"{rel}: native or C# code ({rel.suffix}) is not accepted in a Quovel game")
            continue
        try:
            text = path.read_text(encoding="utf-8", errors="replace")
        except OSError as cause:
            problems.append(f"{rel}: could not be read ({cause})")
            continue
        if path.suffix != ".gd":
            # A scene or resource can embed a script as script/source = "...".
            if 'script/source' not in text:
                continue
        for n, line in enumerate(text.splitlines(), 1):
            code = strip_comments(line)
            for pattern, why in RULES:
                if pattern.search(code):
                    problems.append(f"{rel}:{n}: {why}")
    return problems


def main(argv):
    if len(argv) != 2:
        print("usage: check-godot-safety.py <game-dir>", file=sys.stderr)
        return 2
    game = Path(argv[1])
    if not (game / "project.godot").is_file():
        print(f"check-godot-safety.py: {game} has no project.godot", file=sys.stderr)
        return 2
    problems = scan(game)
    if problems:
        print(f"check-godot-safety.py: REFUSED -- {game} uses what a Quovel game may not:", file=sys.stderr)
        for p in problems:
            print(f"  {p}", file=sys.stderr)
        print("A Quovel game runs on strangers' computers and in their browsers, so it may not reach the network, "
              "start programs, load native code or run code it was not shipped with. See docs/SECURITY.md.",
              file=sys.stderr)
        return 1
    print(f"check-godot-safety.py: OK -- {game} reaches nothing outside itself")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
