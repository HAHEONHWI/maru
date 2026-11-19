import { UsageError } from "../daemon/errors.js";

export function parseBackupFile(argv: readonly string[], command: "backup" | "restore"): string {
  const [file, ...extra] = argv;
  if (file === undefined || file.length === 0 || file.startsWith("-") || extra.length > 0) {
    throw new UsageError(`usage: maru ${command} <file>`);
  }
  return file;
}
