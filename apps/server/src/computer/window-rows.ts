export type WindowRow = {
  readonly token: string | null;
  readonly signature: string | null;
};

const ROW = /^(\s*)- (?:\[([^\]\s]+)\] )?(AX\w+)(.*)$/;
const TRAILER = /\s\[((?:id=|help=|enabled=|actions=|custom_actions=)[^\n]*)\]$/;
const VALUE = ' = "';

export function parseWindowRows(tree: string): WindowRow[] {
  const rows: WindowRow[] = [];
  const roles: string[] = [];
  for (const line of tree.split("\n")) {
    const match = ROW.exec(line);
    if (match === null) continue;
    const depth = Math.floor((match[1] ?? "").length / 2);
    const role = match[3] ?? "";
    roles.length = depth;
    roles[depth] = role;
    rows.push({ token: match[2] ?? null, signature: signatureOf(roles.slice(0, depth), role, match[4] ?? "") });
  }
  return rows;
}

export function sameElementToken(before: readonly (readonly WindowRow[])[], token: string, after: readonly WindowRow[]): string | null {
  const read = before.find((rows) => rows.some((row) => row.token === token));
  const signature = read?.find((row) => row.token === token)?.signature ?? null;
  if (read === undefined || signature === null) return null;
  if (read.filter((row) => row.signature === signature).length !== 1) return null;
  const found = after.filter((row) => row.signature === signature);
  return found.length === 1 ? (found[0]?.token ?? null) : null;
}

function signatureOf(ancestors: readonly string[], role: string, rest: string): string | null {
  const valueAt = rest.indexOf(VALUE);
  const trailer = valueAt >= 0 ? null : TRAILER.exec(rest);
  const head = (valueAt >= 0 ? rest.slice(0, valueAt) : trailer === null ? rest : rest.slice(0, trailer.index)).trim();
  const id = /(?:^|\s)id=(\S+)/.exec(trailer?.[1] ?? "")?.[1] ?? "";
  if (head.length === 0 && id.length === 0) return null;
  return `${ancestors.join(">")}|${role} ${head}|${id}`;
}
