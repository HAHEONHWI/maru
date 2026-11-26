import { shellJoin, shellQuote } from "@chaeyn/maru-runner";

/** Printed on stderr by the script when the program is not on the device's login PATH. */
export const NOT_FOUND_MARK = "maru-exec: command not found";
/** Printed on stderr by the script when the folder to run in does not exist. */
export const NO_FOLDER_MARK = "maru-exec: no such folder";

export const NOT_FOUND_EXIT = 127;
export const NO_FOLDER_EXIT = 126;
/** Printed on stderr when `--stdin-from` is not a file and its command fails. The secret is already masked. */
export const STDIN_FAILED_MARK = "maru-exec: stdin-from failed";
/** Printed on stderr when the piped value is larger than 8 MiB. */
export const STDIN_LARGE_MARK = "maru-exec: stdin-from too large";

/** 8 MiB. A piped value larger than this is refused before the command runs. */
const STDIN_MAX_BYTES = 8 * 1024 * 1024;

/**
 * The POSIX sh script that runs one argv: it changes to `cwd`, checks that the program exists,
 * then `exec`s it, or, in `check` mode, stops there. No word of `argv` is read by the shell.
 */
export function execScript(argv: readonly string[], cwd: string | null, mode: "run" | "check"): string {
  const lines = prepareLines(argv, cwd);
  lines.push(mode === "check" ? "exit 0" : `exec ${shellJoin(argv)}`);
  return lines.join("\n");
}

/**
 * Runs `argv` on the device with stdin produced there. A file is copied; anything else runs as `sh -c`.
 * The piped bytes are replaced in both streams before they are printed, so they never leave the device.
 */
export function pipedScript(argv: readonly string[], cwd: string | null, stdinFrom: string): string {
  const lines = prepareLines(argv, cwd);
  lines.push("tmp=$(mktemp) || exit 70", "out=$(mktemp) || exit 70", "err=$(mktemp) || exit 70", "clean=$(mktemp) || exit 70");
  lines.push(`trap 'rm -f "$tmp" "$out" "$err" "$clean"' EXIT`);
  lines.push(`src=${shellQuote(stdinFrom)}`);
  lines.push(`file="$src"`);
  lines.push(`case "$file" in`);
  lines.push(`"~") file="$HOME" ;;`);
  lines.push(`"~/"*) rest=\${file#"~/"} ; file="$HOME/$rest" ;;`);
  lines.push(`/*) ;;`);
  lines.push(`*) file="$HOME/$file" ;;`);
  lines.push(`esac`);
  lines.push(`if [ -f "$file" ]; then`);
  lines.push(`  set -- $(wc -c < "$file")`);
  lines.push(`  if [ "$1" -gt ${String(STDIN_MAX_BYTES)} ]; then printf '%s\\n' ${shellQuote(STDIN_LARGE_MARK)} >&2; exit 1; fi`);
  lines.push(`  cat < "$file" > "$tmp" || exit 70`);
  lines.push(`else`);
  lines.push(`  /bin/sh -c "$src" > "$tmp" 2>"$err"`);
  lines.push(`  code=$?`);
  lines.push(`  if [ "$code" -ne 0 ]; then`);
  lines.push(`    redact "$err" "$tmp"`);
  lines.push(`    cat "$err" >&2`);
  lines.push(`    printf '%s\\n' ${shellQuote(STDIN_FAILED_MARK)} "with exit $code" >&2`);
  lines.push(`    exit 1`);
  lines.push(`  fi`);
  lines.push(`  set -- $(wc -c < "$tmp")`);
  lines.push(`  if [ "$1" -gt ${String(STDIN_MAX_BYTES)} ]; then printf '%s\\n' ${shellQuote(STDIN_LARGE_MARK)} >&2; exit 1; fi`);
  lines.push(`fi`);
  lines.push(`< "$tmp" ${shellJoin(argv)} > "$out" 2>"$err"`);
  lines.push(`code=$?`);
  lines.push(`redact "$out" "$tmp"`);
  lines.push(`redact "$err" "$tmp"`);
  lines.push(`cat "$out"`);
  lines.push(`cat "$err" >&2`);
  lines.push(`exit "$code"`);
  return `${redactFunction()}\n${lines.join("\n")}\n`;
}

function prepareLines(argv: readonly string[], cwd: string | null): string[] {
  const program = argv[0] ?? "";
  const lines: string[] = [];
  if (cwd !== null) {
    lines.push(`cd ${folderWord(cwd)} 2>/dev/null || { printf '%s\\n' ${shellQuote(NO_FOLDER_MARK)} >&2; exit ${String(NO_FOLDER_EXIT)}; }`);
  }
  lines.push(
    `command -v ${shellQuote(program)} >/dev/null 2>&1 || { printf '%s\\n' ${shellQuote(NOT_FOUND_MARK)} >&2; exit ${String(NOT_FOUND_EXIT)}; }`,
  );
  return lines;
}

/** Replaces the piped bytes in one file. The first argument is the text; the second is the secret file. Both stay on the device. */
function redactFunction(): string {
  // A command-line awk variable is unset during BEGIN, so the secret file is the first input.
  // The inserted marker is not scanned again, so a secret that sits inside it cannot loop.
  return `redact() {
  awk '
    NR == FNR {
      if (whole == "") whole = $0
      else whole = whole "\\n" $0
      if (length($0) >= 6) { n++; secrets[n] = $0 }
      next
    }
    FNR == 1 && length(whole) >= 6 { n++; secrets[n] = whole }
    {
      text = $0
      for (i = 1; i <= n; i++) {
        find = secrets[i]
        built = ""
        while ((pos = index(text, find)) > 0) {
          built = built substr(text, 1, pos - 1) "[redacted]"
          text = substr(text, pos + length(find))
        }
        text = built text
      }
      print text
    }
  ' "$2" "$1" > "$clean" && cat "$clean" > "$1"
}`;
}

/** `~` and `~/…` stand for the home folder of the device; any other folder is quoted as given. */
function folderWord(cwd: string): string {
  if (cwd === "~") return '"$HOME"';
  if (cwd.startsWith("~/")) return `"$HOME"/${shellQuote(cwd.slice(2))}`;
  return shellQuote(cwd);
}
