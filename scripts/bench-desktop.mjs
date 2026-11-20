#!/usr/bin/env node
/**
 * Repeatable desktop performance benchmark: `npm run bench:desktop`.
 *
 * Launches the built Electron app in fake mode (synthetic data, no Gateway)
 * with a throwaway HOME and user-data folder, drives it over the Chrome
 * DevTools Protocol, and prints startup, long-thread, streaming, scroll,
 * idle, and memory numbers. Nothing here reads or writes real settings.
 *
 * Options:
 *   --runs <n>       startup launches to take the median of (default 5)
 *   --messages <n>   size of the long thread (default 600)
 *   --json <file>    also write the raw numbers as JSON
 *   --skip-build     use the existing apps/desktop/out as is
 *   --startup-only   skip the long-thread part
 *
 * Linux without a display re-runs itself under xvfb-run.
 */
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const appDir = path.join(root, "apps", "desktop");
const rendererDir = path.join(appDir, "out", "renderer");

/** @param {string[]} argv */
export function parseArgs(argv) {
  const options = {
    runs: 5,
    messages: 600,
    json: null,
    skipBuild: false,
    startupOnly: false,
  };
  for (let at = 0; at < argv.length; at += 1) {
    const arg = argv[at];
    if (arg === "--skip-build") options.skipBuild = true;
    else if (arg === "--startup-only") options.startupOnly = true;
    else if (arg === "--runs") options.runs = positive(argv[++at], "--runs");
    else if (arg === "--messages")
      options.messages = positive(argv[++at], "--messages");
    else if (arg === "--json") options.json = argv[++at] ?? null;
    else throw new Error(`unknown option ${arg}`);
  }
  return options;
}

function positive(value, name) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1)
    throw new Error(`${name} needs a positive whole number`);
  return number;
}

/** @param {number[]} values */
export function median(values) {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** @param {number[]} values @param {number} fraction */
export function percentile(values, fraction) {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[
    Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))
  ];
}

/** Sizes of what the renderer must download before it can paint. */
export function bundleSizes(dir = rendererDir) {
  const html = readFileSync(path.join(dir, "index.html"), "utf8");
  const assets = path.join(dir, "assets");
  const size = (name) => statSync(path.join(assets, name)).size;
  const referenced = [...html.matchAll(/assets\/([^"']+\.(?:js|css))/g)].map(
    (match) => match[1],
  );
  const all = readdirSync(assets);
  const sum = (names) => names.reduce((total, name) => total + size(name), 0);
  return {
    startupJsKb: kb(sum(referenced.filter((name) => name.endsWith(".js")))),
    startupCssKb: kb(sum(referenced.filter((name) => name.endsWith(".css")))),
    totalJsKb: kb(sum(all.filter((name) => name.endsWith(".js")))),
  };
}

const kb = (bytes) => Math.round(bytes / 102.4) / 10;
const round = (value, digits = 1) =>
  Number.isFinite(value) ? Number(value.toFixed(digits)) : value;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A minimal Chrome DevTools Protocol client on Node's built-in WebSocket. */
export async function connect(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener(
      "error",
      () => reject(new Error(`cannot open ${url}`)),
      {
        once: true,
      },
    );
  });
  let nextId = 0;
  const pending = new Map();
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data));
    const waiter = pending.get(message.id);
    if (!waiter) return;
    pending.delete(message.id);
    if (message.error) waiter.reject(new Error(message.error.message));
    else waiter.resolve(message.result);
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
  /** Runs `fn(...args)` in the page and returns its (awaited) JSON value. */
  const evaluate = async (fn, ...args) => {
    const result = await send("Runtime.evaluate", {
      expression: `(${fn})(...${JSON.stringify(args)})`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails)
      throw new Error(
        result.exceptionDetails.exception?.description ??
          result.exceptionDetails.text,
      );
    return result.result.value;
  };
  const metrics = async () => {
    const { metrics: list } = await send("Performance.getMetrics");
    return Object.fromEntries(
      list.map((metric) => [metric.name, metric.value]),
    );
  };
  return { send, evaluate, metrics, close: () => socket.close() };
}

/**
 * @param {{ messages?: number, query?: Record<string, string> }} options
 *   `query` adds URL parameters on top of `?fake=1` (ui-audit uses it).
 */
