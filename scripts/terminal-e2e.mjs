#!/usr/bin/env node
/**
 * Opens terminals in the production build: `npm run e2e:terminal`.
 *
 * Launches the built app (minified renderer, node-pty loaded with the first
 * terminal) or a packaged app (`--app`), not fake mode, with a throwaway HOME,
 * user-data folder, and tmux socket, and drives it over the DevTools protocol:
 *
 * 1. Cmd/Ctrl+T, New terminal: the pane goes live and a typed command runs.
 * 2. Quit, end the shell, relaunch: the pane says the terminal ended; its
 *    New terminal button opens a live one.
 *
 * Both steps run while each runs listing takes `--list-delay` seconds (a tmux
 * shim stalls `list-*`), like a Mac with a slow login shell or an SSH host.
 * A pane must not call a terminal it just opened "ended" because the listing
 * on screen was read before the terminal existed.
 *
 * Needs tmux 3.2 or newer and a node-pty that loads (Linux: built from
 * source; the Linux CI runner cannot build it, so this is not in `npm run
 * check`). Nothing here touches the user's tmux server, settings, or Gateway.
 *
 * Options:
 *   --skip-build        use the existing apps/desktop/out as is
 *   --app <path>        a packaged app's executable instead of apps/desktop/out
 *                       (release/linux-unpacked/Maru, Maru.app/Contents/MacOS/Maru)
 *   --list-delay <s>    seconds each listing stalls (default 6)
 *
 * Linux without a display re-runs itself under xvfb-run.
 */
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { connect } from "./bench-desktop.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const appDir = path.join(root, "apps", "desktop");
const ENDED = "This terminal ended when Maru quit.";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const SAME_ACTION_GUARD_MS = 50;

/** @param {string[]} argv */
export function parseArgs(argv) {
  const options = { skipBuild: false, app: null, listDelay: 6 };
  for (let at = 0; at < argv.length; at += 1) {
    const arg = argv[at];
    if (arg === "--skip-build") options.skipBuild = true;
    else if (arg === "--app") {
      const value = argv[++at];
      if (!value) throw new Error("--app needs a path");
      options.app = path.resolve(value);
    } else if (arg === "--list-delay") {
      const value = Number(argv[++at]);
      if (!Number.isFinite(value) || value < 0)
        throw new Error("--list-delay needs seconds");
      options.listDelay = value;
    } else throw new Error(`unknown option ${arg}`);
  }
  return options;
}

/** True for tmux 3.2 and newer, which Maru's viewers need (`attach-session -f`). */
export function tmuxSupported(versionLine) {
  const match = /tmux (?:next-)?(\d+)\.(\d+)/.exec(versionLine);
  if (!match) return false;
  const [major, minor] = [Number(match[1]), Number(match[2])];
  return major > 3 || (major === 3 && minor >= 2);
}

/**
 * A `tmux` that stalls `list-*` while `flag` exists and records each finished
 * listing in `log`, in front of the real one.
 */
