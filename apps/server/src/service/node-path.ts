import { realpath } from "node:fs/promises";
import { isAbsolute, join } from "node:path";

/** Resolves a path to its real file, or `undefined` when nothing usable is there. */
export type RealPath = (path: string) => Promise<string | undefined>;

const CELLAR = /^(.+)\/Cellar\/([^/]+)\/[^/]+\/bin\/node$/;

/**
 * Pick a Node path for the service file that survives a Node upgrade.
 * A Homebrew Cellar path names one version, so prefer the formula's `opt`
 * link, then a `node` on `PATH`. A candidate counts only when it resolves to
 * the very file running now. Otherwise keep `execPath`.
 */
export async function stableNodePath(
  execPath: string,
  searchPath: string | undefined,
  resolve: RealPath = realPathOrUndefined,
): Promise<string> {
  const target = await resolve(execPath);
  if (target === undefined) return execPath;
  const candidates = [
    ...optLink(execPath),
    ...(searchPath ?? "")
      .split(":")
      .filter((dir) => isAbsolute(dir))
      .map((dir) => join(dir, "node"))
      .filter((path) => !CELLAR.test(path)),
  ];
  for (const candidate of candidates) {
    if ((await resolve(candidate)) === target) return candidate;
  }
  return execPath;
}

function optLink(execPath: string): string[] {
  const [, prefix, formula] = CELLAR.exec(execPath) ?? [];
  if (prefix === undefined || formula === undefined) return [];
  return [`${prefix}/opt/${formula}/bin/node`];
}

async function realPathOrUndefined(path: string): Promise<string | undefined> {
  try {
    return await realpath(path);
  } catch {
    return undefined;
  }
}