export async function launch({ messages = 0, query = {} }) {
  const home = mkdtempSync(path.join(tmpdir(), "maru-bench-"));
  const userData = path.join(home, "user-data");
  // A fresh profile would open the Setup check dialog over the chat.
  mkdirSync(userData, { recursive: true });
  writeFileSync(
    path.join(userData, "setup-check.json"),
    JSON.stringify({ dismissedAt: 1 }),
  );
  const electron = createRequire(path.join(appDir, "package.json"))("electron");
  const page = pathToFileURL(path.join(rendererDir, "index.html"));
  const search = new URLSearchParams({ fake: "1", ...query });
  if (messages) search.set("fakeLong", String(messages));
  page.search = `?${search}`;
  const env = { ...process.env };
  for (const name of Object.keys(env)) {
    if (/^(MARU_|OPENCLAW_)/.test(name)) delete env[name];
  }
  Object.assign(env, {
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, ".config"),
    MARU_USER_DATA_DIR: userData,
    // Nothing listens on the discard port, so the main process stays offline.
    MARU_GATEWAY_URL: "ws://127.0.0.1:9",
    ELECTRON_RENDERER_URL: page.href,
    ELECTRON_ENABLE_LOGGING: "1",
  });
  // A throwaway HOME has no login keychain; without the mock, macOS blocks
  // startup on a keychain prompt before the window opens.
  const args = [appDir, "--remote-debugging-port=0", "--use-mock-keychain"];
  if (process.platform === "linux") args.push("--no-sandbox");
  const startedAt = Date.now();
  const child = spawn(electron, args, {
    env,
    stdio: ["ignore", "ignore", "pipe"],
  });
  const close = async () => {
    if (child.exitCode === null) {
      child.kill("SIGTERM");
      await Promise.race([
        new Promise((resolve) => child.once("exit", resolve)),
        sleep(3000).then(() => child.kill("SIGKILL")),
      ]);
    }
    rmSync(home, { recursive: true, force: true, maxRetries: 3 });
  };
  try {
    const browserUrl = await new Promise((resolve, reject) => {
      let stderr = "";
      const timer = setTimeout(
        () =>
          reject(
            new Error(`Electron did not open a debugging port:\n${stderr}`),
          ),
        30_000,
      );
      child.stderr.on("data", (chunk) => {
        stderr += String(chunk);
        const match = /DevTools listening on (ws:\/\/\S+)/.exec(stderr);
        if (!match) return;
        clearTimeout(timer);
        resolve(match[1]);
      });
      child.once("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`Electron exited with ${code}:\n${stderr}`));
      });
    });
    const http = `http://${new URL(browserUrl).host}/json/list`;
    let target;
    for (let attempt = 0; attempt < 600 && !target; attempt += 1) {
      const list = await fetch(http).then((response) => response.json());
      target = list.find(
        (entry) => entry.type === "page" && entry.url.includes("index.html"),
      );
      if (!target) await sleep(10);
    }
    if (!target) throw new Error("the main window never appeared");
    const cdp = await connect(target.webSocketDebuggerUrl);
    await cdp.send("Performance.enable");
    return { cdp, startedAt, userData, close };
  } catch (error) {
    await close();
    throw error;
  }
}

/** Resolves once the first thread and the composer are on screen. */
export function pageReady() {
  return new Promise((resolve, reject) => {
    const deadline = performance.now() + 30_000;
    const check = () => {
      const thread = performance.getEntriesByName("maru:thread-ready")[0];
      const render = performance.getEntriesByName("maru:app-render")[0];
      const composer = document.querySelector(".composer-input");
      if (thread && render && composer) {
        const paint = performance
          .getEntriesByType("paint")
          .find((entry) => entry.name === "first-contentful-paint");
        requestAnimationFrame(() =>
          requestAnimationFrame(() =>
            resolve({
              timeOrigin: performance.timeOrigin,
              appRender: render.startTime,
              firstPaint: paint?.startTime ?? null,
              threadReady: thread.startTime,
              framed: performance.now(),
              bubbles: document.querySelectorAll(".thread [data-message-id]")
                .length,
            }),
          ),
        );
        return;
      }
      if (performance.now() > deadline)
        reject(new Error("chat never became ready"));
      else setTimeout(check, 4);
    };
    check();
  });
}

