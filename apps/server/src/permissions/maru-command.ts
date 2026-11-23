interface Stage {
  readonly argv: readonly string[];
  readonly piped: boolean;
  /** An unquoted word the shell may expand into file names. */
  readonly expands: boolean;
}

const DISCARD = "/dev/null";
const SEPARATORS = new Set([";", "\n"]);
const WORD_END = new Set([" ", "\t", "\r", "\n", ";", "|", "&", "<", ">"]);
const EXPANDING = new Set(["*", "?", "[", "{", "~"]);

/**
 * True when a shell command runs nothing but `maru`: each pipeline starts with `maru`, later stages are
 * `maru` or a filter that only reads its input, and a redirect goes to another descriptor or to /dev/null.
 */
export function maruOnly(command: string): boolean {
  if (command.includes("$") || command.includes("`")) return false;
  const stages = parseStages(command);
  if (stages === null || stages.length === 0) return false;
  return stages.every(
    (stage) => stage.argv[0] === "maru" || (stage.piped && !stage.expands && readsOnlyInput(stage.argv)),
  );
}

function parseStages(command: string): Stage[] | null {
  const stages: Stage[] = [];
  let argv: string[] = [];
  let piped = false;
  let expands = false;
  let token = "";
  let started = false;
  let plain = true;
  let quoting: "'" | '"' | null = null;

  const endToken = (): void => {
    if (started) argv.push(token);
    token = "";
    started = false;
    plain = true;
  };
  const endStage = (): boolean => {
    endToken();
    const filled = argv.length > 0;
    if (filled) stages.push({ argv, piped, expands });
    argv = [];
    expands = false;
    return filled;
  };

  for (let index = 0; index < command.length; index += 1) {
    const ch = command.charAt(index);
    const next = command.charAt(index + 1);
    if (quoting !== null) {
      if (ch === quoting) quoting = null;
      else if (quoting === '"' && ch === "\\" && next !== "") {
        token += next;
        index += 1;
      } else token += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quoting = ch;
      started = true;
      plain = false;
      continue;
    }
    if (ch === "\\" && next !== "") {
      token += next;
      index += 1;
      started = true;
      plain = false;
      continue;
    }
    if (ch === " " || ch === "\t" || ch === "\r") {
      endToken();
      continue;
    }
    if (SEPARATORS.has(ch) || (ch === "&" && next === "&") || (ch === "|" && next === "|")) {
      if (!endStage() && piped) return null;
      piped = false;
      if (ch === "&" || ch === "|") index += 1;
      continue;
    }
    if (ch === "|") {
      if (!endStage()) return null;
      piped = true;
      if (next === "&") index += 1;
      continue;
    }
    if (ch === ">" || ch === "<" || (ch === "&" && next === ">")) {
      if (started && plain && /^\d+$/.test(token)) {
        token = "";
        started = false;
      } else endToken();
      const end = safeRedirect(command, index);
      if (end === null) return null;
      index = end;
      continue;
    }
    if (ch === "&") {
      if (!endStage() && piped) return null;
      piped = false;
      continue;
    }
    if (EXPANDING.has(ch)) expands = true;
    token += ch;
    started = true;
  }
  if (quoting !== null) return null;
  if (!endStage() && piped) return null;
  return stages;
}

/** The index of the redirect's last character, or null when it could read or write a file. */
function safeRedirect(command: string, start: number): number | null {
  let index = start;
  let duplicate = false;
  if (command.charAt(index) === "&") index += 1;
  const operator = command.charAt(index);
  index += 1;
  if (operator === ">" && command.charAt(index) === ">") index += 1;
  else if (operator === ">" && command.charAt(index) === "&" && command.charAt(start) !== "&") {
    duplicate = true;
    index += 1;
  }
  while (command.charAt(index) === " " || command.charAt(index) === "\t") index += 1;
  let target = "";
  while (index < command.length && !WORD_END.has(command.charAt(index))) {
    target += command.charAt(index);
    index += 1;
  }
  const safe = duplicate ? /^(\d+|-)$/.test(target) : target === DISCARD;
  return safe ? index - 1 : null;
}

function readsOnlyInput(argv: readonly string[]): boolean {
  const args = argv.slice(1);
  switch (argv[0]) {
    case "cat":
      return args.length === 0;
    case "head":
    case "tail":
      return countArguments(args);
    case "wc":
      return args.every((arg) => /^-[clmw]+$/.test(arg));
    case "sort":
      return args.every((arg) => /^-[bdfhnruV]+$/.test(arg));
    case "uniq":
      return args.every((arg) => /^-[cdiu]+$/.test(arg));
    case "grep":
      return grepArguments(args);
    default:
      return false;
  }
}

function countArguments(args: readonly string[]): boolean {
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? "";
    if (/^-\d+$/.test(arg) || /^-[cn][-+]?\d+$/.test(arg)) continue;
    if (/^-[cn]$/.test(arg) && /^[-+]?\d+$/.test(args[index + 1] ?? "")) {
      index += 1;
      continue;
    }
    return false;
  }
  return true;
}

function grepArguments(args: readonly string[]): boolean {
  let patterns = 0;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? "";
    if (/^-[EFGchilnoqvwx]+$/.test(arg) || /^-[ABCm]\d+$/.test(arg)) continue;
    if (/^-[ABCm]$/.test(arg) && /^\d+$/.test(args[index + 1] ?? "")) {
      index += 1;
      continue;
    }
    if (arg === "-e" && index + 1 < args.length) {
      index += 1;
      patterns += 1;
      continue;
    }
    if (arg.startsWith("-")) return false;
    patterns += 1;
  }
  return patterns === 1;
}