export function tmuxShim({ realTmux, flag, log, delaySeconds }) {
  const quote = (value) => `'${value.replaceAll("'", `'\\''`)}'`;
  return `#!/bin/sh
case " $* " in *" list-"*) listing=1;; *) listing=0;; esac
if [ "$listing" = 1 ] && [ -f ${quote(flag)} ]; then sleep ${delaySeconds}; fi
${quote(realTmux)} "$@"
status=$?
if [ "$listing" = 1 ]; then echo list >> ${quote(log)}; fi
exit $status
`;
}

function setUp(listDelay) {
  const realTmux = spawnSync("sh", ["-c", "command -v tmux"], {
    encoding: "utf8",
  }).stdout.trim();
  if (!realTmux) throw new Error("tmux is not installed");
  const version = spawnSync(realTmux, ["-V"], { encoding: "utf8" }).stdout;
  if (!tmuxSupported(version))
    throw new Error(`needs tmux 3.2 or newer, found ${version.trim()}`);
  const home = mkdtempSync(path.join(tmpdir(), "maru-term-e2e-"));
  // tmux socket paths are short; a deep tmpdir would not fit.
  const socketDir = mkdtempSync("/tmp/maru-e2e-");
  const shimDir = path.join(home, "shim");
  mkdirSync(shimDir);
  const flag = path.join(home, "slow-listing");
  const log = path.join(home, "listings.log");
  writeFileSync(
    path.join(shimDir, "tmux"),
    tmuxShim({ realTmux, flag, log, delaySeconds: listDelay }),
  );
  chmodSync(path.join(shimDir, "tmux"), 0o755);
  const userData = path.join(home, "user-data");
  mkdirSync(userData, { recursive: true });
  writeFileSync(
    path.join(userData, "setup-check.json"),
    JSON.stringify({ dismissedAt: 1 }),
  );
  const env = { ...process.env };
  for (const name of Object.keys(env)) {
    if (/^(MARU_|OPENCLAW_|TMUX)/.test(name)) delete env[name];
  }
  Object.assign(env, {
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, ".config"),
    MARU_USER_DATA_DIR: userData,
    MARU_GATEWAY_URL: "ws://127.0.0.1:9",
    TMUX_TMPDIR: socketDir,
    PATH: `${shimDir}:${process.env.PATH ?? "/usr/bin:/bin"}`,
    SHELL: "/bin/sh",
    ELECTRON_ENABLE_LOGGING: "1",
  });
  const tmux = (...args) =>
    spawnSync(realTmux, args, { encoding: "utf8", env });
  const listings = () => {
    try {
      return readFileSync(log, "utf8").split("\n").filter(Boolean).length;
    } catch {
      return 0;
    }
  };
  return {
    home,
    userData,
    env,
    tmux,
    listings,
    slow: (on) =>
      on ? writeFileSync(flag, "") : rmSync(flag, { force: true }),
    tearDown: () => {
      tmux("kill-server");
      rmSync(home, { recursive: true, force: true, maxRetries: 3 });
      rmSync(socketDir, { recursive: true, force: true });
    },
  };
}

async function launch(world, app) {
  const electron = createRequire(path.join(appDir, "package.json"))("electron");
  const args = ["--remote-debugging-port=0", "--use-mock-keychain"];
  if (process.platform === "linux") args.push("--no-sandbox");
  const child = spawn(app ?? electron, app ? args : [appDir, ...args], {
    env: world.env,
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  const browserUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`no debugging port:\n${stderr}`)),
      30_000,
    );
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
      const match = /DevTools listening on (ws:\/\/\S+)/.exec(stderr);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`app exited with ${code}:\n${stderr}`));
    });
  });
  const list = `http://${new URL(browserUrl).host}/json/list`;
  let target;
  for (let attempt = 0; attempt < 300 && !target; attempt += 1) {
    target = (await fetch(list).then((r) => r.json())).find(
      (entry) => entry.type === "page" && entry.url.includes("index.html"),
    );
    if (!target) await sleep(50);
  }
  if (!target) throw new Error("the main window never appeared");
  const cdp = await connect(target.webSocketDebuggerUrl);
  const errors = [];
  await cdp.send("Runtime.enable");
  // connect() only resolves replies; listen for thrown exceptions separately.
  const events = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve) =>
    events.addEventListener("open", resolve, { once: true }),
  );
  events.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data));
    if (message.method === "Runtime.exceptionThrown")
      errors.push(
        message.params.exceptionDetails.exception?.description ??
          message.params.exceptionDetails.text,
      );
  });
  events.send(JSON.stringify({ id: 1, method: "Runtime.enable" }));
  const close = async () => {
    events.close();
    cdp.close();
    if (child.exitCode === null) {
      child.kill("SIGTERM");
      await Promise.race([
        new Promise((resolve) => child.once("exit", resolve)),
        sleep(5000).then(() => child.kill("SIGKILL")),
      ]);
    }
  };
  return { cdp, errors, close };
}

/** Runs in the page: the terminal panes' visible state. */
function terminalPanes() {
  return [...document.querySelectorAll("[data-pane-id]")]
    .filter((pane) => !pane.querySelector("[data-pane-id]"))
    .map((pane) => {
      const tab = document.querySelector(
        `[role='tab'][aria-selected='true'][aria-controls='${pane.id}']`,
      );
      const header = tab
        ?.closest(".workspace-tab-strip")
        ?.querySelector(".workspace-tab-actions");
      return {
        id: pane.getAttribute("data-pane-id"),
        text: [header?.innerText, pane.innerText].filter(Boolean).join("\n"),
        canvas: Boolean(pane.querySelector("canvas")),
      };
    });
}

async function waitFor(cdp, what, test, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await cdp.evaluate(terminalPanes);
    if (test(last)) return last;
    await sleep(100);
  }
  throw new Error(`${what}: timed out; panes: ${JSON.stringify(last)}`);
}

async function waitForListings(world, count, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (world.listings() < count) {
    if (Date.now() > deadline) throw new Error("the runs listing never came");
    await sleep(50);
  }
  // The answer still has to cross IPC and render.
  await sleep(300);
}

function slowListings(world) {
  const log = path.join(world.userData, "logs", "main.log");
  if (!existsSync(log)) return 0;
  return readFileSync(log, "utf8")
    .split("\n")
    .filter((line) => line.includes("listing took")).length;
}

async function waitForSlowListing(world, count, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (slowListings(world) <= count) {
    if (Date.now() > deadline) throw new Error("the stalled listing never came back");
    await sleep(100);
  }
}

