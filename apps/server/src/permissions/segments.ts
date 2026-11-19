/** Split on `&&`, `||`, `|`, `&`, `;`, newlines, `>`, and `<`. Quotes keep a separator inside a token. */
export function commandSegments(command: string): string[][] {
  const segments: string[][] = [];
  let argv: string[] = [];
  let token = "";
  let quoting: "'" | '"' | null = null;
  let started = false;

  const finishToken = (): void => {
    if (!started) return;
    argv.push(token);
    token = "";
    started = false;
  };
  const finishSegment = (): void => {
    finishToken();
    if (argv.length > 0) segments.push(argv);
    argv = [];
  };

  for (let index = 0; index < command.length; index += 1) {
    const ch = command[index];
    if (ch === undefined) break;
    if (quoting !== null) {
      if (ch === quoting) {
        quoting = null;
        started = true;
        continue;
      }
      if (quoting === '"' && ch === "\\" && index + 1 < command.length) {
        const escaped = command[index + 1];
        if (escaped !== undefined) token += escaped;
        index += 1;
        started = true;
        continue;
      }
      token += ch;
      started = true;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quoting = ch;
      started = true;
      continue;
    }
    if (ch === "\\" && index + 1 < command.length) {
      const escaped = command[index + 1];
      if (escaped !== undefined) token += escaped;
      index += 1;
      started = true;
      continue;
    }
    if (ch === " " || ch === "\t" || ch === "\r") {
      finishToken();
      continue;
    }
    if (ch === "\n" || ch === ";") {
      finishSegment();
      continue;
    }
    const next = command[index + 1];
    if ((ch === "&" && next === "&") || (ch === "|" && next === "|")) {
      finishSegment();
      index += 1;
      continue;
    }
    if (ch === "&" || ch === "|" || ch === ">" || ch === "<") {
      finishSegment();
      continue;
    }
    token += ch;
    started = true;
  }
  finishSegment();
  return segments;
}
