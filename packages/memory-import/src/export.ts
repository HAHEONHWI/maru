export type Text = { field: string; value: string };

export type GrokSkill = { field: string; name: string; description: Text };

export type GrokRoutine = {
  field: string;
  name: string;
  instruction: Text;
  trigger: string;
  scheduleCron: string;
  scheduleText: string;
  timezone: string;
  paused: boolean;
  skills: string[];
};

export type GrokBot = {
  file: string;
  name: string;
  memories: Text[];
  userFacts: Text[];
  skills: GrokSkill[];
  routines: GrokRoutine[];
};

export type ExportFile = { file: string; bots: GrokBot[]; raw: unknown };

export class ExportFormatError extends Error {
  override name = "ExportFormatError";
}

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

function str(o: Json, key: string, where: string): string {
  const v = o[key];
  if (v === undefined || v === null) return "";
  if (typeof v !== "string") throw new ExportFormatError(`${where}.${key} must be a string`);
  return v;
}

function list<T>(o: Json, key: string, where: string, item: (v: unknown, at: string) => T): T[] {
  const v = o[key];
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw new ExportFormatError(`${where}.${key} must be an array`);
  const path = where ? `${where}.${key}` : key;
  return v.map((x, i) => item(x, `${path}[${String(i)}]`));
}

function obj(v: unknown, at: string): Json {
  if (!isObject(v)) throw new ExportFormatError(`${at} must be an object`);
  return v;
}

function text(v: unknown, at: string): Text {
  if (typeof v !== "string") throw new ExportFormatError(`${at} must be a string`);
  return { field: at, value: v };
}

export function parseExport(file: string, raw: unknown): ExportFile {
  const root = obj(raw, file);
  if (root.format !== "grok-bot-export") {
    throw new ExportFormatError(`${file}: format must be "grok-bot-export"`);
  }
  if (root.version !== 1) throw new ExportFormatError(`${file}: unsupported version`);
  const bots = list(root, "bots", "", (b, at): GrokBot => {
    const bot = obj(b, at);
    const name = str(bot, "name", at);
    if (!name) throw new ExportFormatError(`${file}: ${at}.name is required`);
    return {
      file,
      name,
      memories: list(bot, "memories", at, text),
      userFacts: list(bot, "user_facts", at, text),
      skills: list(bot, "skills", at, (s, sat) => {
        const skill = obj(s, sat);
        return {
          field: sat,
          name: str(skill, "name", sat),
          description: { field: `${sat}.description`, value: str(skill, "description", sat) },
        };
      }),
      routines: list(bot, "routines", at, (r, rat) => {
        const routine = obj(r, rat);
        return {
          field: rat,
          name: str(routine, "name", rat),
          instruction: { field: `${rat}.instruction`, value: str(routine, "instruction", rat) },
          trigger: str(routine, "trigger", rat),
          scheduleCron: str(routine, "schedule_cron", rat),
          scheduleText: str(routine, "schedule_text", rat),
          timezone: str(routine, "timezone", rat),
          paused: routine.paused === true,
          skills: list(routine, "skills", rat, (v, vat) => text(v, vat).value),
        };
      }),
    };
  });
  return { file, bots, raw };
}
