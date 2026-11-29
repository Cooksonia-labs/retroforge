# Getting a game onto the console

Everything before this ends with a zip in your Downloads folder. This is the
part that closes the gap — the three installers, what each one can prove, and
the one thing none of them can.

`about.html` is blunt about why this page exists: *"nine times in ten the card
is not FAT32, or the zip was unzipped into a subfolder instead of the root."*
Both of those are mistakes the installers cannot make.

**Nothing in this file is checked by a gate.** `scripts/check-doc-references.sh`
reads only `templates*/` and `docs/followups/*.md`; `docs/CLI.md` and this file
are invisible to it. Every path and command below was run, but the accuracy of
the prose is on whoever edits it, not on CI — the same caveat `docs/CLI.md`
records.

---

## The finding the whole feature rests on

`scripts/package-sd.sh` zips from **inside** its staging directory:

```bash
( cd "$stage" && zip -q -r "$zip_path" "$zip_root" )
```

so `zip_root` is literally the first path component of every entry. Checked
against all nine consoles:

| target | zip root | on the media |
|---|---|---|
| `wii` | `apps` | `apps/<game>/{boot.dol,meta.xml,icon.png}` |
| `psp` | `PSP` | `PSP/GAME/<game>/EBOOT.PBP` |
| `gc`, `ps1`, `gba`, `genesis`, `n64`, `nds`, `dreamcast` | `<game>` | `<game>/…` |

**The archive's internal layout already equals the required on-media layout.**
No console needs a level stripped or added, so an installer is *"extract this
archive at the root of the card"* — and there is no per-console branch in any
of the three writers that could be wrong for one machine. The per-console
knowledge stays where it already lived: `public/install.js` for screen copy,
and the `README.txt` inside each zip.

`test/public/install.test.js` parses those roots back out of `package-sd.sh`
and holds the on-screen copy to them, because the sentence and the behaviour
have separate sources and nothing else would notice them drifting.

---

## 1. The web — "Install to card"

On a game page and on the build-done card, beside the download.

```
[ Download SD package ]  [ Install to SD card ]
```

Pick the card's folder, read exactly what will be written, click again, done.

### It is the enhancement, not the main path

The File System Access API is at **30.9% global support** — Chrome, Edge and
Opera, **desktop only**. Firefox: no. Safari: no. Every mobile browser: no,
including Chrome on Android. MDN: *"Limited availability — this feature is not
Baseline."*

So **about 69% of visitors get the download**, which is why the download keeps
the primary `.btn` and the install button is `.btn.quiet` beside it. Where the
API is missing the button is **absent** — not disabled, which is a dead control
with no explanation — and the per-console steps appear in its place. Those
steps are written as a real install done by hand, because most people will read
them rather than the other branch.

### What it checks, and what it cannot

| | web | CLI |
|---|---|---|
| existing-file conflicts | **yes**, every overwrite named first | yes |
| free space | **no — impossible** | yes, via `statfs` |
| safe eject | no (the desktop does it) | yes |

**There is no web API for a mounted card's free space.**
`navigator.storage.estimate()` reports the *origin's* quota, deliberately
fuzzed against fingerprinting, and says nothing about a card; no
`FileSystemDirectoryHandle` method exposes one. So the web installer displays
no space figure at all and reports the real failure if a write runs out of
room. A fake reassurance is worse than none — it is the one someone acts on.

Two clicks, never one. Nothing is written until the second.

---

## 2. The terminal — `forge install`

```bash
forge install demo-game                  # finds the card
forge install demo-game --media /Volumes/SD
forge install demo-game --yes            # for scripts
```

It names the volume, its filesystem, its free space and the exact tree, then
writes only after you type `yes`.

```
  Install to:  /Volumes/FORGESD
  Volume:      FORGESD  (MS-DOS FAT32)
  Free space:  63 MB
  Writing:     4 files, 4.0 KB

    write      apps/demo-game/boot.dol
    write      apps/demo-game/icon.png
    write      apps/demo-game/pad.txt
    write      apps/demo-game/meta.xml

  Type yes to write to this volume:
```

