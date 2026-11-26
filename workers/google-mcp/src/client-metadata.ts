import type { GatewayEnv } from "./env.js";
import { json } from "./http.js";

export const CLIENT_METADATA_PATH = "/oauth/client-metadata.json";

// Maru's OAuth client id metadata document (spec 0028 §4.1). Its URL is the client id that Maru
// sends to an authorization server that supports such documents. It holds no secret, and its
// redirects are port-less loopback addresses, so any port Maru listens on matches.
export function clientMetadataDocument(issuer: string): Record<string, unknown> {
  return {
    client_id: `${issuer}${CLIENT_METADATA_PATH}`,
    client_name: "Maru",
    client_uri: issuer,
    redirect_uris: ["http://127.0.0.1/oauth/callback", "http://localhost/oauth/callback"],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  };
}

export function serveClientMetadata(env: GatewayEnv): Response {
  return json(clientMetadataDocument(env.issuer), 200, { "cache-control": "public, max-age=3600" });
}
