import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { googleMcpEnabled } from "../packages/protocol/src/google-mcp.ts";

const target = join(dirname(fileURLToPath(import.meta.url)), "..", "packages", "sign-in", "src", "google-client.ts");

export function googleClientSource(clientId, clientSecret) {
  return `export const GOOGLE_CLIENT = {\n  clientId: ${JSON.stringify(clientId)},\n  clientSecret: ${JSON.stringify(clientSecret)},\n};\n`;
}

export function fillGoogleClient(env = process.env, write = writeFileSync) {
  if (!googleMcpEnabled(env)) return false;
  const clientId = (env.MARU_GOOGLE_CLIENT_ID ?? "").trim();
  const clientSecret = (env.MARU_GOOGLE_CLIENT_SECRET ?? "").trim();
  if (clientId.length === 0 || clientSecret.length === 0) return false;
  if (!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(clientId)) throw new Error("MARU_GOOGLE_CLIENT_ID is not a Google client id");
  write(target, googleClientSource(clientId, clientSecret));
  return true;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const filled = fillGoogleClient();
  const message = !googleMcpEnabled()
    ? "Google MCP is switched off; no default Google client\n"
    : filled
      ? "filled the default Google client\n"
      : "no default Google client; builds use the person's own client\n";
  process.stdout.write(message);
}