async function press(cdp, key, mac, shift = false) {
  const modifiers = (mac ? 4 : 2) | (shift ? 8 : 0);
  for (const type of ["keyDown", "keyUp"])
    await cdp.send("Input.dispatchKeyEvent", {
      type,
      key: shift ? key.toUpperCase() : key,
      code: `Key${key.toUpperCase()}`,
      windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0),
      modifiers,
    });
}

async function pressNamedKey(cdp, key, windowsVirtualKeyCode, text) {
  for (const type of ["keyDown", "keyUp"])
    await cdp.send("Input.dispatchKeyEvent", {
      type,
      key,
      code: key,
      windowsVirtualKeyCode,
      ...(type === "keyDown" && text ? { text } : {}),
    });
}

function closeDialogState() {
  const dialog = document.querySelector("[role='dialog']");
  if (!dialog) return null;
  const active = document.activeElement;
  return {
    title: dialog.querySelector(".runs-dialog-title")?.textContent?.trim() ?? "",
    activeTag: active?.tagName ?? "",
    activeText: active?.textContent?.trim() ?? "",
  };
}

async function waitForDialog(cdp, expectedOpen, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await cdp.evaluate(closeDialogState);
    if (Boolean(last) === expectedOpen) return last;
    await sleep(50);
  }
  throw new Error(
    `dialog ${expectedOpen ? "open" : "closed"} timed out; last: ${JSON.stringify(last)}`,
  );
}

function clickButton(label, selector) {
  const button = [...document.querySelectorAll(selector)].find((element) =>
    element.textContent.trim().startsWith(label),
  );
  button?.click();
  return Boolean(button);
}

const live = (pane) => pane.canvas && /\bLive\b/.test(pane.text);

/** Runs in the page: the centre of the live terminal's canvas. */
function terminalCentre() {
  const canvas = document.querySelector("[data-pane-id] canvas");
  if (!canvas) return null;
  const box = canvas.getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

/** Clicks into the terminal (opening one does not take focus), types, and waits for the output. */
async function typeAndSee(world, cdp, marker) {
  const centre = await cdp.evaluate(terminalCentre);
  if (!centre) throw new Error("no terminal canvas to type into");
  for (const type of ["mousePressed", "mouseReleased"])
    await cdp.send("Input.dispatchMouseEvent", {
      type,
      ...centre,
      button: "left",
      clickCount: 1,
    });
  // Key by key: the terminal reads key events, not text insertion.
  for (const char of `echo ${marker}-$((6*7))`) {
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: char,
      text: char,
    });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: char });
  }
  for (const type of ["keyDown", "keyUp"])
    await cdp.send("Input.dispatchKeyEvent", {
      type,
      key: "Enter",
      code: "Enter",
      windowsVirtualKeyCode: 13,
      ...(type === "keyDown" ? { text: "\r" } : {}),
    });
  const deadline = Date.now() + 10_000;
  let screen = "";
  while (Date.now() < deadline) {
    screen = world.tmux("capture-pane", "-p", "-t", "maru-term:").stdout ?? "";
    if (screen.includes(`${marker}-42`)) return;
    await sleep(100);
  }
  throw new Error(
    `typed "${marker}" but the shell never printed it; tmux shows:\n${screen.trim()}`,
  );
}