function windowShownMs(userData) {
  try {
    const dir = path.join(userData, "logs");
    for (const name of readdirSync(dir)) {
      const match = /window shown (\d+) ms after launch/.exec(
        readFileSync(path.join(dir, name), "utf8"),
      );
      if (match) return Number(match[1]);
    }
  } catch {
    // The log is best effort.
  }
  return null;
}

async function measureStartup() {
  const app = await launch({ messages: 0 });
  try {
    const ready = await app.cdp.evaluate(pageReady);
    const navigation = ready.timeOrigin - app.startedAt;
    return {
      windowShown: windowShownMs(app.userData),
      rendererStart: navigation,
      firstPaint:
        ready.firstPaint === null ? null : navigation + ready.firstPaint,
      chatReady: navigation + ready.framed,
    };
  } finally {
    await app.close();
  }
}

/**
 * Presses the "open bot N" shortcut. With `expectThread` it waits for that bot's thread to mount
 * and paint (`ready`) and for its older rows to finish mounting (`complete`); without it (a bot
 * whose chat may be empty) it waits two frames.
 */
export function switchBot(slot, mac, expectThread) {
  return new Promise((resolve, reject) => {
    const count = (name) => performance.getEntriesByName(name).length;
    const before = {
      ready: count("maru:thread-ready"),
      complete: count("maru:thread-complete"),
    };
    const start = performance.now();
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: String(slot),
        code: `Digit${slot}`,
        bubbles: true,
        ctrlKey: !mac,
        metaKey: mac,
        altKey: true,
      }),
    );
    const frames = (done) =>
      requestAnimationFrame(() =>
        requestAnimationFrame(() => done(performance.now() - start)),
      );
    if (!expectThread) {
      frames((ready) => resolve({ ready, complete: ready }));
      return;
    }
    let ready = null;
    const check = () => {
      if (ready === null && count("maru:thread-ready") > before.ready) {
        ready = -1;
        frames((elapsed) => {
          ready = elapsed;
        });
      }
      if (ready > 0 && count("maru:thread-complete") > before.complete) {
        frames((complete) => resolve({ ready, complete }));
      } else if (performance.now() - start > 30_000) {
        reject(new Error(`bot ${slot} never opened`));
      } else setTimeout(check, 2);
    };
    check();
  });
}

