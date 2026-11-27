import { GOOGLE_CLIENT } from "./google-client.js";

export type GoogleProduct = "gmail" | "calendar" | "drive" | "docs" | "sheets" | "slides" | "chat" | "tasks" | "people";

const AUTH = "https://www.googleapis.com/auth/";

const PRODUCTS: Readonly<Record<GoogleProduct, { readonly host: string; readonly scopes: readonly string[] }>> = {
  gmail: { host: "gmailmcp.googleapis.com", scopes: ["gmail.readonly", "gmail.compose", "gmail.modify"] },
  calendar: {
    host: "calendarmcp.googleapis.com",
    scopes: ["calendar.calendarlist.readonly", "calendar.events.freebusy", "calendar.events.readonly", "calendar.events"],
  },
  drive: { host: "drivemcp.googleapis.com", scopes: ["drive.readonly", "drive.file"] },
  docs: { host: "docsmcp.googleapis.com", scopes: ["drive.readonly", "drive.file", "documents.readonly", "documents"] },
  sheets: {
    host: "sheetsmcp.googleapis.com",
    scopes: ["drive.readonly", "drive.file", "spreadsheets.readonly", "spreadsheets"],
  },
  slides: {
    host: "slidesmcp.googleapis.com",
    scopes: ["drive.readonly", "drive.file", "presentations.readonly", "presentations"],
  },
  chat: {
    host: "chatmcp.googleapis.com",
    scopes: [
      "chat.spaces.readonly",
      "chat.memberships.readonly",
      "chat.messages.readonly",
      "chat.messages.create",
      "chat.users.readstate",
      "chat.users.spacesettings",
    ],
  },
  tasks: { host: "tasksmcp.googleapis.com", scopes: ["tasks.readonly", "tasks"] },
  people: { host: "people.googleapis.com", scopes: ["directory.readonly", "userinfo.profile", "contacts.readonly"] },
};

const MCP_PATHS: ReadonlySet<string> = new Set(["/mcp/v1", "/mcp/v1self"]);

const OPENID_SCOPES: ReadonlySet<string> = new Set(["openid", "email", "profile"]);

export const GOOGLE_ACCOUNT_SCOPES: readonly string[] = ["openid", "email"];

export const GOOGLE_AUTHORIZE_PARAMS: Readonly<Record<string, string>> = {
  access_type: "offline",
  prompt: "select_account consent",
};

export const GOOGLE_PERSONAL_CLIENT_URL =
  "https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=desktop&isAgent=true";

export function googleWorkspaceProduct(serverUrl: string): GoogleProduct | null {
  let url: URL;
  try {
    url = new URL(serverUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.port !== "" || url.username !== "" || url.password !== "") return null;
  if (!MCP_PATHS.has(url.pathname.replace(/\/+$/, ""))) return null;
  if (url.search !== "" || url.hash !== "") return null;
  for (const [product, entry] of Object.entries(PRODUCTS) as [GoogleProduct, (typeof PRODUCTS)[GoogleProduct]][]) {
    if (entry.host === url.hostname) return product;
  }
  return null;
}

export function googleScopes(product: GoogleProduct): readonly string[] {
  return [...GOOGLE_ACCOUNT_SCOPES, ...PRODUCTS[product].scopes.map((scope) => `${AUTH}${scope}`)];
}

export function googleScope(product: GoogleProduct, requested: string | undefined): string {
  const scopes = new Set(googleScopes(product));
  for (const item of (requested ?? "").split(" ")) {
    if (item.startsWith(AUTH) || OPENID_SCOPES.has(item)) scopes.add(item);
  }
  return [...scopes].join(" ");
}

export type GoogleClient = { readonly clientId: string; readonly clientSecret: string };

export const GOOGLE_CLIENT_ID_ENV = "MARU_GOOGLE_CLIENT_ID";
export const GOOGLE_CLIENT_SECRET_ENV = "MARU_GOOGLE_CLIENT_SECRET";

export function googleDefaultClient(
  env: Readonly<Record<string, string | undefined>> = process.env,
  shipped: GoogleClient = GOOGLE_CLIENT,
): GoogleClient | null {
  const fromEnv = { clientId: env[GOOGLE_CLIENT_ID_ENV]?.trim() ?? "", clientSecret: env[GOOGLE_CLIENT_SECRET_ENV]?.trim() ?? "" };
  const chosen = fromEnv.clientId.length > 0 ? fromEnv : shipped;
  if (chosen.clientId.length === 0 || chosen.clientSecret.length === 0) return null;
  return chosen;
}

export function withGoogleClient<T extends { readonly clientId?: string; readonly clientSecret?: string }>(
  input: T,
  client: GoogleClient | null,
): T {
  if (client === null) return input;
  if (input.clientId === undefined) return { ...input, clientId: client.clientId, clientSecret: client.clientSecret };
  if (input.clientId === client.clientId && input.clientSecret === undefined) return { ...input, clientSecret: client.clientSecret };
  return input;
}