### The rules it will not bend

- **It never writes without a confirmation naming the volume.** "Are you sure?"
  with no subject is how somebody says yes to the wrong disk.
- **A non-TTY stdin refuses.** A piped `forge install` has nobody there to read
  the question. `--yes` is how a script means it, and is never implied.
- **`/`, your home directory and its ancestors are refused outright**, with or
  without `--yes`, and on the *resolved* path — so a symlink that looks like a
  card is refused for what it points at. There is no answer that gets there.
- **Nothing found is a refusal, not a guess.** An installer that picks "the
  only disk I can see" when it can see one disk picks the system disk.
- **More than one removable volume is a refusal that lists them**, because two
  cards attached is exactly when a wrong guess is unrecoverable.
- **A volume you named with `--media` that is not detected as removable is
  accepted and says so out loud.** A hand-mounted card is a real thing;
  `--media ~/Downloads` should not look like a card.

Free space is compared against the **uncompressed** total from the archive's
central directory. The PS1 package is 34,959 bytes on the wire and 2,510,637 on
disk — nearly 72× — so sizing a card from the download would under-count by a
factor of seventy.

Then it safe-ejects, and reports honestly if it could not: by that point the
files are written and correct, so a failed eject changes what you should do next
and nothing else.

---

## 3. The disc — `forge burn`

```bash
forge burn demo-game
forge burn demo-game --media /dev/sr1    # a specific drive
```

**A stock, unmodified Dreamcast boots a burned CD-R.** No modchip, no softmod,
nothing installed. It is the only console here whose hardware story is simply
good news.

### The one caveat, which is not going away

A **self-booting** disc needs an `IP.BIN` bootstrap carrying Sega's licence
text, and this project does not generate Sega material — `CLAUDE.md`'s rule is
a legal boundary, not a preference. So:

- **With your own `IP.BIN`:** a stock console boots it.
- **Without one:** the image is a readable data CD that the console will not
  start from.

That is stated in the image builder's output, in `forge burn`'s output, in the
packaged `README.txt`, and on the page. `scripts/smoke.sh` greps the packaged
README for both halves, because a cheerful copy edit would keep the good news
and drop the limit.

### Building and verifying the image

```bash
./toolchain/build.sh --target dreamcast games/demo-game
./scripts/make-dreamcast-iso.py dist/demo-game
```

`make-dreamcast-iso.py` writes ISO9660 by hand, in Python, for two reasons:
`xorriso`, `mkisofs` and `genisoimage` are all absent from this machine, and
adding one to `toolchain/Dockerfile.dreamcast` means another pass over an image
that takes an hour to build. The result is checked by handing it to **the
operating system's own ISO driver** and comparing every file byte for byte — a
reader written by the same author as the writer proves only that the two agree.

Names are **refused, never truncated**: ISO9660 Level 1 allows 8.3 uppercase
and a Dreamcast reads nothing richer, so a silently shortened `1ST_READ.BIN` is
a disc with no findable boot file, which looks exactly like a game that does
not work.

`forge burn` then verifies the image by reading it — the `CD001` signature, the
declared sector count against the real length, and `1ST_READ.BIN` present in
the root **directory** rather than merely somewhere in the bytes.

### The burn commands

Researched rather than remembered, because a wrong one costs a blank disc.
**The web shows these too** — `public/burn-steps.js`, pinned byte-for-byte
against the CLI's by a test, because those two directories cannot import each
other and a drifted burn command is a wasted disc.

For a **disc image** (Dreamcast, and a drive-modded Wii or GameCube):

| platform | command |
|---|---|
| macOS | `hdiutil burn <iso>` — built in |
| Linux | `xorriso -as cdrecord -v dev=/dev/sr0 -dao <iso>` |
| Windows | `isoburn.exe /Q D: <iso>` — ships with Windows |

