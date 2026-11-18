/** The file systemd places in `$CREDENTIALS_DIRECTORY`, and the Keychain service. */
export const CREDENTIAL_NAME = "maru-sealing-key";

/** Keychain account for {@link CREDENTIAL_NAME}. The item is the sealing key, not an API key. */
export const KEYCHAIN_ACCOUNT = "maru";

/** Sealed API keys. Absent until a secret is stored. */
export const SECRETS_FILENAME = "secrets.enc";
