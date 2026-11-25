export type MacArgv = {
  readonly command: string;
  readonly args: readonly string[];
  readonly stdin?: string;
};

export type MacPlan =
  | { readonly kind: "run"; readonly argv: MacArgv }
  | { readonly kind: "refuse"; readonly text: string };

const REF_ACTIONS = new Set([
  "click",
  "type",
  "set-value",
  "select",
  "press",
  "focus",
  "clear",
  "toggle",
  "check",
  "uncheck",
  "expand",
  "collapse",
  "scroll",
  "scroll-to",
  "double-click",
  "right-click",
]);

const HEADED_ACTIONS = new Set(["double-click"]);

const BROWSERS = new Set(["aside", "chrome", "safari", "arc", "dia", "firefox"]);

const APP_PATTERN = /^[A-Za-z0-9 ._-]{1,64}$/;
const REF_PATTERN = /^@?[A-Za-z0-9:_-]{1,80}$/;
const KEY_PATTERN = /^[A-Za-z0-9+_-]{1,64}$/;
const NUMBER_PATTERN = /^-?\d{1,5}(\.\d{1,3})?$/;

/** A browser task is a url, or an app that is a browser. Native apps stay on agent-desktop. */
export function isBrowserTask(args: Record<string, unknown>): boolean {
  if (typeof args["url"] === "string" && args["url"].trim().length > 0) return true;
  const app = appName(args);
  if (app === null) return false;
  const lower = app.toLowerCase();
  return BROWSERS.has(lower) || lower.includes("browser");
}

export function planMacTool(name: string, args: Record<string, unknown>, aside: boolean): MacPlan {
  if (name === "shell") {
    return { kind: "refuse", text: "desktop_shell runs inside the Linux desktop, not on this Mac." };
  }
  if (name === "file_put" || name === "file_get") {
    return {
      kind: "refuse",
      text: "desktop_file_put and desktop_file_get copy files inside the Linux desktop, not on this Mac.",
    };
  }
  if (aside && isBrowserTask(args)) return planAside(name, args);
  return planAgent(name, args);
}

function planAgent(name: string, args: Record<string, unknown>): MacPlan {
  if (name === "snapshot") return snapshotPlan(args);
  if (name === "act") return actPlan(args);
  if (name === "click") return pointerPlan(args);
  if (name === "drag") return dragPlan(args);
  if (name === "scroll") return scrollPlan(args);
  if (name === "type") return headedType(args);
  if (name === "key") return keyPlan(args);
  if (name === "screenshot") return run("agent-desktop", ["screenshot"]);
  return { kind: "refuse", text: "That desktop tool is not available on this Mac." };
}

function snapshotPlan(args: Record<string, unknown>): MacPlan {
  const argv = ["snapshot", "-i", ...appFlag(args)];
  if (args["skeleton"] === true || args["skeleton"] === "true") argv.push("--skeleton");
  const root = typeof args["root"] === "string" ? args["root"] : "";
  if (root.length > 0) {
    const ref = qualify(root);
    if (ref === null) return { kind: "refuse", text: "snapshot root is not a ref." };
    argv.push("--root", ref);
  }
  return run("agent-desktop", argv);
}

function actPlan(args: Record<string, unknown>): MacPlan {
  const action = typeof args["action"] === "string" ? args["action"] : "";
  if (!REF_ACTIONS.has(action)) return { kind: "refuse", text: "That action is not available." };
  if (action === "press") return pressPlan(args, false);
  const ref = qualify(typeof args["ref"] === "string" ? args["ref"] : "");
  if (ref === null) return { kind: "refuse", text: "act needs a ref." };
  const prefix = HEADED_ACTIONS.has(action) ? ["--headed", action] : [action];
  if (action === "type" || action === "set-value") {
    const text = actionText(args);
    if (text === null) return { kind: "refuse", text: "That text is too long." };
    return run("agent-desktop", [...prefix, ref, "--stdin", ...appFlag(args)], text);
  }
  return run("agent-desktop", [...prefix, ref, ...appFlag(args)]);
}

function pointerPlan(args: Record<string, unknown>): MacPlan {
  const x = num(args["x"]);
  const y = num(args["y"]);
  if (x === null || y === null) return { kind: "refuse", text: "click needs x and y." };
  return run("agent-desktop", ["--headed", "mouse-click", "--xy", `${x},${y}`]);
}

