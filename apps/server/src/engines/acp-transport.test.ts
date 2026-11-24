import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { remoteAgentPathPrelude, sshAcpCommand } from "./acp-transport.js";

const homes: string[] = [];

afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

describe("remoteAgentPathPrelude", () => {
  it("puts nvm's node and the Grok installer directory ahead of the system PATH", () => {
    const home = mkdtempSync(join(tmpdir(), "acp-path-"));
    homes.push(home);
    const nodeBin = join(home, ".nvm/versions/node/v24.0.0/bin");
    mkdirSync(nodeBin, { recursive: true });
    mkdirSync(join(home, ".grok/bin"), { recursive: true });
    const path = execFileSync("sh", ["-c", `${remoteAgentPathPrelude()}\nprintf '%s' "$PATH"`], {
      env: { HOME: home, PATH: "/usr/bin:/bin" },
      encoding: "utf8",
    });
    const dirs = path.split(":");
    expect(dirs[0]).toBe(join(home, ".grok/bin"));
    expect(dirs.indexOf(nodeBin)).toBeGreaterThan(0);
    expect(dirs.indexOf(nodeBin)).toBeLessThan(dirs.indexOf("/usr/bin"));
  });
});

describe("sshAcpCommand", () => {
  it("changes into the folder, takes the login PATH, and starts the agent in its own process group", () => {
    const command = sshAcpCommand({
      folder: "~/work",
      command: ["grok", "agent", "stdio"],
      remoteEnv: { XAI_API_KEY: "a b", "NOT-A-NAME": "no", OK: "yes" },
    });
    expect(command).toContain('cd "$HOME"/work 2>/dev/null');
    expect(command).toContain("maru-acp: no-folder");
    expect(command).toContain("-lc");
    expect(command).toContain('printf "MARU_PATH:%s\\n" "$PATH"');
    expect(command).toContain("</dev/null");
    expect(command).toContain("$HOME/.grok/bin");
    expect(command).toContain("$HOME/.local/bin");
    expect(command).toContain('"$HOME"/.nvm/versions/node/*/bin');
    expect(command).toContain("export XAI_API_KEY='a b'");
    expect(command).toContain("export OK=yes");
    expect(command).not.toContain("NOT-A-NAME");
    expect(command).toContain("command -v grok >/dev/null");
    expect(command).toContain("maru-acp: not-installed");
    expect(command).toContain("exec 3<&0");
    expect(command).toContain("setsid grok agent stdio <&3 >&1 2>/dev/null &");
    expect(command).toContain('echo "maru-acp-pgid $pid" >&2');
    expect(sshAcpCommand({ folder: "~", command: ["grok"], remoteEnv: {} })).toContain('cd "$HOME" 2>/dev/null');
  });
});
