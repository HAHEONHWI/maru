# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

The public line starts at 0.1.0. History from the previous line is not in this file.
The steps that publish this version are in [docs/releasing.md](docs/releasing.md).

## [0.1.2](https://github.com/chaeyn/maru/compare/v0.1.1...v0.1.2) (2026-11-26)


### Bug Fixes

* **desktop:** keep Computer use rows and the sign-in code field in their layout ([#1007](https://github.com/chaeyn/maru/issues/1007)) ([a551034](https://github.com/chaeyn/maru/commit/a551034e2ff0a39e2fc50ed8e5d3ff06a0fe04a2))
* **desktop:** keep the Computer use settings rows in their layout ([5ec939e](https://github.com/chaeyn/maru/commit/5ec939eb4ba2365e1c0f63a887e1d65116676cf2)), closes [#1004](https://github.com/chaeyn/maru/issues/1004)
* **desktop:** keep the sign-in code field and Continue on one line ([b746aeb](https://github.com/chaeyn/maru/commit/b746aeb2ffaebeebdaa0a82b1d9cfcdafb7d045c))
* **install:** make node-pty spawn-helper executable in the server build ([4207100](https://github.com/chaeyn/maru/commit/420710072bfb0931849ddc8a987bc1d7e59b1c26)), closes [#1002](https://github.com/chaeyn/maru/issues/1002)
* **install:** make node-pty spawn-helper executable in the server build ([#1003](https://github.com/chaeyn/maru/issues/1003)) ([088bc40](https://github.com/chaeyn/maru/commit/088bc40937c987c2d5b9005e9a1c5e06da4be7f1))
* **server:** redial a dead join link at once and log why either side dropped it ([4238f01](https://github.com/chaeyn/maru/commit/4238f0116a02b35cea7cdc1978046d27ffa31f1b))
* **server:** redial a dead join link at once and log why either side dropped it ([#1010](https://github.com/chaeyn/maru/issues/1010)) ([81f7ce9](https://github.com/chaeyn/maru/commit/81f7ce9910e8d49eb6045bad8cbf55aad286bad7))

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