function dragPlan(args: Record<string, unknown>): MacPlan {
  const x = num(args["x"]);
  const y = num(args["y"]);
  const x2 = num(args["x2"]);
  const y2 = num(args["y2"]);
  if (x === null || y === null || x2 === null || y2 === null) return { kind: "refuse", text: "drag needs x, y, x2, and y2." };
  return run("agent-desktop", ["--headed", "drag", "--from-xy", `${x},${y}`, "--to-xy", `${x2},${y2}`]);
}

function scrollPlan(args: Record<string, unknown>): MacPlan {
  const x = num(args["x"]);
  const y = num(args["y"]);
  const dy = num(args["dy"]);
  if (x === null || y === null || dy === null) return { kind: "refuse", text: "scroll needs x, y, and dy." };
  return run("agent-desktop", ["--headed", "mouse-wheel", "--x", x, "--y", y, "--dy", dy]);
}

function headedType(args: Record<string, unknown>): MacPlan {
  const text = actionText(args);
  if (text === null) return { kind: "refuse", text: "That text is too long." };
  return run("agent-desktop", ["--headed", "type", "--stdin", ...appFlag(args)], text);
}

function keyPlan(args: Record<string, unknown>): MacPlan {
  return pressPlan(args, true);
}

function pressPlan(args: Record<string, unknown>, fromKeyTool: boolean): MacPlan {
  const key = keyOf(args, fromKeyTool);
  if (!KEY_PATTERN.test(key)) return { kind: "refuse", text: "press needs a key." };
  return run("agent-desktop", ["press", key, ...appFlag(args)]);
}

function planAside(name: string, args: Record<string, unknown>): MacPlan {
  const url = browserUrl(args);
  if (url === null) return { kind: "refuse", text: "A browser task needs an http or https url." };
  const body = asideBody(name, args);
  if (body === null) return { kind: "refuse", text: "That browser action is not supported." };
  return run("aside", ["repl", `${openWindow(url)}\n${body}\nawait chrome.tabs.remove(tab.id);`]);
}

function asideBody(name: string, args: Record<string, unknown>): string | null {
  if (name === "snapshot") return snapshotScript();
  if (name === "screenshot") return screenshotScript();
  if (name === "click") return mouseScript(args, "click");
  if (name === "drag") return dragScript(args);
  if (name === "scroll") return wheelScript(args);
  if (name === "type") return typeScript(args);
  if (name === "key") return keyScript(args);
  if (name === "act") return actScript(args);
  return null;
}

function snapshotScript(): string {
  return [
    "const shot = await snapshot(page, { interactive: true });",
    'const tree = shot && typeof shot.tree === "string" ? shot.tree : "";',
    logFields("tree"),
  ].join("\n");
}

function screenshotScript(): string {
  return [
    "const image = await page.screenshot();",
    'const imageBase64 = typeof image === "string" ? image : "";',
    logFields("imageBase64, scale: 1"),
  ].join("\n");
}

function actScript(args: Record<string, unknown>): string | null {
  const action = typeof args["action"] === "string" ? args["action"] : "";
  if (!REF_ACTIONS.has(action)) return null;
  if (action === "press") return keyScript(args);
  if (action === "type" || action === "set-value" || action === "select") return fillScript(args, action === "select");
  const ref = typeof args["ref"] === "string" ? args["ref"] : "";
  if (!REF_PATTERN.test(ref)) return null;
  if (action === "scroll" || action === "scroll-to") {
    return `await page.locator(${JSON.stringify(ref)}).scrollIntoViewIfNeeded();\n${logFields('tree: "acted"')}`;
  }
  const call = locatorCall(action, ref);
  return `${call}\n${logFields('tree: "acted"')}`;
}

function locatorCall(action: string, ref: string): string {
  const target = `page.locator(${JSON.stringify(ref)})`;
  if (action === "double-click") return `await ${target}.dblclick();`;
  if (action === "right-click") return `await ${target}.click({ button: "right" });`;
  return `await ${target}.click();`;
}

function fillScript(args: Record<string, unknown>, select: boolean): string | null {
  const ref = typeof args["ref"] === "string" ? args["ref"] : "";
  if (!REF_PATTERN.test(ref)) return null;
  const text = actionText(args);
  if (text === null) return null;
  const method = select ? "selectOption" : "fill";
  return `await page.locator(${JSON.stringify(ref)}).${method}(${JSON.stringify(text)});\n${logFields('tree: "acted"')}`;
}

