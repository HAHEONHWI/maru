import { UsageError } from "../daemon/errors.js";

export const JOIN_USAGE = `  join <primary> --code <c>           join a main device and exit; <primary> is a URL or ssh:<host>[:<port>]
`;

const USAGE = "usage: maru join <primary> --code <code>";

export interface JoinArgs {
  readonly primary: string;
  readonly code: string;
}

export function parseJoinArgs(argv: readonly string[]): JoinArgs {
  let primary: string | undefined;
  let code: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index] ?? "";
    if (token === "--code") {
      const next = argv[index + 1];
      if (next === undefined || next.startsWith("-")) throw new UsageError("missing value for --code");
      code = next;
      index += 1;
      continue;
    }
    if (token.startsWith("--code=")) {
      code = token.slice("--code=".length);
      if (code.length === 0) throw new UsageError("missing value for --code");
      continue;
    }
    if (token.startsWith("-")) throw new UsageError(`unknown option ${token}`);
    if (primary !== undefined) throw new UsageError(`unexpected argument ${token}`);
    primary = token;
  }
  if (primary === undefined || code === undefined) throw new UsageError(USAGE);
  return { primary, code };
}
