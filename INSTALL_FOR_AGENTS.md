# Install Maru: steps for an AI agent

You are an AI agent on the user's Mac. The user asked you to install Maru, for example with "<repo link> install this on my Mac". This file is everything you need. Follow the steps in order. Every step has a check. Do not go to the next step until the check passes.

People read the same steps in [docs/install.md](docs/install.md).

## Rules

- **Never ask for a secret in chat.** No passwords, tokens, API keys, or sign-in codes. Model accounts and app sign-ins happen in the Maru app. GitHub sign-in happens in the user's own terminal with `gh auth login`.
- **Ask before `sudo`** and before anything that needs the user's password. Give the user the command and let them run it in their own terminal.
- **Do not change git config, shell profiles, or ssh config** without asking.
- **Stop and report** when a check still fails after the fix in this file. Quote the last error line. Do not guess other fixes that delete data.

## What you will install

| Part | Where | What it is |
| --- | --- | --- |
| Maru desktop app | this Mac, `/Applications/Maru.app` | The app the user works in |
| Maru Server | this Mac, or a computer the user reaches over ssh | Runs the bots and keeps the data. The command is `maru` |

Maru is pre-alpha and the repository is private, so the server is built from a checkout of the repository. The app comes from the Beta feed `https://releases.maru.chaeyn.com/desktop/0/beta/`.

## Step 1. Check the Mac

```sh
uname -sm
```

**Check:** prints `Darwin arm64`.

**If not:** stop. The desktop app is built for Apple Silicon Macs only. Tell the user Maru does not run on this Mac yet.

## Step 2. Install the tools

Maru needs Homebrew, git, the GitHub CLI `gh`, Node 24 or newer with npm, and tmux 3.2 or newer.

```sh
brew --version
```

**If `brew` is not found:** Homebrew asks for the user's password, so the user runs it. Give them this command for their own terminal, then wait:

```sh
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
```

After it finishes, open a new shell or run `eval "$(/opt/homebrew/bin/brew shellenv)"`.

Then install what is missing:

```sh
brew install git gh node tmux
```

**Check:**

```sh
git --version
gh --version
node -p 'process.versions.node'
npm --version
tmux -V
```

All five print a version. Node is `24` or higher. tmux is `3.2` or higher.

**If Node is below 24:** run `brew upgrade node`. If an older Node from another manager (nvm, Volta) comes first on `PATH`, tell the user and ask before changing it.

## Step 3. Get access to the repository

The repository `chaeyn/maru` is private.

```sh
gh auth status
```

**If it says you are not logged in:** ask the user to run `gh auth login` in their own terminal and follow it. Do not ask for the token.

```sh
gh repo view chaeyn/maru --json name
```

**Check:** prints `{"name":"maru"}`.

**If it fails with "Could not resolve to a Repository":** the signed-in GitHub account has no access. Ask the user to accept the repository invitation on GitHub (or to sign in with the invited account), then run the check again.

## Step 4. Get the source

```sh
gh repo clone chaeyn/maru "$HOME/maru-source"
```

If the folder already exists from an earlier try, update it instead:

```sh
git -C "$HOME/maru-source" pull --ff-only
```

**Check:**

```sh
test -f "$HOME/maru-source/scripts/install.sh" && echo ok
```

prints `ok`.

## Step 5. Install the desktop app

The installer downloads the Beta app zip that `latest-mac.yml` names, checks its SHA-512, and copies `Maru.app` into `/Applications` (or `~/Applications` when `/Applications` is not writable). It also installs tmux with Homebrew when it is missing.

```sh
MARU_CHANNEL=beta sh "$HOME/maru-source/scripts/install.sh"
```

**Check:** the last line is `maru install: done (channel=0/beta)`, and the app version matches the feed:

```sh
curl -fsSL https://releases.maru.chaeyn.com/desktop/0/beta/latest-mac.yml | grep '^version:'
defaults read /Applications/Maru.app/Contents/Info.plist CFBundleShortVersionString
```

Both print the same version (use `~/Applications/Maru.app` if the installer said so).

**If the installer fails:**

- `checksum mismatch` or `download failed`: run it again once. If it fails again, stop and report the line.
- `is not writable and no TTY to ask for sudo`: run it again with `MARU_INSTALL_DIR="$HOME/Applications"` in front.

**Manual fallback:** read the zip path from the `path:` line of `latest-mac.yml` (it points into the version folder, such as `../../v0.3.0-beta.1/Maru-0.3.0-beta.1-arm64-mac.zip`), download it with `curl` (not a browser, so macOS does not quarantine it), extract it, and copy the app:

```sh
base=https://releases.maru.chaeyn.com/desktop/0/beta
zip="$(curl -fsSL "$base/latest-mac.yml" | awk '/^path: / { print $2; exit }')"
curl -fL -o /tmp/Maru.zip "$base/$zip"
rm -rf /tmp/maru-zip && ditto -x -k /tmp/Maru.zip /tmp/maru-zip
rm -rf /Applications/Maru.app && cp -R /tmp/maru-zip/Maru.app /Applications/
```

## Step 6. Choose where Maru Server lives

Ask the user one question:

> Maru Server holds your bots and conversations and keeps working while the app is closed. Should it run on **this Mac** (good for trying Maru; bots stop when the Mac sleeps) or on **another computer you sign in to with ssh** (recommended when that computer stays on)?

Then do 6a or 6b.

### 6a. This Mac

```sh
MARU_SERVER_SOURCE="$HOME/maru-source" sh "$HOME/maru-source/scripts/install.sh" --server --service
```

