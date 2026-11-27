const BAD = "iCloud returned an entry this client could not read.";

/**
 * Content lines (RFC 5545 and RFC 6350): BEGIN/END blocks with properties.
 * A property keeps its raw value, so a block written back keeps what this client does not know.
 */
export function parseComponents(text) {
  const root = { name: "", props: [], components: [] };
  const stack = [root];
  for (const line of unfold(text)) {
    if (line.length === 0) continue;
    const prop = parseLine(line);
    if (prop === null) continue;
    if (prop.name === "BEGIN") {
      const component = { name: prop.value.toUpperCase(), props: [], components: [] };
      stack[stack.length - 1].components.push(component);
      stack.push(component);
      if (stack.length > 16) throw new Error(BAD);
      continue;
    }
    if (prop.name === "END") {
      if (stack.length > 1) stack.pop();
      continue;
    }
    stack[stack.length - 1].props.push(prop);
  }
  return root;
}

function unfold(text) {
  return String(text).replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
}

function parseLine(line) {
  let index = 0;
  let inQuote = false;
  let colon = -1;
  while (index < line.length) {
    const char = line[index];
    if (char === '"') inQuote = !inQuote;
    else if (char === ":" && !inQuote) {
      colon = index;
      break;
    }
    index += 1;
  }
  if (colon < 0) return null;
  const head = splitOutsideQuotes(line.slice(0, colon), ";");
  const fullName = (head[0] ?? "").toUpperCase();
  const dot = fullName.lastIndexOf(".");
  const name = dot < 0 ? fullName : fullName.slice(dot + 1);
  const params = {};
  for (const part of head.slice(1)) {
    const equals = part.indexOf("=");
    const key = (equals < 0 ? "TYPE" : part.slice(0, equals)).toUpperCase();
    const value = (equals < 0 ? part : part.slice(equals + 1)).replace(/^"|"$/g, "");
    params[key] = params[key] === undefined ? value : `${params[key]},${value}`;
  }
  return { name, params, value: line.slice(colon + 1) };
}

function splitOutsideQuotes(text, separator) {
  const out = [];
  let current = "";
  let inQuote = false;
  for (const char of text) {
    if (char === '"') inQuote = !inQuote;
    if (char === separator && !inQuote) {
      out.push(current);
      current = "";
    } else current += char;
  }
  out.push(current);
  return out;
}

export function serializeComponent(component) {
  const lines = [];
  const walk = (item) => {
    lines.push(`BEGIN:${item.name}`);
    for (const prop of item.props) lines.push(formatProp(prop));
    for (const child of item.components) walk(child);
    lines.push(`END:${item.name}`);
  };
  if (component.name === "") component.components.forEach(walk);
  else walk(component);
  return lines.map(fold).join("\r\n") + "\r\n";
}

function formatProp(prop) {
  const params = Object.entries(prop.params)
    .map(([key, value]) => `;${key}=${/[;:,]/.test(value) ? `"${value.replace(/"/g, "")}"` : value}`)
    .join("");
  return `${prop.name}${params}:${prop.value}`;
}

/** Lines are folded at 75 octets without splitting a UTF-8 character. */
function fold(line) {
  if (Buffer.byteLength(line, "utf8") <= 75) return line;
  const parts = [];
  let current = "";
  let size = 0;
  for (const char of line) {
    const bytes = Buffer.byteLength(char, "utf8");
    const limit = parts.length === 0 ? 75 : 74;
    if (size + bytes > limit) {
      parts.push(current);
      current = "";
      size = 0;
    }
    current += char;
    size += bytes;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

export function firstProp(component, name) {
  return component.props.find((prop) => prop.name === name) ?? null;
}

export function allProps(component, name) {
  return component.props.filter((prop) => prop.name === name);
}

export function textOf(component, name) {
  const prop = firstProp(component, name);
  return prop === null ? undefined : unescapeText(prop.value);
}

export function setProp(component, name, value, params = {}) {
  const index = component.props.findIndex((prop) => prop.name === name);
  component.props = component.props.filter((prop) => prop.name !== name);
  const prop = { name, params, value };
  if (index < 0) component.props.push(prop);
  else component.props.splice(index, 0, prop);
}

export function removeProp(component, name) {
  component.props = component.props.filter((prop) => prop.name !== name);
}

export function unescapeText(value) {
  return value.replace(/\\([nN,;\\])/g, (_, char) => (char === "n" || char === "N" ? "\n" : char));
}

export function escapeText(value) {
  return String(value).replace(/\r\n|\r/g, "\n").replace(/[\\;,]/g, (char) => `\\${char}`).replace(/\n/g, "\\n");
}

/** A DATE or DATE-TIME property as YYYY-MM-DD, or as an ISO instant in UTC. */
export function readDate(prop) {
  if (prop === null) return undefined;
  const value = prop.value.trim();
  if (/^\d{8}$/.test(value) || prop.params.VALUE === "DATE") {
    return { allDay: true, value: `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}` };
  }
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(value);
  if (match === null) return { allDay: false, value };
  const fields = [Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6])];
  if (match[7] === "Z" || prop.params.TZID === undefined) return { allDay: false, value: new Date(Date.UTC(...fields)).toISOString() };
  return { allDay: false, value: zonedToUtc(fields, prop.params.TZID).toISOString() };
}

function zonedToUtc(fields, timeZone) {
  const guess = Date.UTC(...fields);
  let format;
  try {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
  } catch {
    return new Date(guess);
  }
  const offsetAt = (instant) => {
    const parts = Object.fromEntries(format.formatToParts(new Date(instant)).map((part) => [part.type, Number(part.value)]));
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - instant;
  };
  const first = guess - offsetAt(guess);
  return new Date(guess - offsetAt(first));
}

/**
 * A tool date: YYYY-MM-DD is a whole day; a date-time needs Z or an offset and is stored in UTC.
 * Returns the property parts and the instant, for range checks.
 */
export function writeDate(input, field) {
  if (typeof input !== "string") throw new Error(`${field} must be YYYY-MM-DD or an ISO date-time with an offset`);
  if (/^\d{4}-\d{2}-\d{2}$/.test(input)) {
    const time = Date.parse(`${input}T00:00:00Z`);
    if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== input) throw new Error(`${field} is not a real date`);
    return { allDay: true, params: { VALUE: "DATE" }, value: input.replace(/-/g, ""), time };
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(input)) {
    throw new Error(`${field} must be YYYY-MM-DD or an ISO date-time with Z or an offset, like 2026-11-30T09:00:00+09:00`);
  }
  const time = Date.parse(input);
  if (Number.isNaN(time)) throw new Error(`${field} is not a real date-time`);
  return { allDay: false, params: {}, value: utcStamp(time), time };
}

export function utcStamp(time) {
  return new Date(time).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}
