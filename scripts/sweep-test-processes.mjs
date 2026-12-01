#!/usr/bin/env node
import { readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * @param {string} pid
 * @param {string} file
 * @returns {string}
 */
function procText(pid, file) {
  try {
    return readFileSync(`/proc/${pid}/${file}`, "utf8").replaceAll("\0", " ");
  } catch {
    return "";
  }
}

/**
 * @returns {Set<number>}
 */
function ancestors() {
  const chain = new Set([process.pid]);
  let pid = process.ppid;
  while (pid > 1 && !chain.has(pid)) {
    chain.add(pid);
    const stat = procText(String(pid), "stat");
    pid = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
  }
  return chain;
}

/**
 * @param {string} dir
 * @returns {{ pid: number; cmd: string }[]}
 */
export function findProcesses(dir) {
  if (process.platform !== "linux" || !path.isAbsolute(dir) || dir === "/") return [];
  const own = ancestors();
  /** @type {{ pid: number; cmd: string }[]} */
  const found = [];
  for (const entry of readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) continue;
    const pid = Number(entry);
    if (own.has(pid)) continue;
    const cmd = procText(entry, "cmdline");
    if (cmd.trim() === "vitest-watchdog") continue;
    if (cmd.includes(dir) || procText(entry, "environ").includes(dir)) found.push({ pid, cmd: cmd.trim().slice(0, 160) });
  }
  return found;
}

/**
 * @param {number} pid
 * @param {NodeJS.Signals} signal
 */
function signal(pid, signal) {
  try {
    process.kill(-pid, signal);
  } catch {
    try {
      process.kill(pid, signal);
    } catch {
      return;
    }
  }
}

/**
 * @param {string} dir
 * @returns {Promise<{ pid: number; cmd: string }[]>}
 */
export async function sweep(dir) {
  const leaked = findProcesses(dir);
  for (const { pid } of leaked) signal(pid, "SIGTERM");
  if (leaked.length > 0) await new Promise((resolve) => setTimeout(resolve, 300));
  for (const { pid } of findProcesses(dir)) signal(pid, "SIGKILL");
  rmSync(dir, { recursive: true, force: true });
  return leaked;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2];
  if (!dir) {
    console.error("usage: sweep-test-processes.mjs <dir>");
    process.exit(2);
  }
  const leaked = await sweep(path.resolve(dir));
  if (leaked.length === 0) {
    console.log("no test process left behind");
  } else {
    const github = process.env.GITHUB_ACTIONS === "true";
    const line = `${String(leaked.length)} test process(es) were left behind and killed`;
    console.log(github ? `::warning title=Leaked test processes::${line}` : line);
    for (const { pid, cmd } of leaked.slice(0, 20)) console.log(`  ${String(pid)} ${cmd}`);
  }
}
