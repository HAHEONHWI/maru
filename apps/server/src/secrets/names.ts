export const CREDENTIAL_NAME = "maru-sealing-key";

export const KEYCHAIN_ACCOUNT = "maru";

export const SECRETS_FILENAME = "secrets.enc";

export function hookSecretId(hookId: string): string {
  return `hook:${hookId}`;
}
