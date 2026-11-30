# Install Maru

This guide installs the Maru desktop app on your Mac and Maru Server on your Mac or on another computer you reach with ssh. It takes about 15 minutes.

Using an AI coding agent? Give it the repository link and ask it to install Maru. It follows [INSTALL_FOR_AGENTS.md](../INSTALL_FOR_AGENTS.md), which has the same steps with a check after each one.

## What you need

- A Mac with Apple Silicon (M1 or newer). The desktop app is built for macOS arm64 only.
- Access to the private `chaeyn/maru` repository on GitHub (Maru is in pre-alpha).
- For the server: macOS or Linux, Node 24 or newer with npm, tmux 3.2 or newer, and 1 GB of free disk. On Linux also `make`, `python3`, and a C++ compiler.

## 1. Install the tools

Install [Homebrew](https://brew.sh) if you do not have it, then:

```sh
brew install git gh node tmux
gh auth login
```

Check that `node -p 'process.versions.node'` prints 24 or higher.

## 2. Get the source

```sh
gh repo clone chaeyn/maru "$HOME/maru-source"
```

If this fails, your GitHub account has no access yet: accept the repository invitation first.

## 3. Install the app

```sh
MARU_CHANNEL=beta sh "$HOME/maru-source/scripts/install.sh"
```

The installer reads the Beta feed at `https://releases.maru.chaeyn.com/desktop/0/beta/`, downloads the app zip it names, checks its SHA-512, and copies `Maru.app` into `/Applications`. Add `--dry-run` to see the plan without installing.

Prefer to download it yourself? The `path:` line of `latest-mac.yml` in that folder names the current zip in its version folder. A Beta build is signed but not notarized, so if you download it in a browser, macOS blocks the first open: right-click Maru → **Open** → **Open**, or run `xattr -dr com.apple.quarantine /Applications/Maru.app`.

## 4. Install Maru Server

Maru Server holds your bots and conversations and keeps working while the app is closed. Pick one place.

**This Mac.** Good for trying Maru. Bots stop when the Mac sleeps.

```sh
MARU_SERVER_SOURCE="$HOME/maru-source" sh "$HOME/maru-source/scripts/install.sh" --server --service
~/.local/bin/maru status
```

**Another computer over ssh.** Recommended when a computer stays on. Make sure `ssh <host>` works with a key and no prompt, then copy the source over and install there:

```sh
git -C "$HOME/maru-source" archive --format=tar HEAD \
  | ssh <host> 'rm -rf ~/maru-source && mkdir -p ~/maru-source && tar -xf - -C ~/maru-source'
ssh <host> 'MARU_SERVER_SOURCE="$HOME/maru-source" sh "$HOME/maru-source/scripts/install.sh" --server --service'
ssh <host> '~/.local/bin/maru status'
```

On a Linux host, run `sudo loginctl enable-linger $USER` there once so the server keeps running after you sign out.

The installer builds the server into `~/.local/share/maru-server`, links `~/.local/bin/maru`, and with `--service` starts it as a user service (launchd on macOS, systemd on Linux). `maru status` prints `status: running` when it works. The server listens on `127.0.0.1:8787` only. Its data is in `~/.maru`.

Why not the one-line `curl … | sh` install? Without `MARU_SERVER_SOURCE`, the installer downloads the source of a GitHub release, and that needs a public repository. Until then, build from your checkout as above.

## 5. Pair the app

Open Maru. The chat area shows **Get started**.

1. Under **Choose where Maru lives**, pick **This computer** or **Another computer I sign in to over ssh** (then pick your host). The app finds the server you installed, gets a pairing code from it, and connects.
2. **Connect an account** opens **Settings → Models**. Add an API key or sign in to a subscription. A Claude subscription uses Claude Code on the server computer.
3. **Create your first bot**, and send it a message.

To pair by hand instead, run `maru device pair "My Mac"` on the server. It prints a code that works once, for ten minutes. In **Settings → Connection**, enter the server address (`ws://127.0.0.1:8787` when the server runs on this Mac) and the code, and press **Pair**.

## 6. Stay up to date

In **Settings → General → Updates**, set **Channel** to **Beta**. The app then updates itself from the Beta feed.

To update the server, pull the source and run the step 4 command again:

```sh
git -C "$HOME/maru-source" pull --ff-only
```

The installer prints the command that restarts the service.

## When something goes wrong

- **The app does not connect.** The main window and **Settings → Connection** name the cause. **Settings → Connection → Diagnostics** has **Copy diagnostics** and **Open logs folder**. The app log is `~/Library/Application Support/Maru/logs/main.log`.
- **From a terminal**, `/Applications/Maru.app/Contents/MacOS/Maru --diag` prints the build, the connection without secrets, and the result of one connect attempt.
- **The server.** `maru status` and `maru doctor`. The server log is `~/.maru/logs/daemon.log`. Restart it with `launchctl kickstart -k gui/$(id -u)/com.maru.server` (macOS) or `systemctl --user restart maru.service` (Linux).
- **A missing tool.** **Settings → Setup check** lists the tools each computer needs, with an Install or Copy command.
- **Remove a paired device.** `maru device ls`, then `maru device revoke <id>`.

Still stuck? Ask in [GitHub Discussions](https://github.com/chaeyn/maru/discussions) or [open an issue](https://github.com/chaeyn/maru/issues/new/choose).
