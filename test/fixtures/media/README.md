# Recorded tool output, for the media detector

`cli/media.js` reads three external tools. These are their real answers,
committed so the parsers are tested against what the tools actually print
rather than against what the documentation says they print.

| file | how it was produced |
|---|---|
| `diskutil-fat32.json` | **Real.** `diskutil info -plist /Volumes/FORGESD \| plutil -convert json` on a 64 MB `MS-DOS FAT32` image created with `hdiutil` and attached. This is the stand-in an SD card gets here, and it reports `Ejectable: true`, `RemovableMedia: true`. |
| `diskutil-internal.json` | **Real.** The same two commands against `/`. The negative control: all of `Ejectable`, `RemovableMedia` and `Internal` come back the other way, which is what makes the first fixture mean something. |
| `lsblk-nothing-removable.json` | **Real.** `lsblk -J -o NAME,RM,MOUNTPOINT,FSTYPE,LABEL,SIZE` inside `alpine:3.21` (util-linux 2.40.4). Eighteen devices, most with a null mountpoint, none removable. |
| `lsblk-usb-stick.json` | **DERIVED, and this is the one to be sceptical of.** No removable block device can be attached to a container on this machine, so the removable case could not be captured. It is the file above with one `sdb`/`sdb1` pair appended, copied from that capture's own real `vda`/`vda1` disk-with-partition entry and changed in five fields: the names, `rm: true` on the **parent only**, and a mountpoint, filesystem and label on the **child**. Every other field, and the whole surrounding document, is genuine. |

The last row is the shape that matters: on a USB stick the `rm` flag sits on
the disk and the mount point sits on its partition, so a reader that looks
only at entries having a mountpoint reads the partition's own flag and
concludes the card is not removable. `volumesFromLsblk` inherits removability
down the tree, and that fixture is what proves it.

`rm` has been a JSON boolean in every version measured here (util-linux 2.40.4
and 2.38.1). Older releases emitted `"0"`/`"1"` as strings, which are both
truthy in JavaScript -- a parser that trusted them would offer a root disk as
removable media -- so `truthyFlag` accepts both shapes. That path is tested
against a hand-built value rather than a recorded one, because no lsblk here
produces it.
