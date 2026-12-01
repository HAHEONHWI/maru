import { DEVICE_WAIT_MAX_SECONDS } from "./device-work.js";
import { id } from "./model.js";
import { array, boolean, integer, nullable, object, string, type Infer } from "./schema.js";

export const EXEC_TIMEOUT_MAX_S = 3600;
export const EXEC_TIMEOUT_DEFAULT_S = 60;
export const EXEC_INTERACTIVE_TIMEOUT_DEFAULT_S = 180;
export const EXEC_OUTPUT_MAX = 16_000;

export const execCommand = array(string({ min: 1, max: 8000 }), { min: 1, max: 200 });

const execOutput = string({ max: EXEC_OUTPUT_MAX + 100 });
const cwd = string({ min: 1, max: 4096 });
const stdinFrom = string({ min: 1, max: 8000 });

export const execResult = object({
  exitCode: integer({ min: 0, max: 255 }),
  stdout: execOutput,
  stderr: execOutput,
});
export type ExecResult = Infer<typeof execResult>;

export const execParams = object(
  { device: id, command: execCommand },
  {
    cwd,
    timeout: integer({ min: 1, max: EXEC_TIMEOUT_MAX_S }),
    interactive: boolean,
    stdinFrom,
    waitSeconds: integer({ min: 1, max: DEVICE_WAIT_MAX_SECONDS }),
  },
);
export type ExecParams = Infer<typeof execParams>;

export const execAskParams = object(
  {
    exec: id,
    command: execCommand,
    cwd: nullable(cwd),
    timeoutMs: integer({ min: 1000, max: EXEC_TIMEOUT_MAX_S * 1000 }),
    interactive: boolean,
  },
  { stdinFrom },
);

export const execAskPart = object({ tmux: string({ min: 1, max: 300 }) });
