# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

The public line starts at 0.1.0. History from the previous line is not in this file.
The steps that publish this version are in [docs/releasing.md](docs/releasing.md).

## [0.1.3](https://github.com/chaeyn/maru/compare/v0.1.2...v0.1.3) (2026-11-27)


### Features

* connect iCloud through macOS on a joined Mac, as the default on a Mac ([#1029](https://github.com/chaeyn/maru/issues/1029)) ([885c811](https://github.com/chaeyn/maru/commit/885c811cfb32eb972d8a55b53c2b1c04f3dc9c55))
* **desktop:** add an i18n layer and a Language setting with Korean ([fc45d05](https://github.com/chaeyn/maru/commit/fc45d055cd11b8b6b4cc0bd9276873e95b4f882f))
* **desktop:** group Usage rows by agent, one per device or account ([0a50555](https://github.com/chaeyn/maru/commit/0a5055573e3802cae5e0bd4febb37c06666cc2d9))
* **desktop:** Korean UI with a language setting ([#1040](https://github.com/chaeyn/maru/issues/1040)) ([240ba5c](https://github.com/chaeyn/maru/commit/240ba5cbb4662f385d0a53143521a30354b91027))
* **desktop:** offer This Mac first when connecting iCloud on a Mac ([1fe4c1f](https://github.com/chaeyn/maru/commit/1fe4c1f1d4ec12fcec0e48a9cc59a56cd31e7cd6))
* **desktop:** reopen the last viewed chat after a restart or update ([867e9d6](https://github.com/chaeyn/maru/commit/867e9d63e1db14fb2fe48c9c2abd816a1efdc997))
* **desktop:** reopen the last viewed chat after a restart or update ([#1025](https://github.com/chaeyn/maru/issues/1025)) ([084358f](https://github.com/chaeyn/maru/commit/084358fbc190bb82b4d9e375b834af50d2a4a6b2))
* **desktop:** sign in a second Google account per connector ([5773f05](https://github.com/chaeyn/maru/commit/5773f05fa3fe1649f960d46c45040e15a1f0289c))
* **desktop:** sign in a second Google account per connector ([#1016](https://github.com/chaeyn/maru/issues/1016)) ([7c6d698](https://github.com/chaeyn/maru/commit/7c6d6981a0e48cf077e0a5882eebb65657609d33)), closes [#1012](https://github.com/chaeyn/maru/issues/1012)
* **desktop:** translate artifacts, documents, and collections ([76ac651](https://github.com/chaeyn/maru/commit/76ac65104e4b91e5b87c6b9bb203685c4d1fc572))
* **desktop:** translate connectors, memory, and notification settings ([263f1f2](https://github.com/chaeyn/maru/commit/263f1f2beb023ec295317f4d397029aef693be7c))
* **desktop:** translate device, connection, setup, update, and cleanup settings ([01b2d8d](https://github.com/chaeyn/maru/commit/01b2d8d6c0a8c81fe50017de688a824101e6e556))
* **desktop:** translate model, subscription, and account settings ([3c85ad8](https://github.com/chaeyn/maru/commit/3c85ad85bc4991b600c85cb5cbbb203cdb3601ea))
* **desktop:** translate routines, schedules, jobs, and workers ([567ebf9](https://github.com/chaeyn/maru/commit/567ebf984bfbcbdf970b32148199e7dcef59e93f))
* **desktop:** translate the browser view, links, and approvals ([ac03605](https://github.com/chaeyn/maru/commit/ac036052a687ecd6fc6c95592167d5bd25f8b172))
* **desktop:** translate the chat thread, messages, and timeline ([99e7c5c](https://github.com/chaeyn/maru/commit/99e7c5cdb6435d4ec1e72e5f2c7cce7961bfb601))
* **desktop:** translate the composer, attachments, and chat controls ([f455e2b](https://github.com/chaeyn/maru/commit/f455e2b03bd9d95e6ee030519add20a432d912bb))
* **desktop:** translate the sidebar, command palette, and bot dialogs ([9e5796a](https://github.com/chaeyn/maru/commit/9e5796af5d7c4790944539426b0ffdf28573657d))
* **desktop:** translate the workspace, panes, and terminals ([a3dbe83](https://github.com/chaeyn/maru/commit/a3dbe83421c2dbcaf7d1e637acd9e278871dbddb))
* **install:** add the Worker that serves install.sh and llms.txt from R2 ([0e49665](https://github.com/chaeyn/maru/commit/0e49665248a4eaca458fe417f2076c5b1769ea2b))
* **server:** add an iCloud catalog plugin for Mail, Calendar, Reminders, and Contacts ([#1017](https://github.com/chaeyn/maru/issues/1017)) ([3521858](https://github.com/chaeyn/maru/commit/35218587e5c4272c727f028d041737efdf286df4)), closes [#1013](https://github.com/chaeyn/maru/issues/1013)
* **server:** add an iCloud Mail catalog plugin ([5f65604](https://github.com/chaeyn/maru/commit/5f65604636aeec95d1a58969bdfce5fa3ff7ca88))
* **server:** follow ssh Worker transcripts and stream Claude Code replies ([355852c](https://github.com/chaeyn/maru/commit/355852c8c7634ac2bb677f28c5c61b986f1bcda1))
* **server:** follow ssh Worker transcripts and stream Claude Code replies ([#1030](https://github.com/chaeyn/maru/issues/1030)) ([a7a845c](https://github.com/chaeyn/maru/commit/a7a845c168b1f14a0cb971bbf98527a9344a911c))
* **server:** reach iCloud through macOS on a joined Mac ([6af0273](https://github.com/chaeyn/maru/commit/6af02736f271de9964f9f1accd31aad01f35dad5))
* **server:** read usage on every device's seat of an agent ([7091ac9](https://github.com/chaeyn/maru/commit/7091ac9f09c69550e1ec642aef894fbb325a414e))
* **server:** show usage for every device's seat of an agent ([#1028](https://github.com/chaeyn/maru/issues/1028)) ([c504d5a](https://github.com/chaeyn/maru/commit/c504d5aab05696d896a75a19a35527cdb35f9660))
* **server:** widen the iCloud plugin to Calendar, Reminders, and Contacts ([0fdcb76](https://github.com/chaeyn/maru/commit/0fdcb7650ec4030262bca2bce94a2c120829e5a7))


### Bug Fixes

* **desktop:** clear the Copied reset timer when a message unmounts ([4894bbd](https://github.com/chaeyn/maru/commit/4894bbd57700e950054a173b4df69783a03b5c49))
* **desktop:** even padding in the choice card and a centered option key ([03e1eb4](https://github.com/chaeyn/maru/commit/03e1eb42364520e01a36400311d3641785c7f9a4))
* **desktop:** even padding in the choice card and a centered option key ([#1027](https://github.com/chaeyn/maru/issues/1027)) ([a2913c7](https://github.com/chaeyn/maru/commit/a2913c7a60d111b88e1950cf9b8c5a4afafba072))
* **desktop:** follow a language change in routine schedules, location names, and default page names ([cd4719f](https://github.com/chaeyn/maru/commit/cd4719f8952b9e4540176efc21548707adf08983))
* **desktop:** give every pinned bot tile the same height ([f479828](https://github.com/chaeyn/maru/commit/f479828fdf08f73773a266e6f9e5190a56792cf5))
* **desktop:** give every pinned bot tile the same height ([#1018](https://github.com/chaeyn/maru/issues/1018)) ([d15bc83](https://github.com/chaeyn/maru/commit/d15bc836c7b33bd6d3d35e42216f80432369c0b1))
* **desktop:** keep Korean words whole when wrapping and enlarge task checkboxes ([89d1eea](https://github.com/chaeyn/maru/commit/89d1eea2b69b5b074f53bd1b1b524493a74d595f))
* **desktop:** keep the chat scroll button hidden behind an open modal ([92fc2e3](https://github.com/chaeyn/maru/commit/92fc2e3d81cc1b276cc6b01a05d1e132bc972dbe))
* **desktop:** lay out Memory settings dialogs and file lists ([18e6b68](https://github.com/chaeyn/maru/commit/18e6b68c55aae74a28340a8192c4247646cbe4ab))
* **desktop:** lay out Memory settings dialogs and file lists ([#1037](https://github.com/chaeyn/maru/issues/1037)) ([a4297a9](https://github.com/chaeyn/maru/commit/a4297a905c62da853ec88d64bb297e80fb62c3f6))
* **desktop:** mark [@mentions](https://github.com/mentions) in sent messages and open the bot or team on click ([3443088](https://github.com/chaeyn/maru/commit/3443088ae479ce699c6ac888fb1b6518ef356a6c))
* **desktop:** mark [@mentions](https://github.com/mentions) in sent messages and open the bot or team on click ([#1032](https://github.com/chaeyn/maru/issues/1032)) ([84efbea](https://github.com/chaeyn/maru/commit/84efbeaa7a13530594b85285e4b7804aef71ad7b))
* **desktop:** name this computer in the chosen language in terminal location chips ([4550d00](https://github.com/chaeyn/maru/commit/4550d00786859001a402ea33cdf03e9b72423435))
* **desktop:** pass the last-chat store only from the main window shell ([4e78bff](https://github.com/chaeyn/maru/commit/4e78bff1f0e03fa9dcfef2058190d12a5684874e))
* **desktop:** stop a scrolled-to Usage detail below its sticky header ([c97ef97](https://github.com/chaeyn/maru/commit/c97ef97acd592e65bba874abb3f6b34d02869a6d))
* **server:** let the bot read a direct-chat [@mention](https://github.com/mention) and decide the handoff ([9e3f7a1](https://github.com/chaeyn/maru/commit/9e3f7a11c725d53744d6de72309aa66d3e400e58))
* **server:** let the bot read a direct-chat [@mention](https://github.com/mention) and decide the handoff ([#1038](https://github.com/chaeyn/maru/issues/1038)) ([563afd2](https://github.com/chaeyn/maru/commit/563afd264adce30bfce864474ef918980ee6730a))


### Performance Improvements

* second measured performance pass ([#1015](https://github.com/chaeyn/maru/issues/1015)) ([2834df6](https://github.com/chaeyn/maru/commit/2834df6dff46a57f2a4301d56a0ad20a8d8eeeb2))
* **server:** load the agent detector only for maru agent ([085c8c5](https://github.com/chaeyn/maru/commit/085c8c563075a287886ffd6ecb447f7726043497))
* **server:** read an older conversation page through the seq index ([c4e64d0](https://github.com/chaeyn/maru/commit/c4e64d09df462e655b950d65da538de425410d27))
* **server:** render each event once for every subscriber ([1e364ee](https://github.com/chaeyn/maru/commit/1e364ee79782a2e2c82eccfff739de5cb5a0df23))


### Miscellaneous Chores

* release 0.1.3 ([f4fa865](https://github.com/chaeyn/maru/commit/f4fa865bb2ee9a8cb4b2518e615bf2bc0a6bbddc))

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
