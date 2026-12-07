# Credits

## People and motion capture — Microsoft Rocketbox (MIT)

https://github.com/microsoft/Microsoft-Rocketbox — Copyright (c) 2020 Microsoft,
MIT licence. 15 avatars and 56 animation clips, listed exactly in
`rocketbox-manifest.json`, downloaded by `tools/fetch_assets.py` into
`assets/rocketbox/` (gitignored). The licence text is downloaded with them
(`assets/rocketbox/LICENSE-rocketbox.txt`, which every export includes) and must ship with any build.

## Everything else — made for this template

Every place, surface, light, sky and particle is code and shaders in
`scripts/` and `shaders/`. The score, the weather and every sound effect are
synthesised by `tools/make_audio.py` (additive synthesis and filtered noise, no
samples). Released with the rest of the repository.