/** Records frame gaps until `window.__benchStop()` is called. */
function startFrames() {
  const gaps = [];
  let last = performance.now();
  let live = true;
  const tick = (now) => {
    gaps.push(now - last);
    last = now;
    if (live) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  window.__benchStop = () => {
    live = false;
    return gaps.slice(1);
  };
}

export function waitForStreamEnd() {
  return new Promise((resolve, reject) => {
    const start = performance.now();
    let seen = false;
    let updates = 0;
    const observer = new MutationObserver(() => {
      updates += 1;
    });
    const check = () => {
      const draft = document.querySelector('[data-streaming="true"]');
      const progress = document.querySelector(".run-progress");
      if (draft && !seen) {
        seen = true;
        const thread = document.querySelector(".thread");
        if (thread)
          observer.observe(thread, {
            childList: true,
            characterData: true,
            subtree: true,
          });
      }
      if (seen && !draft && !progress) {
        observer.disconnect();
        requestAnimationFrame(() => resolve({ updates }));
      } else if (performance.now() - start > 120_000) {
        reject(new Error("the fake reply never finished"));
      } else setTimeout(check, 20);
    };
    check();
  });
}

/** Scrolls the thread from the bottom to the top and back, one step per frame. */
function scrollThread(steps) {
  return new Promise((resolve) => {
    const element = document.querySelector(".thread-scroll");
    if (!element) return resolve({ distance: 0 });
    const bottom = element.scrollHeight - element.clientHeight;
    let step = 0;
    const tick = () => {
      step += 1;
      const phase = step <= steps ? 1 - step / steps : (step - steps) / steps;
      element.scrollTop = bottom * phase;
      if (step < steps * 2) requestAnimationFrame(tick);
      else requestAnimationFrame(() => resolve({ distance: bottom * 2 }));
    };
    requestAnimationFrame(tick);
  });
}

function frameStats(gaps) {
  return {
    frames: gaps.length,
    p95FrameMs: round(percentile(gaps, 0.95)),
    maxFrameMs: round(Math.max(0, ...gaps)),
    slowFrames: gaps.filter((gap) => gap > 34).length,
  };
}

function busy(before, after) {
  const ms = (name) => round((after[name] - before[name]) * 1000);
  return {
    taskMs: ms("TaskDuration"),
    scriptMs: ms("ScriptDuration"),
    layoutMs: ms("LayoutDuration"),
    styleMs: ms("RecalcStyleDuration"),
  };
}

async function heap(cdp) {
  await cdp.send("HeapProfiler.collectGarbage");
  await cdp.send("HeapProfiler.collectGarbage");
  const metrics = await cdp.metrics();
  return {
    heapMb: round(metrics.JSHeapUsedSize / 1024 / 1024),
    nodes: metrics.Nodes,
    listeners: metrics.JSEventListeners,
  };
}

async function measureLongThread(messages) {
  const app = await launch({ messages });
  const mac = process.platform === "darwin";
  const { cdp } = app;
  try {
    const ready = await cdp.evaluate(pageReady);
    const firstOpen = ready.framed - ready.appRender;

    const opens = [];
    for (let round_ = 0; round_ < 5; round_ += 1) {
      await cdp.evaluate(switchBot, 2, mac, false);
      opens.push(await cdp.evaluate(switchBot, 1, mac, true));
    }
    const bubbles = await cdp.evaluate(
      () => document.querySelectorAll(".thread [data-message-id]").length,
    );
    const domNodes = (await heap(cdp)).nodes;

    // Streaming: send one message and let the fake Gateway stream a long reply.
    await cdp.evaluate(() =>
      document.querySelector(".composer-input")?.focus(),
    );
    await cdp.send("Input.insertText", { text: "benchmark" });
    const beforeStream = await cdp.metrics();
    await cdp.evaluate(startFrames);
    const key = {
      key: "Enter",
      code: "Enter",
      windowsVirtualKeyCode: 13,
      nativeVirtualKeyCode: 13,
    };
    await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...key });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...key });
    const stream = await cdp.evaluate(waitForStreamEnd);
    const streamFrames = await cdp.evaluate(() => window.__benchStop());
    const afterStream = await cdp.metrics();

    await cdp.evaluate(startFrames);
    const beforeScroll = await cdp.metrics();
    await cdp.evaluate(scrollThread, 60);
    const scrollFrames = await cdp.evaluate(() => window.__benchStop());
    const afterScroll = await cdp.metrics();

    const beforeIdle = await cdp.metrics();
    await sleep(5000);
    const afterIdle = await cdp.metrics();

    const heapBefore = await heap(cdp);
    for (let round_ = 0; round_ < 20; round_ += 1) {
      await cdp.evaluate(switchBot, 2, mac, false);
      await cdp.evaluate(switchBot, 1, mac, true);
    }
    const heapAfter = await heap(cdp);

    return {
      messages,
      bubblesInDom: bubbles,
      domNodes,
      firstOpenMs: round(firstOpen),
      reopenMs: round(median(opens.map((open) => open.ready))),
      reopenCompleteMs: round(median(opens.map((open) => open.complete))),
      stream: {
        domUpdates: stream.updates,
        ...busy(beforeStream, afterStream),
        ...frameStats(streamFrames),
      },
      scroll: {
        ...busy(beforeScroll, afterScroll),
        ...frameStats(scrollFrames),
      },
      idle5s: busy(beforeIdle, afterIdle),
      memory: {
        before: heapBefore,
        after20Switches: heapAfter,
        heapGrowthMb: round(heapAfter.heapMb - heapBefore.heapMb),
        nodeGrowth: heapAfter.nodes - heapBefore.nodes,
        listenerGrowth: heapAfter.listeners - heapBefore.listeners,
      },
    };
  } finally {
    await app.close();
  }
}

function needsXvfb() {
  return (
    process.platform === "linux" &&
    !process.env.DISPLAY &&
    !process.env.WAYLAND_DISPLAY
  );
}

const ms = (value) => (Number.isFinite(value) ? `${value} ms` : "n/a");

