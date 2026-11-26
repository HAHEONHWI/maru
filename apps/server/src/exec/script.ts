import { shellJoin, shellQuote } from "@chaeyn/maru-runner";

/** Printed on stderr by the script when the program is not on the device's login PATH. */
export const NOT_FOUND_MARK = "maru-exec: command not found";
/** Printed on stderr by the script when the folder to run in does not exist. */
export const NO_FOLDER_MARK = "maru-exec: no such folder";

export const NOT_FOUND_EXIT = 127;
export const NO_FOLDER_EXIT = 126;

/**
 * The POSIX sh script that runs one argv: it changes to `cwd`, checks that the program exists,
 * then `exec`s it, or, in `check` mode, stops there. No word of `argv` is read by the shell.
 */
export function execScript(argv: readonly string[], cwd: string | null, mode: "run" | "check"): string {
  const program = argv[0] ?? "";
  const lines: string[] = [];
  if (cwd !== null) {
    lines.push(`cd ${folderWord(cwd)} 2>/dev/null || { printf '%s\\n' ${shellQuote(NO_FOLDER_MARK)} >&2; exit ${String(NO_FOLDER_EXIT)}; }`);
  }
  lines.push(
    `command -v ${shellQuote(program)} >/dev/null 2>&1 || { printf '%s\\n' ${shellQuote(NOT_FOUND_MARK)} >&2; exit ${String(NOT_FOUND_EXIT)}; }`,
  );
  lines.push(mode === "check" ? "exit 0" : `exec ${shellJoin(argv)}`);
  return lines.join("\n");
}

/** `~` and `~/…` stand for the home folder of the device; any other folder is quoted as given. */
function folderWord(cwd: string): string {
  if (cwd === "~") return '"$HOME"';
  if (cwd.startsWith("~/")) return `"$HOME"/${shellQuote(cwd.slice(2))}`;
  return shellQuote(cwd);
}
