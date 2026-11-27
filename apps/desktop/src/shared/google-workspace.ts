const GOOGLE_WORKSPACE_MCP =
  /^https:\/\/(?:gmailmcp|calendarmcp|drivemcp|docsmcp|sheetsmcp|slidesmcp|chatmcp|tasksmcp|people)\.googleapis\.com\/mcp\/v1(?:self)?\/?$/

const RETIRED_GATEWAY = /^https:\/\/google\.maru\.chaeyn\.com\/mcp\/(?:gmail|calendar|drive)\/?$/

export const GOOGLE_MCP_CONNECTORS: ReadonlySet<string> = new Set([
  'gmail-mcp',
  'calendar-mcp',
  'drive-mcp',
])

export const GOOGLE_PERSONAL_CLIENT_URL =
  'https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=desktop&isAgent=true'

export function isGoogleWorkspaceUrl(url: string): boolean {
  return GOOGLE_WORKSPACE_MCP.test(url)
}

export function isGoogleAccountUrl(url: string): boolean {
  return GOOGLE_WORKSPACE_MCP.test(url) || RETIRED_GATEWAY.test(url)
}
