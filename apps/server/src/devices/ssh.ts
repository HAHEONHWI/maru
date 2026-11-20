import { spawn } from "node:child_process";
import { chmod, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { describeSshFailure, discoveryScript, sshOptions, sshProblemOf } from "@chaeyn/maru-runner";

const PROBE_TIMEOUT_MS = 15_000;
const DIRECTORY_MODE = 0o700;

export type SshProbe = { readonly ok: true } | { readonly ok: false; readonly problem: string };

export async function probeSshHost(host: string, dataDir: string, env: NodeJS.ProcessEnv): Promise<SshProbe> {
  const socketDir = join(dataDir, "ssh");
  await mkdir(socketDir, { recursive: true, mode: DIRECTORY_MODE });
  await chmod(socketDir, DIRECTORY_MODE);
  const script = discoveryScript({ root: "~/.maru/runs", defaultSession: "maru-runs" });
  return new Promise((resolve) => {
    let settled = false;
    let stdout = "";
    let stderr = "";
    const child = spawn("ssh", [...sshOptions({ host, socketDir }), host, "sh -s"], {
      stdio: ["pipe", "pipe", "pipe"],
      env,
    });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish({ ok: false, problem: `timeout: ${describeSshFailure(host, null, stderr)}` });
    }, PROBE_TIMEOUT_MS);
    function finish(result: SshProbe): void {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    }
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", (error: Error) => {
      const problem = errnoCode(error) === "ENOENT" ? "no-ssh: Could not start ssh. Is OpenSSH installed?" : `other: ${error.message}`;
      finish({ ok: false, problem });
    });
    child.on("close", (code) => {
      if (settled) return;
      const first = stdout.split("\n", 1)[0] ?? "";
      if (code === 0 && first === "maru-runs 1") {
        finish({ ok: true });
        return;
      }
      if (code === 0) {
        finish({ ok: false, problem: `other: ${describeSshFailure(host, 0, stderr)}` });
        return;
      }
      finish({ ok: false, problem: `${sshProblemOf(code, stderr)}: ${describeSshFailure(host, code, stderr)}` });
    });
    child.stdin.on("error", () => undefined);
    child.stdin.end(script);
  });
}

function errnoCode(error: Error): string | undefined {
  if (!("code" in error)) return undefined;
  const code = error.code;
  return typeof code === "string" ? code : undefined;
}
