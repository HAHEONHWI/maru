# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

The public line starts at 0.1.0. History from the previous line is not in this file.
The steps that publish this version are in [docs/releasing.md](docs/releasing.md).

## [0.1.1](https://github.com/chaeyn/maru/compare/v0.1.0...v0.1.1) (2026-11-26)


### Bug Fixes

* **cli:** let connector signin finish on a machine with no browser ([f5e53cd](https://github.com/chaeyn/maru/commit/f5e53cdd3280dabc7a64162083983bb26e681cce))
* **cli:** let connector signin finish on a machine with no browser ([#997](https://github.com/chaeyn/maru/issues/997)) ([709f319](https://github.com/chaeyn/maru/commit/709f3195da4099342fa6c21ba9f90e1c9b9167e8))
* **server:** keep up to 1024 granted OAuth scopes so a large grant still connects ([19bd296](https://github.com/chaeyn/maru/commit/19bd29645b0d634648026b825640d4682e5d1175))
* **server:** keep up to 1024 granted OAuth scopes so a large grant still connects ([#996](https://github.com/chaeyn/maru/issues/996)) ([45a637d](https://github.com/chaeyn/maru/commit/45a637d90114606ed42dc14140d2814708800803))

## [0.1.0]

First public release. Maru is the on-prem control plane for CLI-like agent bots.
The desktop app talks to Maru Server on machines you run. The license is MIT.

### Requirements

- Desktop: macOS on Apple Silicon (arm64).
- Server: Linux or macOS, Node.js 24 or newer, and npm. A Linux host also needs
  `make`, `python3`, and a C++ compiler, because the installer builds `node-pty`
  on that machine.

### Install

Desktop, from the `v0.1.0` line. `latest`, `0.1.0`, and `v0.1.0` are the same release.
The feed is `https://releases.maru.chaeyn.com/desktop/0/latest/`.

```sh
curl -fsSL https://maru.chaeyn.com/install.sh | sh
```

Server. This builds the tagged source. `maru --version` prints `0.1.0`.

```sh
curl -fsSL https://maru.chaeyn.com/install.sh | sh -s -- --server
maru service install
maru device pair <name>
```

In the app, open Settings → Connection and enter the server address and the pairing code.

### Known limits

- There is no Windows build and no Linux desktop build. On Linux, install Maru Server.
- An install on 0.6.0 or older does not update onto this line. Quit Maru, download the
  disk image from the feed above, and replace `Maru.app`. The app id stays
  `com.chaeyn.maru`, so user data, device pairing, and saved secrets stay.
- A desktop already on 0.7.0-beta.x does not move onto `desktop/0/beta` either.
  Those versions are newer than this line, and the updater will not go backwards.
  Replace the app by hand. The same app id keeps data, pairing, and saved secrets.
- This is a 0.x release. Expect sharp edges.

[0.1.0]: https://github.com/chaeyn/maru/releases/tag/v0.1.0
