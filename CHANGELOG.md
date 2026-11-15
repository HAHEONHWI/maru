# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