function row(label, value) {
  console.log(`  ${label.padEnd(44)} ${value}`);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (needsXvfb()) {
    const probe = spawnSync("sh", ["-c", "command -v xvfb-run"]);
    if (probe.status !== 0)
      throw new Error("no display: install xvfb (xvfb-run) or set DISPLAY");
    const result = spawnSync(
      "xvfb-run",
      [
        "-a",
        "-s",
        "-screen 0 1440x900x24",
        process.execPath,
        ...process.argv.slice(1),
      ],
      { stdio: "inherit" },
    );
    process.exit(result.status ?? 1);
  }
  if (!options.skipBuild || !existsSync(path.join(rendererDir, "index.html"))) {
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

  const bundle = bundleSizes();
  console.log(`\n==> startup (${options.runs} launches, fake mode)`);
  const startups = [];
  for (let run = 0; run < options.runs; run += 1) {
    startups.push(await measureStartup());
    process.stdout.write(".");
  }
  process.stdout.write("\n");
  const pick = (name) =>
    round(
      median(
        startups.map((entry) => entry[name]).filter((value) => value !== null),
      ),
      0,
    );
  const startup = {
    windowShownMs: pick("windowShown"),
    rendererStartMs: pick("rendererStart"),
    firstPaintMs: pick("firstPaint"),
    chatReadyMs: pick("chatReady"),
  };
  if (!options.startupOnly)
    console.log(`==> long thread (${options.messages} messages)`);
  const thread = options.startupOnly
    ? null
    : await measureLongThread(options.messages);

  console.log("\nMaru desktop benchmark (median; lower is better)\n");
  console.log("Bundle");
  row("startup JS", `${bundle.startupJsKb} kB`);
  row("startup CSS", `${bundle.startupCssKb} kB`);
  row("all JS chunks", `${bundle.totalJsKb} kB`);
  console.log("Startup (from process launch)");
  row("renderer starts loading", `${startup.rendererStartMs} ms`);
  row("first contentful paint", ms(startup.firstPaintMs));
  row("window shown (main-process uptime)", ms(startup.windowShownMs));
  row("chat interactive (thread + composer)", `${startup.chatReadyMs} ms`);
  if (thread) reportThread(thread);

  if (options.json) {
    writeFileSync(
      options.json,
      `${JSON.stringify({ bundle, startup, startups, thread }, null, 2)}\n`,
    );
    console.log(`\nwrote ${options.json}`);
  }
}

function reportThread(thread) {
  console.log(`Long thread (${thread.messages} messages)`);
  row("message rows in the DOM", String(thread.bubblesInDom));
  row("DOM nodes", String(thread.domNodes));
  row("first open after app render", `${thread.firstOpenMs} ms`);
  row("reopen: latest messages on screen", `${thread.reopenMs} ms`);
  row("reopen: whole thread mounted", `${thread.reopenCompleteMs} ms`);
  console.log("Streaming a long reply into that thread");
  row("main-thread busy", `${thread.stream.taskMs} ms`);
  row(
    "  script / layout / style",
    `${thread.stream.scriptMs} / ${thread.stream.layoutMs} / ${thread.stream.styleMs} ms`,
  );
  row(
    "frames slower than 34 ms",
    `${thread.stream.slowFrames} of ${thread.stream.frames}`,
  );
  row(
    "p95 / worst frame",
    `${thread.stream.p95FrameMs} / ${thread.stream.maxFrameMs} ms`,
  );
  console.log("Scrolling the thread top to bottom");
  row("main-thread busy", `${thread.scroll.taskMs} ms`);
  row(
    "  layout / style",
    `${thread.scroll.layoutMs} / ${thread.scroll.styleMs} ms`,
  );
  row(
    "p95 / worst frame",
    `${thread.scroll.p95FrameMs} / ${thread.scroll.maxFrameMs} ms`,
  );
  console.log("Idle and memory");
  row("renderer busy during 5 s idle", `${thread.idle5s.taskMs} ms`);
  row("JS heap", `${thread.memory.before.heapMb} MB`);
  row("heap growth after 20 bot switches", `${thread.memory.heapGrowthMb} MB`);
  row(
    "DOM node / listener growth",
    `${thread.memory.nodeGrowth} / ${thread.memory.listenerGrowth}`,
  );
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
