# Changelog

Three lines per prompt, newest first.

## Prompt 2 — Architecture documentation

- Added `docs/ARCHITECTURE.md`: the `.c → .o → .elf → .dol` pipeline with the real `wii_rules`/`base_rules` recipes, libogc/WPAD/GRRLIB, the VI frame loop, the Homebrew Channel SD layout, and a 10-term glossary.
- Every API claim is traced to an installed header or a cited source; 44/44 named symbols and 14/14 line citations verified against `devkitpro/devkitppc`.
- Library link order is now backed by `nm` symbol counts (wiiuse→bte 33, bte→ogc 18, all reverse directions 0) instead of convention.

## Prompt 1 — Environment & project memory

- Verified docker 29.4.3 (`hello-world`, native arm64) and git 2.50.1; Dolphin is absent — `brew install --cask dolphin`.
- Seeded the repo from `wii-starter/` + `PLATFORM_PLAN.md` + the prompt pack, with `.editorconfig`, `.clang-format` and `CHANGELOG.md`.
- Wrote `CLAUDE.md`: mission, folder map, language rules and the TypeScript ban, hard rules, and the repo discipline block verbatim.
