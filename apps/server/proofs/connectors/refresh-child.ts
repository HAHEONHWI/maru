import { readFileSync, writeFileSync } from "node:fs";
import { refreshCredential, type Credential } from "./signin.ts";

const file = process.argv[2];
if (file === undefined) {
  process.stderr.write("usage: refresh-child.ts <credential-file>\n");
  process.exit(2);
}
try {
  const before = JSON.parse(readFileSync(file, "utf8")) as Credential;
  const after = await refreshCredential(before, Date.now());
  writeFileSync(file, JSON.stringify(after), { mode: 0o600 });
  process.stdout.write(
    `${JSON.stringify({
      pid: process.pid,
      newAccessToken: after.accessToken !== before.accessToken,
      newRefreshToken: after.refreshToken !== before.refreshToken,
      expiresAt: after.expiresAt,
    })}\n`,
  );
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : "the refresh failed"}\n`);
  process.exit(1);
}
