import type { Product } from "../../../catalog/google/server/tools.mjs";
import { escapeHtml } from "./http.js";

function productText(product: Product): string {
  if (product === "gmail") return "read mail, create drafts, and send mail";
  if (product === "calendar") return "view calendars and list, create, change, and delete events";
  return "view, share, and delete files";
}

export function consentPage(input: { readonly clientName: string; readonly product: Product; readonly txn: string }): string {
  const name = escapeHtml(input.clientName);
  const product = escapeHtml(input.product);
  const txn = escapeHtml(input.txn);
  const ability = escapeHtml(productText(input.product));
  return `<!doctype html>
<meta charset="utf-8">
<title>Connect ${product}</title>
<h1>Connect ${product}</h1>
<p>${name} is asking to use your Google account through Maru.</p>
<p>It will be able to ${ability}. Maru stores the Google tokens only as an encrypted grant.</p>
<form method="post" action="/authorize">
  <input type="hidden" name="txn" value="${txn}">
  <button type="submit" name="decision" value="approve">Approve</button>
  <button type="submit" name="decision" value="deny">Deny</button>
</form>`;
}

export function privacyPage(): string {
  return `<!doctype html>
<meta charset="utf-8">
<title>Privacy</title>
<h1>Privacy</h1>
<p>Maru's Google gateway passes tool calls for Gmail, Calendar, and Drive to Google. A call includes the arguments the user's own Maru sent and the answer Google returned.</p>
<p>The gateway stores an encrypted grant in Cloudflare KV. The encryption key is wrapped by the token the user's Maru holds. The stored bytes cannot be read without that token. There is no separate copy of a Google token.</p>
<p>The gateway is invite-only. Its owner keeps a list of invited Google accounts as SHA-256 hashes of the address or domain, and the gateway links each grant to that hash so the owner can revoke it. Mail, events, and file content pass through the gateway and are not stored.</p>
<p>Gmail and Drive use restricted Google scopes. Until a security assessment is finished, they work only for test users added on the Google consent screen. Calendar uses sensitive scopes and can be used more widely after app verification.</p>
<p>The paths <code>/.well-known/oauth-authorization-server</code>, <code>/.well-known/oauth-protected-resource</code>, <code>/register</code>, <code>/authorize</code>, <code>/token</code>, <code>/callback</code>, and <code>/mcp/</code> are reserved for this gateway.</p>`;
}

export function homePage(): string {
  return `<!doctype html>
<meta charset="utf-8">
<title>Maru Google</title>
<h1>Maru Google</h1>
<p>This host signs Maru into Gmail, Calendar, and Drive. Read the <a href="/privacy">privacy policy</a>.</p>`;
}