This builds the server into `~/.local/share/maru-server`, links `~/.local/bin/maru`, and starts it as a user service (launchd). It takes a few minutes.

**Check:**

```sh
~/.local/bin/maru status
```

The first line is `status: running`, and a line reads `http: 127.0.0.1:8787`.

**If it fails:**

- `Maru Server needs Node 24 or newer`: go back to Step 2.
- `npm ci failed`: run `xcode-select --install` (the user confirms a dialog), then run the install again.
- `maru status` cannot reach the daemon: run `~/.local/bin/maru doctor` and read the log `~/.maru/logs/daemon.log`. Restart with `launchctl kickstart -k gui/$(id -u)/com.maru.server`.
- `add ~/.local/bin to PATH`: this is a note, not an error. Use the full path `~/.local/bin/maru` in this guide. Ask before editing the user's shell profile.

### 6b. Another computer over ssh

Ask the user for the ssh alias or host name (for example `home-server`). Below it is `<host>`.

**Check ssh works without a prompt** (Maru uses ssh with `BatchMode`, so a key is required):

```sh
ssh -o BatchMode=yes <host> 'uname -sm'
```

It prints `Linux …` or `Darwin …`. **If it asks for a password or fails:** the user sets up key login and accepts the host key once in their own terminal (`ssh <host>`). Do not handle their keys or passwords.

**Check the tools on the host:**

```sh
ssh <host> 'node -p process.versions.node; npm --version; tmux -V; df -h ~'
```

Node 24 or newer, npm, tmux 3.2 or newer, and at least 1 GB free. On Linux the build also needs `make`, `python3`, and a C++ compiler. If any is missing, give the user the install command for that host (for example `sudo apt-get install -y build-essential python3 tmux` on Debian or Ubuntu, and Node 24 from <https://nodejs.org>) and wait. If `node` is installed but not found here, it is only on the interactive `PATH` (nvm, for example); ask the user how they load it, and put that in front of the commands below.

**Copy the source to the host.** The host does not need GitHub access:

```sh
git -C "$HOME/maru-source" archive --format=tar HEAD \
  | ssh <host> 'rm -rf ~/maru-source && mkdir -p ~/maru-source && tar -xf - -C ~/maru-source'
```

**Install and start the server there:**

```sh
ssh <host> 'MARU_SERVER_SOURCE="$HOME/maru-source" sh "$HOME/maru-source/scripts/install.sh" --server --service'
```

**Check:**

```sh
ssh <host> '~/.local/bin/maru status'
```

The first line is `status: running`.

**On a Linux host, check that the server keeps running after the user signs out:**

```sh
ssh <host> 'loginctl show-user "$(id -un)" -p Linger --value'
```

If it prints `no`, ask the user to run this on the host: `sudo loginctl enable-linger $USER`.

**If it fails:** the installer's last `maru install:` line names the cause. Fix that and run the install again. Logs on the host: `~/.maru/logs/daemon.log`; restart with `systemctl --user restart maru.service` (Linux) or `launchctl kickstart -k gui/$(id -u)/com.maru.server` (macOS).

## Step 7. Pair the app with the server

Open the app:

```sh
open -a Maru
```

Ask the user to do this in the app (you cannot click for them):

1. The chat area shows **Get started**. Under **Choose where Maru lives**, pick the card that matches Step 6: **This computer** for 6a, or **Another computer I sign in to over ssh** for 6b, then pick or type `<host>`.
2. The dialog lists what it will do. Confirm. Because the server is already installed, the app skips the install, gets a pairing code from the server by itself, and connects.

**Check:** the app shows the server step as done, and on the server:

```sh
~/.local/bin/maru device ls                 # 6a
ssh <host> '~/.local/bin/maru device ls'    # 6b
```

lists a device of kind `client`.

**If the dialog fails:** it shows the stage and the reason. **Try again** reruns from that stage.

**Manual fallback for 6a (this Mac only):** print a one-time code:

```sh
~/.local/bin/maru device pair "My Mac"
```

It prints `code: <code>` and the time it expires (ten minutes). Ask the user to open **Settings → Connection** in the app, enter `ws://127.0.0.1:8787` as **Server address** and the code as **Pairing code**, and press **Pair**. A pairing code is not a secret the user must hide, but it works only once.

## Step 8. Connect a model and send a test message

The user does this in the app. Never ask for API keys in chat.

1. **Connect a model account.** Get started → **Connect an account** opens **Settings → Models**. The user adds an API key or signs in to a subscription there. A Claude subscription uses Claude Code on the server computer; **Settings → Setup check** shows whether it is installed.
2. **Create the first bot.** Get started → **Create your first bot**, then **Create**.
3. **Send a test message**, for example `Hello. What can you do?`

**Check:** the bot replies in the app. On the server, `~/.local/bin/maru bot ls` lists the bot.

**If there is no reply:** the conversation names the cause (for example a model account that is not usable). Open **Settings → Models** and check the account ring is green. For connection problems, **Settings → Connection → Diagnostics** has **Copy diagnostics** and **Open logs folder**.

## Step 9. Updates

Ask the user to open **Settings → General → Updates** and set **Channel** to **Beta**, so the app keeps updating from the Beta feed.

The server does not update itself during the private pre-alpha. To update it, repeat Step 4 (`git pull`) and the install command of Step 6a or 6b. The installer prints the command that restarts the service.

## Done

Tell the user:

- where the server runs (this Mac, or `<host>`),
- the app version from Step 5,
- that questions and feedback go to [GitHub Discussions](https://github.com/chaeyn/maru/discussions) and bugs to [GitHub issues](https://github.com/chaeyn/maru/issues/new/choose).