For a **PlayStation cue sheet**, which is a different tool entirely:

| platform | command |
|---|---|
| Linux | `cdrdao write --device /dev/sr0 <cue>` (`--simulate` rehearses) |
| macOS | `cdrdao` via Homebrew — **macOS ships nothing that reads a cue sheet** |
| Windows | `cdrdao`, or ImgBurn, which reads cue sheets natively |

A PS1 image here is **MODE2/2352 raw** — 2352-byte sectors with their
subheaders — which `cdrecord`/`wodim` does not interpret and `xorriso` will not
write. `cdrdao` has native raw cue/bin support and is what the PlayStation
community uses.

### And the disc is verified per console, not as one format

A Dreamcast disc is ISO9660. **A Wii disc is not**: it is an encrypted
partition structure with a header at offset 0 and no `CD001` anywhere near
sector 16, so the ISO verifier called a perfectly good collector disc a corrupt
download and sent you to re-fetch a file that was already right.
`cli/disc-verify.js` dispatches on the console — ISO9660 + `1ST_READ.BIN` for
the Dreamcast, the `0x5d1c9ea3` magic at `0x18` for a Wii or GameCube — and
refuses an unknown one by name rather than guessing.

**Linux: `xorriso`, not `wodim`.** `cdrecord` was replaced by `wodim` over
licensing, and wodim is now legacy and unmaintained; xorriso is the actively
maintained one and handles optical media natively. `xorrecord` is a shortcut for
`xorriso -as cdrecord`. Linux also has a laser-off rehearsal, which is offered:
add `-dummy`.

**macOS has no dry run.** `hdiutil burn -sizequery` and `-testburn` both need a
drive present — measured, both exit 1 with `no CD/DVD drives present` — so no
rehearsal is claimed there. `hdiutil burn -list` is the drive probe, and it
**exits 0 whether or not a drive exists**: it prints "no CD/DVD drives present"
and succeeds, so the installer reads its *output*, never its status.

---

## Every path ends the same way

> insert it and turn the console on.

One constant, duplicated in `public/last-word.js` and `cli/last-word.js`
because those two directories cannot import each other, and pinned four ways by
`test/public/last-word.test.js`: the value compared as code points, the two
files compared line for line, every surface called and its last line checked,
and a sweep for the sentence written out anywhere it should not be.

Five surfaces that nearly agree is worse than five that agree — somebody who
sees two of them learns the wording means nothing.

---

## What is proven, and what is not

Run by `scripts/smoke.sh` stage 10. The copy half never skips; the round trip is
`SMOKE_INSTALL=1` and macOS-only.

**Proven here, automatically:**

- A package installs onto a **real FAT32 volume** and lands as
  `apps/<game>/boot.dol` — the exact tree, compared as a complete set, with
  every file byte-identical. The volume is then **safe-ejected and re-attached**,
  which is what distinguishes "the files were written" from "the files were in a
  buffer the eject discarded".
- A **real ISO9660 image** that the OS mounts and reads back byte for byte.
- Every refusal above, each with a positive control beside it.

**No removable media is attached to this machine** — `/Volumes` holds only
`Macintosh HD` — so the card is a FAT32 disk image. That is a complete stand-in
rather than a convenience: measured, an attached `MS-DOS FAT32` image reports
`Ejectable: true`, `RemovableMedia: true`, `Internal: false`, where
`Macintosh HD` reports all three the other way. So the detector identifies it as
removable by the same test it applies to a card, `statfs` reports real numbers
for it, and `diskutil eject` really unmounts it.

**Not proven here:**

- **That a console boots it.** No test on this machine can; that is a human with
  a card and a Wii.
- **The real `showDirectoryPicker` click.** It needs a user gesture and a human
  choosing a folder, so that one step is driven by hand. Everything behind it —
  the plan, the conflict scan, the writes, every refusal — is covered.
- **An actual burn.** `drutil status` is empty; there is no optical drive here.