async function run(options) {
  const mac = process.platform === "darwin";
  const world = setUp(options.listDelay);
  const steps = [];
  const step = async (name, fn) => {
    try {
      await fn();
      steps.push({ name, ok: true });
      console.log(`  ok    ${name}`);
    } catch (error) {
      steps.push({ name, ok: false });
      console.log(
        `  FAIL  ${name}\n        ${String(error.message ?? error)
          .split("\n")
          .join("\n        ")}`,
      );
    }
  };
  // The new pane must go live well before a stalled listing could come back.
  const soon = Math.max(1000, options.listDelay * 1000 - 1000);
  try {
    let app = await launch(world, options.app);
    await waitForListings(world, 1, 30_000);
    await step(
      "New terminal from Cmd/Ctrl+T goes live with a slow listing",
      async () => {
        world.slow(true);
        await press(app.cdp, "t", mac);
        await waitFor(
          app.cdp,
          "New pane picker",
          (panes) => panes.some((pane) => pane.text.includes("Open a shell")),
          5000,
        );
        if (
          !(await app.cdp.evaluate(
            clickButton,
            "New terminal",
            ".pane-new-option",
          ))
        )
          throw new Error("no New terminal option");
        await waitFor(
          app.cdp,
          "a live terminal pane",
          (panes) => panes.some(live),
          soon,
        );
        const panes = await app.cdp.evaluate(terminalPanes);
        if (panes.some((pane) => pane.text.includes(ENDED)))
          throw new Error(`a pane says "${ENDED}"`);
      },
    );
    await step("typing runs in that shell (node-pty loaded)", () =>
      typeAndSee(world, app.cdp, "maru-e2e-first"),
    );
    world.slow(false);
    await app.close();
    if (app.errors.length)
      console.log(`  page errors: ${app.errors.join("\n")}`);

    // Quit, and the shell is gone: tmux died with the computer, or it was a plain shell.
    world.tmux("kill-server");
    const before = world.listings();
    app = await launch(world, options.app);
    let stalled = 0;
    await step(
      "after a relaunch the pane says the terminal ended",
      async () => {
        await waitForListings(world, before + 1, 30_000);
        await waitFor(
          app.cdp,
          "the ended pane",
          (panes) => panes.some((pane) => pane.text.includes(ENDED)),
          10_000,
        );
      },
    );
    await step(
      "its New terminal button opens a live terminal with a slow listing",
      async () => {
        stalled = slowListings(world);
        world.slow(true);
        if (
          !(await app.cdp.evaluate(
            clickButton,
            "New terminal",
            ".pane-unavailable button",
          ))
        )
          throw new Error("no New terminal button in the ended pane");
        await waitFor(
          app.cdp,
          "a live terminal pane",
          (panes) =>
            panes.some(live) &&
            !panes.some((pane) => pane.text.includes(ENDED)),
          soon,
        );
      },
    );
    await step("typing runs in the new shell", () =>
      typeAndSee(world, app.cdp, "maru-e2e-second"),
    );
    await step(
      "Cmd/Ctrl+Shift+W close dialog focuses Close terminal, Escape cancels, Enter closes",
      async () => {
        world.slow(false);
        await waitForSlowListing(world, stalled, 20_000);
        const afterListing = await app.cdp.evaluate(terminalPanes);
        if (!afterListing.some(live) || afterListing.some((pane) => pane.text.includes(ENDED)))
          throw new Error(
            `a listing that timed out ended the live terminal: ${JSON.stringify(afterListing)}`,
          );
        const firstAt = Date.now();
        await press(app.cdp, "w", mac, !mac);
        const first = await waitForDialog(app.cdp, true, 5000);
        if (first.activeTag !== "BUTTON" || first.activeText !== "Close terminal")
          throw new Error(`expected Close terminal focused, got ${JSON.stringify(first)}`);
        await pressNamedKey(app.cdp, "Escape", 27);
        await waitForDialog(app.cdp, false, 5000);
        const afterEsc = await app.cdp.evaluate(terminalPanes);
        if (!afterEsc.some(live))
          throw new Error("Escape closed the terminal instead of cancelling");

        await sleep(Math.max(0, firstAt + SAME_ACTION_GUARD_MS * 2 - Date.now()));
        await press(app.cdp, "w", mac, !mac);
        const second = await waitForDialog(app.cdp, true, 5000);
        if (second.activeTag !== "BUTTON" || second.activeText !== "Close terminal")
          throw new Error(`expected Close terminal focused, got ${JSON.stringify(second)}`);
        await pressNamedKey(app.cdp, "Enter", 13, "\r");
        await waitForDialog(app.cdp, false, 5000);
        await waitFor(
          app.cdp,
          "terminal pane closed after Enter",
          (panes) => !panes.some(live),
          5000,
        );
      },
    );
    await app.close();
    if (app.errors.length) {
      steps.push({ name: "no page errors", ok: false });
      console.log(`  FAIL  page errors:\n${app.errors.join("\n")}`);
    }
  } finally {
    const log = path.join(world.userData, "logs", "main.log");
    if (steps.some((s) => !s.ok) && existsSync(log))
      console.log(`\nmain.log:\n${readFileSync(log, "utf8")}`);
    world.tearDown();
  }
  return steps.every((s) => s.ok);
}

function needsXvfb() {
  return (
    process.platform === "linux" &&
    !process.env.DISPLAY &&
    !process.env.WAYLAND_DISPLAY
  );
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (needsXvfb()) {
    const rerun = spawnSync(
      "xvfb-run",
      ["-a", process.execPath, ...process.argv.slice(1)],
      { stdio: "inherit" },
    );
    process.exit(rerun.status ?? 1);
  }
  if (!options.app && !options.skipBuild) {
    console.log("==> building apps/desktop");
    const build = spawnSync(
      "npm",
      ["run", "build", "-w", "@chaeyn/maru-desktop"],
      {
        cwd: root,
        stdio: ["ignore", "ignore", "inherit"],
      },
    );
    if (build.status) process.exit(build.status);
  }
  console.log(
    `==> terminals in ${options.app ?? "apps/desktop/out"} (listing stalls ${options.listDelay} s)`,
  );
  const ok = await run(options);
  console.log(ok ? "\nterminal e2e passed" : "\nterminal e2e FAILED");
  process.exit(ok ? 0 : 1);
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
