import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directories: string[] = [];

/** A fresh directory that stands in for a home and a `MARU_HOME` under it. */
export function tempHome(): { readonly home: string; readonly dataDir: string } {
  const home = mkdtempSync(join(tmpdir(), "maru-home-"));
  directories.push(home);
  return { home, dataDir: join(home, "maru") };
}

export function removeTempHomes(): void {
  for (const dir of directories.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Bind 127.0.0.1:0 and release it. The next listen may still race. */
export async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      resolve();
    });
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    server.close();
    throw new Error("no port");
  }
  const { port } = address;
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
  return port;
}
