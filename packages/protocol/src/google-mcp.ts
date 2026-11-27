export const GOOGLE_MCP_ENABLED: boolean = false;

export const GOOGLE_MCP_ENV = "MARU_GOOGLE_MCP";

export const GOOGLE_MCP_CONNECTORS: ReadonlySet<string> = new Set(["gmail-mcp", "calendar-mcp", "drive-mcp"]);

type Env = Readonly<Record<string, string | undefined>>;

function processEnv(): Env {
  const host = (globalThis as { readonly process?: { readonly env?: Env } }).process;
  return host?.env ?? {};
}

export function googleMcpEnabled(env: Env = processEnv()): boolean {
  return GOOGLE_MCP_ENABLED || env[GOOGLE_MCP_ENV] === "1";
}
