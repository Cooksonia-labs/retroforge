# Pressing a collector disc, and the one file that nearly stopped it

A Wii disc is not a .dol with a different extension. It is an encrypted,
hash-tree'd partition carrying a signed ticket, and somewhere inside it a piece
of code called the **apploader** — the thing the System Menu runs to read the
filesystem and load `main.dol`. On a retail disc that apploader is Nintendo's,
and this repo's hard rule says no Nintendo file, ever. This is the record of
how a disc gets built anyway, what was tried and rejected, and the one link in
the chain worth your judgement rather than mine.

## The short version

```bash
./toolchain/build.sh wii-starter        # dist/wii-starter/boot.dol
./scripts/make-disc.sh wii-starter      # dist/wii-starter-disc.iso
```

**Modded consoles only; most Wiis cannot boot burned DVD-Rs; SD is the normal
way to play.** `scripts/package-sd.sh` is that path and it works on every
softmodded console. Nothing here changes that; the disc is a second output, not
a better one.

## The apploader problem, and HackMii's answer

Every route to a bootable Wii partition needs an apploader, and no tool
synthesises one. That is the whole of the copyright question — the rest of a
disc is structure you can generate.

It was solved in 2008. HackMii needed redistributable ISOs for the Homebrew
Channel installer, so they wrote a replacement apploader based on code from
GC-Linux and published it inside an otherwise-empty **template disc image**.
Both files are still served:

| File | SHA-256 | Size |
|---|---|---|
| `static.hackmii.com/iso_template.iso.bz2` | `343fdf00…5a6a3afa` | 1,243,474 B |
| …decompressed, `iso_template.iso` | `afdbbaad…42473ff2` | 34,013,184 B |
| `static.hackmii.com/wii-apploader.tar.gz` | `6f3ee1e6…3a3335a7` | 11,361 B |

`make-disc.sh` pins the first two and checks both — the archive before it is
fed to a decompressor and the image before it is used. The apploader tarball is
listed for provenance; the build does not need it, because the template already
contains the built apploader.

The template really is a Wii disc and really does carry the open-source
apploader. Both were checked rather than assumed:

- Disc header: game ID `TMPLTP` at `0x00`, Wii magic `5D1C9EA3` at `0x18`,
  GameCube magic absent at `0x1C`, title `Sample Template ISO` at `0x20`, one
  partition declared at `0x40000`.
- `sys/apploader.img` is 12,320 bytes and its version string is **`2008/05/23`**
  — the same date as `apploader.c` inside HackMii's source tarball. A retail
  apploader carries a different stamp and Revolution OS strings.

Extracting it yields exactly the inputs a compose needs and nothing Nintendo
wrote: `sys/apploader.img`, `sys/boot.bin`, `sys/bi2.bin`, `sys/fst.bin`,
`sys/main.dol`, `ticket.bin`, `tmd.bin`, `cert.bin`, `disc/header.bin`,
`disc/region.bin`, `h3.bin`, and an empty `files/`.

## The judgement call: `cert.bin`

`cert.bin` is the RSA certificate chain. It is the one component in the chain
that originated with Nintendo rather than with HackMii.

The case for shipping it: it is key material, not creative expression — a chain
of public certificates, the same on every disc, functional data rather than
authored content. HackMii published this template as legally redistributable
precisely *because* they had removed the copyrighted part, which was the
apploader. The ticket is fakesigned, so none of Nintendo's private keys are
involved or could be.

It is still the weakest link in a chain that is otherwise clean, and it is
written down here rather than glossed so the call is reviewable. Nothing is
downloaded from Nintendo and no retail disc is dumped at any point.

## The tool: wit, and why not the better-maintained one

`wit` (Wiimms ISO Tools) v3.05a, built from source in `toolchain/Dockerfile`,
pinned to the commit that is that release.

**`AxioDL/nod` was the first choice and lost on testing, not on paper.** It is
the better-maintained project — last pushed 2026-01-03 against wit's
2022-08-27, zero open issues, MIT, and `nodtool makewii` is purpose-built for
exactly this. It also embeds the Wii common key and fakesigns its own ticket,
so it asks nobody for key material.

