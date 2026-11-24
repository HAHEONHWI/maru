export const CREDENTIAL_NAME = "maru-sealing-key";

export const KEYCHAIN_ACCOUNT = "maru";

export const SECRETS_FILENAME = "secrets.enc";

export function hookSecretId(hookId: string): string {
  return `hook:${hookId}`;
}

/** Sealed id for one Notion workspace (spec 0040 §7.3). The label is the one the owner typed. */
export const NOTION_SECRET_PREFIX = "import:notion:";

export function notionSecretId(label: string): string {
  return `${NOTION_SECRET_PREFIX}${label}`;
}

/** A Notion import id is the prefix plus a label of 1 to 200 characters. */
export function isNotionSecretId(id: string): boolean {
  if (!id.startsWith(NOTION_SECRET_PREFIX)) return false;
  const label = id.slice(NOTION_SECRET_PREFIX.length);
  if (label.length < 1 || label.length > 200) return false;
  return !label.includes("\0") && !label.includes("\n") && !label.includes("\r");
}
