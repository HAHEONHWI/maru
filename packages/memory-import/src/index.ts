import { convert, type Conversion } from "./convert.js";
import type { ExportFile } from "./export.js";
import { render, type Rendered } from "./render.js";

export { parseExport, ExportFormatError, type ExportFile, type GrokBot, type GrokRoutine, type GrokSkill } from "./export.js";
export { cronToSchedule, type Clock, type CronResult, type MaruSchedule } from "./cron.js";
export { findSecrets, type SecretKind } from "./secrets.js";
export {
  convert,
  slug,
  WITHHELD,
  type Automation,
  type Conversion,
  type Counts,
  type Directive,
  type Fact,
  type JournalLine,
  type Redaction,
  type RoutinePlan,
  type SkillEntry,
} from "./convert.js";
export { render, type Rendered } from "./render.js";
export { run, UsageError } from "./cli.js";

/** Conversion plus the files the CLI would write. Nothing is written to disk. */
export interface MaterializedImport {
  readonly conversion: Conversion;
  readonly files: Rendered;
}

/** In-memory result of `parseExport` files. The CLI still writes the same map itself. */
export function materialize(files: readonly ExportFile[]): MaterializedImport {
  const conversion = convert(files);
  return { conversion, files: render(conversion) };
}