It cannot read the template. `nodtool extract` dies immediately: SIGSEGV
unoptimised, SIGKILL under a debugger. The debugger is what gave it away — a
segfault reads like bad input, but SIGKILL is the OOM killer. nod preallocates
the disc's **full capacity in memory**, so inside a Docker Desktop VM it is
killed before it reads a byte. wit streams and peaks around 2 MB. A tool that
needs a reconfigured VM to run is not a better tool here.

Also rejected:

- **`encounter/nod`** (Rust) — actively maintained, but reads and converts
  only. Its `nodtool` has `info`, `extract`, `convert`, `verify` and no
  `makewii`. Wrong tool, cleanly.
- **mkisofs + El Torito + `gbi.hdr`** (the gc-forever recipe) — produces a
  *GameCube*-format disc, and `gbi.hdr`'s provenance is undocumented. Wrong
  format and an unclear licence.

One wit caveat that does not apply here but will bite anyone running it on the
host: wiimms-iso-tools [issue #18](https://github.com/Wiimm/wiimms-iso-tools/issues/18)
— the upstream prebuilt macOS arm64 binaries die with `Killed: 9` until
manually re-signed, and the issue is still open. Building from source for Linux
inside the toolchain image sidesteps it entirely.

## `--trunc` writes a broken disc

Left alone, wit composes a full 4.7 GB image. It is sparse on disk, but
sparseness evaporates the moment the file is copied or uploaded, so the image
is capped instead.

**Not with `--trunc`**, which is the obvious flag and produces a corrupt image.
It cut 448 KB off the end of the partition, leaving a disc whose header and
partition table are flawless and whose data wit itself then refuses to read:

```
!! Partition 0 [DATA]: End of data (0xfa20000) behind end of file (0xf9b0000)
```

`--disc-size` reserves a smaller disc up front and composes within it, which
round-trips. The default is `335544320b` — 320 MiB. The trailing `b` is
load-bearing: it means bytes, and a bare integer is read in a larger unit and
rejected as "too large". The value is a whole multiple of wit's 32768-byte
block, or wit warns and rounds on every build. Override with
`RETROFORGE_DISC_SIZE`.

It is a cap, not a measurement. A game whose partition outgrows it fails the
round-trip check below rather than shipping a corrupt disc.

## What is verified, and what is not

`scripts/check-iso.py` parses the header the way `check-dol.py` parses a DOL:
magic word, absent GameCube magic, game ID, title, partition table, and — added
after `--trunc` — that each partition's **declared end of data lies inside the
file**. That last check exists because the first version of this gate passed the
corrupt image described above. A flawless header says nothing about the data
behind it.

A header check also cannot say *which game* is on the disc. So `make-disc.sh`
extracts the image it just wrote and compares the recovered `main.dol`
byte-for-byte against the `boot.dol` it was given. That is the real oracle, and
it is what caught `--trunc`.

`smoke.sh` stage 8 (`SMOKE_DISC=1`) runs both, plus a negative control that
truncates the image and requires `check-iso.py` to reject it *for the stated
reason*. The cut is computed from the image's own partition header rather than
chosen: the window in which the data-end check is the thing that fires is only
about 2 MB wide on a 320 MiB image. Three plausible fixed sizes were tried
first — 4 MiB fired a different check, and 80%, 90% and 95% all **passed**,
because the data ends barely a megabyte past where the partition begins.

**Booting is not verified.** Nothing here has been run on a console or in an
emulator. Dolphin is installed on this machine but cannot be driven headless —
its core never starts, so there is nothing to observe. What is proven is that
the image is a well-formed Wii disc containing exactly the game's `.dol`. What
is not proven is that a console will accept it. Two known requirements stand
between the two: a drive-modded console, and either IOS 3.2-or-earlier or
GeckoOS, because the ticket is fakesigned rather than signed. Region patching
may also be needed; the template's `disc/region.bin` is carried through
unchanged.

## Where the identity comes from

The disc announces itself through `setup.txt`, which is wit's own compose-time
input — the template ships it with the parameters present but commented out
with a leading `!`. `make-disc.sh` rewrites it rather than hand-patching
headers. The ID is `RF` plus four characters from the slug, six in total by
convention; `RF` marks it as ours and collides with no real licensee code.
Without this a burned disc would announce itself as "Sample Template ISO".
