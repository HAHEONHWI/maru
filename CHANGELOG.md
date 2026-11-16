# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.3.0](https://github.com/chaeyn/maru/compare/v0.2.1...v0.3.0) (2026-11-16)


### Features

* **desktop:** location-aware runs and terminals API types ([f20d610](https://github.com/chaeyn/maru/commit/f20d6108641c1317a38151bde27b8df5a6324711)), closes [#102](https://github.com/chaeyn/maru/issues/102)
* **desktop:** runs and terminals on this Mac and remote hosts at once ([06c6698](https://github.com/chaeyn/maru/commit/06c6698780d3c2dfe3df3445364d2a163d61e301)), closes [#102](https://github.com/chaeyn/maru/issues/102)
* **desktop:** runs tab lists runs and terminals per location ([ed90c46](https://github.com/chaeyn/maru/commit/ed90c460b221db423abacbe0deeeb44b9582ea01))
* **desktop:** work on this Mac and remote hosts side by side ([#103](https://github.com/chaeyn/maru/issues/103)) ([44f6c42](https://github.com/chaeyn/maru/commit/44f6c425a246fe0c104119b01945cf97c080adfb))
* **desktop:** Workspaces settings for this Mac and remote hosts ([179f350](https://github.com/chaeyn/maru/commit/179f3509598891f4ca90955fc24122714339e237))
* **scripts:** install desktop builds from GitHub Releases ([fe1c3a7](https://github.com/chaeyn/maru/commit/fe1c3a751df37a39f24f6ca89ae8c4eaf8d962cb))


### Bug Fixes

* **desktop:** keep assistant and approvals preload parameter names ([a151fbd](https://github.com/chaeyn/maru/commit/a151fbd5f0547f3031c9169a3eaf6cb28ccc6346)), closes [#102](https://github.com/chaeyn/maru/issues/102)
* **desktop:** review fixes for workspace locations ([0fd2ee2](https://github.com/chaeyn/maru/commit/0fd2ee2857115ef893ef60541f6272c6617fd521)), closes [#102](https://github.com/chaeyn/maru/issues/102)


### Performance Improvements

* **desktop:** lean runtime and safe agent leftover cleanup ([d5f245a](https://github.com/chaeyn/maru/commit/d5f245a0c532e2863671cf719f05e1fd639d4ba6))
* **desktop:** lean runtime and safe agent leftover cleanup ([#107](https://github.com/chaeyn/maru/issues/107)) ([c586f1d](https://github.com/chaeyn/maru/commit/c586f1de2faf485b135f256a449aca5710a2a6d9))

## [0.2.1] - 2026-11-16

### Fixed

- Connect with already-approved scopes when an operator.admin upgrade is pending, with a non-blocking upgrade notice (#100)

## [0.2.0] - 2026-11-16

### Added

- One-line installer from maru.chaeyn.com (#50)
- Gateway connection settings with keychain-stored token (#55)
- Attach to home-server agent runs over SSH (#58)
- Cloudflare Access service token for remote Gateway (#59)
- Pair Maru as an OpenClaw operator device for remote Gateways (#61)
- Fast signed macOS dev builds without notarization (#65)
- Unified chrome with a hiddenInset title bar (#78)
- Resizable sidebar and activity panel (#79)
- Purposeful motion across the desktop UI (#81)
- Per-agent avatar, color, and name (#82)
- View and edit agent memory and profile (#83)
- Turn routines on/off from the Activity panel (#84)
- Reply, copy, edit, regenerate, and react on messages (#85)
- maru-brief skill for morning briefings and new-mail / flow alerts (#86)
- Image thumbnails and lightbox in chat (#87)
- Message queue while a reply is in flight (#88)
- Configurable brief times (#90)
- Hide test and cron sessions from Recent by default (#92)
- Permission, model, and effort controls in the composer (#93)

### Changed

- Docs reframed Maru ULW positioning for on-prem CLI-like bots (#56)

### Fixed

- Name the real connection failure; add main log and `--diag`; run as Maru (#63)
- Remove dead space at the top of the sidebar (#80)

## [0.1.0] - 2026-11-15

### Added

- Initial 0.1.0 shipping packages: desktop, memory-import, openclaw-bridge (#53)