function typeScript(args: Record<string, unknown>): string | null {
  const text = actionText(args);
  if (text === null) return null;
  return `await page.keyboard.type(${JSON.stringify(text)});\n${logFields('tree: "typed"')}`;
}

function keyScript(args: Record<string, unknown>): string | null {
  const key = keyOf(args, true);
  if (!KEY_PATTERN.test(key)) return null;
  return `await page.keyboard.press(${JSON.stringify(key)});\n${logFields('tree: "pressed"')}`;
}

function mouseScript(args: Record<string, unknown>, method: "click"): string | null {
  const x = num(args["x"]);
  const y = num(args["y"]);
  if (x === null || y === null) return null;
  return `await page.mouse.${method}(${x}, ${y});\n${logFields('tree: "clicked"')}`;
}

function dragScript(args: Record<string, unknown>): string | null {
  const x = num(args["x"]);
  const y = num(args["y"]);
  const x2 = num(args["x2"]);
  const y2 = num(args["y2"]);
  if (x === null || y === null || x2 === null || y2 === null) return null;
  return [
    `await page.mouse.move(${x}, ${y});`,
    "await page.mouse.down();",
    `await page.mouse.move(${x2}, ${y2});`,
    "await page.mouse.up();",
    logFields('tree: "dragged"'),
  ].join("\n");
}

function wheelScript(args: Record<string, unknown>): string | null {
  const x = num(args["x"]);
  const y = num(args["y"]);
  const dy = num(args["dy"]);
  if (x === null || y === null || dy === null) return null;
  return `await page.mouse.move(${x}, ${y});\nawait page.mouse.wheel(0, ${dy});\n${logFields('tree: "scrolled"')}`;
}

function openWindow(url: string): string {
  return [
    `const created = await chrome.windows.create({ incognito: true, url: ${JSON.stringify(url)} });`,
    "const tab = created && created.tabs && created.tabs[0];",
    'if (!tab || typeof tab.id !== "number") throw new Error("incognito tab was not created");',
    "const page = await attachBrowserTab(tab.id);",
  ].join("\n");
}

function logFields(fields: string): string {
  return `console.log(JSON.stringify({ history: "incognito", ok: true, ${fields} }));`;
}

function browserUrl(args: Record<string, unknown>): string | null {
  const raw = typeof args["url"] === "string" ? args["url"].trim() : "";
  if (raw.length === 0) return "about:blank";
  if (raw.length > 2000 || raw === "about:blank") return raw === "about:blank" ? raw : null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.toString();
  } catch {
    return null;
  }
}

function appFlag(args: Record<string, unknown>): string[] {
  const app = appName(args);
  if (app === null || !APP_PATTERN.test(app)) return [];
  return ["--app", app];
}

function appName(args: Record<string, unknown>): string | null {
  const app = args["app"];
  if (typeof app !== "string") return null;
  const trimmed = app.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function qualify(ref: string): string | null {
  if (!REF_PATTERN.test(ref)) return null;
  return ref.startsWith("@") ? ref : `@${ref}`;
}

function actionText(args: Record<string, unknown>): string | null {
  const text = typeof args["text"] === "string" ? args["text"] : typeof args["value"] === "string" ? args["value"] : "";
  if (text.length > 20_000) return null;
  return text;
}

function keyOf(args: Record<string, unknown>, preferKey: boolean): string {
  const key = typeof args["key"] === "string" ? args["key"] : "";
  const text = typeof args["text"] === "string" ? args["text"] : "";
  const ref = typeof args["ref"] === "string" ? args["ref"] : "";
  if (preferKey && key.length > 0) return key;
  if (text.length > 0) return text;
  if (key.length > 0) return key;
  return ref;
}

function num(value: unknown): string | null {
  const raw = typeof value === "number" && Number.isFinite(value) ? String(value) : typeof value === "string" ? value.trim() : "";
  if (!NUMBER_PATTERN.test(raw)) return null;
  return raw;
}

function run(command: string, args: readonly string[], stdin?: string): MacPlan {
  return { kind: "run", argv: stdin === undefined ? { command, args } : { command, args, stdin } };
}
